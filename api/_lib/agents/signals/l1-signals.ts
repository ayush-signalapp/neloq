/**
 * L1 Signals - Deterministic Signal Computation
 *
 * L1 signals are computed using SQL/TypeScript. They are:
 * - Fast (no API calls)
 * - Free (no LLM costs)
 * - Factual (deterministic, reproducible)
 *
 * L1 signals provide the foundation for agent decisions and are stored
 * in decision traces for audit and learning purposes.
 */

import { createWorkspaceScopedClient } from '../../supabase/client.js';
import type { L1SignalSnapshot } from '../../../../types/agents';

// =============================================================================
// TYPES
// =============================================================================

export interface DealWithSignals {
  id: string;
  workspace_id: string;
  deal_name: string | null;
  amount: number | null;
  stage: string | null;
  pipeline: string | null;
  stage_changed_at: string | null;
  last_activity_at: string | null;
  last_human_activity_at: string | null;
  close_date: string | null;
  owner_id: string | null;
  associated_contact_ids: unknown | null;
  // Note: engagement_score, sentiment_label now live in findings table
  // Computed signals
  signals: L1SignalSnapshot;
}

export interface LeadWithSignals {
  id: string;
  workspace_id: string;
  full_name: string | null;
  company_name: string | null;
  status: string | null;
  stage_changed_at: string | null;
  last_activity_at: string | null;
  last_human_activity_at: string | null;
  owner_id: string | null;
  // Note: engagement_score, sentiment_label now live in findings table
  // Computed signals
  signals: L1SignalSnapshot;
}

export interface ActivityAggregation {
  entity_id: string;
  email_count: number;
  meeting_count: number;
  call_count: number;
  total_count: number;
  human_activity_count: number;
  last_outbound_at: string | null;
}

// =============================================================================
// DEAL SIGNALS
// =============================================================================

/**
 * Compute L1 signals for a batch of deals
 */
export async function computeDealSignals(
  workspaceId: string,
  dealIds?: string[]
): Promise<DealWithSignals[]> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  // Build query
  let query = supabase.from('deals').select('*').eq('workspace_id', workspaceId);

  if (dealIds && dealIds.length > 0) {
    query = query.in('id', dealIds);
  }

  const { data: deals, error } = await query;

  if (error) {
    throw new Error(`Failed to fetch deals: ${error.message}`);
  }

  if (!deals || deals.length === 0) {
    return [];
  }

  // Get activity aggregations for these deals
  const activityAggs = await getActivityAggregations(
    workspaceId,
    'deal',
    deals.map((d) => d.id)
  );

  // Get stakeholder counts
  const stakeholderCounts = await getStakeholderCounts(
    workspaceId,
    deals.map((d) => d.id)
  );

  // Compute signals for each deal
  const now = new Date();

  return deals.map((deal) => {
    const activityAgg = activityAggs.find((a) => a.entity_id === deal.id);
    const stakeholderCount = stakeholderCounts.get(deal.id) || 0;

    const signals: L1SignalSnapshot = {
      // Time-based signals
      days_in_stage: deal.stage_changed_at
        ? daysBetween(new Date(deal.stage_changed_at), now)
        : null,
      activity_gap_days: deal.last_activity_at
        ? daysBetween(new Date(deal.last_activity_at), now)
        : null,
      human_activity_gap_days: deal.last_human_activity_at
        ? daysBetween(new Date(deal.last_human_activity_at), now)
        : null,
      last_activity_at: deal.last_activity_at,
      last_human_activity_at: deal.last_human_activity_at,
      stage_entered_at: deal.stage_changed_at,

      // Volume signals
      email_count: activityAgg?.email_count || 0,
      meeting_count: activityAgg?.meeting_count || 0,
      call_count: activityAgg?.call_count || 0,
      total_activity_count: activityAgg?.total_count || 0,
      human_activity_count: activityAgg?.human_activity_count || 0,

      // Relationship signals
      stakeholder_count: stakeholderCount,

      // Value signals
      deal_value: deal.amount,

      // Stage signals
      current_stage: deal.stage,
      pipeline_id: deal.pipeline,

      // Note: engagement_score and sentiment_label have been moved to findings table
      // See migration 20260203000000_findings_decision_traces_refactor.sql

      // Days to close
      days_to_close: deal.close_date ? daysBetween(now, new Date(deal.close_date)) : null,
    };

    return {
      ...deal,
      signals,
    };
  });
}

/**
 * Compute L1 signals for a single deal
 */
