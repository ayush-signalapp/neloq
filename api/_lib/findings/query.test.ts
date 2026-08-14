import { describe, expect, it } from 'vitest';
import { parseFilterList } from './query.js';

describe('parseFilterList', () => {
  it('returns empty array for empty input', () => {
    expect(parseFilterList(undefined)).toEqual([]);
    expect(parseFilterList('')).toEqual([]);
    expect(parseFilterList('   ')).toEqual([]);
  });

  it('parses CSV values and decodes URL-encoded entries', () => {
    expect(parseFilterList('team-a,team%20b,team-c')).toEqual(['team-a', 'team b', 'team-c']);
  });

  it('filters out all-selector values from CSV input', () => {
    expect(parseFilterList('all,all teams,all pipelines,all segments,team-a')).toEqual(['team-a']);
  });

  it('parses JSON arrays of strings', () => {
    expect(parseFilterList('["team-a","team-b","all"]')).toEqual(['team-a', 'team-b']);
  });

  it('extracts IDs from JSON arrays of objects', () => {
    expect(
      parseFilterList(
        JSON.stringify([
          { id: 'team-a' },
          { value: 'pipeline-1' },
          { crm_id: 'crm-3' },
          { pipeline_id: 'pipe-4' },
          { team_id: 'team-5' },
          { label: 'all teams' },
        ])
      )
    ).toEqual(['team-a', 'pipeline-1', 'crm-3', 'pipe-4', 'team-5']);
  });

  it('falls back to CSV parsing when JSON parsing fails', () => {
    expect(parseFilterList('[team-a,team-b')).toEqual(['[team-a', 'team-b']);
  });

  it('filters out "all outcomes" from outcome filter values', () => {
    expect(parseFilterList('all outcomes,won')).toEqual(['won']);
    expect(parseFilterList('All Outcomes')).toEqual([]);
  });
});

// =============================================================================
// Outcome filtering logic (replicated from queryFindings post-transform step)
// =============================================================================

const VALID_OUTCOMES = new Set([
  'still_flagged',
  'no_activity',
  'engaged',
  'progressed',
  'won',
  'reopened',
  'dismissed',
]);

interface MockFinding {
  id: string;
  outcome: string;
  teamId: string | null;
}

function applyOutcomeFilter(findings: MockFinding[], outcomeFilters: string[]): MockFinding[] {
  const validOutcomes = outcomeFilters.filter((o) => VALID_OUTCOMES.has(o));
  if (validOutcomes.length === 0) return findings;
  return findings.filter((f) => validOutcomes.includes(f.outcome));
}

const SAMPLE_FINDINGS: MockFinding[] = [
  { id: '1', outcome: 'still_flagged', teamId: 'team-a' },
  { id: '2', outcome: 'won', teamId: 'team-a' },
  { id: '3', outcome: 'progressed', teamId: 'team-b' },
  { id: '4', outcome: 'engaged', teamId: null },
  { id: '5', outcome: 'no_activity', teamId: 'team-a' },
  { id: '6', outcome: 'dismissed', teamId: 'team-b' },
  { id: '7', outcome: 'reopened', teamId: null },
];

describe('outcome filtering', () => {
  it('returns all findings when outcomeFilters is empty', () => {
    const result = applyOutcomeFilter(SAMPLE_FINDINGS, []);
    expect(result).toEqual(SAMPLE_FINDINGS);
  });

  it('filters to single outcome', () => {
    const result = applyOutcomeFilter(SAMPLE_FINDINGS, ['won']);
    expect(result.map((f) => f.id)).toEqual(['2']);
  });

  it('filters to multiple outcomes', () => {
    const result = applyOutcomeFilter(SAMPLE_FINDINGS, ['won', 'progressed']);
    expect(result.map((f) => f.id)).toEqual(['2', '3']);
  });

  it('returns empty when no findings match', () => {
    const noWon = SAMPLE_FINDINGS.filter((f) => f.outcome !== 'won');
    expect(applyOutcomeFilter(noWon, ['won'])).toEqual([]);
  });

  it('silently drops invalid outcome values', () => {
    const result = applyOutcomeFilter(SAMPLE_FINDINGS, ['won', 'invalid_value', 'fake']);
    expect(result.map((f) => f.id)).toEqual(['2']);
  });

  it('returns all findings when all values are invalid', () => {
    const result = applyOutcomeFilter(SAMPLE_FINDINGS, ['invalid', 'garbage']);
    expect(result).toEqual(SAMPLE_FINDINGS);
  });

  it('composes with team filtering (AND logic)', () => {
    // First apply team filter, then outcome filter — simulating the query.ts pipeline
    const teamFiltered = SAMPLE_FINDINGS.filter((f) => f.teamId === 'team-a');
    const result = applyOutcomeFilter(teamFiltered, ['won', 'still_flagged']);
    expect(result.map((f) => f.id)).toEqual(['1', '2']);
  });
});
