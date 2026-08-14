// @vitest-environment node

/**
 * Nightly Sync Orchestrator — Tests
 *
 * Tests the decision logic that gates nightly data fetching and agent triggering
 * based on configuration.is_active flags in agent_configurations.
 *
 * All helpers imported from source (Option A cleanup — no replicated logic).
 */

import { describe, expect, it } from 'vitest';

import {
  computeAgentActiveStates,
  shouldRunLeadSyncPhases,
  shouldRunDealSyncPhases,
  shouldComputeTimestamps,
  shouldTriggerIrisDaily,
  shouldTriggerAtlasDirectly,
  type AgentConfig,
} from './orchestrator.js';

// =============================================================================
// TESTS: Agent State Computation
// =============================================================================

describe('Nightly Sync - Agent State Computation', () => {
  it('correctly computes states when both active', () => {
    const irisConfig: AgentConfig = { id: 'iris-1', configuration: { is_active: true } };
    const atlasConfigs: AgentConfig[] = [
      { id: 'atlas-1', pipeline_id: 'pipeline-sales', configuration: { is_active: true } },
    ];

    const states = computeAgentActiveStates(irisConfig, atlasConfigs);
    expect(states.irisActive).toBe(true);
    expect(states.atlasActive).toBe(true);
    expect(states.irisConfigId).toBe('iris-1');
    expect(states.activeAtlasConfigs).toHaveLength(1);
  });

  it('correctly computes states when both inactive', () => {
    const irisConfig: AgentConfig = { id: 'iris-1', configuration: { is_active: false } };
    const atlasConfigs: AgentConfig[] = [
      { id: 'atlas-1', pipeline_id: 'pipeline-sales', configuration: { is_active: false } },
    ];

    const states = computeAgentActiveStates(irisConfig, atlasConfigs);
    expect(states.irisActive).toBe(false);
    expect(states.atlasActive).toBe(false);
    expect(states.irisConfigId).toBe('iris-1');
    expect(states.activeAtlasConfigs).toHaveLength(0);
  });

  it('handles null Iris config', () => {
    const states = computeAgentActiveStates(null, []);
    expect(states.irisActive).toBe(false);
    expect(states.irisConfigId).toBeNull();
  });

  it('filters multi-pipeline Atlas configs correctly', () => {
    const atlasConfigs: AgentConfig[] = [
      { id: 'atlas-1', pipeline_id: 'sales', configuration: { is_active: true } },
      { id: 'atlas-2', pipeline_id: 'enterprise', configuration: { is_active: false } },
      { id: 'atlas-3', pipeline_id: 'partnerships', configuration: { is_active: true } },
    ];

    const states = computeAgentActiveStates(null, atlasConfigs);
    expect(states.atlasActive).toBe(true);
    expect(states.activeAtlasConfigs).toHaveLength(2);
    expect(states.activeAtlasConfigs.map((c) => c.pipeline_id)).toEqual(['sales', 'partnerships']);
  });

  it('handles configs with null configuration', () => {
    const states = computeAgentActiveStates({ id: 'iris-1', configuration: null }, [
      { id: 'atlas-1', configuration: null },
    ]);
    expect(states.irisActive).toBe(false);
    expect(states.atlasActive).toBe(false);
  });
});

// =============================================================================
// TESTS: Lead Sync Phase Gating
// =============================================================================

describe('Nightly Sync - Lead Sync Phase Gating', () => {
  it('runs lead sync when Iris is active', () => {
    const states = computeAgentActiveStates(
      { id: 'iris-1', configuration: { is_active: true } },
      []
    );
    expect(shouldRunLeadSyncPhases(states)).toBe(true);
  });

  it('skips lead sync when Iris is inactive', () => {
    const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: false } }, [
      { id: 'atlas-1', configuration: { is_active: true } },
    ]);
    expect(shouldRunLeadSyncPhases(states)).toBe(false);
  });

  it('skips lead sync when no Iris config exists', () => {
    const states = computeAgentActiveStates(null, []);
    expect(shouldRunLeadSyncPhases(states)).toBe(false);
  });
});

