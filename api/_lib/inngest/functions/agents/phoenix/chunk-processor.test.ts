// @vitest-environment node

/**
 * Phoenix Chunk Processor — Event Emission & Lifecycle Tests
 *
 * Tests pure event-building logic and finalization guards.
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

describe('Phoenix completion event emission', () => {
  const baseRunData: RunData = {
    started_at: '2026-02-07T10:00:00Z',
    records_total: 100,
    records_processed: 80,
    findings_created: 12,
    status: 'running',
    cohort_name: 'Closed Lost Q4 2025',
    triggered_by_user_id: 'user-abc-123',
  };

  it('builds correct completion event with all fields', () => {
    const event = buildCompletionEvent(
      baseRunData,
      'ws-123',
      'run-456',
      'cohort-789',
      'deal_resurrection'
    );

    expect(event).toEqual({
      workspaceId: 'ws-123',
      agentRunId: 'run-456',
      resurrectionCohortId: 'cohort-789',
      cohortName: 'Closed Lost Q4 2025',
      agentType: 'deal_resurrection',
      triggeredByUserId: 'user-abc-123',
      findingsCreated: 12,
    });
  });

  it('does NOT emit when run is already failed (dedup guard)', () => {
    const failedRunData = { ...baseRunData, status: 'failed' };
    const event = buildCompletionEvent(
      failedRunData,
      'ws-123',
      'run-456',
      'cohort-789',
      'deal_resurrection'
    );

    expect(event).toBeNull();
  });

  it('does NOT emit when runData is null', () => {
    const event = buildCompletionEvent(
      null,
      'ws-123',
      'run-456',
      'cohort-789',
      'deal_resurrection'
    );
    expect(event).toBeNull();
  });

  it('defaults cohort_name to empty string when null', () => {
    const runData = { ...baseRunData, cohort_name: null };
    const event = buildCompletionEvent(
      runData,
      'ws-123',
      'run-456',
      'cohort-789',
      'deal_resurrection'
    );

    expect(event?.cohortName).toBe('');
  });

  it('defaults triggered_by_user_id to empty string when null', () => {
    const runData = { ...baseRunData, triggered_by_user_id: null };
    const event = buildCompletionEvent(
      runData,
      'ws-123',
      'run-456',
      'cohort-789',
      'deal_resurrection'
    );

    expect(event?.triggeredByUserId).toBe('');
  });

  it('defaults findings_created to 0 when null', () => {
    const runData = { ...baseRunData, findings_created: null };
    const event = buildCompletionEvent(
      runData,
      'ws-123',
      'run-456',
      'cohort-789',
      'deal_resurrection'
    );

    expect(event?.findingsCreated).toBe(0);
  });

  it('always sets agentType to deal_resurrection for Phoenix', () => {
    const event = buildCompletionEvent(
      baseRunData,
      'ws-123',
      'run-456',
      'cohort-789',
      'deal_resurrection'
    );
    expect(event?.agentType).toBe('deal_resurrection');
  });

  it('emits when run status is running', () => {
    const event = buildCompletionEvent(
      baseRunData,
      'ws-123',
      'run-456',
      'cohort-789',
      'deal_resurrection'
    );
    expect(event).not.toBeNull();
  });

  it('emits when run status is completed (idempotent)', () => {
    const completedRunData = { ...baseRunData, status: 'completed' };
    const event = buildCompletionEvent(
      completedRunData,
      'ws-123',
      'run-456',
      'cohort-789',
      'deal_resurrection'
    );
    expect(event).not.toBeNull();
  });
});

// =============================================================================
// TESTS: Failure Event
// =============================================================================

describe('Phoenix failure event emission', () => {
  it('builds correct failure event with all fields', () => {
    const event = buildFailureEvent('ws-123', 'run-456', 'cohort-789', 'deal_resurrection');

    expect(event).toEqual({
      workspaceId: 'ws-123',
      agentRunId: 'run-456',
      resurrectionCohortId: 'cohort-789',
      agentType: 'deal_resurrection',
    });
  });

  it('does NOT emit when workspaceId is missing', () => {
    const event = buildFailureEvent(undefined, 'run-456', 'cohort-789', 'deal_resurrection');
    expect(event).toBeNull();
  });

  it('does NOT emit when agentRunId is missing', () => {
    const event = buildFailureEvent('ws-123', undefined, 'cohort-789', 'deal_resurrection');
    expect(event).toBeNull();
  });

  it('sets resurrectionCohortId to undefined when missing', () => {
    const event = buildFailureEvent('ws-123', 'run-456', undefined, 'deal_resurrection');
    expect(event?.resurrectionCohortId).toBeUndefined();
  });

  it('sets resurrectionCohortId to undefined when empty string', () => {
    const event = buildFailureEvent('ws-123', 'run-456', '', 'deal_resurrection');
    expect(event?.resurrectionCohortId).toBeUndefined();
  });

  it('always sets agentType to deal_resurrection for Phoenix', () => {
    const event = buildFailureEvent('ws-123', 'run-456', 'cohort-789', 'deal_resurrection');
    expect(event?.agentType).toBe('deal_resurrection');
  });
});

// =============================================================================
// TESTS: Chunk finalization guard
// =============================================================================

describe('Chunk finalization guard', () => {
  it('only the last chunk should trigger finalization', () => {
    const totalChunks = 3;

    expect(shouldFinalizeRunAfterChunk({ processedCount: 2, totalChunks })).toBe(false);
    expect(shouldFinalizeRunAfterChunk({ processedCount: 3, totalChunks })).toBe(true);
    expect(shouldFinalizeRunAfterChunk({ processedCount: 4, totalChunks })).toBe(true); // idempotent
  });

  it('handles null processedCount (defaults to 0)', () => {
    expect(shouldFinalizeRunAfterChunk({ processedCount: null, totalChunks: 3 })).toBe(false);
  });

  it('handles undefined processedCount', () => {
    expect(shouldFinalizeRunAfterChunk({ processedCount: undefined, totalChunks: 3 })).toBe(false);
  });
});
