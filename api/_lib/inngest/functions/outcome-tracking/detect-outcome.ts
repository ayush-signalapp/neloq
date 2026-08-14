/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Outcome Detection Logic
 *
 * Determines entity-level outcomes by comparing current CRM state
 * to the entity_snapshot_at_flag stored when the finding was created.
 *
 * Priority order (highest wins):
 *   won > reopened > progressed > engaged > dismissed > no_activity > still_flagged
 */

import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { fetchAllRows } from '../initial-sync/utils.js';

// =============================================================================
// TYPES
// =============================================================================

export type EntityOutcome =
  | 'won'
  | 'reopened'
  | 'progressed'
  | 'engaged'
  | 'dismissed'
  | 'no_activity'
  | 'still_flagged';

/** @internal Exported for unit testing */
export const OUTCOME_PRIORITY: Record<EntityOutcome, number> = {
  won: 7,
  reopened: 6,
  progressed: 5,
  engaged: 4,
  dismissed: 3,
  no_activity: 2,
  still_flagged: 1,
};

export interface EntitySnapshot {
  stage?: string;
  stage_order?: number;
  amount?: number;
  status?: string;
  lifecyclestage?: string;
  last_activity_at?: string;
  pipeline?: string;
  engagement_score?: number;
  company_name?: string;
}

export interface FindingForOutcome {
  id: string;
  deal_id: string | null;
  lead_id: string | null;
  entity_type: string;
  status: string;
  created_at: string;
  entity_snapshot_at_flag: EntitySnapshot | null;
}

export interface DealState {
  id: string;
  stage: string | null;
  amount: number | null;
  last_human_activity_at: string | null;
  is_closed_won: boolean;
  is_closed_lost: boolean;
}

export interface LeadState {
  id: string;
  status: string | null;
  lifecyclestage: string | null;
  last_human_activity_at: string | null;
}

// =============================================================================
// PURE OUTCOME DETERMINATION LOGIC (extracted for unit testing)
// =============================================================================

/**
 * Determine the outcome for a single deal entity.
 * @internal Exported for unit testing
 */
export function determineDealOutcome(
  deal: DealState,
  snapshot: EntitySnapshot | null,
  findingCreatedAt: string,
  allDismissed: boolean,
  hasActiveFindings: boolean,
  nowMs: number = Date.now()
): EntityOutcome {
  if (deal.is_closed_won) return 'won';
  if (snapshot?.stage && deal.stage && deal.stage !== snapshot.stage) return 'progressed';
  if (allDismissed) return 'dismissed';
  if (
    deal.last_human_activity_at &&
    findingCreatedAt &&
    new Date(deal.last_human_activity_at) <= new Date(findingCreatedAt) &&
    nowMs - new Date(findingCreatedAt).getTime() > 14 * 24 * 60 * 60 * 1000
  )
    return 'no_activity';
  if (
    deal.last_human_activity_at &&
    findingCreatedAt &&
    new Date(deal.last_human_activity_at) > new Date(findingCreatedAt)
  )
    return 'engaged';
  return 'still_flagged';
}

/**
 * Determine the outcome for a single lead entity.
 * @internal Exported for unit testing
 */
export function determineLeadOutcome(
  lead: LeadState,
  snapshot: EntitySnapshot | null,
  findingCreatedAt: string,
  allDismissed: boolean,
  hasActiveFindings: boolean,
  nowMs: number = Date.now()
): EntityOutcome {
  const wonLifecyclestages = ['opportunity', 'customer'];
  const _outcome: EntityOutcome = 'still_flagged';

  // Check for "won" via lifecyclestage (opportunity/customer)
  if (lead.lifecyclestage && wonLifecyclestages.includes(lead.lifecyclestage.toLowerCase())) {
    const snapshotLifecyclestage = snapshot?.lifecyclestage;
    if (snapshotLifecyclestage !== undefined && snapshotLifecyclestage !== null) {
      if (!wonLifecyclestages.includes(snapshotLifecyclestage.toLowerCase())) {
        return 'won';
      }
    }
  }

  // Remaining checks
  if (snapshot?.status && lead.status && lead.status !== snapshot.status) return 'progressed';
  if (allDismissed) return 'dismissed';
  if (
    lead.last_human_activity_at &&
    findingCreatedAt &&
    new Date(lead.last_human_activity_at) > new Date(findingCreatedAt)
  )
    return 'engaged';
  if (
    lead.last_human_activity_at &&
    findingCreatedAt &&
    new Date(lead.last_human_activity_at) <= new Date(findingCreatedAt) &&
    nowMs - new Date(findingCreatedAt).getTime() > 14 * 24 * 60 * 60 * 1000
  )
    return 'no_activity';
  return 'still_flagged';
}

