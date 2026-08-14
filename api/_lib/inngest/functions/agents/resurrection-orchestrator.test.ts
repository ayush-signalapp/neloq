// @vitest-environment node

/**
 * Resurrection Orchestrator — Tests
 *
 * Tests both:
 * 1. Pure helper logic (imported from source, not replicated)
 * 2. Step orchestration flow via InngestTestEngine
 *
 * The orchestrator has 3 main paths:
 * - Early exit: no entities found → create empty snapshot + empty run
 * - Early exit: fast filters eliminate all entities → create snapshot + no-findings run
 * - Full path: entities pass filters → create agent run → emit chunks
 *
 * Mocks: Supabase client, Sentry (transitive import from inngest.ts)
 */

import { describe, expect, it, vi } from 'vitest';

// Mock transitive dependencies to prevent import-time errors
// NOTE: Do NOT mock inngest.js — InngestTestEngine needs the real function object
vi.mock('../../../supabase/client.js', () => ({
  createWorkspaceScopedClient: vi.fn(),
}));
vi.mock('../../../sentry.js', () => ({
  initSentry: vi.fn(),
  Sentry: {
    captureException: vi.fn(),
    setTag: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
    startSpan: vi.fn((_opts: any, cb: any) => cb({ setAttribute: vi.fn() })),
  },
}));

vi.mock('../../../crm/resurrection-dispatch.js', () => ({
  syncDealCohortByProvider: vi.fn(),
  syncLeadCohortByProvider: vi.fn(),
  syncDealContactsForCohortByProvider: vi.fn(),
}));
vi.mock('../../../agents/resurrection/index.js', () => ({
  batchEvaluateFastFilters: vi.fn(),
}));
vi.mock('../../initial-sync/utils.js', () => ({
  fetchAllRows: vi.fn(),
}));
vi.mock('../../../agents/resurrection/normalize-rule-set.js', () => ({
  normalizeRuleSetConfig: vi.fn((config: any) => config),
}));
vi.mock('../../../cohort-snapshot/segments.js', () => ({
  mapValueToSegment: vi.fn(),
}));

import { InngestTestEngine } from '@inngest/test';
import {
  chunkArray,
  normalizeSegmentKey,
  buildSegmentCandidates,
  normalizeCohortSelections,
  resurrectionOrchestrator,
} from './resurrection-orchestrator.js';

// =============================================================================
// PURE HELPER TESTS: chunkArray
// =============================================================================