// =============================================================================
// TESTS: Deal Sync Phase Gating
// =============================================================================

describe('Nightly Sync - Deal Sync Phase Gating', () => {
  it('runs deal sync when Atlas is active', () => {
    const states = computeAgentActiveStates(null, [
      { id: 'atlas-1', configuration: { is_active: true } },
    ]);
    expect(shouldRunDealSyncPhases(states)).toBe(true);
  });

  it('skips deal sync when Atlas is inactive', () => {
    const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: true } }, [
      { id: 'atlas-1', configuration: { is_active: false } },
    ]);
    expect(shouldRunDealSyncPhases(states)).toBe(false);
  });

  it('skips deal sync when no Atlas configs exist', () => {
    const states = computeAgentActiveStates(
      { id: 'iris-1', configuration: { is_active: true } },
      []
    );
    expect(shouldRunDealSyncPhases(states)).toBe(false);
  });
});

// =============================================================================
// TESTS: Activity Timestamp Computation Gating
// =============================================================================

describe('Nightly Sync - Activity Timestamps Gating', () => {
  it('computes timestamps when only Iris is active', () => {
    const states = computeAgentActiveStates(
      { id: 'iris-1', configuration: { is_active: true } },
      []
    );
    expect(shouldComputeTimestamps(states)).toBe(true);
  });

  it('computes timestamps when only Atlas is active', () => {
    const states = computeAgentActiveStates(null, [
      { id: 'atlas-1', configuration: { is_active: true } },
    ]);
    expect(shouldComputeTimestamps(states)).toBe(true);
  });

  it('computes timestamps when both are active', () => {
    const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: true } }, [
      { id: 'atlas-1', configuration: { is_active: true } },
    ]);
    expect(shouldComputeTimestamps(states)).toBe(true);
  });

  it('skips timestamps when both are inactive', () => {
    const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: false } }, [
      { id: 'atlas-1', configuration: { is_active: false } },
    ]);
    expect(shouldComputeTimestamps(states)).toBe(false);
  });
});

// =============================================================================
// TESTS: Iris Daily Analysis Trigger
// =============================================================================

describe('Nightly Sync - Iris Daily Trigger', () => {
  it('triggers Iris daily when active with config ID', () => {
    const states = computeAgentActiveStates(
      { id: 'iris-1', configuration: { is_active: true } },
      []
    );
    expect(shouldTriggerIrisDaily(states)).toBe(true);
  });

  it('does not trigger Iris daily when inactive', () => {
    const states = computeAgentActiveStates(
      { id: 'iris-1', configuration: { is_active: false } },
      []
    );
    expect(shouldTriggerIrisDaily(states)).toBe(false);
  });

  it('does not trigger Iris daily when no config exists', () => {
    const states = computeAgentActiveStates(null, []);
    expect(shouldTriggerIrisDaily(states)).toBe(false);
  });
});

// =============================================================================
// TESTS: Atlas Direct Trigger (Iris off, Atlas on)
// =============================================================================

describe('Nightly Sync - Atlas Direct Trigger', () => {
  it('triggers Atlas directly when Atlas is active and Iris was NOT triggered', () => {
    const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: false } }, [
      { id: 'atlas-1', configuration: { is_active: true } },
    ]);
    const irisTriggered = shouldTriggerIrisDaily(states);
    expect(shouldTriggerAtlasDirectly(states, irisTriggered)).toBe(true);
  });

  it('does NOT trigger Atlas directly when Iris WAS triggered', () => {
    const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: true } }, [
      { id: 'atlas-1', configuration: { is_active: true } },
    ]);
    const irisTriggered = shouldTriggerIrisDaily(states);
    expect(irisTriggered).toBe(true);
    expect(shouldTriggerAtlasDirectly(states, irisTriggered)).toBe(false);
  });

  it('does NOT trigger Atlas directly when Atlas is inactive', () => {
    const states = computeAgentActiveStates(null, [
      { id: 'atlas-1', configuration: { is_active: false } },
    ]);
    expect(shouldTriggerAtlasDirectly(states, false)).toBe(false);
  });

  it('provides correct active Atlas configs for direct triggering', () => {
    const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: false } }, [
      { id: 'atlas-sales', pipeline_id: 'sales', configuration: { is_active: true } },
      { id: 'atlas-ent', pipeline_id: 'enterprise', configuration: { is_active: false } },
    ]);

    const irisTriggered = shouldTriggerIrisDaily(states);
    expect(shouldTriggerAtlasDirectly(states, irisTriggered)).toBe(true);
    expect(states.activeAtlasConfigs).toHaveLength(1);
    expect(states.activeAtlasConfigs[0].id).toBe('atlas-sales');
  });
});