/**
 * Count entities where at least one finding has owner_notified_at set.
 * @internal Exported for unit testing
 */
export function computeNotifiedCount(entityMap: Map<string, FindingForOutcome[]>): number {
  let count = 0;
  for (const [, entityFindings] of entityMap) {
    if (entityFindings.some((f: any) => f.owner_notified_at != null)) {
      count++;
    }
  }
  return count;
}

// =============================================================================
// ACTIVE MONITORING OUTCOME DETECTION
// =============================================================================

/**
 * Detect outcomes for active monitoring findings (Atlas/Iris) in a given month.
 * Returns entity-level outcome counts (deduped by entity).
 */
export async function detectActiveMonitoringOutcomes(
  workspaceId: string,
  agentType: 'active_deal_guardian' | 'active_lead_monitor',
  monthStart: string, // e.g. '2026-01-01'
  /** Optional: pre-filtered config IDs for per-pipeline computation. If omitted, fetches all configs for the agent_type. */
  preFilteredConfigIds?: string[]
): Promise<{
  monitored: number;
  flagged: number;
  notified: number;
  dismissed: number;
  progressed: number;
  engaged: number;
  won: number;
  still_flagged: number;
  no_activity: number;
  total_value_flagged: number;
  total_value_won: number;
}> {
  const EMPTY_RESULT = {
    monitored: 0,
    flagged: 0,
    notified: 0,
    dismissed: 0,
    progressed: 0,
    engaged: 0,
    won: 0,
    still_flagged: 0,
    no_activity: 0,
    total_value_flagged: 0,
    total_value_won: 0,
  };

  const supabase = await createWorkspaceScopedClient(workspaceId);
  const isDeal = agentType === 'active_deal_guardian';

  // Determine config IDs: use pre-filtered if provided, otherwise fetch all for agent type
  let configIds: string[];

  if (preFilteredConfigIds !== undefined) {
    if (preFilteredConfigIds.length === 0) return EMPTY_RESULT;
    configIds = preFilteredConfigIds;
  } else {
    const { data: configs } = await supabase
      .from('agent_configurations')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('agent_type', agentType);

    if (!configs || configs.length === 0) return EMPTY_RESULT;
    configIds = configs.map((c) => c.id);
  }

  // Get all findings for this month and agent type
  // Uses fetchAllRows to paginate past PostgREST max_rows (1,000).
  // A workspace can have 4,000+ findings per month; without pagination,
  // PostgREST silently truncates the result set.
  const findings = await fetchAllRows<any>(
    (from, to) =>
      supabase
        .from('findings')
        .select(
          'id, deal_id, lead_id, entity_type, status, created_at, entity_snapshot_at_flag, owner_notified_at'
        )
        .eq('workspace_id', workspaceId)
        .eq('flagged_month_start', monthStart)
        .in('agent_configuration_id', configIds)
        .neq('current_signal', 'not_flagged')
        .range(from, to) as any
  );

  if (findings.length === 0) {
    return {
      monitored: 0,
      flagged: 0,
      notified: 0,
      dismissed: 0,
      progressed: 0,
      engaged: 0,
      won: 0,
      still_flagged: 0,
      no_activity: 0,
      total_value_flagged: 0,
      total_value_won: 0,
    };
  }

  // Calculate monitored count from decision_traces
  // This counts unique entities that were analyzed (regardless of flag decision)
  const monthEnd = new Date(monthStart);
  monthEnd.setMonth(monthEnd.getMonth() + 1);

  // Get agent runs for this month
  const { data: runs } = await supabase
    .from('agent_runs')
    .select('id')
    .in('agent_configuration_id', configIds)
    .gte('started_at', monthStart)
    .lt('started_at', monthEnd.toISOString().split('T')[0]);

  let monitoredCount = 0;
  if (runs && runs.length > 0) {
    const runIds = runs.map((r) => r.id);
    const { data, error: rpcError } = await (supabase as any).rpc(
      'count_distinct_monitored_entities',
      {
        p_workspace_id: workspaceId,
        p_run_ids: runIds,
      }
    );
    if (rpcError) {
      console.error('[Outcome Tracker] Failed to count monitored entities:', rpcError);
      // Fall back to 0 rather than throwing — monitored count is informational
    }
    monitoredCount = typeof data === 'number' ? data : 0;
  }

  // Group findings by entity ID
  const entityMap = new Map<string, FindingForOutcome[]>();
  for (const f of findings as any[]) {
    const entityId = f.deal_id || f.lead_id;
    if (!entityId) continue;
    if (!entityMap.has(entityId)) entityMap.set(entityId, []);
    entityMap.get(entityId)!.push(f as FindingForOutcome);
  }

  // Get current states for all entities
  const entityIds = Array.from(entityMap.keys());
  const dealStates = new Map<string, DealState>();
  const leadStates = new Map<string, LeadState>();

  if (isDeal) {
    const { data: deals } = await supabase
      .from('deals')
      .select('id, stage, amount, last_human_activity_at')
      .in('id', entityIds);

    for (const d of deals || []) {
      dealStates.set(d.id, {
        ...d,
        is_closed_won:
          (d.stage || '').toLowerCase().includes('closedwon') ||
          (d.stage || '').toLowerCase() === 'closed won',
        is_closed_lost:
          (d.stage || '').toLowerCase().includes('closedlost') ||
          (d.stage || '').toLowerCase() === 'closed lost',
      });
    }
  } else {
    const { data: leads } = await supabase
      .from('leads')
      .select('id, status, lifecyclestage, last_human_activity_at')
      .in('id', entityIds);

    for (const l of leads || []) {
      leadStates.set(l.id, l);
    }
  }

  // Determine outcome for each entity
  const outcomes: EntityOutcome[] = [];
  const entityOutcomeMap = new Map<string, EntityOutcome>();
  let totalValueFlagged = 0;
  let totalValueWon = 0;

  for (const [entityId, entityFindings] of entityMap) {
    // Get earliest finding for snapshot comparison
    const earliest = entityFindings.reduce((a, b) =>
      new Date(a.created_at) < new Date(b.created_at) ? a : b
    );
    const snapshot = earliest.entity_snapshot_at_flag;

    let outcome: EntityOutcome;

    if (isDeal) {
      const deal = dealStates.get(entityId);
      if (!deal) {
        outcome = 'still_flagged';
        outcomes.push(outcome);
        entityOutcomeMap.set(entityId, outcome);
        continue;
      }

      totalValueFlagged += deal.amount || 0;

      outcome = determineDealOutcome(
        deal,
        snapshot,
        earliest.created_at,
        entityFindings.every((f) => f.status === 'dismissed'),
        entityFindings.some((f) => f.status === 'active')
      );

      if (outcome === 'won') {
        totalValueWon += deal.amount || 0;
      }
    } else {
      const lead = leadStates.get(entityId);
      if (!lead) {
        outcome = 'still_flagged';
        outcomes.push(outcome);
        entityOutcomeMap.set(entityId, outcome);
        continue;
      }

      outcome = determineLeadOutcome(
        lead,
        snapshot,
        earliest.created_at,
        entityFindings.every((f) => f.status === 'dismissed'),
        entityFindings.some((f) => f.status === 'active')
      );
    }

    outcomes.push(outcome);
    entityOutcomeMap.set(entityId, outcome);
  }

  // Write outcomes back to finding rows (batched by outcome type)
  const now = new Date().toISOString();
  await batchUpdateFindingOutcomes(supabase, entityOutcomeMap, entityMap, now);

  // Count outcomes
  const counts = {
    monitored: monitoredCount,
    flagged: entityMap.size,
    notified: computeNotifiedCount(entityMap),
    dismissed: outcomes.filter((o) => o === 'dismissed').length,
    progressed: outcomes.filter((o) => o === 'progressed').length,
    engaged: outcomes.filter((o) => o === 'engaged').length,
    won: outcomes.filter((o) => o === 'won').length,
    still_flagged: outcomes.filter((o) => o === 'still_flagged').length,
    no_activity: outcomes.filter((o) => o === 'no_activity').length,
    total_value_flagged: totalValueFlagged,
    total_value_won: totalValueWon,
  };

  return counts;
}

