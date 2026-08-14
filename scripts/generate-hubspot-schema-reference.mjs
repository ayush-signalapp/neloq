import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const matrixPath = resolve('docs/hubspot-schema-audit/06-doc-validation-matrix.csv');
const outputPath = resolve('docs/hubspot-schema-audit/final-hubspot-schema-reference.md');
const legacyOutputPath = resolve('docs/hubspot-schema-audit/08-final-canonical-schema.md');

function parseCsvLine(line) {
  const values = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];

    if (ch === '"' && inQuotes && next === '"') {
      current += '"';
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }

    if (ch === ',' && !inQuotes) {
      values.push(current);
      current = '';
      continue;
    }

    current += ch;
  }

  values.push(current);
  return values.map((value) => value.trim());
}

function parseCsv(content) {
  const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]);

  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const row = {};
    headers.forEach((header, index) => {
      row[header] = values[index] ?? '';
    });
    return row;
  });
}

function groupKey(objectType) {
  if (objectType === 'contact') return 'contact';
  if (objectType === 'deal') return 'deal';
  if (objectType.startsWith('activity')) return 'activity';
  return 'other';
}

function buildSection(title, rows) {
  if (rows.length === 0) return `## ${title}\n- None\n`;
  const lines = rows
    .sort((a, b) => a.schema_key.localeCompare(b.schema_key))
    .map((row) => `- \`${row.schema_key}\``);
  return [`## ${title}`, ...lines, ''].join('\n');
}

const matrix = parseCsv(readFileSync(matrixPath, 'utf8'));
const confirmed = matrix.filter((row) => row.documentation_status === 'CONFIRMED');
const replacements = matrix.filter((row) => row.documentation_status !== 'CONFIRMED');

const contactRows = confirmed.filter((row) => groupKey(row.object_type) === 'contact');
const dealRows = confirmed.filter((row) => groupKey(row.object_type) === 'deal');
const activityRows = confirmed.filter((row) => groupKey(row.object_type) === 'activity');
const otherRows = confirmed.filter((row) => groupKey(row.object_type) === 'other');

const output = [
  '# Final HubSpot Schema Reference',
  '',
  `Generated from \`docs/hubspot-schema-audit/06-doc-validation-matrix.csv\` on ${new Date().toISOString()}.`,
  '',
  `Confirmed keys: ${confirmed.length}`,
  `Non-confirmed keys: ${replacements.length}`,
  '',
  buildSection('Contact Fields', contactRows),
  buildSection('Deal Fields', dealRows),
  buildSection('Activity Fields', activityRows),
  buildSection('Other Fields', otherRows),
  '## Replacements / Removed Keys',
  ...(replacements.length === 0
    ? ['- None', '']
    : replacements
        .sort((a, b) => a.schema_key.localeCompare(b.schema_key))
        .map((row) => `- \`${row.schema_key}\` (${row.object_type}): ${row.action_required}`)),
  '',
  '## Source of Truth',
  '- Inventory: `docs/hubspot-schema-audit/01-field-inventory.csv`',
  '- Usage map: `docs/hubspot-schema-audit/01-usage-map.md`',
  '- Lineage report: `docs/hubspot-schema-audit/02-lineage-report.md`',
  '- Validation matrix: `docs/hubspot-schema-audit/06-doc-validation-matrix.csv`',
  '',
];

writeFileSync(outputPath, output.join('\n'));
writeFileSync(legacyOutputPath, output.join('\n'));

console.log(`Generated:\n- ${outputPath}\n- ${legacyOutputPath}`);