describe('chunkArray', () => {
  it('splits array into chunks of specified size', () => {
    expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('returns single chunk when array smaller than chunk size', () => {
    expect(chunkArray([1, 2], 10)).toEqual([[1, 2]]);
  });

  it('returns empty array for empty input', () => {
    expect(chunkArray([], 5)).toEqual([]);
  });

  it('handles chunk size of 1', () => {
    expect(chunkArray(['a', 'b', 'c'], 1)).toEqual([['a'], ['b'], ['c']]);
  });

  it('handles exact divisible length', () => {
    expect(chunkArray([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('preserves element types', () => {
    const chunks = chunkArray([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 2);
    expect(chunks).toHaveLength(2);
    expect(chunks[0][0]).toEqual({ id: 'a' });
    expect(chunks[1]).toHaveLength(1);
  });
});

// =============================================================================
// PURE HELPER TESTS: normalizeSegmentKey
// =============================================================================

describe('normalizeSegmentKey', () => {
  it('lowercases and removes non-alphanumeric characters', () => {
    expect(normalizeSegmentKey('Closed Won')).toBe('closedwon');
  });

  it('handles already-normalized values', () => {
    expect(normalizeSegmentKey('closedwon')).toBe('closedwon');
  });

  it('removes hyphens, underscores, and special chars', () => {
    expect(normalizeSegmentKey('closed-won_deal!')).toBe('closedwondeal');
  });

  it('handles empty string', () => {
    expect(normalizeSegmentKey('')).toBe('');
  });

  it('handles numeric strings', () => {
    expect(normalizeSegmentKey('Stage 1')).toBe('stage1');
  });
});

// =============================================================================
// PURE HELPER TESTS: buildSegmentCandidates
// =============================================================================

describe('buildSegmentCandidates', () => {
  it('returns both original and normalized forms', () => {
    const candidates = buildSegmentCandidates('Closed Won', null);
    expect(candidates).toContain('Closed Won');
    expect(candidates).toContain('closedwon');
  });

  it('deduplicates candidates', () => {
    const candidates = buildSegmentCandidates('Active', { segment: 'Active' });
    const activeCandidates = candidates.filter((c) => c.toLowerCase() === 'active');
    expect(activeCandidates.length).toBeLessThanOrEqual(2);
  });

  it('collects from all sources in filterCriteria', () => {
    const candidates = buildSegmentCandidates(null, {
      segment: 'From Criteria',
      segment_id: 'seg-id-1',
      segmentId: 'segId1',
    });
    expect(candidates).toContain('From Criteria');
    expect(candidates).toContain('seg-id-1');
    expect(candidates).toContain('segId1');
  });

  it('returns empty array for null segment and null criteria', () => {
    expect(buildSegmentCandidates(null, null)).toEqual([]);
  });

  it('returns empty array for undefined segment and empty criteria', () => {
    expect(buildSegmentCandidates(undefined, {})).toEqual([]);
  });

  it('trims whitespace from values', () => {
    const candidates = buildSegmentCandidates('  Trimmed  ', null);
    expect(candidates).toContain('Trimmed');
    expect(candidates).not.toContain('  Trimmed  ');
  });

  it('skips non-string values in filterCriteria', () => {
    const candidates = buildSegmentCandidates(null, {
      segment: 42,
      segment_id: true,
      segmentId: null,
    });
    expect(candidates).toEqual([]);
  });

  it('handles filterCriteria that is not an object', () => {
    const candidates = buildSegmentCandidates('Stage', 'not an object');
    expect(candidates).toContain('Stage');
    expect(candidates).toContain('stage');
  });
});

// =============================================================================
// PURE HELPER TESTS: normalizeCohortSelections
// =============================================================================

describe('normalizeCohortSelections', () => {
  it('returns empty array for null selections', () => {
    expect(normalizeCohortSelections({ cohort_selections: null })).toEqual([]);
  });

  it('returns empty array for undefined selections', () => {
    expect(normalizeCohortSelections({})).toEqual([]);
  });

  it('returns empty array for non-array selections', () => {
    expect(normalizeCohortSelections({ cohort_selections: 'not an array' as any })).toEqual([]);
  });

  it('filters out null entries', () => {
    const result = normalizeCohortSelections({
      cohort_selections: [{ id: 1 }, null, { id: 2 }],
    });
    expect(result).toHaveLength(2);
  });

  it('filters out non-object entries', () => {
    const result = normalizeCohortSelections({
      cohort_selections: [{ id: 1 }, 'string', 42, { id: 2 }],
    });
    expect(result).toHaveLength(2);
  });

  it('preserves valid selections', () => {
    const selections = [
      { segment_id: 's1', pipeline_id: 'p1' },
      { segment_id: 's2', pipeline_id: 'p2' },
    ];
    expect(normalizeCohortSelections({ cohort_selections: selections })).toEqual(selections);
  });

  it('returns empty array when all entries are invalid', () => {
    expect(
      normalizeCohortSelections({
        cohort_selections: [null, undefined, 0, '', false],
      })
    ).toEqual([]);
  });
});

// =============================================================================
// STEP ORCHESTRATION: resurrectionOrchestrator
// =============================================================================

describe('resurrectionOrchestrator — step orchestration', () => {
  const BASE_EVENT_DATA = {
    workspaceId: 'ws-1',
    agentConfigurationId: 'config-1',
    resurrectionCohortId: 'cohort-1',
    cohortName: 'Closed Lost Q4 2025',
    triggeredByUserId: 'user-1',
    agentRunId: 'run-1',
  };

  const LOAD_CONFIG_RESULT = {
    cohort: {
      id: 'cohort-1',
      agent_type: 'deal_resurrection',
      segment: 'Closed Lost',
      period: 'Q4 2025',
      filter_criteria: null,
      rule_set_ids: ['rule-1'],
      cohort_snapshot_ids: [],
      cohort_selections: [{ segment_id: 'seg-1', pipeline_id: 'sales' }],
    },
    agentConfig: { id: 'config-1' },
    ruleSetConfig: {
      attribute_filters: [],
      activity_filters: [],
      semantic_filters: [],
      exclusions: [],
    },
    crmProvider: 'hubspot',
    snapshotsById: {},
  };

  const createEngine = (overrides: Record<string, any> = {}) =>
    new InngestTestEngine({
      function: resurrectionOrchestrator,
      events: [
        {
          name: 'resurrection/run-requested',
          data: { ...BASE_EVENT_DATA, ...overrides },
        },
      ],
    });

  it('throws when no CRM provider found', async () => {
    const t = createEngine();
    const { error } = await t.execute({
      steps: [
        {
          id: 'load-config',
          handler: () => ({ ...LOAD_CONFIG_RESULT, crmProvider: null }),
        },
      ],
    });

    expect(error).toBeDefined();
    expect((error as Error)?.message).toMatch(/no active crm provider/i);
  });

  it('returns early with empty status when no entities found', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'load-config', handler: () => LOAD_CONFIG_RESULT },
        {
          id: 'sync-cohort-selection-0',
          handler: () => ({
            syncedCount: 0,
            entityIds: [],
            syncedAt: '2026-01-01T00:00:00Z',
            staleBefore: false,
            totalFromCrm: 0,
            upsertedCount: 0,
            skippedFreshCount: 0,
          }),
        },
        { id: 'load-existing-entities', handler: () => [] },
        { id: 'create-empty-snapshot', handler: () => undefined },
        { id: 'create-empty-run', handler: () => undefined },
      ],
    });

    expect(result).toEqual({
      status: 'completed',
      entityCount: 0,
      filteredCount: 0,
      findingsCreated: 0,
    });
  });

  it('returns early when all entities filtered out by fast filters', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'load-config', handler: () => LOAD_CONFIG_RESULT },
        {
          id: 'sync-cohort-selection-0',
          handler: () => ({
            syncedCount: 3,
            entityIds: ['deal-1', 'deal-2', 'deal-3'],
            syncedAt: '2026-01-01T00:00:00Z',
            staleBefore: true,
            totalFromCrm: 3,
            upsertedCount: 3,
            skippedFreshCount: 0,
          }),
        },
        { id: 'load-existing-entities', handler: () => ['deal-1', 'deal-2', 'deal-3'] },
        { id: 'sync-deal-contacts-batch-0', handler: () => ({ contactCount: 5 }) },
        {
          id: 'apply-attribute-fast-filters',
          handler: () => ({
            passingIds: [],
            skippedCounts: {
              attribute_filter: 2,
              exclusion: 1,
              activity_filter: 0,
              insufficient_data: 0,
            },
            totalBefore: 3,
          }),
        },
        { id: 'create-empty-snapshot', handler: () => undefined },
        { id: 'create-no-findings-run', handler: () => undefined },
      ],
    });

    expect(result).toEqual({
      status: 'completed',
      entityCount: 3,
      filteredCount: 0,
      findingsCreated: 0,
      skippedCounts: {
        attribute_filter: 2,
        exclusion: 1,
        activity_filter: 0,
        insufficient_data: 0,
      },
    });
  });

  it('full path: entities pass filters → creates run → emits chunks', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'load-config', handler: () => LOAD_CONFIG_RESULT },
        {
          id: 'sync-cohort-selection-0',
          handler: () => ({
            syncedCount: 2,
            entityIds: ['deal-1', 'deal-2'],
            syncedAt: '2026-01-01T00:00:00Z',
            staleBefore: true,
            totalFromCrm: 2,
            upsertedCount: 2,
            skippedFreshCount: 0,
          }),
        },
        { id: 'load-existing-entities', handler: () => ['deal-1', 'deal-2'] },
        { id: 'sync-deal-contacts-batch-0', handler: () => ({ contactCount: 3 }) },
        {
          id: 'apply-attribute-fast-filters',
          handler: () => ({
            passingIds: ['deal-1', 'deal-2'],
            skippedCounts: {},
            totalBefore: 2,
          }),
        },
        { id: 'create-agent-run', handler: () => ({ id: 'run-created-1' }) },
        { id: 'create-outcome-snapshot', handler: () => undefined },
        { id: 'emit-chunk-batch-0', handler: () => undefined },
      ],
    });

    // buildChunkDispatchLifecycleResult returns status: 'running' because
    // chunks are emitted for async processing — run is still in progress
    expect(result).toMatchObject({
      status: 'running',
      agentRunId: 'run-created-1',
      entityCount: 2,
      filteredCount: 2,
      chunksEmitted: 1, // 2 entities ÷ 50 chunk size = 1 chunk
    });
  });

  it('always syncs cohort data before loading entities', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'load-config', handler: () => LOAD_CONFIG_RESULT },
        {
          id: 'sync-cohort-selection-0',
          handler: () => ({
            syncedCount: 50,
            entityIds: [],
            syncedAt: '2026-01-01T00:00:00Z',
            staleBefore: true,
            totalFromCrm: 100,
            upsertedCount: 50,
            skippedFreshCount: 50,
          }),
        },
        { id: 'load-existing-entities', handler: () => [] },
        { id: 'create-empty-snapshot', handler: () => undefined },
        { id: 'create-empty-run', handler: () => undefined },
      ],
    });

    expect(result).toMatchObject({ status: 'completed', entityCount: 0 });
  });

  it('skips sync-deal-contacts step for Ember (lead_resurrection)', async () => {
    const t = createEngine();
    const emberConfig = {
      ...LOAD_CONFIG_RESULT,
      cohort: {
        ...LOAD_CONFIG_RESULT.cohort,
        agent_type: 'lead_resurrection',
      },
    };

    const { result } = await t.execute({
      steps: [
        { id: 'load-config', handler: () => emberConfig },
        {
          id: 'sync-cohort-selection-0',
          handler: () => ({
            syncedCount: 0,
            entityIds: [],
            syncedAt: '2026-01-01T00:00:00Z',
            staleBefore: false,
            totalFromCrm: 0,
            upsertedCount: 0,
            skippedFreshCount: 0,
          }),
        },
        { id: 'load-existing-entities', handler: () => [] },
        // Note: no 'sync-deal-contacts' step — Ember skips it
        { id: 'create-empty-snapshot', handler: () => undefined },
        { id: 'create-empty-run', handler: () => undefined },
      ],
    });

    expect(result).toMatchObject({ status: 'completed', entityCount: 0 });
  });
});