// =============================================================================
// RESURRECTION OUTCOME DETECTION
// =============================================================================

/**
 * Detect outcomes for a resurrection cohort's findings.
 */
export async function detectResurrectionOutcomes(
  workspaceId: string,
  cohortId: string,
  agentType: 'deal_resurrection' | 'lead_resurrection'
): Promise<{
  analyzed_count: number;
  opportunities: number;
  notified: number;
  dismissed: number;
  engaged: number;
  reopened: number;
  won: number;
  no_activity: number;
  total_value_analyzed: number;
  total_value_won: number;
}> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const isDeal = agentType === 'deal_resurrection';

  // Get all findings for this cohort
  // Note: signal_category was dropped, now using current_signal_category
  // Uses fetchAllRows to paginate past PostgREST max_rows (1,000).
  const findings = await fetchAllRows<any>(
    (from, to) =>
      supabase
        .from('findings')
        .select(
          'id, deal_id, lead_id, entity_type, status, created_at, entity_snapshot_at_flag, current_signal_category, owner_notified_at'
        )
        .eq('resurrection_cohort_id', cohortId)
        .neq('current_signal', 'not_flagged')
        .range(from, to) as any
  );

  if (findings.length === 0) {
    return {
      analyzed_count: 0,
      opportunities: 0,
      notified: 0,
      dismissed: 0,
      engaged: 0,
      reopened: 0,
      won: 0,
      no_activity: 0,
      total_value_analyzed: 0,
      total_value_won: 0,
    };
  }

  // Group by entity
  const entityMap = new Map<string, typeof findings>();
  for (const f of findings) {
    const entityId = f.deal_id || f.lead_id;
    if (!entityId) continue;
    if (!entityMap.has(entityId)) entityMap.set(entityId, []);
    entityMap.get(entityId)!.push(f);
  }

  const entityIds = Array.from(entityMap.keys());
  const entityOutcomeMap = new Map<string, EntityOutcome>();
  let totalValueAnalyzed = 0;
  let totalValueWon = 0;
  let opportunities = 0;
  let dismissed = 0;
  let engaged = 0;
  let reopened = 0;
  let won = 0;
  let noActivity = 0;

  if (isDeal) {
    const { data: deals } = await supabase
      .from('deals')
      .select('id, stage, amount, last_human_activity_at')
      .in('id', entityIds);

    const dealMap = new Map((deals || []).map((d) => [d.id, d]));

    for (const [entityId, entityFindings] of entityMap) {
      const deal = dealMap.get(entityId);
      if (!deal) continue;

      totalValueAnalyzed += deal.amount || 0;
      const earliest = entityFindings.reduce((a, b) =>
        new Date(a.created_at) < new Date(b.created_at) ? a : b
      );
      const snapshot = earliest.entity_snapshot_at_flag as EntitySnapshot | null;

      // All findings in a resurrection cohort are opportunities
      opportunities++;

      // Determine outcome
      const isClosedWon =
        (deal.stage || '').toLowerCase().includes('closedwon') ||
        (deal.stage || '').toLowerCase() === 'closed won';
      const wasClosedLost =
        snapshot?.stage &&
        (snapshot.stage.toLowerCase().includes('closedlost') ||
          snapshot.stage.toLowerCase() === 'closed lost');
      const isNowActive = !isClosedWon && !(deal.stage || '').toLowerCase().includes('closed');

      if (isClosedWon) {
        won++;
        totalValueWon += deal.amount || 0;
        entityOutcomeMap.set(entityId, 'won');
      } else if (wasClosedLost && isNowActive) {
        reopened++;
        entityOutcomeMap.set(entityId, 'reopened');
      } else if (entityFindings.every((f) => f.status === 'dismissed')) {
        dismissed++;
        entityOutcomeMap.set(entityId, 'dismissed');
      } else if (
        deal.last_human_activity_at &&
        earliest.created_at &&
        new Date(deal.last_human_activity_at) > new Date(earliest.created_at)
      ) {
        engaged++;
        entityOutcomeMap.set(entityId, 'engaged');
      } else {
        // No outcome detected = no activity
        noActivity++;
        entityOutcomeMap.set(entityId, 'no_activity');
      }
    }
  } else {
    // Lead resurrection
    const { data: leads } = await supabase
      .from('leads')
      .select('id, status, lifecyclestage, last_human_activity_at')
      .in('id', entityIds);

    const leadMap = new Map((leads || []).map((l) => [l.id, l]));

    for (const [entityId, entityFindings] of entityMap) {
      const lead = leadMap.get(entityId);
      if (!lead) continue;

      const earliest = entityFindings.reduce((a, b) =>
        new Date(a.created_at) < new Date(b.created_at) ? a : b
      );
      const snapshot = earliest.entity_snapshot_at_flag as EntitySnapshot | null;

      // All findings in a resurrection cohort are opportunities
      opportunities++;

      // Check for "won" via lifecyclestage
      const wonLifecyclestages = ['opportunity', 'customer'];
      let entityOutcome: string | null = null;

      if (lead.lifecyclestage && wonLifecyclestages.includes(lead.lifecyclestage.toLowerCase())) {
        const snapshotLifecyclestage = snapshot?.lifecyclestage;
        if (
          snapshotLifecyclestage !== undefined &&
          snapshotLifecyclestage !== null &&
          !wonLifecyclestages.includes(snapshotLifecyclestage.toLowerCase())
        ) {
          entityOutcome = 'won';
        }
        // If snapshotLifecyclestage is undefined/null (pre-feature finding), skip won detection
      }

      if (entityOutcome === 'won') {
        won++;
        entityOutcomeMap.set(entityId, 'won');
      } else if (entityFindings.every((f) => f.status === 'dismissed')) {
        dismissed++;
        entityOutcomeMap.set(entityId, 'dismissed');
      } else if (
        lead.last_human_activity_at &&
        earliest.created_at &&
        new Date(lead.last_human_activity_at) > new Date(earliest.created_at)
      ) {
        engaged++;
        entityOutcomeMap.set(entityId, 'engaged');
      } else {
        // No outcome detected = no activity
        noActivity++;
        entityOutcomeMap.set(entityId, 'no_activity');
      }
    }
  }

  // Write outcomes back to finding rows (batched by outcome type)
  const now = new Date().toISOString();
  await batchUpdateFindingOutcomes(
    supabase,
    entityOutcomeMap,
    entityMap as Map<string, FindingForOutcome[]>,
    now
  );

  // Count notified: entities where at least one finding has owner_notified_at set
  let notifiedCount = 0;
  for (const [, entityFindings] of entityMap) {
    if ((entityFindings as any[]).some((f) => f.owner_notified_at != null)) {
      notifiedCount++;
    }
  }

  return {
    analyzed_count: entityMap.size,
    opportunities,
    notified: notifiedCount,
    dismissed,
    engaged,
    reopened,
    won,
    no_activity: noActivity,
    total_value_analyzed: totalValueAnalyzed,
    total_value_won: totalValueWon,
  };
}

