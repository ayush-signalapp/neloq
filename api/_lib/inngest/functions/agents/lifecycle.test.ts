import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  buildChunkDispatchLifecycleResult,
  shouldFinalizeRunAfterChunk,
  extractOnFailureEventData,
  computeFailureDuration,
  shouldMarkRunAsFailed,
} from './lifecycle.js';

// =============================================================================
// TESTS: Chunk dispatch lifecycle
// =============================================================================

describe('resurrection lifecycle', () => {
  it('returns running status after chunk dispatch', () => {
    const result = buildChunkDispatchLifecycleResult({
      agentRunId: 'run-123',
      entityCount: 120,
      filteredCount: 70,
      chunksEmitted: 2,
      skippedCounts: { insufficient_activity: 50 },
    });

    expect(result).toEqual({
      agentRunId: 'run-123',
      status: 'running',
      entityCount: 120,
      filteredCount: 70,
      chunksEmitted: 2,
      skippedCounts: { insufficient_activity: 50 },
    });
  });

  it('finalizes only when all chunks are processed', () => {
    expect(shouldFinalizeRunAfterChunk({ processedCount: 2, totalChunks: 3 })).toBe(false);
    expect(shouldFinalizeRunAfterChunk({ processedCount: 3, totalChunks: 3 })).toBe(true);
    expect(shouldFinalizeRunAfterChunk({ processedCount: 4, totalChunks: 3 })).toBe(true);
  });

  it('treats null processedCount as 0', () => {
    expect(shouldFinalizeRunAfterChunk({ processedCount: null, totalChunks: 1 })).toBe(false);
  });
});

// =============================================================================
// TESTS: onFailure event data extraction
// =============================================================================

describe('extractOnFailureEventData', () => {
  it('extracts data from Inngest onFailure nested structure', () => {
    // Inngest wraps original event inside event.data.event.data
    const failureEventData = {
      event: {
        data: {
          workspaceId: 'ws-1',
          agentRunId: 'run-1',
          resurrectionCohortId: 'cohort-1',
        },
      },
      error: { message: 'something broke' },
    };

    const extracted = extractOnFailureEventData<{
      workspaceId: string;
      agentRunId: string;
      resurrectionCohortId: string;
    }>(failureEventData);

    expect(extracted.workspaceId).toBe('ws-1');
    expect(extracted.agentRunId).toBe('run-1');
    expect(extracted.resurrectionCohortId).toBe('cohort-1');
  });

  it('falls back to event.data itself when nested structure is absent', () => {
    const flatData = {
      workspaceId: 'ws-2',
      agentRunId: 'run-2',
    };

    const extracted = extractOnFailureEventData<{
      workspaceId: string;
      agentRunId: string;
    }>(flatData);

    expect(extracted.workspaceId).toBe('ws-2');
    expect(extracted.agentRunId).toBe('run-2');
  });

  it('returns empty object for null input', () => {
    expect(extractOnFailureEventData(null)).toEqual({});
  });

  it('returns empty object for undefined input', () => {
    expect(extractOnFailureEventData(undefined)).toEqual({});
  });

  it('returns empty object for non-object input', () => {
    expect(extractOnFailureEventData('string')).toEqual({});
    expect(extractOnFailureEventData(42)).toEqual({});
  });

  it('handles nested event with null data', () => {
    const data = { event: { data: null } };
    // Falls back to data itself since event.data is null (falsy)
    const extracted = extractOnFailureEventData(data);
    expect(extracted).toEqual(data);
  });

  it('handles deeply nested data correctly', () => {
    const data = {
      event: {
        data: {
          workspaceId: 'ws-deep',
          extra: { nested: true },
        },
      },
    };

    const extracted = extractOnFailureEventData<{
      workspaceId: string;
      extra: { nested: boolean };
    }>(data);
    expect(extracted.workspaceId).toBe('ws-deep');
    expect(extracted.extra).toEqual({ nested: true });
  });
});

// =============================================================================
// TESTS: Failure duration computation
// =============================================================================

describe('computeFailureDuration', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('computes duration from startedAt to now', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-18T12:00:00Z'));

    const duration = computeFailureDuration('2026-02-18T11:59:00Z');
    expect(duration).toBe(60_000); // 1 minute
  });

  it('falls back to createdAt when startedAt is null', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-18T12:00:00Z'));

    const duration = computeFailureDuration(null, '2026-02-18T11:58:00Z');
    expect(duration).toBe(120_000); // 2 minutes
  });

  it('returns 0 when both timestamps are null', () => {
    expect(computeFailureDuration(null, null)).toBe(0);
  });

  it('returns 0 when both timestamps are undefined', () => {
    expect(computeFailureDuration(undefined, undefined)).toBe(0);
  });

  it('clamps negative durations to 0', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-18T10:00:00Z'));

    // Start time is in the future — should clamp to 0
    const duration = computeFailureDuration('2026-02-18T12:00:00Z');
    expect(duration).toBe(0);
  });

  it('prefers startedAt over createdAt when both provided', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-18T12:00:00Z'));

    const duration = computeFailureDuration('2026-02-18T11:59:30Z', '2026-02-18T11:50:00Z');
    expect(duration).toBe(30_000); // Uses startedAt (30s ago), not createdAt (10m ago)
  });
});

// =============================================================================
// TESTS: Run status failure guard
// =============================================================================

describe('shouldMarkRunAsFailed', () => {
  it('returns true for running status', () => {
    expect(shouldMarkRunAsFailed('running')).toBe(true);
  });

  it('returns true for pending status', () => {
    expect(shouldMarkRunAsFailed('pending')).toBe(true);
  });

  it('returns true for null status', () => {
    expect(shouldMarkRunAsFailed(null)).toBe(true);
  });

  it('returns true for undefined status', () => {
    expect(shouldMarkRunAsFailed(undefined)).toBe(true);
  });

  it('returns false for completed status (should not overwrite)', () => {
    expect(shouldMarkRunAsFailed('completed')).toBe(false);
  });

  it('returns false for failed status (already failed, idempotent)', () => {
    expect(shouldMarkRunAsFailed('failed')).toBe(false);
  });

  it('returns true for any other non-terminal status', () => {
    expect(shouldMarkRunAsFailed('queued')).toBe(true);
    expect(shouldMarkRunAsFailed('processing')).toBe(true);
    expect(shouldMarkRunAsFailed('initializing')).toBe(true);
  });
});