export async function computeSingleDealSignals(
  workspaceId: string,
  dealId: string
): Promise<DealWithSignals | null> {
  const results = await computeDealSignals(workspaceId, [dealId]);
  return results[0] || null;
}

// =============================================================================
// LEAD SIGNALS
// =============================================================================

/**
 * Compute L1 signals for a batch of leads
 */
export async function computeLeadSignals(
  workspaceId: string,
  leadIds?: string[]
): Promise<LeadWithSignals[]> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  // Build query
  let query = supabase.from('leads').select('*').eq('workspace_id', workspaceId);

  if (leadIds && leadIds.length > 0) {
    query = query.in('id', leadIds);
  }

  const { data: leads, error } = await query;

  if (error) {
    throw new Error(`Failed to fetch leads: ${error.message}`);
  }

  if (!leads || leads.length === 0) {
    return [];
  }

  // Get activity aggregations for these leads
  const activityAggs = await getActivityAggregations(
    workspaceId,
    'lead',
    leads.map((l) => l.id)
  );

  // Compute signals for each lead
  const now = new Date();

  return leads.map((lead) => {
    const activityAgg = activityAggs.find((a) => a.entity_id === lead.id);

    const signals: L1SignalSnapshot = {
      // Time-based signals
      days_in_stage: lead.stage_changed_at
        ? daysBetween(new Date(lead.stage_changed_at), now)
        : null,
      activity_gap_days: lead.last_activity_at
        ? daysBetween(new Date(lead.last_activity_at), now)
        : null,
      human_activity_gap_days: lead.last_human_activity_at
        ? daysBetween(new Date(lead.last_human_activity_at), now)
        : null,
      last_activity_at: lead.last_activity_at,
      last_human_activity_at: lead.last_human_activity_at,
      stage_entered_at: lead.stage_changed_at,

      // Volume signals
      email_count: activityAgg?.email_count || 0,
      meeting_count: activityAgg?.meeting_count || 0,
      call_count: activityAgg?.call_count || 0,
      total_activity_count: activityAgg?.total_count || 0,
      human_activity_count: activityAgg?.human_activity_count || 0,

      // Status signals
      current_status: lead.status,

      // Note: engagement_score and sentiment_label have been moved to findings table
      // See migration 20260203000000_findings_decision_traces_refactor.sql
    };

    return {
      ...lead,
      signals,
    };
  });
}

/**
 * Compute L1 signals for a single lead
 */
export async function computeSingleLeadSignals(
  workspaceId: string,
  leadId: string
): Promise<LeadWithSignals | null> {
  const results = await computeLeadSignals(workspaceId, [leadId]);
  return results[0] || null;
}

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Get activity aggregations for entities
 */
async function getActivityAggregations(
  workspaceId: string,
  entityType: 'deal' | 'lead',
  entityIds: string[]
): Promise<ActivityAggregation[]> {
  if (entityIds.length === 0) {
    return [];
  }

  const supabase = await createWorkspaceScopedClient(workspaceId);
  const idColumn = entityType === 'deal' ? 'deal_id' : 'lead_id';

  // Query activities and aggregate
  // Use view to get is_human_computed
  const { data: activities, error } = await supabase
    .from('activities_with_is_human')
    .select('*')
    .eq('workspace_id', workspaceId)
    .in(idColumn, entityIds);

  if (error) {
    console.error('Failed to fetch activities:', error);
    return [];
  }

  // Aggregate by entity
  const aggregations = new Map<string, ActivityAggregation>();

  for (const activity of activities || []) {
    const entityId = entityType === 'deal' ? activity.deal_id : activity.lead_id;
    if (!entityId) continue;

    if (!aggregations.has(entityId)) {
      aggregations.set(entityId, {
        entity_id: entityId,
        email_count: 0,
        meeting_count: 0,
        call_count: 0,
        total_count: 0,
        human_activity_count: 0,
        last_outbound_at: null,
      });
    }

    const agg = aggregations.get(entityId)!;
    agg.total_count++;

    // Count by category
    const category = activity.activity_category?.toLowerCase() || '';
    if (category.includes('email')) {
      agg.email_count++;
    } else if (category.includes('meeting') || category.includes('call')) {
      if (category.includes('meeting')) {
        agg.meeting_count++;
      } else {
        agg.call_count++;
      }
    }

    // Count human activities
    if (activity.is_human_computed) {
      agg.human_activity_count++;
    }

    // Track last outbound
    if (activity.activity_direction === 'outbound') {
      const activityTime = new Date(activity.activity_timestamp);
      if (!agg.last_outbound_at || activityTime > new Date(agg.last_outbound_at)) {
        agg.last_outbound_at = activity.activity_timestamp;
      }
    }
  }

  return Array.from(aggregations.values());
}

