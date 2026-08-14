// @vitest-environment node

/**
 * Atlas Trigger on Iris Completion — Tests
 *
 * Tests both:
 * 1. Pure helper logic (imported from source, not replicated)
 * 2. Step orchestration flow via InngestTestEngine
 *
 * Mocks: Supabase client, Sentry (transitive import from inngest.ts)
 */

import { describe, expect, it, vi } from 'vitest';

// Mock transitive dependencies to prevent import-time errors
vi.mock('../../../../supabase/client.js', () => ({
  createWorkspaceScopedClient: vi.fn(),
}));
vi.mock('../../../../sentry.js', () => ({
  initSentry: vi.fn(),
  Sentry: {
    captureException: vi.fn(),
    setTag: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  },
}));

import { InngestTestEngine } from '@inngest/test';
import {
  filterActiveAtlasConfigs,
  computeTriggerResult,
  buildAtlasEvents,
  atlasInitialSyncTrigger,
  atlasDailySyncTrigger,
} from './trigger-on-iris-complete.js';

// =============================================================================
// TEST DATA
// =============================================================================

const ACTIVE_CONFIG = { id: 'atlas-1', pipeline_id: 'sales', configuration: { is_active: true } };
const INACTIVE_CONFIG = {
  id: 'atlas-2',
  pipeline_id: 'enterprise',
  configuration: { is_active: false },
};
const NULL_CONFIG = { id: 'atlas-3', pipeline_id: 'partnerships', configuration: null };

// =============================================================================
// PURE HELPER TESTS: filterActiveAtlasConfigs
// =============================================================================

describe('filterActiveAtlasConfigs', () => {
  it('filters to only active configs', () => {
    const active = filterActiveAtlasConfigs([
      ACTIVE_CONFIG,
      INACTIVE_CONFIG,
      { ...ACTIVE_CONFIG, id: 'atlas-4' },
    ]);
    expect(active).toHaveLength(2);
    expect(active.map((c) => c.id)).toEqual(['atlas-1', 'atlas-4']);
  });

  it('returns empty when all configs are inactive', () => {
    expect(filterActiveAtlasConfigs([INACTIVE_CONFIG])).toHaveLength(0);
  });

  it('returns all when all configs are active', () => {
    expect(
      filterActiveAtlasConfigs([ACTIVE_CONFIG, { ...ACTIVE_CONFIG, id: 'atlas-5' }])
    ).toHaveLength(2);
  });

  it('handles empty configs array', () => {
    expect(filterActiveAtlasConfigs([])).toHaveLength(0);
  });

  it('handles configs with null configuration', () => {
    expect(filterActiveAtlasConfigs([NULL_CONFIG])).toHaveLength(0);
  });

  it('handles configs with missing is_active field', () => {
    const configNoActive = { id: 'atlas-6', pipeline_id: 'p', configuration: { scope: {} } };
    expect(filterActiveAtlasConfigs([configNoActive])).toHaveLength(0);
  });

  it('handles single active config among many inactive', () => {
    const active = filterActiveAtlasConfigs([
      INACTIVE_CONFIG,
      NULL_CONFIG,
      ACTIVE_CONFIG,
      INACTIVE_CONFIG,
    ]);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe('atlas-1');
  });
});

// =============================================================================
// PURE HELPER TESTS: computeTriggerResult
// =============================================================================

describe('computeTriggerResult', () => {
  it('returns triggered=false when no active configs', () => {
    const result = computeTriggerResult([]);
    expect(result.triggered).toBe(false);
    expect(result).toHaveProperty('reason', 'no_active_atlas_config');
  });

  it('returns triggered=true with correct count for active configs', () => {
    const result = computeTriggerResult([ACTIVE_CONFIG, { ...ACTIVE_CONFIG, id: 'atlas-5' }]);
    expect(result.triggered).toBe(true);
    if (result.triggered) {
      expect(result.atlasConfigCount).toBe(2);
      expect(result.atlasConfigIds).toEqual(['atlas-1', 'atlas-5']);
    }
  });

  it('returns single config info', () => {
    const result = computeTriggerResult([ACTIVE_CONFIG]);
    expect(result.triggered).toBe(true);
    if (result.triggered) {
      expect(result.atlasConfigCount).toBe(1);
      expect(result.atlasConfigIds).toEqual(['atlas-1']);
    }
  });
});

// =============================================================================
// PURE HELPER TESTS: buildAtlasEvents
// =============================================================================

