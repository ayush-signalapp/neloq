// @vitest-environment node

/**
 * Ember Chunk Processor — Event Emission & Lifecycle Tests
 *
 * Mirrors Phoenix tests but verifies lead_resurrection agent type.
 * All helpers imported from shared lifecycle module (no replicated logic).
 */

import { describe, expect, it } from 'vitest';
import {
  buildCompletionEvent,
  buildFailureEvent,
  shouldFinalizeRunAfterChunk,
  type RunData,
} from '../lifecycle.js';

// =============================================================================
// TESTS: Completion Event
// =============================================================================

describe('Ember completion event emission', () => {
  const baseRunData: RunData = {
    started_at: '2026-02-07T10:00:00Z',
    records_total: 200,
    records_processed: 150,
    findings_created: 23,
    status: 'running',
    cohort_name: 'Stale Leads January 2026',
    triggered_by_user_id: 'user-xyz-789',
  };

  it('builds correct completion event with lead_resurrection type', () => {
    const event = buildCompletionEvent(
      baseRunData,
      'ws-123',
      'run-456',
      'cohort-789',
      'lead_resurrection'
    );

    expect(event).toEqual({
      workspaceId: 'ws-123',
      agentRunId: 'run-456',
      resurrectionCohortId: 'cohort-789',
      cohortName: 'Stale Leads January 2026',
      agentType: 'lead_resurrection',
      triggeredByUserId: 'user-xyz-789',
      findingsCreated: 23,
    });
  });

  it('does NOT emit when run is already failed', () => {
    const failedRunData = { ...baseRunData, status: 'failed' };
    const event = buildCompletionEvent(
      failedRunData,
      'ws-123',
      'run-456',
      'cohort-789',
      'lead_resurrection'
    );
    expect(event).toBeNull();
  });

  it('always sets agentType to lead_resurrection', () => {
    const event = buildCompletionEvent(
      baseRunData,
      'ws-123',
      'run-456',
      'cohort-789',
      'lead_resurrection'
    );
    expect(event?.agentType).toBe('lead_resurrection');
  });

  it('handles null findings_created', () => {
    const runData = { ...baseRunData, findings_created: null };
    const event = buildCompletionEvent(
      runData,
      'ws-123',
      'run-456',
      'cohort-789',
      'lead_resurrection'
    );
    expect(event?.findingsCreated).toBe(0);
  });

  it('does NOT emit when runData is null', () => {
    const event = buildCompletionEvent(
      null,
      'ws-123',
      'run-456',
      'cohort-789',
      'lead_resurrection'
    );
    expect(event).toBeNull();
  });
});

// =============================================================================
// TESTS: Failure Event
// =============================================================================

describe('Ember failure event emission', () => {
  it('builds correct failure event with lead_resurrection type', () => {
    const event = buildFailureEvent('ws-123', 'run-456', 'cohort-789', 'lead_resurrection');

    expect(event).toEqual({
      workspaceId: 'ws-123',
      agentRunId: 'run-456',
      resurrectionCohortId: 'cohort-789',
      agentType: 'lead_resurrection',
    });
  });

  it('always sets agentType to lead_resurrection', () => {
    const event = buildFailureEvent('ws-123', 'run-456', 'cohort-789', 'lead_resurrection');
    expect(event?.agentType).toBe('lead_resurrection');
  });

  it('does NOT emit when workspaceId is missing', () => {
    const event = buildFailureEvent(undefined, 'run-456', 'cohort-789', 'lead_resurrection');
    expect(event).toBeNull();
  });

  it('does NOT emit when agentRunId is missing', () => {
    const event = buildFailureEvent('ws-123', undefined, 'cohort-789', 'lead_resurrection');
    expect(event).toBeNull();
  });
});

// =============================================================================
// TESTS: Phoenix vs Ember agent type difference
// =============================================================================

describe('Ember vs Phoenix agent type', () => {
  const runData: RunData = {
    started_at: '2026-02-07T10:00:00Z',
    records_total: 50,
    records_processed: 40,
    findings_created: 5,
    status: 'running',
    cohort_name: 'Test Cohort',
    triggered_by_user_id: 'user-123',
  };

  it('Ember uses lead_resurrection, not deal_resurrection', () => {
    const event = buildCompletionEvent(runData, 'ws', 'run', 'cohort', 'lead_resurrection');
    expect(event?.agentType).toBe('lead_resurrection');
    expect(event?.agentType).not.toBe('deal_resurrection');
  });

  it('Phoenix uses deal_resurrection, not lead_resurrection', () => {
    const event = buildCompletionEvent(runData, 'ws', 'run', 'cohort', 'deal_resurrection');
    expect(event?.agentType).toBe('deal_resurrection');
    expect(event?.agentType).not.toBe('lead_resurrection');
  });
});

// =============================================================================
// TESTS: Chunk finalization guard (via shared lifecycle)
// =============================================================================

describe('Ember chunk finalization guard', () => {
  it('triggers finalization when all chunks complete', () => {
    expect(shouldFinalizeRunAfterChunk({ processedCount: 5, totalChunks: 5 })).toBe(true);
  });

  it('does not trigger when chunks remain', () => {
    expect(shouldFinalizeRunAfterChunk({ processedCount: 3, totalChunks: 5 })).toBe(false);
  });

  it('handles null processedCount', () => {
    expect(shouldFinalizeRunAfterChunk({ processedCount: null, totalChunks: 1 })).toBe(false);
  });
});
