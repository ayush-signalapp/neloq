// @vitest-environment node

/**
 * Initial Sync Orchestrator — Tests
 *
 * Tests both:
 * 1. Pure helper logic (imported from source, not replicated)
 * 2. Step orchestration flow via InngestTestEngine
 *
 * All helpers imported from source (Option A cleanup — no replicated logic).
 * Mocks: Supabase client, Sentry, utils, compute-activity-timestamps (transitive)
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
  },
}));
vi.mock('../../../utils/email.js', () => ({
  sendErrorAlert: vi.fn(),
}));
vi.mock('./utils.js', () => ({
  assertActiveHubSpotCRMIntegration: vi.fn(),
  hashInitialSyncInvocationToken: vi.fn(() => 'hashed-token'),
  logPrefix: vi.fn(() => '[initial-sync]'),
}));
vi.mock('./compute-activity-timestamps.js', () => ({
  computeActivityTimestamps: vi.fn().mockResolvedValue({ leadsUpdated: 10, dealsUpdated: 5 }),
}));

import { InngestTestEngine } from '@inngest/test';
import {
  isIrisActive,
  isAtlasActive,
  getActiveAtlasConfigs,
  shouldFetchLeads,
  shouldFetchDeals,
  shouldFetchSharedData,
  shouldTriggerIris,
  shouldTriggerAtlasDirectly,
  initialSyncOrchestrator,
  type AgentConfig,
} from './orchestrator.js';

// =============================================================================
// TESTS: Iris Active State Detection
// =============================================================================

describe('Initial Sync - Iris Active State', () => {
  it('returns true when Iris config exists and is_active is true', () => {
    const config: AgentConfig = { id: 'iris-1', configuration: { is_active: true, scope: {} } };
    expect(isIrisActive(config)).toBe(true);
  });

  it('returns false when Iris config exists but is_active is false', () => {
    const config: AgentConfig = { id: 'iris-1', configuration: { is_active: false, scope: {} } };
    expect(isIrisActive(config)).toBe(false);
  });

  it('returns false when Iris config is null (no config row)', () => {
    expect(isIrisActive(null)).toBe(false);
  });

  it('returns false when configuration is null', () => {
    const config: AgentConfig = { id: 'iris-1', configuration: null };
    expect(isIrisActive(config)).toBe(false);
  });

  it('returns false when is_active is undefined', () => {
    const config: AgentConfig = { id: 'iris-1', configuration: { scope: {} } };
    expect(isIrisActive(config)).toBe(false);
  });
});

// =============================================================================
// TESTS: Atlas Active State Detection
// =============================================================================

describe('Initial Sync - Atlas Active State', () => {
  it('returns true when at least one Atlas config has is_active true', () => {
    const configs: AgentConfig[] = [
      { id: 'atlas-1', configuration: { is_active: true, scope: {} } },
      { id: 'atlas-2', configuration: { is_active: false, scope: {} } },
    ];
    expect(isAtlasActive(configs)).toBe(true);
  });

  it('returns false when all Atlas configs have is_active false', () => {
    const configs: AgentConfig[] = [
      { id: 'atlas-1', configuration: { is_active: false, scope: {} } },
      { id: 'atlas-2', configuration: { is_active: false, scope: {} } },
    ];
    expect(isAtlasActive(configs)).toBe(false);
  });

  it('returns false when atlas configs array is empty', () => {
    expect(isAtlasActive([])).toBe(false);
  });

  it('returns false when configuration is null in all configs', () => {
    const configs: AgentConfig[] = [{ id: 'atlas-1', configuration: null }];
    expect(isAtlasActive(configs)).toBe(false);
  });

  it('returns true when single config is active', () => {
    const configs: AgentConfig[] = [
      { id: 'atlas-1', configuration: { is_active: true, scope: {} } },
    ];
    expect(isAtlasActive(configs)).toBe(true);
  });
});

// =============================================================================
// TESTS: Active Atlas Config Filtering
// =============================================================================

describe('Initial Sync - Active Atlas Config Filtering', () => {
  it('filters to only active configs', () => {
    const configs: AgentConfig[] = [
      { id: 'atlas-1', configuration: { is_active: true, scope: {} } },
      { id: 'atlas-2', configuration: { is_active: false, scope: {} } },
      { id: 'atlas-3', configuration: { is_active: true, scope: {} } },
    ];
    const active = getActiveAtlasConfigs(configs);
    expect(active).toHaveLength(2);
    expect(active.map((c) => c.id)).toEqual(['atlas-1', 'atlas-3']);
  });

  it('returns empty array when none are active', () => {
    const configs: AgentConfig[] = [
      { id: 'atlas-1', configuration: { is_active: false, scope: {} } },
    ];
    expect(getActiveAtlasConfigs(configs)).toHaveLength(0);
  });

  it('handles configs with null configuration', () => {
    const configs: AgentConfig[] = [
      { id: 'atlas-1', configuration: null },
      { id: 'atlas-2', configuration: { is_active: true, scope: {} } },
    ];
    const active = getActiveAtlasConfigs(configs);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe('atlas-2');
  });
});

// =============================================================================
// TESTS: Data Fetch Gating
// =============================================================================

describe('Initial Sync - Data Fetch Gating', () => {
  it('fetches leads only when Iris is active', () => {
    expect(shouldFetchLeads(true)).toBe(true);
    expect(shouldFetchLeads(false)).toBe(false);
  });

  it('fetches deals only when Atlas is active', () => {
    expect(shouldFetchDeals(true)).toBe(true);
    expect(shouldFetchDeals(false)).toBe(false);
  });

  it('fetches shared data (activities, property changes, timestamps) when either is active', () => {
    expect(shouldFetchSharedData(true, true)).toBe(true);
    expect(shouldFetchSharedData(true, false)).toBe(true);
    expect(shouldFetchSharedData(false, true)).toBe(true);
    expect(shouldFetchSharedData(false, false)).toBe(false);
  });
});

// =============================================================================
// TESTS: Agent Trigger Logic
// =============================================================================

describe('Initial Sync - Iris Trigger Logic', () => {
  it('triggers Iris when active and config ID exists', () => {
    expect(shouldTriggerIris(true, 'iris-config-123')).toBe(true);
  });

  it('does not trigger Iris when inactive', () => {
    expect(shouldTriggerIris(false, 'iris-config-123')).toBe(false);
  });

  it('does not trigger Iris when config ID is null', () => {
    expect(shouldTriggerIris(true, null)).toBe(false);
  });

  it('does not trigger Iris when both inactive and no config', () => {
    expect(shouldTriggerIris(false, null)).toBe(false);
  });
});

describe('Initial Sync - Atlas Direct Trigger Logic', () => {
  it('triggers Atlas directly when Atlas is active and Iris was NOT triggered', () => {
    expect(shouldTriggerAtlasDirectly(true, false)).toBe(true);
  });

  it('does NOT trigger Atlas directly when Iris WAS triggered (Atlas relies on Iris completion event)', () => {
    expect(shouldTriggerAtlasDirectly(true, true)).toBe(false);
  });

  it('does NOT trigger Atlas directly when Atlas is inactive', () => {
    expect(shouldTriggerAtlasDirectly(false, false)).toBe(false);
    expect(shouldTriggerAtlasDirectly(false, true)).toBe(false);
  });
});

// =============================================================================
// TESTS: Full Scenario Combinations
// =============================================================================

describe('Initial Sync - Full Scenario: Both Active', () => {
  const irisConfig: AgentConfig = { id: 'iris-1', configuration: { is_active: true } };
  const atlasConfigs: AgentConfig[] = [{ id: 'atlas-1', configuration: { is_active: true } }];

  const iris = isIrisActive(irisConfig);
  const atlas = isAtlasActive(atlasConfigs);

  it('both agents are detected as active', () => {
    expect(iris).toBe(true);
    expect(atlas).toBe(true);
  });

  it('fetches both leads and deals', () => {
    expect(shouldFetchLeads(iris)).toBe(true);
    expect(shouldFetchDeals(atlas)).toBe(true);
  });

  it('fetches shared data', () => {
    expect(shouldFetchSharedData(iris, atlas)).toBe(true);
  });

  it('triggers Iris', () => {
    expect(shouldTriggerIris(iris, irisConfig.id)).toBe(true);
  });

  it('does NOT trigger Atlas directly (Iris completion will trigger it)', () => {
    const irisTriggered = shouldTriggerIris(iris, irisConfig.id);
    expect(shouldTriggerAtlasDirectly(atlas, irisTriggered)).toBe(false);
  });
});

describe('Initial Sync - Full Scenario: Iris OFF, Atlas ON', () => {
  const irisConfig: AgentConfig = { id: 'iris-1', configuration: { is_active: false } };
  const atlasConfigs: AgentConfig[] = [
    { id: 'atlas-1', configuration: { is_active: true } },
    { id: 'atlas-2', configuration: { is_active: true } },
  ];

  const iris = isIrisActive(irisConfig);
  const atlas = isAtlasActive(atlasConfigs);

  it('Iris is inactive, Atlas is active', () => {
    expect(iris).toBe(false);
    expect(atlas).toBe(true);
  });

  it('skips lead fetch, runs deal fetch', () => {
    expect(shouldFetchLeads(iris)).toBe(false);
    expect(shouldFetchDeals(atlas)).toBe(true);
  });

  it('still fetches shared data (Atlas needs it)', () => {
    expect(shouldFetchSharedData(iris, atlas)).toBe(true);
  });

  it('does NOT trigger Iris', () => {
    expect(shouldTriggerIris(iris, irisConfig.id)).toBe(false);
  });

  it('triggers Atlas directly (since Iris will not fire completion event)', () => {
    const irisTriggered = shouldTriggerIris(iris, irisConfig.id);
    expect(shouldTriggerAtlasDirectly(atlas, irisTriggered)).toBe(true);
  });

  it('filters Atlas configs to only active ones', () => {
    const active = getActiveAtlasConfigs(atlasConfigs);
    expect(active).toHaveLength(2);
  });
});

describe('Initial Sync - Full Scenario: Iris ON, Atlas OFF', () => {
  const irisConfig: AgentConfig = { id: 'iris-1', configuration: { is_active: true } };
  const atlasConfigs: AgentConfig[] = [{ id: 'atlas-1', configuration: { is_active: false } }];

  const iris = isIrisActive(irisConfig);
  const atlas = isAtlasActive(atlasConfigs);

  it('Iris is active, Atlas is inactive', () => {
    expect(iris).toBe(true);
    expect(atlas).toBe(false);
  });

  it('runs lead fetch, skips deal fetch', () => {
    expect(shouldFetchLeads(iris)).toBe(true);
    expect(shouldFetchDeals(atlas)).toBe(false);
  });

  it('still fetches shared data (Iris needs it)', () => {
    expect(shouldFetchSharedData(iris, atlas)).toBe(true);
  });

  it('triggers Iris', () => {
    expect(shouldTriggerIris(iris, irisConfig.id)).toBe(true);
  });

  it('does NOT trigger Atlas directly (Atlas is inactive)', () => {
    const irisTriggered = shouldTriggerIris(iris, irisConfig.id);
    expect(shouldTriggerAtlasDirectly(atlas, irisTriggered)).toBe(false);
  });
});

describe('Initial Sync - Full Scenario: Both OFF', () => {
  const irisConfig: AgentConfig = { id: 'iris-1', configuration: { is_active: false } };
  const atlasConfigs: AgentConfig[] = [{ id: 'atlas-1', configuration: { is_active: false } }];

  const iris = isIrisActive(irisConfig);
  const atlas = isAtlasActive(atlasConfigs);

  it('both agents are inactive', () => {
    expect(iris).toBe(false);
    expect(atlas).toBe(false);
  });

  it('skips both lead and deal fetches', () => {
    expect(shouldFetchLeads(iris)).toBe(false);
    expect(shouldFetchDeals(atlas)).toBe(false);
  });

  it('skips shared data fetch', () => {
    expect(shouldFetchSharedData(iris, atlas)).toBe(false);
  });

  it('does NOT trigger either agent', () => {
    expect(shouldTriggerIris(iris, irisConfig.id)).toBe(false);
    const irisTriggered = false;
    expect(shouldTriggerAtlasDirectly(atlas, irisTriggered)).toBe(false);
  });
});

describe('Initial Sync - Full Scenario: No configs exist', () => {
  it('handles missing Iris config', () => {
    expect(isIrisActive(null)).toBe(false);
    expect(shouldTriggerIris(false, null)).toBe(false);
  });

  it('handles empty Atlas configs', () => {
    expect(isAtlasActive([])).toBe(false);
    expect(getActiveAtlasConfigs([])).toHaveLength(0);
  });
});

// =============================================================================
// TESTS: Reactivation Scenario
// =============================================================================

describe('Initial Sync - Reactivation Scenario', () => {
  it('re-enabled Iris triggers lead fetch and Iris sync', () => {
    const irisConfig: AgentConfig = { id: 'iris-1', configuration: { is_active: true } };

    const iris = isIrisActive(irisConfig);
    expect(iris).toBe(true);
    expect(shouldFetchLeads(iris)).toBe(true);
    expect(shouldTriggerIris(iris, irisConfig.id)).toBe(true);
  });

  it('re-enabled Atlas triggers deal fetch and Atlas sync', () => {
    const irisConfig: AgentConfig = { id: 'iris-1', configuration: { is_active: false } };
    const atlasConfigs: AgentConfig[] = [{ id: 'atlas-1', configuration: { is_active: true } }];

    const iris = isIrisActive(irisConfig);
    const atlas = isAtlasActive(atlasConfigs);

    expect(atlas).toBe(true);
    expect(shouldFetchDeals(atlas)).toBe(true);

    const irisTriggered = shouldTriggerIris(iris, irisConfig.id);
    expect(irisTriggered).toBe(false);
    expect(shouldTriggerAtlasDirectly(atlas, irisTriggered)).toBe(true);
  });
});

// =============================================================================
// TESTS: Multi-pipeline Atlas Scenarios
// =============================================================================

describe('Initial Sync - Multi-pipeline Atlas', () => {
  it('handles mixed active/inactive pipelines', () => {
    const configs: AgentConfig[] = [
      { id: 'atlas-pipeline-sales', configuration: { is_active: true } },
      { id: 'atlas-pipeline-enterprise', configuration: { is_active: false } },
      { id: 'atlas-pipeline-partnerships', configuration: { is_active: true } },
    ];

    expect(isAtlasActive(configs)).toBe(true);
    const active = getActiveAtlasConfigs(configs);
    expect(active).toHaveLength(2);
    expect(active.map((c) => c.id)).toEqual([
      'atlas-pipeline-sales',
      'atlas-pipeline-partnerships',
    ]);
  });

  it('atlas is inactive when all pipelines are disabled', () => {
    const configs: AgentConfig[] = [
      { id: 'atlas-pipeline-sales', configuration: { is_active: false } },
      { id: 'atlas-pipeline-enterprise', configuration: { is_active: false } },
    ];

    expect(isAtlasActive(configs)).toBe(false);
    expect(getActiveAtlasConfigs(configs)).toHaveLength(0);
  });
});

// =============================================================================
// STEP ORCHESTRATION: initialSyncOrchestrator
// =============================================================================

describe('initialSyncOrchestrator — step orchestration', () => {
  const createEngine = (overrides: Record<string, any> = {}) =>
    new InngestTestEngine({
      function: initialSyncOrchestrator,
      events: [
        {
          name: 'crm/hubspot/initial-sync-start',
          data: { workspaceId: 'ws-1', ...overrides },
        },
      ],
    });

  it('skips when another sync is already in-progress', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'validate-active-hubspot-provider', handler: () => ({ valid: true }) },
        {
          id: 'init-sync-status',
          handler: () => ({ initialized: false, skipped: true, activeJobId: 'other-job' }),
        },
      ],
    });

    expect(result).toMatchObject({
      success: true,
      workspaceId: 'ws-1',
      skipped: true,
      activeJobId: 'other-job',
    });
  });

  it('full sync with both agents active: fetches all data and triggers Iris', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'validate-active-hubspot-provider', handler: () => ({ valid: true }) },
        {
          id: 'init-sync-status',
          handler: () => ({ initialized: true, invocationToken: 'token-abc' }),
        },
        {
          id: 'check-agent-states',
          handler: () => ({ irisActive: true, atlasActive: true, irisConfigId: 'iris-cfg-1' }),
        },
        {
          id: 'invoke-fetch-leads',
          handler: () => ({
            success: true,
            workspaceId: 'ws-1',
            jobId: 'j1',
            leadCount: 50,
            leadIds: ['l1'],
          }),
        },
        {
          id: 'invoke-fetch-deals',
          handler: () => ({
            success: true,
            workspaceId: 'ws-1',
            jobId: 'j1',
            dealCount: 30,
            dealIds: ['d1'],
          }),
        },
        { id: 'invoke-fetch-deal-contacts', handler: () => ({ success: true, contactCount: 10 }) },
        {
          id: 'invoke-fetch-activities',
          handler: () => ({ success: true, totalActivities: 200, breakdown: {} }),
        },
        {
          id: 'invoke-fetch-property-changes',
          handler: () => ({ success: true, leadPropertyChanges: 5, dealPropertyChanges: 3 }),
        },
        {
          id: 'compute-activity-timestamps',
          handler: () => ({ leadsUpdated: 50, dealsUpdated: 30 }),
        },
        { id: 'mark-sync-complete', handler: () => ({ completed: true }) },
        {
          id: 'trigger-iris-initial-sync',
          handler: () => ({ triggered: true, agentConfigurationId: 'iris-cfg-1' }),
        },
      ],
    });

    expect(result).toMatchObject({
      success: true,
      workspaceId: 'ws-1',
      agentStates: { irisActive: true, atlasActive: true },
      irisTriggered: true,
      atlasTriggered: false, // Atlas triggered via Iris completion event, not directly
    });
  });

  it('Iris OFF, Atlas ON: skips leads, triggers Atlas directly', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'validate-active-hubspot-provider', handler: () => ({ valid: true }) },
        { id: 'init-sync-status', handler: () => ({ initialized: true, invocationToken: 'tok' }) },
        {
          id: 'check-agent-states',
          handler: () => ({ irisActive: false, atlasActive: true, irisConfigId: null }),
        },
        // Note: invoke-fetch-leads is NOT called (Iris inactive) — Promise.resolve is used inline
        {
          id: 'invoke-fetch-deals',
          handler: () => ({
            success: true,
            workspaceId: 'ws-1',
            jobId: 'j1',
            dealCount: 20,
            dealIds: ['d1'],
          }),
        },
        { id: 'invoke-fetch-deal-contacts', handler: () => ({ success: true, contactCount: 5 }) },
        {
          id: 'invoke-fetch-activities',
          handler: () => ({ success: true, totalActivities: 100, breakdown: {} }),
        },
        {
          id: 'invoke-fetch-property-changes',
          handler: () => ({ success: true, leadPropertyChanges: 0, dealPropertyChanges: 2 }),
        },
        {
          id: 'compute-activity-timestamps',
          handler: () => ({ leadsUpdated: 0, dealsUpdated: 20 }),
        },
        { id: 'mark-sync-complete', handler: () => ({ completed: true }) },
        { id: 'trigger-iris-initial-sync', handler: () => ({ triggered: false }) },
        { id: 'trigger-atlas-initial-sync-direct', handler: () => ({ triggered: true, count: 2 }) },
      ],
    });

    expect(result).toMatchObject({
      success: true,
      irisTriggered: false,
      atlasTriggered: true,
      atlasConfigCount: 2,
    });
  });

  it('both agents OFF: skips data fetches and agent triggers', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'validate-active-hubspot-provider', handler: () => ({ valid: true }) },
        { id: 'init-sync-status', handler: () => ({ initialized: true, invocationToken: 'tok' }) },
        {
          id: 'check-agent-states',
          handler: () => ({ irisActive: false, atlasActive: false, irisConfigId: null }),
        },
        // All invoke steps are skipped (both agents inactive)
        { id: 'mark-sync-complete', handler: () => ({ completed: true }) },
        { id: 'trigger-iris-initial-sync', handler: () => ({ triggered: false }) },
      ],
    });

    expect(result).toMatchObject({
      success: true,
      agentStates: { irisActive: false, atlasActive: false },
      irisTriggered: false,
      atlasTriggered: false,
      atlasConfigCount: 0,
      summary: { leads: 0, deals: 0, activities: 0 },
    });
  });
});
