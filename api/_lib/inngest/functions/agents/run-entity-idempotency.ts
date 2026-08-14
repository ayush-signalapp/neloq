export type RunEntityType = 'deal' | 'lead';

export type RunEntityClaimState = 'claimed' | 'already_processed' | 'already_claimed';

interface RunEntityRow {
  status: string | null;
  processed_at: string | null;
  updated_at: string | null;
}

export function deriveRunEntityClaimState(
  row: RunEntityRow | null
): RunEntityClaimState | 'retryable_failed' {
  if (!row) return 'already_claimed';
  if (row.status === 'processed' || !!row.processed_at) return 'already_processed';
  if (row.status === 'failed') return 'retryable_failed';
  return 'already_claimed';
}

const PROCESSING_LEASE_MS = 20 * 60 * 1000;

export function isRunEntityProcessingLeaseExpired(
  updatedAt: string | null,
  nowMs: number = Date.now()
): boolean {
  if (!updatedAt) return true;
  const updatedAtMs = new Date(updatedAt).getTime();
  if (Number.isNaN(updatedAtMs)) return true;
  return nowMs - updatedAtMs >= PROCESSING_LEASE_MS;
}

function isUniqueViolation(error: any): boolean {
  return error?.code === '23505';
}

async function getRunEntityRow(params: {
  supabase: any;
  agentRunId: string;
  entityType: RunEntityType;
  entityId: string;
}): Promise<RunEntityRow | null> {
  const { supabase, agentRunId, entityType, entityId } = params;
  const { data, error } = await (supabase as any)
    .from('agent_run_entities')
    .select('status, processed_at, updated_at')
    .eq('agent_run_id', agentRunId)
    .eq('entity_type', entityType)
    .eq('entity_id', entityId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to read agent_run_entities row: ${error.message}`);
  }

  return data as RunEntityRow | null;
}

export async function tryClaimRunEntity(params: {
  supabase: any;
  agentRunId: string;
  entityType: RunEntityType;
  entityId: string;
}): Promise<{ state: RunEntityClaimState }> {
  const { supabase, agentRunId, entityType, entityId } = params;
  const now = new Date().toISOString();

  const { error: insertError } = await (supabase as any).from('agent_run_entities').insert({
    agent_run_id: agentRunId,
    entity_type: entityType,
    entity_id: entityId,
    status: 'processing',
    started_at: now,
    updated_at: now,
  });

  if (!insertError) {
    return { state: 'claimed' };
  }

  if (!isUniqueViolation(insertError)) {
    throw new Error(`Failed to claim run entity: ${insertError.message}`);
  }

  const existingRow = await getRunEntityRow({
    supabase,
    agentRunId,
    entityType,
    entityId,
  });

  const existingState = deriveRunEntityClaimState(existingRow);
  if (existingState === 'already_processed') {
    return { state: 'already_processed' };
  }

  if (existingState === 'retryable_failed') {
    const { data: reclaimedRow, error: reclaimError } = await (supabase as any)
      .from('agent_run_entities')
      .update({
        status: 'processing',
        processed_at: null,
        error: null,
        started_at: now,
        updated_at: now,
      })
      .eq('agent_run_id', agentRunId)
      .eq('entity_type', entityType)
      .eq('entity_id', entityId)
      .eq('status', 'failed')
      .select('id')
      .maybeSingle();

    if (!reclaimError && reclaimedRow) {
      return { state: 'claimed' };
    }

    const latestRow = await getRunEntityRow({
      supabase,
      agentRunId,
      entityType,
      entityId,
    });

    return {
      state:
        deriveRunEntityClaimState(latestRow) === 'already_processed'
          ? 'already_processed'
          : 'already_claimed',
    };
  }

  // Recover stale in-flight rows (for abrupt worker crashes/timeouts)
  if (
    existingRow?.status === 'processing' &&
    isRunEntityProcessingLeaseExpired(existingRow.updated_at)
  ) {
    const { data: reclaimedStaleRow, error: reclaimStaleError } = await (supabase as any)
      .from('agent_run_entities')
      .update({
        status: 'processing',
        processed_at: null,
        error: null,
        started_at: now,
        updated_at: now,
      })
      .eq('agent_run_id', agentRunId)
      .eq('entity_type', entityType)
      .eq('entity_id', entityId)
      .eq('status', 'processing')
      .eq('updated_at', existingRow.updated_at)
      .select('id')
      .maybeSingle();

    if (!reclaimStaleError && reclaimedStaleRow) {
      return { state: 'claimed' };
    }
  }

  return { state: 'already_claimed' };
}

export async function markRunEntityProcessed(params: {
  supabase: any;
  agentRunId: string;
  entityType: RunEntityType;
  entityId: string;
}): Promise<void> {
  const { supabase, agentRunId, entityType, entityId } = params;
  const now = new Date().toISOString();

  const { error } = await (supabase as any)
    .from('agent_run_entities')
    .update({
      status: 'processed',
      processed_at: now,
      error: null,
      updated_at: now,
    })
    .eq('agent_run_id', agentRunId)
    .eq('entity_type', entityType)
    .eq('entity_id', entityId);

  if (error) {
    throw new Error(`Failed to mark run entity processed: ${error.message}`);
  }
}

export async function markRunEntityFailed(params: {
  supabase: any;
  agentRunId: string;
  entityType: RunEntityType;
  entityId: string;
  errorMessage: string;
}): Promise<void> {
  const { supabase, agentRunId, entityType, entityId, errorMessage } = params;
  const now = new Date().toISOString();

  const { error } = await (supabase as any)
    .from('agent_run_entities')
    .update({
      status: 'failed',
      error: errorMessage,
      updated_at: now,
    })
    .eq('agent_run_id', agentRunId)
    .eq('entity_type', entityType)
    .eq('entity_id', entityId);

  if (error) {
    throw new Error(`Failed to mark run entity failed: ${error.message}`);
  }
}