// =============================================================================
// BATCH UPDATE HELPER
// =============================================================================

/**
 * Batch-update findings with their computed outcomes.
 * Groups by outcome type (max 7) and chunks `.in()` calls at 200 IDs
 * to stay within PostgREST URL length limits.
 */
async function batchUpdateFindingOutcomes(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  entityOutcomeMap: Map<string, EntityOutcome>,
  entityMap: Map<string, FindingForOutcome[]>,
  now: string,
  chunkSize = 200
): Promise<void> {
  // Group finding IDs by outcome type
  const outcomeToFindingIds = new Map<EntityOutcome, string[]>();
  for (const [entityId, outcome] of entityOutcomeMap) {
    const entityFindings = entityMap.get(entityId);
    if (!entityFindings) continue;
    if (!outcomeToFindingIds.has(outcome)) outcomeToFindingIds.set(outcome, []);
    outcomeToFindingIds.get(outcome)!.push(...entityFindings.map((f) => f.id));
  }

  // Run one update per outcome type concurrently, chunked for URL safety
  await Promise.all(
    Array.from(outcomeToFindingIds.entries()).map(async ([outcome, findingIds]) => {
      for (let i = 0; i < findingIds.length; i += chunkSize) {
        const chunk = findingIds.slice(i, i + chunkSize);
        const { error } = await supabase
          .from('findings')
          .update({ outcome, outcome_detected_at: now } as any)
          .in('id', chunk);
        if (error) {
          console.error(
            `[Outcome Tracker] Failed to batch-update findings for outcome=${outcome}:`,
            error
          );
        }
      }
    })
  );
}
