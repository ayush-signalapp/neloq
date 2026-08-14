#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Generates a DB object rationale doc based on:
 * - supabase/migrations/*.sql (source of truth for intended schema)
 * - docs/db-audit/live/index-stats-YYYY-MM-DD.txt (live index usage snapshot)
 *
 * Limitations:
 * - Without Docker/psql, we can't introspect live policy/function definitions.
 *   This script therefore relies on migrations for RLS policies + SQL functions.
 */

import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';

const repoRoot = process.cwd();
const migrationsDir = path.join(repoRoot, 'supabase', 'migrations');
const liveIndexStatsPath = path.join(
  repoRoot,
  'docs',
  'db-audit',
  'live',
  'index-stats-2026-02-13.txt'
);
const liveTableStatsPath = path.join(
  repoRoot,
  'docs',
  'db-audit',
  'live',
  'table-stats-2026-02-13.txt'
);
const outPath = path.join(repoRoot, 'docs', 'db-audit', 'db-objects-rationale-2026-02-13.md');

function exists(p) {
  try {
    fs.accessSync(p, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function listMigrationFiles() {
  const entries = fs.readdirSync(migrationsDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && /^\d+.*\.sql$/i.test(e.name))
    .map((e) => e.name)
    .sort();
}

function safeRg(cmd) {
  try {
    return childProcess.execSync(cmd, {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
    });
  } catch (e) {
    // ripgrep exits 1 for "no matches"
    if (typeof e?.status === 'number' && e.status === 1) return '';
    throw e;
  }
}

function firstNonEmptyLineNo(s, offset) {
  const prefix = s.slice(0, offset);
  return prefix.split('\n').length;
}

function splitSqlStatements(sql) {
  const stmts = [];
  let buf = '';

  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let dollarTag = null; // like $$ or $func$

  function maybeStartDollarTag(i) {
    // start: $tag$ where tag is [A-Za-z0-9_]*
    if (sql[i] !== '$') return null;
    let j = i + 1;
    while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j++;
    if (sql[j] !== '$') return null;
    return sql.slice(i, j + 1); // includes both $
  }

  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = i + 1 < sql.length ? sql[i + 1] : '';

    // line comment end
    if (inLineComment) {
      buf += ch;
      if (ch === '\n') inLineComment = false;
      i++;
      continue;
    }

    // block comment end
    if (inBlockComment) {
      buf += ch;
      if (ch === '*' && next === '/') {
        buf += next;
        i += 2;
        inBlockComment = false;
        continue;
      }
      i++;
      continue;
    }

    // dollar-quote end
    if (dollarTag) {
      buf += ch;
      if (ch === '$') {
        const tag = maybeStartDollarTag(i);
        if (tag && tag === dollarTag) {
          // append rest of tag (we already appended first $)
          buf += sql.slice(i + 1, i + tag.length);
          i += tag.length;
          dollarTag = null;
          continue;
        }
      }
      i++;
      continue;
    }

    // single quote
    if (inSingle) {
      buf += ch;
      if (ch === "'" && next === "'") {
        // escaped single quote
        buf += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }

    // double quote
    if (inDouble) {
      buf += ch;
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }

    // comment start
    if (ch === '-' && next === '-') {
      buf += ch + next;
      i += 2;
      inLineComment = true;
      continue;
    }
    if (ch === '/' && next === '*') {
      buf += ch + next;
      i += 2;
      inBlockComment = true;
      continue;
    }

    // quote start
    if (ch === "'") {
      buf += ch;
      inSingle = true;
      i++;
      continue;
    }
    if (ch === '"') {
      buf += ch;
      inDouble = true;
      i++;
      continue;
    }

    // dollar quote start
    if (ch === '$') {
      const tag = maybeStartDollarTag(i);
      if (tag) {
        buf += tag;
        i += tag.length;
        dollarTag = tag;
        continue;
      }
    }

    // statement boundary
    if (ch === ';') {
      buf += ch;
      const stmt = buf.trim();
      if (stmt) stmts.push(stmt);
      buf = '';
      i++;
      continue;
    }

    buf += ch;
    i++;
  }

  const tail = buf.trim();
  if (tail) stmts.push(tail);
  return stmts;
}

function normalizeIdent(s) {
  return s
    .trim()
    .replace(/(^"+|"+$)/g, '')
    .replace(/^public\./i, '')
    .toLowerCase();
}

function parseColumnList(colsRaw) {
  return colsRaw
    .split(',')
    .map((c) => normalizeIdent(c.replace(/\s+(asc|desc|nulls\s+first|nulls\s+last)\b/gi, '')))
    .filter(Boolean);
}

function stripLeadingComments(stmt) {
  // Many migrations place `-- ...` comments between statements. Since we split only on
  // semicolons, those comments can get prepended to the next statement.
  let i = 0;
  const s = stmt;
  while (i < s.length) {
    // whitespace
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;

    // line comment
    if (s[i] === '-' && s[i + 1] === '-') {
      const nl = s.indexOf('\n', i + 2);
      if (nl === -1) {
        i = s.length;
        break;
      }
      i = nl + 1;
      continue;
    }

    // block comment
    if (s[i] === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }

    break;
  }

  const clean = s.slice(i).trim();
  const removedPrefix = s.slice(0, i);
  const lineOffset = (removedPrefix.match(/\n/g) ?? []).length;
  return { clean, lineOffset };
}

function parseIndexStats(txt) {
  const lines = txt.split('\n');
  const rows = [];
  for (const line of lines) {
    if (!line.includes('|')) continue;
    if (line.includes('Name') && line.includes('Index scans')) continue;
    if (/^-{3,}\|/.test(line.trim())) continue;
    const parts = line.split('|').map((p) => p.trim());
    if (parts.length < 6) continue;
    const [name, size, percentUsed, indexScans, seqScans, unused] = parts;
    if (!name || name === 'Name') continue;
    rows.push({
      name,
      size,
      percentUsed,
      indexScans: Number(indexScans),
      seqScans: Number(seqScans),
      unused: unused === 'true',
    });
  }
  const byName = new Map(rows.map((r) => [normalizeIdent(r.name), r]));
  return { rows, byName };
}

function parseTableStats(txt) {
  const lines = txt.split('\n');
  const tables = [];
  for (const line of lines) {
    if (!line.includes('|')) continue;
    if (line.includes('Name') && line.includes('Table size')) continue;
    if (/^-{3,}\|/.test(line.trim())) continue;
    const parts = line.split('|').map((p) => p.trim());
    if (parts.length < 2) continue;
    const name = parts[0];
    if (!name || name === 'Name') continue;
    if (!/^public\./i.test(name)) continue;
    tables.push(normalizeIdent(name));
  }
  // Prefer longest match first when inferring table from index names.
  tables.sort((a, b) => b.length - a.length || a.localeCompare(b));
  return tables;
}

function classifyIndexName(idxName) {
  const n = idxName.toLowerCase();
  if (n.endsWith('_pkey')) return 'primary_key';
  if (n.endsWith('_key') || n.includes('_unique')) return 'unique_or_constraint';
  if (n.startsWith('idx_')) return 'secondary';
  return 'other';
}

function inferredIndexRationale({ table, columns, unique, where }) {
  const cols = columns.map((c) => c.toLowerCase());
  const parts = [];
  if (unique) parts.push('supports idempotency / upsert conflict target via uniqueness');
  if (cols.includes('workspace_id')) parts.push('scopes reads/writes by workspace');
  if (cols.includes('team_id')) parts.push('scopes by team membership');
  if (cols.includes('user_id')) parts.push('scopes by user');
  if (cols.includes('created_at')) parts.push('speeds time-ordered lists / pagination');
  if (cols.includes('occurred_at')) parts.push('speeds activity timelines');
  if (cols.includes('status')) parts.push('speeds status-based filtering');
  if (cols.includes('cohort_id')) parts.push('speeds cohort-specific queries');
  if (where) parts.push('partial index (predicate indicates targeted subset)');
  if (!parts.length) parts.push(`general query acceleration on ${table}`);
  return parts.join('; ');
}

function inferredPolicyRationale(stmt) {
  const s = stmt.toLowerCase();
  const parts = [];

  if (s.includes('to service_role') || s.includes("auth.role() = 'service_role'")) {
    parts.push('restricts access to server-side service role (background jobs / trusted backend)');
  }
  if (s.includes('auth.uid()')) parts.push('ties access to the authenticated user (auth.uid())');
  if (s.includes('workspace_users') && s.includes('workspace_id')) {
    parts.push('enforces workspace membership via workspace_users join');
  }
  if (/\bfor\s+select\b/.test(s)) parts.push('read policy (SELECT)');
  if (/\bfor\s+insert\b/.test(s)) parts.push('write policy (INSERT)');
  if (/\bfor\s+update\b/.test(s)) parts.push('write policy (UPDATE)');
  if (/\bfor\s+delete\b/.test(s)) parts.push('write policy (DELETE)');
  if (/\bfor\s+all\b/.test(s)) parts.push('applies to all commands (ALL)');

  if (s.includes('using (true)') && s.includes('with check (true)')) {
    parts.push('unconditional allow for its role target (USING true / WITH CHECK true)');
  }

  if (!parts.length)
    parts.push('access gating defined by USING/WITH CHECK expressions (review statement)');
  return parts.join('; ');
}

function extractColumnsFromIndexDef(indexStmt) {
  // best-effort parse: (...) after ON <table> [USING ...]
  // handles multi-line and expressions; we keep raw tokens split by commas at top-level parens
  const s = indexStmt.replace(/\s+/g, ' ').trim();
  const onMatch = s.match(/\bon\s+([a-zA-Z0-9_".]+)\s*(using\s+[a-zA-Z0-9_]+)?\s*\(/i);
  if (!onMatch) return { table: null, columns: [], where: null };

  const table = onMatch[1];
  const openIdx = s.toLowerCase().indexOf('(', onMatch.index);
  if (openIdx < 0) return { table, columns: [], where: null };

  let i = openIdx + 1;
  let depth = 1;
  let inSingle = false;
  let inDouble = false;
  let buf = '';
  const cols = [];
  while (i < s.length) {
    const ch = s[i];
    const next = i + 1 < s.length ? s[i + 1] : '';
    if (inSingle) {
      buf += ch;
      if (ch === "'" && next === "'") {
        buf += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }
    if (inDouble) {
      buf += ch;
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }
    if (ch === "'") {
      buf += ch;
      inSingle = true;
      i++;
      continue;
    }
    if (ch === '"') {
      buf += ch;
      inDouble = true;
      i++;
      continue;
    }
    if (ch === '(') {
      depth++;
      buf += ch;
      i++;
      continue;
    }
    if (ch === ')') {
      depth--;
      if (depth === 0) {
        const last = buf.trim();
        if (last) cols.push(last);
        i++;
        break;
      }
      buf += ch;
      i++;
      continue;
    }
    if (ch === ',' && depth === 1) {
      const col = buf.trim();
      if (col) cols.push(col);
      buf = '';
      i++;
      continue;
    }
    buf += ch;
    i++;
  }

  const whereMatch = s.match(/\bwhere\b\s+(.+)$/i);
  const where = whereMatch ? whereMatch[1].trim().replace(/;$/, '') : null;

  // normalize columns into simple identifiers when possible
  const simplified = cols.map((c) =>
    c.replace(/\s+(asc|desc|nulls\s+first|nulls\s+last)\b/gi, '').trim()
  );
  return { table, columns: simplified, where };
}

function main() {
  if (!exists(migrationsDir)) {
    console.error(`Missing migrations dir: ${migrationsDir}`);
    process.exit(1);
  }

  const migrationFiles = listMigrationFiles();

  const policies = new Map(); // key: table|policy
  const rlsToggles = []; // {table, action, file, line, stmt}
  const functions = new Map(); // key: normalized fn name -> {name, file, line, stmt}
  const indexesFromMigrations = new Map(); // key: normalized index name -> {name, table, columns, unique, where, file, line, stmt}
  const constraints = new Map(); // key: normalized constraint name -> {table, kind, file, line, stmt}

  for (const file of migrationFiles) {
    const full = path.join(migrationsDir, file);
    const sql = fs.readFileSync(full, 'utf8');
    const stmts = splitSqlStatements(sql);

    // To compute "line", we locate stmt start via indexOf on original sql.
    let searchFrom = 0;
    for (const stmt of stmts) {
      const { clean: stmtClean, lineOffset } = stripLeadingComments(stmt);
      if (!stmtClean) continue;

      const idx = sql.indexOf(stmt, searchFrom);
      const baseLine = idx >= 0 ? firstNonEmptyLineNo(sql, idx) : null;
      const line = baseLine == null ? null : baseLine + lineOffset;
      if (idx >= 0) searchFrom = idx + stmt.length;

      const head = stmtClean.slice(0, 200).toLowerCase();

      // RLS toggles
      if (head.startsWith('alter table') && /\brow level security\b/i.test(stmtClean)) {
        const m = stmtClean.match(/^alter\s+table\s+([a-zA-Z0-9_".]+)\s+/i);
        const table = m ? m[1] : 'unknown';
        const action = /\benable\s+row\s+level\s+security\b/i.test(stmtClean)
          ? 'enable_rls'
          : /\bdisable\s+row\s+level\s+security\b/i.test(stmtClean)
            ? 'disable_rls'
            : /\bforce\s+row\s+level\s+security\b/i.test(stmtClean)
              ? 'force_rls'
              : 'rls_change';
        rlsToggles.push({ table, action, file, line, stmt: stmtClean });
        continue;
      }

      // Policies
      if (/^create\s+policy\b/i.test(stmtClean)) {
        // Policy names are often quoted and may contain spaces/punctuation.
        const m = stmtClean.match(
          /^create\s+policy\s+((?:"[^"]+")|(?:[A-Za-z0-9_]+))\s+on\s+([a-zA-Z0-9_".]+)\b/i
        );
        if (m) {
          const policyName = normalizeIdent(m[1]);
          const tableName = normalizeIdent(m[2]);
          const key = `${tableName}|${policyName}`;
          policies.set(key, {
            table: tableName,
            policy: policyName,
            file,
            line,
            stmt: stmtClean,
            action: 'create',
          });
        }
        continue;
      }
      if (/^drop\s+policy\b/i.test(stmtClean)) {
        const m = stmtClean.match(
          /^drop\s+policy\s+(if\s+exists\s+)?((?:"[^"]+")|(?:[A-Za-z0-9_]+))\s+on\s+([a-zA-Z0-9_".]+)\b/i
        );
        if (m) {
          const policyName = normalizeIdent(m[2]);
          const tableName = normalizeIdent(m[3]);
          const key = `${tableName}|${policyName}`;
          policies.set(key, {
            table: tableName,
            policy: policyName,
            file,
            line,
            stmt: stmtClean,
            action: 'drop',
          });
        }
        continue;
      }

      // CREATE TABLE constraints (best-effort) so we can reason about implicit PK/unique indexes.
      if (/^create\s+table\b/i.test(stmtClean)) {
        const tm = stmtClean.match(
          /^create\s+table\s+(if\s+not\s+exists\s+)?([a-zA-Z0-9_".]+)\s*\(/i
        );
        const tableName = tm ? normalizeIdent(tm[2]) : null;
        if (tableName) {
          // Explicitly named constraints: CONSTRAINT name UNIQUE (...), CONSTRAINT name PRIMARY KEY (...)
          for (const m of stmtClean.matchAll(
            /\bconstraint\s+("?[\w-]+"?)\s+unique\s*\(([^)]+)\)/gi
          )) {
            const constraintName = normalizeIdent(m[1]);
            if (!constraints.has(constraintName)) {
              constraints.set(constraintName, {
                table: tableName,
                constraint: constraintName,
                kind: 'unique',
                columns: parseColumnList(m[2]),
                file,
                line,
                stmt: stmtClean,
              });
            }
          }
          for (const m of stmtClean.matchAll(
            /\bconstraint\s+("?[\w-]+"?)\s+primary\s+key\s*\(([^)]+)\)/gi
          )) {
            const constraintName = normalizeIdent(m[1]);
            if (!constraints.has(constraintName)) {
              constraints.set(constraintName, {
                table: tableName,
                constraint: constraintName,
                kind: 'primary_key',
                columns: parseColumnList(m[2]),
                file,
                line,
                stmt: stmtClean,
              });
            }
          }

          // Unnamed (auto-named) constraints: UNIQUE (...) / PRIMARY KEY (...)
          // Postgres typically auto-names these as:
          // - <table>_pkey
          // - <table>_<col1>_<col2>_key
          const pkMatch = stmtClean.match(/\bprimary\s+key\s*\(([^)]+)\)/i);
          if (pkMatch) {
            const pkName = `${tableName}_pkey`;
            if (!constraints.has(pkName)) {
              constraints.set(pkName, {
                table: tableName,
                constraint: pkName,
                kind: 'primary_key',
                columns: parseColumnList(pkMatch[1]),
                file,
                line,
                stmt: stmtClean,
              });
            }
          }

          for (const m of stmtClean.matchAll(/\bunique\s*\(([^)]+)\)/gi)) {
            const cols = parseColumnList(m[1]);
            if (!cols.length) continue;
            const autoName = `${tableName}_${cols.join('_')}_key`;
            if (!constraints.has(autoName)) {
              constraints.set(autoName, {
                table: tableName,
                constraint: autoName,
                kind: 'unique',
                columns: cols,
                file,
                line,
                stmt: stmtClean,
              });
            }
          }
        }
        // keep parsing the statement further (it can also include other statements? no), but no continue
      }

      // Indexes
      if (/^create\s+(unique\s+)?index\b/i.test(stmtClean)) {
        const m = stmtClean.match(
          /^create\s+(unique\s+)?index\s+(concurrently\s+)?(if\s+not\s+exists\s+)?("?[\w-]+"?)\s+on\s+/i
        );
        if (m) {
          const unique = Boolean(m[1]);
          const indexName = normalizeIdent(m[4]);
          const { table, columns, where } = extractColumnsFromIndexDef(stmtClean);
          indexesFromMigrations.set(indexName, {
            name: indexName,
            table: table ? normalizeIdent(table) : null,
            columns,
            unique,
            where,
            file,
            line,
            stmt: stmtClean,
            action: 'create',
          });
        }
        continue;
      }
      if (/^drop\s+index\b/i.test(stmtClean)) {
        // We track drops but keep them as "action" on the same key when possible.
        const names = [...stmtClean.matchAll(/public\.([a-zA-Z0-9_]+)/gi)].map((x) =>
          normalizeIdent(x[1])
        );
        for (const n of names) {
          const prev = indexesFromMigrations.get(n);
          indexesFromMigrations.set(n, {
            ...(prev ?? { name: n }),
            file,
            line,
            stmt: stmtClean,
            action: 'drop',
          });
        }
        continue;
      }

      // Constraints (unique/primary key) that create implicit indexes
      if (/^alter\s+table\b/i.test(stmtClean) && /\badd\s+constraint\b/i.test(stmtClean)) {
        const m = stmtClean.match(
          /^alter\s+table\s+([a-zA-Z0-9_".]+)\s+add\s+constraint\s+("?[\w-]+"?)\s+(.+)$/i
        );
        if (m) {
          const table = normalizeIdent(m[1]);
          const constraintName = normalizeIdent(m[2]);
          const def = m[3].trim();
          const kind = /\bprimary\s+key\b/i.test(def)
            ? 'primary_key'
            : /\bunique\b/i.test(def)
              ? 'unique'
              : 'other';
          let columns = [];
          const colsMatch = def.match(/\b(unique|primary\s+key)\s*\(([^)]+)\)/i);
          if (colsMatch) {
            columns = parseColumnList(colsMatch[2]);
          }
          constraints.set(constraintName, {
            table,
            constraint: constraintName,
            kind,
            columns,
            file,
            line,
            stmt: stmtClean,
          });
        }
        continue;
      }

      // Functions (RPC-capable)
      if (/^create\s+(or\s+replace\s+)?function\b/i.test(stmtClean)) {
        const m = stmtClean.match(/^create\s+(or\s+replace\s+)?function\s+([a-zA-Z0-9_".]+)\s*\(/i);
        if (m) {
          const fn = normalizeIdent(m[2]);
          functions.set(fn, { name: fn, file, line, stmt: stmtClean, action: 'create' });
        }
        continue;
      }
      if (/^drop\s+function\b/i.test(stmtClean)) {
        const m = stmtClean.match(/^drop\s+function\s+(if\s+exists\s+)?([a-zA-Z0-9_".]+)\s*\(/i);
        if (m) {
          const fn = normalizeIdent(m[2]);
          functions.set(fn, { name: fn, file, line, stmt: stmtClean, action: 'drop' });
        }
        continue;
      }
    }
  }

  const liveIndexStats = exists(liveIndexStatsPath)
    ? parseIndexStats(fs.readFileSync(liveIndexStatsPath, 'utf8'))
    : { rows: [], byName: new Map() };
  const liveTables = exists(liveTableStatsPath)
    ? parseTableStats(fs.readFileSync(liveTableStatsPath, 'utf8'))
    : [];

  // Code usage inventory
  const rpcHits = safeRg('rg -n "\\\\.rpc\\\\(\\\\s*[\'\\"]" src api');
  const onConflictHits = safeRg('rg -n "onConflict\\\\s*:" src api');
  const upsertHits = safeRg('rg -n "\\\\.upsert\\\\(" src api');
  const sqlOnConflictHits = safeRg('rg -n "ON\\\\s+CONFLICT" -S supabase/migrations api src');

  const rpcUsed = new Map(); // name -> [file:line]
  for (const line of rpcHits.split('\n')) {
    if (!line.trim()) continue;
    const m = line.match(/\.rpc\(\s*['"]([^'"]+)['"]/);
    if (!m) continue;
    const name = normalizeIdent(m[1]);
    const loc = line.split(':').slice(0, 2).join(':');
    const arr = rpcUsed.get(name) ?? [];
    arr.push(loc);
    rpcUsed.set(name, arr);
  }

  const onConflictUsed = []; // {loc, value}
  for (const line of onConflictHits.split('\n')) {
    if (!line.trim()) continue;
    const m = line.match(/onConflict\s*:\s*['"]([^'"]+)['"]/);
    if (!m) continue;
    const loc = line.split(':').slice(0, 2).join(':');
    onConflictUsed.push({ loc, value: m[1] });
  }

  function mdCodeBlock(sql, lang = 'sql') {
    return `\n\`\`\`${lang}\n${sql.trim()}\n\`\`\`\n`;
  }

  // Build index inventory from live stats as "what exists now"
  const indexesByTable = new Map(); // table -> [{...}]
  for (const row of liveIndexStats.rows) {
    const idxName = normalizeIdent(row.name);
    const kind = classifyIndexName(idxName);
    let table = null;
    let unique = false;
    let cols = [];
    let where = null;

    const mig = indexesFromMigrations.get(idxName);
    if (mig?.table) table = mig.table;
    if (mig?.unique) unique = true;
    if (mig?.columns?.length) cols = mig.columns;
    if (mig?.where) where = mig.where;

    // best-effort inference for implicit indexes
    if (!table && idxName.endsWith('_pkey')) table = idxName.replace(/_pkey$/, '');
    if (!table && constraints.has(idxName)) table = constraints.get(idxName).table;
    if (!table && liveTables.length) {
      const match = liveTables.find((t) => idxName.startsWith(`${t}_`) || idxName === `${t}_pkey`);
      if (match) table = match;
    }
    if (!table && liveTables.length && idxName.startsWith('idx_')) {
      const match = liveTables.find((t) => idxName.startsWith(`idx_${t}_`));
      if (match) table = match;
    }

    const item = {
      index: idxName,
      schemaQualified: row.name.trim(),
      table,
      kind,
      unique,
      columns: cols,
      where,
      stats: row,
      fromMigration: mig
        ? { file: mig.file, line: mig.line, action: mig.action, stmt: mig.stmt }
        : null,
      fromConstraint: constraints.get(idxName) ?? null,
    };

    const key = table ?? '(unknown)';
    const arr = indexesByTable.get(key) ?? [];
    arr.push(item);
    indexesByTable.set(key, arr);
  }

  // Sort indexes within each table by scans desc then name
  for (const [t, arr] of indexesByTable.entries()) {
    arr.sort(
      (a, b) =>
        (b.stats.indexScans ?? 0) - (a.stats.indexScans ?? 0) || a.index.localeCompare(b.index)
    );
    indexesByTable.set(t, arr);
  }

  // Policies grouped by table (best-effort "final" state based on last action in migrations)
  // Since we store only the *last* action per (table, policy), `drop` means the policy
  // should no longer exist on a DB that has applied all migrations.
  const policiesByTable = new Map(); // table -> [{...}] (current)
  const droppedPoliciesByTable = new Map(); // table -> [{...}] (historical)
  for (const p of policies.values()) {
    const target = p.action === 'drop' ? droppedPoliciesByTable : policiesByTable;
    const arr = target.get(p.table) ?? [];
    arr.push(p);
    target.set(p.table, arr);
  }
  for (const [t, arr] of policiesByTable.entries()) {
    arr.sort((a, b) => a.policy.localeCompare(b.policy));
    policiesByTable.set(t, arr);
  }
  for (const [t, arr] of droppedPoliciesByTable.entries()) {
    arr.sort((a, b) => a.policy.localeCompare(b.policy));
    droppedPoliciesByTable.set(t, arr);
  }

  const rlsByTable = new Map(); // table -> [toggles...]
  for (const t of rlsToggles) {
    const table = normalizeIdent(t.table);
    const arr = rlsByTable.get(table) ?? [];
    arr.push({ ...t, table });
    rlsByTable.set(table, arr);
  }

  const fnCurrent = [...functions.values()]
    .filter((f) => f.action !== 'drop')
    .sort((a, b) => a.name.localeCompare(b.name));
  const fnDropped = [...functions.values()]
    .filter((f) => f.action === 'drop')
    .sort((a, b) => a.name.localeCompare(b.name));

  // Render doc
  const now = new Date().toISOString();
  let md = '';
  md += `# DB Objects Rationale (Migrations + Live Index Usage Snapshot)\n\n`;
  md += `Date: 2026-02-13\n\n`;
  md += `Generated: ${now}\n\n`;
  md += `Scope: Supabase Postgres, schema \`public\`.\n\n`;

  md += `## Sources Used\n`;
  md += `- Intended schema/config: \`supabase/migrations/*.sql\`\n`;
  md += `- Live index usage snapshot: \`${path.relative(repoRoot, liveIndexStatsPath)}\` (from \`supabase inspect db index-stats --linked\`)\n`;
  md += `- Code usage hints:\n`;
  md += `  - \`.rpc('...')\` hits (search): \`rg -n \"\\\\.rpc\\\\(\\\\s*['\\\"]\" src api\`\n`;
  md += `  - \`onConflict:\` hits (search): \`rg -n \"onConflict\\\\s*:\" src api\`\n\n`;

  md += `## Known Limitations In This Environment\n`;
  md += `- \`supabase db pull\` / \`supabase db dump\` require Docker (not available here), so we cannot fetch authoritative live DDL for policies/functions via CLI right now.\n`;
  md += `- This document treats migrations as the source of truth for RLS policies and SQL functions, and uses live stats only for index usage.\n\n`;

  md += `## RLS (Row Level Security)\n`;
  md += `This section lists RLS toggles + policies as defined by migrations.\n\n`;

  const policyTables = [...new Set([...policiesByTable.keys(), ...rlsByTable.keys()])].sort();
  if (!policyTables.length) {
    md += `No RLS-related statements found in migrations.\n\n`;
  } else {
    for (const table of policyTables) {
      md += `### \`${table}\`\n`;
      const toggles = rlsByTable.get(table) ?? [];
      if (toggles.length) {
        md += `RLS toggles (from migrations):\n`;
        for (const t of toggles) {
          md += `- \`${t.action}\` in \`supabase/migrations/${t.file}:${t.line ?? '?'}\`\n`;
        }
      } else {
        md += `RLS toggles: (none found in migrations)\n`;
      }

      const pols = policiesByTable.get(table) ?? [];
      if (!pols.length) {
        md += `Policies: (none found in migrations)\n\n`;
        continue;
      }

      md += `Policies (present as-of latest migrations):\n`;
      for (const p of pols) {
        md += `- \`${p.policy}\` from \`supabase/migrations/${p.file}:${p.line ?? '?'}\`\n`;
      }

      md += `\nPolicy definitions (verbatim from migrations):\n`;
      for (const p of pols) {
        md += `\n#### \`${p.policy}\`\n`;
        md += `Source: \`supabase/migrations/${p.file}:${p.line ?? '?'}\`\n`;
        md += `Rationale (inferred): ${inferredPolicyRationale(p.stmt)}\n`;
        md += mdCodeBlock(p.stmt, 'sql');
      }

      md += `\n`;
    }
  }

  md += `## RPC / SQL Functions (Public Schema)\n`;
  md += `Functions listed below are extracted from migrations. If they are called from the app, they appear in the code search hits.\n\n`;
  if (!fnCurrent.length) {
    md += `No \`CREATE FUNCTION\` statements found in migrations.\n\n`;
  } else {
    for (const fn of fnCurrent) {
      md += `### \`${fn.name}\`\n`;
      md += `- Migration: \`supabase/migrations/${fn.file}:${fn.line ?? '?'}\` (action: \`${fn.action}\`)\n`;
      const uses = rpcUsed.get(fn.name) ?? [];
      if (uses.length) {
        md += `- Code usage (\`.rpc\`):\n`;
        for (const u of uses.slice(0, 25)) md += `  - \`${u}\`\n`;
        if (uses.length > 25) md += `  - (and ${uses.length - 25} more)\n`;
      } else {
        md += `- Code usage (\`.rpc\`): none found via search\n`;
      }
      md += `- Rationale (inferred): ${
        uses.length
          ? 'called from application code via Supabase RPC'
          : 'no current code usage found; could be admin/maintenance or planned future use'
      }\n`;
      md += `\nDefinition (verbatim from migrations):\n`;
      md += mdCodeBlock(fn.stmt, 'sql');
      md += `\n`;
    }
  }

  md += `## Index Inventory (What Exists Now)\n`;
  md += `Derived from live index-stats. For secondary indexes, we link back to the migration that created them when possible.\n\n`;

  const tableKeys = [...indexesByTable.keys()].sort((a, b) => {
    if (a === '(unknown)') return 1;
    if (b === '(unknown)') return -1;
    return a.localeCompare(b);
  });

  for (const table of tableKeys) {
    const indexes = indexesByTable.get(table) ?? [];
    md += `### \`${table}\`\n`;
    for (const idx of indexes) {
      const stats = idx.stats;
      const unused = stats.unused ? 'unused=true' : 'unused=false';
      md += `- \`${idx.schemaQualified}\` (${idx.kind}) scans=${stats.indexScans} size=${stats.size} ${unused}\n`;

      if (idx.fromMigration?.stmt && idx.fromMigration?.action === 'create') {
        const cols = idx.columns?.length ? idx.columns.join(', ') : '(unparsed)';
        const rationale = inferredIndexRationale({
          table,
          columns: idx.columns ?? [],
          unique: idx.unique,
          where: idx.where,
        });
        md += `  - Created in \`supabase/migrations/${idx.fromMigration.file}:${idx.fromMigration.line ?? '?'}\`\n`;
        md += `  - Columns: ${cols}\n`;
        if (idx.where) md += `  - Predicate: \`${idx.where}\`\n`;
        md += `  - Rationale (inferred): ${rationale}\n`;
      } else if (idx.kind === 'primary_key') {
        md += `  - Rationale: primary key index (implicit via PK constraint)\n`;
      } else if (idx.kind === 'unique_or_constraint') {
        const c = idx.fromConstraint;
        if (c) {
          md += `  - Constraint in \`supabase/migrations/${c.file}:${c.line ?? '?'}\` (kind: ${c.kind})\n`;
          if (c.columns?.length) md += `  - Columns: ${c.columns.join(', ')}\n`;
          md += `  - Rationale: uniqueness/constraint enforcement (often enables idempotent upserts)\n`;
        } else {
          md += `  - Rationale: uniqueness/constraint-backed index (implicit), enabling integrity and often upserts\n`;
        }
      } else {
        md += `  - Note: migration origin not found (could be implicit via constraint or older DDL)\n`;
      }
    }
    md += `\n`;
  }

  md += `## Upserts / ON CONFLICT Targets\n`;
  md += `These are observed conflict targets in application code (Supabase \`upsert\` options) and raw SQL occurrences.\n\n`;

  if (!onConflictUsed.length) {
    md += `No \`onConflict:\` usage found in code via search.\n\n`;
  } else {
    md += `### Code: \`onConflict:\`\n`;
    // Best-effort mapping from onConflict targets to unique constraints/indexes defined in migrations.
    const uniqueDefs = [];
    for (const idx of indexesFromMigrations.values()) {
      if (idx.action === 'create' && idx.unique && idx.table && idx.columns?.length) {
        uniqueDefs.push({
          type: 'unique_index',
          name: idx.name,
          table: idx.table,
          columns: idx.columns.map((c) => normalizeIdent(c)),
          file: idx.file,
          line: idx.line,
        });
      }
    }
    for (const c of constraints.values()) {
      if (c.kind === 'unique' && c.table && c.columns?.length) {
        uniqueDefs.push({
          type: 'unique_constraint',
          name: c.constraint,
          table: c.table,
          columns: c.columns,
          file: c.file,
          line: c.line,
        });
      }
    }

    function sameSet(a, b) {
      if (a.length !== b.length) return false;
      const aa = [...a].sort();
      const bb = [...b].sort();
      for (let i = 0; i < aa.length; i++) if (aa[i] !== bb[i]) return false;
      return true;
    }

    for (const hit of onConflictUsed) {
      const cols = hit.value
        .split(',')
        .map((c) => normalizeIdent(c))
        .filter(Boolean);
      md += `- \`${hit.value}\` at \`${hit.loc}\`\n`;
      md += `  - Rationale: makes upserts idempotent by targeting a uniqueness constraint\n`;
      if (cols.length) {
        const candidates = uniqueDefs.filter((u) => sameSet(u.columns, cols));
        if (candidates.length) {
          md += `  - Candidate backing uniqueness (from migrations):\n`;
          for (const c of candidates.slice(0, 10)) {
            md += `    - \`${c.table}.${c.name}\` (${c.type}) from \`supabase/migrations/${c.file}:${c.line ?? '?'}\`\n`;
          }
          if (candidates.length > 10) md += `    - (and ${candidates.length - 10} more)\n`;
        } else {
          md += `  - Candidate backing uniqueness (from migrations): none found by exact column match\n`;
        }

        // Heuristic fallback: match against live index names (since we can't fetch live index *definitions* here).
        const liveNameCandidates = liveIndexStats.rows
          .map((r) => normalizeIdent(r.name))
          .filter((n) => {
            if (!n.endsWith('_key') && !n.includes('_unique')) return false;
            return cols.every((c) => n.includes(c));
          });
        if (liveNameCandidates.length) {
          md += `  - Candidate backing uniqueness (heuristic from live index names):\n`;
          for (const n of liveNameCandidates.slice(0, 10)) md += `    - \`public.${n}\`\n`;
          if (liveNameCandidates.length > 10)
            md += `    - (and ${liveNameCandidates.length - 10} more)\n`;
        }
      }
    }
    md += `\n`;
  }

  if (sqlOnConflictHits.trim()) {
    md += `### Raw SQL: \`ON CONFLICT\` occurrences (migrations + code)\n`;
    md += mdCodeBlock(sqlOnConflictHits.trim().split('\n').slice(0, 200).join('\n'), 'text');
    if (sqlOnConflictHits.trim().split('\n').length > 200) {
      md += `\n(Truncated to first 200 matches)\n\n`;
    }
  } else {
    md += `No raw \`ON CONFLICT\` text found in migrations/code via search.\n\n`;
  }

  md += `## Appendix: How To Verify Live Policies/Functions Later\n`;
  md += `When Docker or \`psql\` is available, validate the live DB matches migrations with catalog queries:\n`;
  md += mdCodeBlock(
    [
      '-- RLS enabled/forced per table',
      'select n.nspname as schema, c.relname as table, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced',
      'from pg_class c',
      'join pg_namespace n on n.oid = c.relnamespace',
      "where n.nspname = 'public' and c.relkind = 'r'",
      'order by 1,2;',
      '',
      '-- Policies',
      'select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check',
      'from pg_policies',
      "where schemaname = 'public'",
      'order by tablename, policyname;',
      '',
      '-- Functions (definitions can be large)',
      'select n.nspname as schema, p.proname as name, pg_get_function_identity_arguments(p.oid) as args,',
      '       p.prosecdef as security_definer, pg_get_function_result(p.oid) as returns',
      'from pg_proc p',
      'join pg_namespace n on n.oid = p.pronamespace',
      "where n.nspname = 'public'",
      'order by 1,2,3;',
    ].join('\n'),
    'sql'
  );

  if (fnDropped.length) {
    md += `\n## Appendix: Dropped Functions (From Migrations)\n`;
    for (const fn of fnDropped) {
      md += `- \`${fn.name}\` dropped in \`supabase/migrations/${fn.file}:${fn.line ?? '?'}\`\n`;
      md += mdCodeBlock(fn.stmt, 'sql');
    }
  }

  const droppedPolicyTables = [...droppedPoliciesByTable.keys()].sort();
  if (droppedPolicyTables.length) {
    md += `\n## Appendix: Dropped Policies (From Migrations)\n`;
    for (const table of droppedPolicyTables) {
      md += `### \`${table}\`\n`;
      for (const p of droppedPoliciesByTable.get(table) ?? []) {
        md += `- \`${p.policy}\` dropped in \`supabase/migrations/${p.file}:${p.line ?? '?'}\`\n`;
        md += mdCodeBlock(p.stmt, 'sql');
      }
      md += `\n`;
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, md, 'utf8');
  console.log(`Wrote: ${path.relative(repoRoot, outPath)}`);
}

main();
