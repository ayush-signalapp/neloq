/**
 * Enhanced L1 Signals for Atlas Agent (Deal Guardian)
 *
 * Computes comprehensive signals from database for deal analysis:
 * - Time signals (days in stage, activity gaps, days to close)
 * - Activity counts (by type, direction, since stage change)
 * - Close date and amount tracking
 * - Task hygiene (future tasks, overdue tasks)
 * - Stakeholder context (associated contacts)
 * - Pipeline/stage context
 * - Existing semantic data from previous analysis
 * - Unanalyzed activities for LLM processing
 */

import { createWorkspaceScopedClient } from '../../supabase/client.js';
import type {
  EnhancedDealSignals,
  DealWithEnhancedSignals,
  ActivityForAnalysis,
  AnalyzedActivity,
  AnalyzedActivitiesSummary,
  SentimentLabel,
  ContactSummary,
  DealSemanticTag,
  PipelineStageInfo,
} from './types.js';

// =============================================================================
// TYPES
// =============================================================================

interface ComputeOptions {
  /** If true, include all activities (for initial sync). Otherwise only unanalyzed. */
  includeAllActivities?: boolean;
  /** Limit on activities to include */
  activityLimit?: number;
}

// =============================================================================
// MAIN COMPUTATION FUNCTION
// =============================================================================

/**
 * Compute enhanced L1 signals for a batch of deals
 */
export async function computeEnhancedDealSignals(
  workspaceId: string,
  dealIds: string[],
  options?: ComputeOptions
): Promise<DealWithEnhancedSignals[]> {
  if (dealIds.length === 0) {
    return [];
  }

  const supabase = await createWorkspaceScopedClient(workspaceId);

  // 1. Fetch deals with basic info
  const { data: deals, error: dealsError } = await supabase
    .from('deals')
    .select('*')
    .eq('workspace_id', workspaceId)
    .in('id', dealIds);

  if (dealsError) {
    throw new Error(`Failed to fetch deals: ${dealsError.message}`);
  }

  if (!deals || deals.length === 0) {
    return [];
  }

  // 2. Collect all associated contact IDs
  const allContactIds: string[] = [];
  for (const deal of deals) {
    const contactIds = deal.associated_contact_ids as string[] | null;
    if (contactIds) {
      allContactIds.push(...contactIds);
    }
  }

  // 3. Fetch associated contacts
  let contacts: any[] = [];
  if (allContactIds.length > 0) {
    const uniqueContactIds = [...new Set(allContactIds)];
    const { data: contactsData, error: contactsError } = await supabase
      .from('leads')
      .select('id, crm_id, full_name, email, job_title, company_name')
      .eq('workspace_id', workspaceId)
      .in('id', uniqueContactIds);

    if (!contactsError && contactsData) {
      contacts = contactsData;
    }
  }

  // 4. Fetch ALL activities for these deals (we'll filter in memory)
  // Use activities_with_is_human view to get dynamically computed is_human
  const { data: activities, error: activitiesError } = await supabase
    .from('activities_with_is_human')
    .select('*')
    .eq('workspace_id', workspaceId)
    .in('deal_id', dealIds)
    .order('activity_timestamp', { ascending: false });

  if (activitiesError) {
    console.error('Failed to fetch activities:', activitiesError);
  }

  const allActivities = activities || [];

  // 5. Fetch pipeline metadata from crm_attributes
  const pipelineIds = [...new Set(deals.map((d) => d.pipeline).filter(Boolean))];
  let pipelineMetadata: any[] = [];

  if (pipelineIds.length > 0) {
    // Cast to break deep type chain issue with Supabase types
    const { data: metadata } = await (supabase as any)
      .from('crm_attributes')
      .select('*')
      .eq('workspace_id', workspaceId)
      .eq('attribute_type', 'pipeline');

    pipelineMetadata = (metadata || []).map((m: any) => ({
      pipeline_id: m.attribute_value,
      pipeline_name: m.attribute_label,
      stages: m.options || [],
    }));
  }

  // 6. Compute signals for each deal
  const now = new Date();
  const results: DealWithEnhancedSignals[] = [];

  for (const deal of deals) {
    const dealActivities = allActivities.filter((a) => a.deal_id === deal.id);
    const dealContactIds = (deal.associated_contact_ids as string[] | null) || [];
    const dealContacts = contacts.filter((c) => dealContactIds.includes(c.id));
    const pipeline = pipelineMetadata.find((p) => p.pipeline_id === deal.pipeline);

    const signals = computeSignalsForDeal(
      deal,
      dealActivities,
      dealContacts,
      pipeline,
      now,
      options
    );

    // Cast deal to any to access potentially missing columns before migration runs
    const dealAny = deal as any;

    results.push({
      id: deal.id,
      workspace_id: deal.workspace_id,
      crm_id: deal.crm_id,
      deal_name: deal.deal_name,
      amount: deal.amount,
      pipeline: deal.pipeline,
      stage: deal.stage,
      close_date: deal.close_date,
      stage_changed_at: dealAny.stage_changed_at || null,
      last_activity_at: deal.last_activity_at,
      last_human_activity_at: deal.last_human_activity_at,
      owner_id: deal.owner_id,
      // Note: engagement_score, sentiment_label, semantic_tags, and ai_summary
      // have been moved to findings table - see migration 20260203000000
      engagement_score: null,
      sentiment_label: null,
      semantic_tags: null,
      ai_summary: null,
      signals,
    });
  }

  return results;
}