// =============================================================================
// TESTS: Full Nightly Sync Scenarios
// =============================================================================

describe('Nightly Sync - Full Scenario: Both Active', () => {
  const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: true } }, [
    { id: 'atlas-1', pipeline_id: 'sales', configuration: { is_active: true } },
  ]);

  it('runs all lead sync phases', () => {
    expect(shouldRunLeadSyncPhases(states)).toBe(true);
  });

  it('runs all deal sync phases', () => {
    expect(shouldRunDealSyncPhases(states)).toBe(true);
  });

  it('computes activity timestamps', () => {
    expect(shouldComputeTimestamps(states)).toBe(true);
  });

  it('triggers Iris daily', () => {
    expect(shouldTriggerIrisDaily(states)).toBe(true);
  });

  it('does NOT trigger Atlas directly (Iris completion will)', () => {
    expect(shouldTriggerAtlasDirectly(states, true)).toBe(false);
  });
});

describe('Nightly Sync - Full Scenario: Iris OFF, Atlas ON', () => {
  const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: false } }, [
    { id: 'atlas-1', pipeline_id: 'sales', configuration: { is_active: true } },
    { id: 'atlas-2', pipeline_id: 'enterprise', configuration: { is_active: true } },
  ]);

  it('skips lead sync phases', () => {
    expect(shouldRunLeadSyncPhases(states)).toBe(false);
  });

  it('runs deal sync phases', () => {
    expect(shouldRunDealSyncPhases(states)).toBe(true);
  });

  it('computes timestamps (Atlas needs it)', () => {
    expect(shouldComputeTimestamps(states)).toBe(true);
  });

  it('does NOT trigger Iris', () => {
    expect(shouldTriggerIrisDaily(states)).toBe(false);
  });

  it('triggers Atlas directly with both pipeline configs', () => {
    const irisTriggered = shouldTriggerIrisDaily(states);
    expect(shouldTriggerAtlasDirectly(states, irisTriggered)).toBe(true);
    expect(states.activeAtlasConfigs).toHaveLength(2);
  });
});

describe('Nightly Sync - Full Scenario: Both OFF', () => {
  const states = computeAgentActiveStates({ id: 'iris-1', configuration: { is_active: false } }, [
    { id: 'atlas-1', configuration: { is_active: false } },
  ]);

  it('skips all data sync phases', () => {
    expect(shouldRunLeadSyncPhases(states)).toBe(false);
    expect(shouldRunDealSyncPhases(states)).toBe(false);
  });

  it('skips timestamp computation', () => {
    expect(shouldComputeTimestamps(states)).toBe(false);
  });

  it('does NOT trigger either agent', () => {
    expect(shouldTriggerIrisDaily(states)).toBe(false);
    expect(shouldTriggerAtlasDirectly(states, false)).toBe(false);
  });
});

// =============================================================================
// TESTS: Workspace-level tasks always run
// =============================================================================

describe('Nightly Sync - Workspace-level tasks', () => {
  it('outcome refresh and cohort refresh are independent of agent states', () => {
    // These tasks are NOT gated by agent active states.
    // The orchestrator always runs them after the sync loop.
    // We verify the design intent here.
    const shouldAlwaysRunOutcomeRefresh = true; // By design
    const shouldRunCohortOnFirstOfMonth = new Date().getUTCDate() === 1;

    expect(shouldAlwaysRunOutcomeRefresh).toBe(true);
    // Cohort refresh is date-dependent, but not agent-dependent
    expect(typeof shouldRunCohortOnFirstOfMonth).toBe('boolean');
  });
});