describe('buildAtlasEvents', () => {
  it('builds initial sync events for each config', () => {
    const events = buildAtlasEvents([ACTIVE_CONFIG], 'ws-1', 'atlas/initial-sync');
    expect(events).toEqual([
      {
        name: 'atlas/initial-sync',
        data: { workspaceId: 'ws-1', agentConfigurationId: 'atlas-1' },
      },
    ]);
  });

  it('builds daily analysis events for multiple configs', () => {
    const events = buildAtlasEvents(
      [ACTIVE_CONFIG, { ...ACTIVE_CONFIG, id: 'atlas-5' }],
      'ws-2',
      'atlas/daily-analysis'
    );
    expect(events).toHaveLength(2);
    expect(events[0].name).toBe('atlas/daily-analysis');
    expect(events[1].data.agentConfigurationId).toBe('atlas-5');
  });

  it('returns empty array for empty configs', () => {
    expect(buildAtlasEvents([], 'ws-1', 'atlas/initial-sync')).toEqual([]);
  });
});

// =============================================================================
// STEP ORCHESTRATION: atlasInitialSyncTrigger
//
// InngestTestEngine replays the function for each step. `step.sendEvent` is an
// internal opcode that the engine treats like a new step — if there's no mock
// for it, replay halts and `result` comes back `undefined`. Tests that reach
// `sendEvent` therefore assert the *call args* (the spy still records them) but
// skip `result` — the return-value logic is already verified in the pure
// `computeTriggerResult` suite above.
// =============================================================================

describe('atlasInitialSyncTrigger — step orchestration', () => {
  const createEngine = () =>
    new InngestTestEngine({
      function: atlasInitialSyncTrigger,
      events: [{ name: 'iris/initial-sync-complete', data: { workspaceId: 'ws-1' } }],
    });

  it('triggers Atlas syncs when active configs exist', async () => {
    const t = createEngine();
    const { ctx } = await t.execute({
      steps: [{ id: 'get-atlas-configs', handler: () => [ACTIVE_CONFIG] }],
    });

    // sendEvent spy is recorded even though the engine halts at the opcode
    expect(ctx.step.sendEvent).toHaveBeenCalledWith('trigger-atlas-initial-syncs', [
      {
        name: 'atlas/initial-sync',
        data: { workspaceId: 'ws-1', agentConfigurationId: 'atlas-1' },
      },
    ]);
  });

  it('returns not-triggered when no active configs', async () => {
    const t = createEngine();
    const { result, ctx } = await t.execute({
      steps: [{ id: 'get-atlas-configs', handler: () => [] }],
    });

    // Early-return path — function resolves before hitting sendEvent
    expect(result).toEqual({ triggered: false, reason: 'no_active_atlas_config' });
    expect(ctx.step.sendEvent).not.toHaveBeenCalled();
  });

  it('sends one event per active config for multi-pipeline workspace', async () => {
    const t = createEngine();
    const multiConfigs = [
      ACTIVE_CONFIG,
      { ...ACTIVE_CONFIG, id: 'atlas-ent', pipeline_id: 'enterprise' },
    ];

    const { ctx } = await t.execute({
      steps: [{ id: 'get-atlas-configs', handler: () => multiConfigs }],
    });

    expect(ctx.step.sendEvent).toHaveBeenCalledWith(
      'trigger-atlas-initial-syncs',
      expect.arrayContaining([
        expect.objectContaining({ data: { workspaceId: 'ws-1', agentConfigurationId: 'atlas-1' } }),
        expect.objectContaining({
          data: { workspaceId: 'ws-1', agentConfigurationId: 'atlas-ent' },
        }),
      ])
    );
  });
});

// =============================================================================
// STEP ORCHESTRATION: atlasDailySyncTrigger
// (Same sendEvent caveat as above — see comment block in initial sync suite.)
// =============================================================================

describe('atlasDailySyncTrigger — step orchestration', () => {
  const createEngine = () =>
    new InngestTestEngine({
      function: atlasDailySyncTrigger,
      events: [{ name: 'iris/daily-sync-complete', data: { workspaceId: 'ws-1' } }],
    });

  it('triggers Atlas daily analysis when active configs exist', async () => {
    const t = createEngine();
    const { ctx } = await t.execute({
      steps: [{ id: 'get-atlas-configs', handler: () => [ACTIVE_CONFIG] }],
    });

    expect(ctx.step.sendEvent).toHaveBeenCalledWith('trigger-atlas-daily-syncs', [
      {
        name: 'atlas/daily-analysis',
        data: { workspaceId: 'ws-1', agentConfigurationId: 'atlas-1' },
      },
    ]);
  });

  it('returns not-triggered when no active configs', async () => {
    const t = createEngine();
    const { result, ctx } = await t.execute({
      steps: [{ id: 'get-atlas-configs', handler: () => [] }],
    });

    // Early-return path — function resolves before hitting sendEvent
    expect(result).toEqual({ triggered: false, reason: 'no_active_atlas_config' });
    expect(ctx.step.sendEvent).not.toHaveBeenCalled();
  });
});
