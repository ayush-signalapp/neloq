/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ChunkDispatchLifecycleResult {
  agentRunId: string;
  status: 'running';
  entityCount: number;
  filteredCount: number;
  chunksEmitted: number;
  skippedCounts: Record<string, number>;
}

export function buildChunkDispatchLifecycleResult(params: {
  agentRunId: string;
  entityCount: number;
  filteredCount: number;
  chunksEmitted: number;
  skippedCounts: Record<string, number>;
}): ChunkDispatchLifecycleResult {
  return {
    agentRunId: params.agentRunId,
    status: 'running',
    entityCount: params.entityCount,
    filteredCount: params.filteredCount,
    chunksEmitted: params.chunksEmitted,
    skippedCounts: params.skippedCounts,
  };
}

export function shouldFinalizeRunAfterChunk(params: {
  processedCount: number | null | undefined;
  totalChunks: number;
}): boolean {
  return (params.processedCount || 0) >= params.totalChunks;
}

// =============================================================================
// CHUNK PROCESSOR EVENT HELPERS — shared by Phoenix and Ember
// =============================================================================

/** @internal Exported for testing only */
export interface RunData {
  started_at: string;
  records_total: number | null;
  records_processed: number | null;
  findings_created: number | null;
  status: string | null;
  cohort_name: string | null;
  triggered_by_user_id: string | null;
}

type ResurrectionAgentType = 'deal_resurrection' | 'lead_resurrection';

/** @internal Exported for testing only */
export interface CompletionEventData {
  workspaceId: string;
  agentRunId: string;
  resurrectionCohortId: string;
  cohortName: string;
  agentType: ResurrectionAgentType;
  triggeredByUserId: string;
  findingsCreated: number;
}

/** @internal Exported for testing only */
export interface FailureEventData {
  workspaceId: string;
  agentRunId: string;
  resurrectionCohortId: string | undefined;
  agentType: ResurrectionAgentType;
}

/**
 * Build event data for resurrection/run-completed emission.
 * Returns null if the run shouldn't emit (already failed, or missing data).
 * @internal Exported for testing only
 */
export function buildCompletionEvent(
  runData: RunData | null,
  workspaceId: string,
  agentRunId: string,
  resurrectionCohortId: string,
  agentType: ResurrectionAgentType
): CompletionEventData | null {
  if (!runData) return null;
  if (runData.status === 'failed') return null;

  return {
    workspaceId,
    agentRunId,
    resurrectionCohortId,
    cohortName: runData.cohort_name || '',
    agentType,
    triggeredByUserId: runData.triggered_by_user_id || '',
    findingsCreated: runData.findings_created || 0,
  };
}

/**
 * Build event data for resurrection/run-failed emission.
 * Returns null if required fields are missing.
 * @internal Exported for testing only
 */
export function buildFailureEvent(
  workspaceId: string | undefined,
  agentRunId: string | undefined,
  resurrectionCohortId: string | undefined,
  agentType: ResurrectionAgentType
): FailureEventData | null {
  if (!workspaceId || !agentRunId) return null;

  return {
    workspaceId,
    agentRunId,
    resurrectionCohortId: resurrectionCohortId || undefined,
    agentType,
  };
}

// =============================================================================
// ON-FAILURE EVENT DATA EXTRACTION
// =============================================================================

/**
 * Extract event data from an Inngest onFailure event.
 *
 * Inngest wraps the original event inside `event.data.event.data` for onFailure
 * handlers. This helper safely extracts data from the nested structure, falling
 * back to `event.data` itself for edge cases.
 *
 * @internal Exported for testing only
 */
export function extractOnFailureEventData<T extends Record<string, unknown>>(
  eventData: unknown
): Partial<T> {
  if (!eventData || typeof eventData !== 'object') return {} as Partial<T>;

  const data = eventData as Record<string, any>;
  const nested = data?.event?.data;

  if (nested && typeof nested === 'object') {
    return nested as Partial<T>;
  }

  return data as Partial<T>;
}

/**
 * Compute duration in milliseconds from a start anchor to now.
 * Returns 0 if the anchor is missing or invalid.
 *
 * @internal Exported for testing only
 */
export function computeFailureDuration(
  startedAt: string | null | undefined,
  createdAt?: string | null
): number {
  const anchor = startedAt || createdAt;
  if (!anchor) return 0;
  const ms = Date.now() - new Date(anchor).getTime();
  return Math.max(0, ms);
}

/**
 * Determine whether an agent run status should be updated to 'failed'.
 * Returns false for terminal states (completed, failed) — these should not be
 * overwritten.
 *
 * @internal Exported for testing only
 */
export function shouldMarkRunAsFailed(currentStatus: string | null | undefined): boolean {
  if (!currentStatus) return true;
  return currentStatus !== 'completed' && currentStatus !== 'failed';
}