/**
 * Compute signals for a single deal
 */
export async function computeSingleDealSignals(
  workspaceId: string,
  dealId: string,
  options?: ComputeOptions
): Promise<DealWithEnhancedSignals | null> {
  const results = await computeEnhancedDealSignals(workspaceId, [dealId], options);
  return results[0] || null;
}

/**
 * Get analyzed activities summary for a deal
 *
 * NOTE: Per-activity sentiment analysis has been deprecated.
 * Sentiment is now computed at the deal level, not per activity.
 * This function returns an empty summary for backwards compatibility.
 */
export async function getAnalyzedActivitiesSummaryForDeal(
  workspaceId: string,
  dealId: string
): Promise<AnalyzedActivitiesSummary> {
  // Per-activity sentiment columns (sentiment_score, semantic_tags, analyzed_at)
  // no longer exist on the activities table. Return empty summary.
  return {
    total_count: 0,
    positive_count: 0,
    negative_count: 0,
    neutral_count: 0,
    tags_detected: [],
    last_analyzed_at: null,
    overall_sentiment: null,
  };
}

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Extract the full content from an activity by combining activity_notes with metadata body.
 * Different activity types store the body content in different metadata fields:
 * - Emails: metadata.body_preview (email body)
 * - Calls: metadata.body (call notes)
 * - Meetings: metadata.body (meeting body)
 * - Notes: metadata.full_body (full note content)
 * - Tasks: metadata.body (task body)
 */
function getFullActivityContent(activity: any): string {
  const subject = activity.activity_notes || '';
  const metadata = activity.metadata || {};

  // Get body content based on activity type
  let body = '';

  // Check various metadata fields where body content might be stored
  if (metadata.body_preview) {
    // Email body preview
    body = metadata.body_preview;
  } else if (metadata.full_body) {
    // Notes full body
    body = metadata.full_body;
  } else if (metadata.body) {
    // Calls, meetings, tasks body
    body = metadata.body;
  }

  // Combine subject/title with body, avoiding duplication
  if (!body) {
    return subject;
  }

  // If subject is the same as beginning of body, just use body
  if (body.toLowerCase().startsWith(subject.toLowerCase())) {
    return body;
  }

  // Combine them with clear separation
  return `${subject}\n\n${body}`.trim();
}

/**
 * Check if an activity has meaningful content for analysis
 */
function hasAnalyzableContent(activity: any): boolean {
  const content = getFullActivityContent(activity);
  // Need at least 10 characters of real content
  return content.length >= 10;
}