/**
 * Get stakeholder counts for deals
 */
async function getStakeholderCounts(
  workspaceId: string,
  dealIds: string[]
): Promise<Map<string, number>> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const counts = new Map<string, number>();

  // Get deals with associated_contact_ids
  const { data: deals, error } = await supabase
    .from('deals')
    .select('id, associated_contact_ids')
    .eq('workspace_id', workspaceId)
    .in('id', dealIds);

  if (error || !deals) {
    return counts;
  }

  for (const deal of deals) {
    if (Array.isArray(deal.associated_contact_ids)) {
      counts.set(deal.id, deal.associated_contact_ids.length);
    } else {
      counts.set(deal.id, 0);
    }
  }

  return counts;
}

/**
 * Calculate days between two dates
 */
function daysBetween(start: Date, end: Date): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.floor((end.getTime() - start.getTime()) / msPerDay);
}

// =============================================================================
// SIGNAL THRESHOLDS (configurable per agent)
// =============================================================================

export interface SignalThresholds {
  days_in_stage_warning: number;
  days_in_stage_critical: number;
  activity_gap_warning: number;
  activity_gap_critical: number;
  min_stakeholder_count: number;
  min_deal_value: number;
  min_email_count_in_stage: number;
}

export const DEFAULT_DEAL_THRESHOLDS: SignalThresholds = {
  days_in_stage_warning: 14,
  days_in_stage_critical: 21,
  activity_gap_warning: 7,
  activity_gap_critical: 14,
  min_stakeholder_count: 2,
  min_deal_value: 0,
  min_email_count_in_stage: 3,
};

export const DEFAULT_LEAD_THRESHOLDS: SignalThresholds = {
  days_in_stage_warning: 7,
  days_in_stage_critical: 14,
  activity_gap_warning: 5,
  activity_gap_critical: 10,
  min_stakeholder_count: 1,
  min_deal_value: 0,
  min_email_count_in_stage: 2,
};

/**
 * Evaluate if signals indicate a potential issue
 * Returns true if any warning/critical thresholds are breached
 */
export function evaluateSignalsForRisk(
  signals: L1SignalSnapshot,
  thresholds: SignalThresholds
): { hasRisk: boolean; reasons: string[] } {
  const reasons: string[] = [];

  // Check days in stage
  if (signals.days_in_stage !== null && signals.days_in_stage !== undefined) {
    if (signals.days_in_stage >= thresholds.days_in_stage_critical) {
      reasons.push(
        `Critical: ${signals.days_in_stage} days in stage (threshold: ${thresholds.days_in_stage_critical})`
      );
    } else if (signals.days_in_stage >= thresholds.days_in_stage_warning) {
      reasons.push(
        `Warning: ${signals.days_in_stage} days in stage (threshold: ${thresholds.days_in_stage_warning})`
      );
    }
  }

  // Check activity gap
  if (signals.activity_gap_days !== null && signals.activity_gap_days !== undefined) {
    if (signals.activity_gap_days >= thresholds.activity_gap_critical) {
      reasons.push(
        `Critical: No activity for ${signals.activity_gap_days} days (threshold: ${thresholds.activity_gap_critical})`
      );
    } else if (signals.activity_gap_days >= thresholds.activity_gap_warning) {
      reasons.push(
        `Warning: No activity for ${signals.activity_gap_days} days (threshold: ${thresholds.activity_gap_warning})`
      );
    }
  }

  // Check stakeholder count
  if (
    signals.stakeholder_count !== null &&
    signals.stakeholder_count !== undefined &&
    signals.stakeholder_count < thresholds.min_stakeholder_count
  ) {
    reasons.push(
      `Warning: Only ${signals.stakeholder_count} stakeholder(s) (minimum: ${thresholds.min_stakeholder_count})`
    );
  }

  // Check email count
  if (
    signals.email_count !== null &&
    signals.email_count !== undefined &&
    signals.email_count < thresholds.min_email_count_in_stage
  ) {
    reasons.push(
      `Warning: Only ${signals.email_count} emails (minimum: ${thresholds.min_email_count_in_stage})`
    );
  }

  return {
    hasRisk: reasons.length > 0,
    reasons,
  };
}
