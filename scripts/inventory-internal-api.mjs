#!/usr/bin/env node
/*
  Inventory internal API endpoints.
  - Exposed endpoints: api/(recursive)/*.ts excluding api/_lib and tests.
  - Used endpoints: any /api/... string literals and calls via src/lib/api.ts helpers.

  Outputs:
  - Documentation/api-audit/internal-endpoints.json
  - Documentation/api-audit/internal-endpoints.csv
  - Documentation/api-audit/internal-endpoints.md
*/

import fs from 'node:fs/promises';
import path from 'node:path';

const repoRoot = process.cwd();

function posixPath(p) {
  return p.split(path.sep).join('/');
}

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function walk(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...(await walk(full)));
    } else if (ent.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function routeFromApiFile(absFile) {
  const rel = posixPath(path.relative(path.join(repoRoot, 'api'), absFile));
  const noExt = rel.replace(/\.(ts|js)$/i, '');
  const cleaned = noExt.replace(/\/index$/i, '');
  return `/api/${cleaned}`.replace(/\/+/g, '/');
}

function getTriggerTags({ route, kind, methods }) {
  // Heuristic tags for how an endpoint is typically invoked.
  // Tags are intentionally coarse: they help interpret "not referenced in src/*".
  const tags = new Set();

  if (kind === 'inngest/serve' || route === '/api/inngest') tags.add('inngest');
  if (/^\/api\/oauth\/[^/]+\/callback$/.test(route)) tags.add('oauth_redirect');

  // Endpoints meant to be clicked from emails (no SPA callsite expected).
  if (route === '/api/auth/accept-invite') tags.add('email_link');
  if (route.endsWith('/email-feedback')) tags.add('email_link');

  // Common patterns (none currently in this repo, but future-proof).
  if (route.includes('/webhook') || route.includes('/webhooks') || route.includes('/hooks/'))
    tags.add('webhook');
  if (route.includes('/cron') || route.includes('/scheduled')) tags.add('cron');

  // If we tagged it as externally invoked, don't force 'ui'.
  if (tags.size === 0) tags.add('ui');

  // If it supports multiple methods and has an email-link GET + app POST, keep both contexts visible.
  if (route === '/api/auth/accept-invite' && Array.isArray(methods) && methods.includes('POST'))
    tags.add('ui');

  return [...tags].sort();
}

function isExpectedExternalTrigger(tags) {
  return tags.some(
    (t) =>
      t === 'oauth_redirect' ||
      t === 'email_link' ||
      t === 'inngest' ||
      t === 'webhook' ||
      t === 'cron'
  );
}

function parseWithApiHandlerOptions(sourceText) {
  // Heuristic parse: look for withApiHandler({ ... }, handler)
  // Options are simple in this repo; extract method/methods/auth via regex.
  const results = [];
  const idx = sourceText.indexOf('withApiHandler(');
  if (idx === -1) return results;

  // Collect all occurrences.
  let start = 0;
  while (true) {
    const i = sourceText.indexOf('withApiHandler(', start);
    if (i === -1) break;
    const slice = sourceText.slice(i, i + 2000); // enough to cover options object

    const methods = new Set();
    const methodMatch = slice.match(
      /\bmethod\s*:\s*['\"](GET|POST|PUT|PATCH|DELETE|OPTIONS)['\"]/i
    );
    if (methodMatch) methods.add(methodMatch[1].toUpperCase());

    const methodsMatch = slice.match(/\bmethods\s*:\s*\[([^\]]+)\]/i);
    if (methodsMatch) {
      const inner = methodsMatch[1];
      for (const m of inner.matchAll(/['\"](GET|POST|PUT|PATCH|DELETE|OPTIONS)['\"]/gi)) {
        methods.add(m[1].toUpperCase());
      }
    }

    // withApiHandler treats missing `auth` as not required (i.e. public).
    const authMatch = slice.match(/\bauth\s*:\s*['\"](required|none)['\"]/i);
    const auth = authMatch ? authMatch[1].toLowerCase() : 'none';

    if (methods.size === 0) {
      // withApiHandler called without method(s) specified
      results.push({ methods: ['ANY'], auth });
    } else {
      results.push({ methods: [...methods], auth });
    }

    start = i + 'withApiHandler('.length;
  }

  return results;
}

function extractApiPathsFromTemplates(templateText) {
  // Extract path-ish segments like `/api/foo/bar` from template string content.
  // We intentionally stop before query/fragment/dynamic portions.
  const out = [];
  let idx = 0;
  while (true) {
    const hit = templateText.indexOf('/api/', idx);
    if (hit === -1) break;
    let end = hit;
    while (end < templateText.length) {
      const ch = templateText[end];
      // Keep this char class unambiguous: include '/' and '-' literally.
      if (!/[A-Za-z0-9_\\/-]/.test(ch)) break;
      end++;
    }
    const p = templateText.slice(hit, end);
    if (p.startsWith('/api/') && !p.startsWith('/api/_lib/')) out.push(p);
    idx = hit + 5;
  }
  return out;
}

function computeLineCol(text, index) {
  let line = 1;
  let col = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return { line, col };
}

function canonicalizeUsedPath(usedPath) {
  // Turn `/api/foo?x=${y}` into `/api/foo`
  let s = usedPath;
  const q = s.indexOf('?');
  if (q !== -1) s = s.slice(0, q);
  const dyn = s.indexOf('${');
  if (dyn !== -1) s = s.slice(0, dyn);
  return s;
}

function toCsvRow(cols) {
  return cols
    .map((c) => {
      const s = String(c ?? '');
      if (/[\n",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    })
    .join(',');
}

async function main() {
  const apiDir = path.join(repoRoot, 'api');
  const srcDir = path.join(repoRoot, 'src');
  if (!(await fileExists(apiDir))) {
    console.error('No api/ directory found');
    process.exit(1);
  }

  const allFiles = await walk(repoRoot);

  const apiFiles = allFiles
    .filter((f) => f.startsWith(apiDir + path.sep))
    .filter((f) => /\.(ts|js)$/i.test(f))
    .filter((f) => !f.includes(`${path.sep}_lib${path.sep}`))
    .filter((f) => !/\.test\./i.test(f));

  const exposed = [];
  for (const f of apiFiles) {
    const route = routeFromApiFile(f);
    const text = await fs.readFile(f, 'utf8');

    let kind = 'vercel-function';
    if (text.includes('serve({') || text.includes('serve(')) kind = 'inngest/serve';

    const opts = parseWithApiHandlerOptions(text);
    const methods =
      opts.length > 0
        ? [...new Set(opts.flatMap((o) => o.methods))]
        : kind === 'inngest/serve'
          ? ['ANY']
          : ['UNKNOWN'];

    const auth =
      opts.length > 0
        ? opts.some((o) => o.auth === 'required')
          ? 'required'
          : opts.every((o) => o.auth === 'none')
            ? 'none'
            : 'mixed/unknown'
        : kind === 'inngest/serve'
          ? 'none/unknown'
          : 'unknown';

    const triggerTags = getTriggerTags({ route, kind, methods });
    const expectedExternal = isExpectedExternalTrigger(triggerTags);

    exposed.push({
      route,
      methods,
      auth,
      kind,
      triggerTags,
      expectedExternal,
      file: posixPath(path.relative(repoRoot, f)),
    });
  }

  exposed.sort((a, b) => a.route.localeCompare(b.route));
  const exposedSet = new Set(exposed.map((e) => e.route));

  const usedHits = [];
  if (await fileExists(srcDir)) {
    const srcFiles = allFiles
      .filter((f) => f.startsWith(srcDir + path.sep))
      .filter((f) => /\.(ts|tsx|js|jsx)$/i.test(f))
      .filter((f) => !/\.test\./i.test(f));

    for (const f of srcFiles) {
      const text = await fs.readFile(f, 'utf8');
      const rel = posixPath(path.relative(repoRoot, f));

      // Build simple const map: const NAME = '/api/...'
      const constMap = new Map();
      for (const m of text.matchAll(
        /\bconst\s+([A-Z0-9_]+)\s*=\s*(['\"])(\/api\/[^'\"]+)\2\s*;/g
      )) {
        constMap.set(m[1], m[3]);
      }

      // Direct '/api/..' string literals
      for (const m of text.matchAll(/(['\"])(\/api\/[^'\"\n\r]+)\1/g)) {
        const url = m[2];
        if (url.startsWith('/api/_lib/')) continue;
        const index = m.index ?? 0;
        const { line, col } = computeLineCol(text, index);
        usedHits.push({ used: url, usedRaw: m[0], kind: 'literal:string', file: rel, line, col });
      }

      // Template literals containing /api/... (e.g. `${apiBase}/api/oauth/...`)
      for (const m of text.matchAll(/`([^`\\]|\\.|\n)*?`/g)) {
        const raw = m[0];
        const val = raw.slice(1, -1);
        if (!val.includes('/api/')) continue;
        const paths = extractApiPathsFromTemplates(val);
        if (paths.length === 0) continue;
        const index = m.index ?? 0;
        const { line, col } = computeLineCol(text, index);
        for (const p of paths) {
          usedHits.push({ used: p, usedRaw: raw, kind: 'literal:template', file: rel, line, col });
        }
      }

      // Wrapper calls with string literal arg
      for (const m of text.matchAll(
        /\b(apiGet|apiPost|apiPut|apiDelete|apiPublicPost|apiPostWithToken|fetchWithAuth)\s*(?:<[^>]*>)?\s*\(\s*(['\"])(\/api\/[^'\"]+)\2/g
      )) {
        const fn = m[1];
        const url = m[3];
        const index = m.index ?? 0;
        const { line, col } = computeLineCol(text, index);
        usedHits.push({ used: url, usedRaw: m[0], kind: `call:${fn}`, file: rel, line, col });
      }

      // Wrapper calls with const arg
      for (const m of text.matchAll(
        /\b(apiGet|apiPost|apiPut|apiDelete|apiPublicPost|apiPostWithToken|fetchWithAuth)\s*(?:<[^>]*>)?\s*\(\s*([A-Z0-9_]+)\b/g
      )) {
        const fn = m[1];
        const ident = m[2];
        if (!constMap.has(ident)) continue;
        const url = constMap.get(ident);
        const index = m.index ?? 0;
        const { line, col } = computeLineCol(text, index);
        usedHits.push({ used: url, usedRaw: m[0], kind: `call:${fn}:const`, file: rel, line, col });
      }

      // Wrapper calls with template literal
      for (const m of text.matchAll(
        /\b(apiGet|apiPost|apiPut|apiDelete|apiPublicPost|apiPostWithToken|fetchWithAuth)\s*(?:<[^>]*>)?\s*\(\s*`([^`]*)`/g
      )) {
        const fn = m[1];
        const tpl = m[2];
        if (!tpl.includes('/api/')) continue;
        const paths = extractApiPathsFromTemplates(tpl);
        if (paths.length === 0) continue;
        const index = m.index ?? 0;
        const { line, col } = computeLineCol(text, index);
        for (const p of paths) {
          usedHits.push({
            used: p,
            usedRaw: '`' + tpl + '`',
            kind: `call:${fn}:template`,
            file: rel,
            line,
            col,
          });
        }
      }
    }
  }

  // Deduplicate used hits (keep all callsites for references)
  const usedBy = new Map(); // usedPath -> array of callsites
  for (const h of usedHits) {
    const key = h.used;
    const arr = usedBy.get(key) ?? [];
    arr.push(h);
    usedBy.set(key, arr);
  }

  // Reduce to used endpoints by canonical route (strip query)
  const usedCanonical = new Map(); // canonical -> { examples:Set, callsites:[] }
  for (const [used, calls] of usedBy.entries()) {
    const canonical = canonicalizeUsedPath(used);
    const entry = usedCanonical.get(canonical) ?? { canonical, examples: new Set(), callsites: [] };
    entry.examples.add(used);
    entry.callsites.push(...calls);
    usedCanonical.set(canonical, entry);
  }

  // Cross-reference
  const exposedWithUsage = exposed.map((e) => {
    const usage = usedCanonical.get(e.route);
    const callsites = usage ? usage.callsites : [];
    return {
      ...e,
      used: Boolean(usage),
      usedExamples: usage ? [...usage.examples].sort() : [],
      callers: [...new Set(callsites.map((c) => `${c.file}:${c.line}:${c.col}`))].sort(),
      callersCount: new Set(callsites.map((c) => `${c.file}:${c.line}:${c.col}`)).size,
    };
  });

  const usedButNotExposed = [...usedCanonical.keys()]
    .filter((u) => !exposedSet.has(u))
    .sort()
    .map((u) => ({
      route: u,
      examples: [...(usedCanonical.get(u)?.examples ?? [])].sort(),
      callers: [
        ...new Set(
          (usedCanonical.get(u)?.callsites ?? []).map((c) => `${c.file}:${c.line}:${c.col}`)
        ),
      ].sort(),
    }));

  const exposedNotUsed = exposedWithUsage.filter((e) => !e.used);
  const exposedNotUsedExpectedExternal = exposedNotUsed.filter((e) => e.expectedExternal);
  const exposedNotUsedSuspicious = exposedNotUsed.filter((e) => !e.expectedExternal);

  // Output files
  const outDir = path.join(repoRoot, 'Documentation', 'api-audit');
  await fs.mkdir(outDir, { recursive: true });

  const jsonOut = {
    generatedAt: new Date().toISOString(),
    exposed: exposedWithUsage,
    usedButNotExposed,
    summary: {
      exposedCount: exposed.length,
      usedCount: usedCanonical.size,
      exposedNotUsedCount: exposedNotUsed.length,
      exposedNotUsedExpectedExternalCount: exposedNotUsedExpectedExternal.length,
      exposedNotUsedSuspiciousCount: exposedNotUsedSuspicious.length,
      usedButNotExposedCount: usedButNotExposed.length,
    },
  };

  await fs.writeFile(
    path.join(outDir, 'internal-endpoints.json'),
    JSON.stringify(jsonOut, null, 2) + '\n',
    'utf8'
  );

  const csvLines = [];
  csvLines.push(
    toCsvRow([
      'route',
      'methods',
      'auth',
      'trigger_tags',
      'expected_external',
      'kind',
      'handler_file',
      'used',
      'callers_count',
    ])
  );
  for (const e of exposedWithUsage) {
    csvLines.push(
      toCsvRow([
        e.route,
        e.methods.join('|'),
        e.auth,
        e.triggerTags.join('|'),
        e.expectedExternal ? 'yes' : 'no',
        e.kind,
        e.file,
        e.used ? 'yes' : 'no',
        e.callersCount,
      ])
    );
  }
  await fs.writeFile(
    path.join(outDir, 'internal-endpoints.csv'),
    csvLines.join('\n') + '\n',
    'utf8'
  );

  const md = [];
  md.push('# Internal API Inventory');
  md.push('');
  md.push(`Generated: ${new Date().toISOString()}`);
  md.push('');
  md.push('## Summary');
  md.push('');
  md.push(`- Exposed endpoints (api/*): ${exposed.length}`);
  md.push(`- Used endpoint paths found in src/*: ${usedCanonical.size}`);
  md.push(`- Exposed but not referenced in src/*: ${exposedNotUsed.length}`);
  md.push(`  - expected external triggers: ${exposedNotUsedExpectedExternal.length}`);
  md.push(`  - suspicious (likely dead/redundant): ${exposedNotUsedSuspicious.length}`);
  md.push(`- Referenced in src/* but not found under api/*: ${usedButNotExposed.length}`);
  md.push('');

  md.push('## Exposed Endpoints');
  md.push('');
  md.push('| Route | Methods | Auth | Triggers | Used? | Callers | Handler |');
  md.push('|---|---|---|---|---|---:|---|');
  for (const e of exposedWithUsage) {
    md.push(
      `| \`${e.route}\` | \`${e.methods.join(', ')}\` | \`${e.auth}\` | \`${e.triggerTags.join(', ')}\` | ${e.used ? 'yes' : 'no'} | ${e.callersCount} | \`${e.file}\` |`
    );
  }
  md.push('');

  md.push('## Exposed But Not Referenced In src/*');
  md.push('');
  if (exposedNotUsed.length === 0) {
    md.push('- (none)');
  } else {
    md.push('### Expected External Triggers');
    md.push('');
    if (exposedNotUsedExpectedExternal.length === 0) {
      md.push('- (none)');
    } else {
      for (const e of exposedNotUsedExpectedExternal) {
        md.push(`- \`${e.route}\` (triggers=\`${e.triggerTags.join(', ')}\`) -> \`${e.file}\``);
      }
    }
    md.push('');

    md.push('### Suspicious (Likely Dead/Redundant)');
    md.push('');
    if (exposedNotUsedSuspicious.length === 0) {
      md.push('- (none)');
    } else {
      for (const e of exposedNotUsedSuspicious) {
        md.push(
          `- \`${e.route}\` (triggers=\`${e.triggerTags.join(', ')}\`, methods=\`${e.methods.join(', ')}\`, auth=\`${e.auth}\`) -> \`${e.file}\``
        );
      }
    }
  }
  md.push('');

  md.push('## Referenced In src/* But Missing Under api/*');
  md.push('');
  if (usedButNotExposed.length === 0) {
    md.push('- (none)');
  } else {
    for (const u of usedButNotExposed) {
      md.push(`- \`${u.route}\``);
      for (const ex of u.examples.slice(0, 5)) {
        md.push(`  - example: \`${ex}\``);
      }
      for (const c of u.callers.slice(0, 10)) {
        md.push(`  - caller: \`${c}\``);
      }
    }
  }
  md.push('');

  md.push('## Notes / Caveats');
  md.push('');
  md.push(
    '- “Not referenced in src/*” does not necessarily mean unused. Some endpoints are hit by external redirects/webhooks/cron (e.g. OAuth callbacks, Inngest, etc.).'
  );
  md.push(
    '- Dynamic paths built via variables or complex template expressions may not be captured; those will need a manual pass if you heavily rely on dynamic URL construction.'
  );
  md.push('');

  await fs.writeFile(path.join(outDir, 'internal-endpoints.md'), md.join('\n') + '\n', 'utf8');

  console.log(JSON.stringify(jsonOut.summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