function computeSignalsForDeal(
  deal: any,
  activities: any[],
  contacts: any[],
  pipeline: any | null,
  now: Date,
  options?: ComputeOptions
): EnhancedDealSignals {
  const stageChangedAt = deal.stage_changed_at ? new Date(deal.stage_changed_at) : null;
  const closeDate = deal.close_date ? new Date(deal.close_date) : null;

  // ========== TIME SIGNALS ==========
  const days_in_stage = stageChangedAt ? daysBetween(stageChangedAt, now) : null;

  // Calculate actual hours (not days * 24)
  const hours_in_stage = stageChangedAt ? hoursBetween(stageChangedAt, now) : null;

  const lastActivity = activities[0]; // Already sorted desc
  const activity_gap_days = lastActivity
    ? daysBetween(new Date(lastActivity.activity_timestamp), now)
    : null;

  const humanActivities = activities.filter((a) => a.is_human_computed);
  const lastHumanActivity = humanActivities[0];
  const human_activity_gap_days = lastHumanActivity
    ? daysBetween(new Date(lastHumanActivity.activity_timestamp), now)
    : null;

  // ========== CLOSE DATE SIGNALS ==========
  const days_to_close = closeDate ? daysBetween(now, closeDate) : null;

  const is_close_date_past = closeDate ? closeDate < now : false;
  const days_overdue = is_close_date_past && closeDate ? daysBetween(closeDate, now) : null;

  // ========== ACTIVITY COUNTS (Since Stage Change) ==========
  const activitiesSinceStageChange = stageChangedAt
    ? activities.filter((a) => new Date(a.activity_timestamp) > stageChangedAt)
    : activities;

  const total_activity_count_since_stage_change = activitiesSinceStageChange.length;
  const human_activity_count_since_stage_change = activitiesSinceStageChange.filter(
    (a) => a.is_human_computed
  ).length;

  const email_count_since_stage_change = activitiesSinceStageChange.filter((a) =>
    a.activity_category?.toLowerCase().includes('email')
  ).length;

  const call_count_since_stage_change = activitiesSinceStageChange.filter((a) =>
    a.activity_category?.toLowerCase().includes('call')
  ).length;

  const meeting_count_since_stage_change = activitiesSinceStageChange.filter((a) =>
    a.activity_category?.toLowerCase().includes('meeting')
  ).length;

  const note_count_since_stage_change = activitiesSinceStageChange.filter((a) =>
    a.activity_category?.toLowerCase().includes('note')
  ).length;

  const task_count_since_stage_change = activitiesSinceStageChange.filter((a) =>
    a.activity_category?.toLowerCase().includes('task')
  ).length;

  // ========== DIRECTION SIGNALS ==========
  const outbound = activitiesSinceStageChange.filter((a) => a.activity_direction === 'outbound');
  const inbound = activitiesSinceStageChange.filter((a) => a.activity_direction === 'inbound');

  const outbound_count_since_stage_change = outbound.length;
  const inbound_count_since_stage_change = inbound.length;
  const response_ratio = outbound.length > 0 ? inbound.length / outbound.length : 0;

  const lastInbound = inbound[0];
  const lastOutbound = outbound[0];

  const last_inbound_at = lastInbound?.activity_timestamp || null;
  const last_outbound_at = lastOutbound?.activity_timestamp || null;

  const days_since_last_inbound = lastInbound
    ? daysBetween(new Date(lastInbound.activity_timestamp), now)
    : null;
  const days_since_last_outbound = lastOutbound
    ? daysBetween(new Date(lastOutbound.activity_timestamp), now)
    : null;

  // ========== TASK HYGIENE ==========
  const tasks = activities.filter((a) => a.activity_category?.toLowerCase().includes('task'));

  const futureTasks = tasks.filter((a) => {
    const dueDate = a.metadata?.due_date || a.metadata?.dueDate;
    if (!dueDate) return false;
    return new Date(dueDate) > now;
  });

  const overdueTasks = tasks.filter((a) => {
    const dueDate = a.metadata?.due_date || a.metadata?.dueDate;
    const isCompleted = a.metadata?.is_completed || a.metadata?.isCompleted;
    if (!dueDate || isCompleted) return false;
    return new Date(dueDate) < now;
  });

  const has_future_task =
    futureTasks.length > 0 || (deal.next_task_at && new Date(deal.next_task_at) > now);
  const next_task_at = deal.next_task_at || futureTasks[0]?.metadata?.due_date || null;

  let overdue_task_days: number | null = null;
  if (overdueTasks.length > 0) {
    const mostOverdue = overdueTasks.reduce((max, t) => {
      const dueDate = new Date(t.metadata?.due_date || t.metadata?.dueDate);
      const days = daysBetween(dueDate, now);
      return days > max ? days : max;
    }, 0);
    overdue_task_days = mostOverdue;
  }

  // ========== STAKEHOLDER SIGNALS ==========
  const associated_contacts: ContactSummary[] = contacts.map((c) => ({
    id: c.id,
    name: c.full_name || '',
    email: c.email,
    role: c.job_title,
    company: c.company_name,
  }));

  // ========== PIPELINE/STAGE CONTEXT ==========
  const stages: PipelineStageInfo[] = pipeline?.stages || [];
  const currentStageIndex = stages.findIndex((s) => s.stageId === deal.stage);
  const stage_order = currentStageIndex >= 0 ? currentStageIndex + 1 : 0;
  const total_stages = stages.length;
  const current_stage = stages[currentStageIndex];

  // ========== EXISTING SEMANTIC DATA ==========
  const existing_semantic_tags = (deal.semantic_tags as string[]) || [];
  const existing_sentiment_label = deal.sentiment_label as SentimentLabel | null;

  // ========== ACTIVITY ANALYSIS STATE ==========
  // Filter to unanalyzed activities with meaningful content (notes or metadata body)
  const unanalyzedActivities = activities.filter(
    (a) => a.analyzed_at === null && hasAnalyzableContent(a)
  );

  const analyzedActivities = activities.filter((a) => a.analyzed_at !== null);

  // Prepare activities for analysis - include FULL content from notes + metadata
  let activitiesToInclude: ActivityForAnalysis[];

  if (options?.includeAllActivities) {
    // Initial sync: include all activities with meaningful content
    activitiesToInclude = activities
      .filter((a) => hasAnalyzableContent(a))
      .slice(0, options?.activityLimit || 100)
      .map((a) => ({
        id: a.id,
        activity_notes: getFullActivityContent(a), // Full content: subject + body
        activity_category: a.activity_category,
        activity_direction: a.activity_direction,
        activity_timestamp: a.activity_timestamp,
        is_human: a.is_human_computed || false,
      }));
  } else {
    // Incremental: only unanalyzed with meaningful content
    activitiesToInclude = unanalyzedActivities.slice(0, options?.activityLimit || 50).map((a) => ({
      id: a.id,
      activity_notes: getFullActivityContent(a), // Full content: subject + body
      activity_category: a.activity_category,
      activity_direction: a.activity_direction,
      activity_timestamp: a.activity_timestamp,
      is_human: a.is_human_computed || false,
    }));
  }

  // Build analyzed activities summary
  const positive = analyzedActivities.filter((a) => (a.sentiment_score || 0) > 0.3);
  const negative = analyzedActivities.filter((a) => (a.sentiment_score || 0) < -0.3);
  const neutral = analyzedActivities.filter((a) => {
    const score = a.sentiment_score || 0;
    return score >= -0.3 && score <= 0.3;
  });

  const allTags = new Set<string>();
  for (const activity of analyzedActivities) {
    const tags = activity.semantic_tags as string[] | null;
    if (tags) {
      tags.forEach((t) => allTags.add(t));
    }
  }

  const analyzed_activities_summary: AnalyzedActivitiesSummary = {
    total_count: analyzedActivities.length,
    positive_count: positive.length,
    negative_count: negative.length,
    neutral_count: neutral.length,
    tags_detected: Array.from(allTags) as DealSemanticTag[],
    last_analyzed_at: analyzedActivities[0]?.analyzed_at || null,
    overall_sentiment: existing_sentiment_label,
  };

  // Prepare previously analyzed activities for daily sync context
  // Limit to most recent 20 to avoid token bloat
  const analyzedActivitiesForContext: AnalyzedActivity[] = analyzedActivities
    .slice(0, 20)
    .map((a) => ({
      id: a.id,
      activity_category: a.activity_category,
      activity_timestamp: a.activity_timestamp,
      semantic_tags: a.semantic_tags as string[] | null,
      sentiment_score: a.sentiment_score,
    }));

  return {
    days_in_stage,
    hours_in_stage,
    stage_changed_at: deal.stage_changed_at,

    activity_gap_days,
    human_activity_gap_days,
    last_activity_at: deal.last_activity_at,
    last_human_activity_at: deal.last_human_activity_at,

    days_to_close,
    close_date: deal.close_date,
    close_date_changed_at: deal.close_date_changed_at,
    close_date_push_count: deal.close_date_push_count || 0,
    is_close_date_past,
    days_overdue,

    deal_amount: deal.amount,
    amount_changed_at: deal.amount_changed_at,

    total_activity_count_since_stage_change,
    human_activity_count_since_stage_change,
    email_count_since_stage_change,
    call_count_since_stage_change,
    meeting_count_since_stage_change,
    note_count_since_stage_change,
    task_count_since_stage_change,

    outbound_count_since_stage_change,
    inbound_count_since_stage_change,
    response_ratio,
    last_inbound_at,
    last_outbound_at,
    days_since_last_inbound,
    days_since_last_outbound,

    has_future_task,
    next_task_at,
    overdue_task_days,
    overdue_task_count: overdueTasks.length,

    associated_contact_count: associated_contacts.length,
    associated_contacts,

    pipeline_id: deal.pipeline,
    pipeline_name: pipeline?.pipeline_name || 'Unknown',
    current_stage_id: deal.stage,
    current_stage_name: current_stage?.label || 'Unknown',
    stage_order,
    total_stages,
    is_final_stage: stage_order === total_stages && total_stages > 0,
    stages_remaining: total_stages > 0 ? total_stages - stage_order : 0,

    existing_semantic_tags,
    existing_sentiment_label,

    unanalyzed_activities: activitiesToInclude,
    analyzed_activities: analyzedActivitiesForContext,
    analyzed_activities_summary,
  };
}

/**
 * Calculate days between two dates
 */
function daysBetween(start: Date, end: Date): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.floor((end.getTime() - start.getTime()) / msPerDay);
}

/**
 * Calculate actual hours between two dates
 */
function hoursBetween(start: Date, end: Date): number {
  const msPerHour = 60 * 60 * 1000;
  return Math.floor((end.getTime() - start.getTime()) / msPerHour);
}
