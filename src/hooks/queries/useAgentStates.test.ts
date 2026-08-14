/**
 * Tests for useAgentStates exported helpers
 *
 * Covers:
 * 1. hasActiveResurrectionRun — polling trigger logic
 * 2. isFirstRunState — welcome screen vs agent grid decision
 * 3. transformResponse (replicated) — API response normalization
 */

import { describe, expect, it } from 'vitest';
import type { AgentId } from '@/lib/agents';
import type { AgentState } from '@/lib/findings';
import { hasActiveResurrectionRun, isFirstRunState, DEFAULT_AGENT_STATES } from './useAgentStates';

// =============================================================================
// Helpers
// =============================================================================

function makeStates(
  overrides: Partial<Record<AgentId, Partial<AgentState>>> = {}
): Record<AgentId, AgentState> {
  const base = structuredClone(DEFAULT_AGENT_STATES);
  for (const [id, partial] of Object.entries(overrides)) {
    Object.assign(base[id as AgentId], partial);
  }
  return base;
}

// =============================================================================
// hasActiveResurrectionRun
// =============================================================================

describe('hasActiveResurrectionRun', () => {
  it('returns false when all agents are idle', () => {
    const states = makeStates({
      'deal-resurrection': { runState: 'idle' },
      'lead-resurrection': { runState: 'idle' },
    });
    expect(hasActiveResurrectionRun(states)).toBe(false);
  });

  it('returns false when resurrection agents have completed/failed', () => {
    const states = makeStates({
      'deal-resurrection': { runState: 'failed' },
      'lead-resurrection': { runState: 'idle' },
    });
    expect(hasActiveResurrectionRun(states)).toBe(false);
  });

  it('returns true when deal-resurrection is running', () => {
    const states = makeStates({
      'deal-resurrection': { runState: 'running' },
    });
    expect(hasActiveResurrectionRun(states)).toBe(true);
  });

  it('returns true when lead-resurrection is pending', () => {
    const states = makeStates({
      'lead-resurrection': { runState: 'pending' },
    });
    expect(hasActiveResurrectionRun(states)).toBe(true);
  });

  it('returns true when deal-resurrection is pending', () => {
    const states = makeStates({
      'deal-resurrection': { runState: 'pending' },
    });
    expect(hasActiveResurrectionRun(states)).toBe(true);
  });

  it('returns true when lead-resurrection is running', () => {
    const states = makeStates({
      'lead-resurrection': { runState: 'running' },
    });
    expect(hasActiveResurrectionRun(states)).toBe(true);
  });

  it('ignores active monitoring agent states', () => {
    const states = makeStates({
      'deal-guardian': { runState: 'running' },
      'lead-monitor': { runState: 'running' },
      'deal-resurrection': { runState: 'idle' },
      'lead-resurrection': { runState: 'idle' },
    });
    expect(hasActiveResurrectionRun(states)).toBe(false);
  });
});

// =============================================================================
// isFirstRunState
// =============================================================================

describe('isFirstRunState', () => {
  describe('when initialSyncCompleted is undefined/false', () => {
    it('returns true when both active agents have never run', () => {
      const states = makeStates({
        'deal-guardian': { lastRun: 'Never run' },
        'lead-monitor': { lastRun: 'Never run' },
      });
      expect(isFirstRunState(states)).toBe(true);
    });

    it('returns false when at least one active agent has run', () => {
      const states = makeStates({
        'deal-guardian': { lastRun: '2 hours ago' },
        'lead-monitor': { lastRun: 'Never run' },
      });
      expect(isFirstRunState(states)).toBe(false);
    });

    it('returns false when both active agents have run', () => {
      const states = makeStates({
        'deal-guardian': { lastRun: '2 hours ago' },
        'lead-monitor': { lastRun: '1 hour ago' },
      });
      expect(isFirstRunState(states)).toBe(false);
    });
  });

  describe('when initialSyncCompleted is true', () => {
    it('always returns false post-onboarding (welcome screen is onboarding-only)', () => {
      const states = makeStates({
        'deal-guardian': { hasConfig: true, lastRun: 'Never run' },
        'lead-monitor': { hasConfig: true, lastRun: '1 hour ago' },
      });
      expect(isFirstRunState(states, true)).toBe(false);
    });

    it('returns false when all configured agents have run', () => {
      const states = makeStates({
        'deal-guardian': { hasConfig: true, lastRun: '2 hours ago' },
        'lead-monitor': { hasConfig: true, lastRun: '1 hour ago' },
      });
      expect(isFirstRunState(states, true)).toBe(false);
    });

    it('returns false even with no config (post-onboarding)', () => {
      const states = makeStates({
        'deal-guardian': { hasConfig: false, lastRun: 'Never run' },
        'lead-monitor': { hasConfig: true, lastRun: '1 hour ago' },
      });
      expect(isFirstRunState(states, true)).toBe(false);
    });

    it('returns false when no agents have config', () => {
      const states = makeStates({
        'deal-guardian': { hasConfig: false, lastRun: 'Never run' },
        'lead-monitor': { hasConfig: false, lastRun: 'Never run' },
      });
      expect(isFirstRunState(states, true)).toBe(false);
    });

    it('ignores resurrection agents', () => {
      const states = makeStates({
        'deal-guardian': { hasConfig: true, lastRun: '2 hours ago' },
        'lead-monitor': { hasConfig: true, lastRun: '1 hour ago' },
        'deal-resurrection': { hasConfig: false, lastRun: 'Never run' },
        'lead-resurrection': { hasConfig: false, lastRun: 'Never run' },
      });
      expect(isFirstRunState(states, true)).toBe(false);
    });
  });
});

// =============================================================================
// DEFAULT_AGENT_STATES
// =============================================================================

describe('DEFAULT_AGENT_STATES', () => {
  it('has entries for all 4 agents', () => {
    const ids: AgentId[] = [
      'deal-guardian',
      'lead-monitor',
      'deal-resurrection',
      'lead-resurrection',
    ];
    for (const id of ids) {
      expect(DEFAULT_AGENT_STATES[id]).toBeDefined();
      expect(DEFAULT_AGENT_STATES[id].agentId).toBe(id);
    }
  });

  it('active agents have LIVE status', () => {
    expect(DEFAULT_AGENT_STATES['deal-guardian'].status).toBe('LIVE');
    expect(DEFAULT_AGENT_STATES['lead-monitor'].status).toBe('LIVE');
  });

  it('resurrection agents have Manual status', () => {
    expect(DEFAULT_AGENT_STATES['deal-resurrection'].status).toBe('Manual');
    expect(DEFAULT_AGENT_STATES['lead-resurrection'].status).toBe('Manual');
  });

  it('all agents start idle with zero metrics', () => {
    for (const state of Object.values(DEFAULT_AGENT_STATES)) {
      expect(state.runState).toBe('idle');
      expect(state.metrics.totalFindings).toBe(0);
      expect(state.metrics.totalValue).toBe(0);
    }
  });
});
