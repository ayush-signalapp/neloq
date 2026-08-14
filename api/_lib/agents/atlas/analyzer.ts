/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Activity Analyzer for Atlas Agent (Deal Guardian)
 *
 * Core analysis logic that:
 * - Analyzes deal activities with LLM (Initial Sync or Daily Sync)
 * - Updates activity records with semantic tags
 * - Detects sentiment shifts
 * - Updates deal sentiment labels
 * - Creates findings when warranted (with deduplication)
 * - Implements confidence scoring
 */

import { createWorkspaceScopedClient } from '../../supabase/client.js';
import { getDealLLMProviderForWorkspace } from './llm/index.js';
import { computeSingleDealSignals } from './signals.js';
import { evaluateUserRulesForDeal } from './evaluate-user-rules.js';
import { getCustomFieldContext } from '../../shared/custom-field-context.js';
import type { UserRuleEvaluationResult } from './evaluate-user-rules.js';
import type {
  LLMAnalysisOptions,
  DealSignalsToWatch,
  DealFindingData,
  DealDecisionTraceData,
  DealWithEnhancedSignals,
  DealSemanticTag,
  DealContext,
  LeadActivityContext,
  LeadActivitySummary,
  BatchDealActivityAnalysisResult,
} from './types.js';
import {
  prioritizeDealTags,
  DEAL_SIGNAL_CATEGORIES,
  LLM_FAILURE_SUMMARY,
  determineDealConfidenceTier,
} from './types.js';

// =============================================================================
// CONFIGURATION
// =============================================================================

// Note: Deduplication is now monthly (one finding per entity per month)
// See upsertDealFinding() for the new deduplication logic

// =============================================================================
// DECISION TRACE CREATION (Immutable Audit Log)
// =============================================================================

/**
 * Create an immutable decision trace record for deals.
 * Every analysis (LLM or rule-based) creates a trace for audit purposes.
 */
async function createDealDecisionTrace(
  supabase: any,
  data: DealDecisionTraceData
): Promise<string> {
  const { data: trace, error } = await supabase
    .from('decision_traces')
    .insert({
      workspace_id: data.workspace_id,
      agent_run_id: data.agent_run_id,
      entity_type: data.entity_type,
      entity_id: data.entity_id,
      trace_type: data.trace_type,
      decision: data.decision,
      input_snapshot: data.input_snapshot,
      // LLM outputs
      sentiment_label: data.sentiment_label,
      narrative_summary: data.narrative_summary,
      semantic_tags: data.semantic_tags,
      finding_category: data.finding_category,
      finding_explanation: data.finding_explanation,
      llm_confidence_score: data.llm_confidence_score,
      // Rule outputs
      triggered_rules: data.triggered_rules,
      rule_explanation: data.rule_explanation,
      rule_based_risk_type: data.rule_based_risk_type,
      // Context
      activities_analyzed_ids: data.activities_analyzed_ids,
      entity_snapshot: data.entity_snapshot,
    })
    .select('id')
    .single();

  if (error) {
    console.error('Failed to create deal decision trace:', error);
    throw new Error(`Failed to create decision trace: ${error.message}`);
  }

  return trace.id;
}

// =============================================================================
// CONFIDENCE SCORING
// =============================================================================

/**
 * High-impact tags that warrant higher confidence
 */
const HIGH_IMPACT_DEAL_TAGS: DealSemanticTag[] = [
  'competitor_active',
  'budget_concern',
  'champion_risk',
  'ghosting_risk',
  'deal_committed',
  'timeline_slipping',
  'urgency_shift',
];

/**
 * Calculate confidence score for a deal finding.
 */
function calculateDealConfidenceScore(options: {
  signalCount?: number;
  activityNotesLength?: number;
  activityAgeInDays?: number;
  hasHighImpactTag?: boolean;
}): number {
  // Base score for LLM-detected signals
  let score = options.hasHighImpactTag ? 0.8 : 0.65;

  // Activity quality bonus
  if (options.activityNotesLength && options.activityNotesLength > 200) {
    score += 0.05;
  }

  // Corroborating signals bonus (max +0.10)
  if (options.signalCount && options.signalCount > 1) {
    score += Math.min((options.signalCount - 1) * 0.02, 0.1);
  }

  // Recency penalty
  if (options.activityAgeInDays && options.activityAgeInDays > 7) {
    score -= 0.05;
  }

  // Clamp to [0.40, 0.95]
  return Math.max(0.4, Math.min(0.95, score));
}

// =============================================================================
// TYPES
// =============================================================================

export interface AnalyzeDealOptions {
  workspaceId: string;
  agentConfigurationId: string;
  agentRunId?: string;
  dealId: string;
  /** For initial sync, analyze all activities */
  analyzeAllActivities?: boolean;
}

export interface DealAnalysisResult {
  activitiesAnalyzed: number;
  findingsCreated: number;
  sentimentShiftDetected: boolean;
  newSentimentLabel?: string;
  userRuleResult?: UserRuleEvaluationResult;
  /** Detailed timing breakdown for performance analysis */
  timings?: DealAnalysisTimings;
}

/** Granular timing breakdown for deal analysis */
export interface DealAnalysisTimings {
  /** Total analysis time in ms */
  total_ms: number;
  /** Time to fetch agent config from DB */
  fetch_config_ms: number;
  /** Time to compute deal signals (fetch deal + activities) */
  fetch_deal_signals_ms: number;
  /** Time to evaluate user rules */
  evaluate_rules_ms: number;
  /** Time to fetch lead activities for associated contacts */
  fetch_lead_activities_ms: number;
  /** Time spent on LLM API call (Gemini/Claude) */
  llm_api_call_ms: number;
  /** Time to update activity records with semantic tags */
  update_activities_ms: number;
  /** Time to create decision trace */
  create_trace_ms: number;
  /** Time to upsert finding */
  upsert_finding_ms: number;
}

// =============================================================================
// DEAL ANALYSIS
// =============================================================================

/**
 * Analyze a deal's activities using Initial Sync or Daily Sync flow
 *
 * @param options.analyzeAllActivities - If true, uses Initial Sync (all activities).
 *                                       If false, uses Daily Sync (new activities only).
 */
export async function analyzeDeal(options: AnalyzeDealOptions): Promise<DealAnalysisResult> {
  const { workspaceId, agentConfigurationId, agentRunId, dealId, analyzeAllActivities } = options;

  // Initialize timing tracker
  const timings: DealAnalysisTimings = {
    total_ms: 0,
    fetch_config_ms: 0,
    fetch_deal_signals_ms: 0,
    evaluate_rules_ms: 0,
    fetch_lead_activities_ms: 0,
    llm_api_call_ms: 0,
    update_activities_ms: 0,
    create_trace_ms: 0,
    upsert_finding_ms: 0,
  };
  const totalStart = Date.now();

  const supabase = await createWorkspaceScopedClient(workspaceId);

  // 1. Get agent configuration (including pipeline_id for rule matching)
  let stepStart = Date.now();
  const { data: agentConfig } = await supabase
    .from('agent_configurations')
    .select('signals_to_watch, pipeline_id')
    .eq('id', agentConfigurationId)
    .single();
  timings.fetch_config_ms = Date.now() - stepStart;

  const signalsToWatch = agentConfig?.signals_to_watch as unknown as DealSignalsToWatch | null;
  const pipelineId = agentConfig?.pipeline_id as string;
  const llmOptions: LLMAnalysisOptions = {
    competitors: signalsToWatch?.competitors || [],
    customKeywords: signalsToWatch?.custom_keywords || [],
  };

  // 2. Get deal with signals (includes activities to analyze)
  stepStart = Date.now();
  const deal = await computeSingleDealSignals(workspaceId, dealId, {
    includeAllActivities: analyzeAllActivities,
    activityLimit: 100,
  });
  timings.fetch_deal_signals_ms = Date.now() - stepStart;

  if (!deal) {
    throw new Error(`Deal not found: ${dealId}`);
  }

  const activitiesToAnalyze = deal.signals.unanalyzed_activities;

  // =========================================================================
  // ALWAYS evaluate user-configured rules (even for deals without activity notes)
  // =========================================================================
  stepStart = Date.now();
  const userRuleResult = await evaluateUserRulesForDeal(
    supabase,
    workspaceId,
    agentConfigurationId,
    pipelineId,
    deal.signals.current_stage_name,
    deal.signals
  );
  timings.evaluate_rules_ms = Date.now() - stepStart;

  // Get current month start for finding deduplication
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

  // Build entity snapshot for audit trail
  const entitySnapshot = {
    stage: deal.stage,
    amount: deal.amount,
    close_date: deal.close_date,
    last_activity_at: deal.last_activity_at,
    stage_changed_at: deal.stage_changed_at,
    deal_name: deal.deal_name,
  };

  // 3. Fetch lead activities for associated contacts BEFORE checking if we need LLM
  // This is important because even if there are no deal-level activities,
  // we may have rich lead-level activities that need analysis
  stepStart = Date.now();
  const { data: dealRecord } = await supabase
    .from('deals')
    .select('associated_contact_ids, created_at, custom_properties')
    .eq('id', dealId)
    .single();

  const associatedContactIds = (dealRecord?.associated_contact_ids || []) as string[];
  const dealCreatedAt = dealRecord?.created_at || null;

  const leadActivities = await fetchLeadActivitiesForDeal(
    supabase,
    workspaceId,
    associatedContactIds,
    dealCreatedAt
  );
  timings.fetch_lead_activities_ms = Date.now() - stepStart;

  // Load custom field context for LLM (is_llm_context fields from custom_properties)
  const customFieldBlock = await getCustomFieldContext(
    workspaceId,
    'deal',
    dealRecord?.custom_properties as Record<string, unknown> | null
  );

  // Count lead activities that have content (unanalyzed or with meaningful tags)
  const leadActivityCount = leadActivities.reduce((count, lead) => {
    const preDealWithContent = lead.preDealActivities.filter(
      (a) => a.notes || (a.semanticTags && a.semanticTags.length > 0)
    ).length;
    const postDealWithContent = lead.postDealActivities.filter(
      (a) => a.notes || (a.semanticTags && a.semanticTags.length > 0)
    ).length;
    return count + preDealWithContent + postDealWithContent;
  }, 0);

  // If no activities to analyze (neither deal nor lead level), just handle user rules
  if (activitiesToAnalyze.length === 0 && leadActivityCount === 0) {
    let findingsCreated = 0;

    // Create decision trace and finding if user rules detected risk
    if (userRuleResult.riskType === 'at_risk' || userRuleResult.riskType === 'stalled') {
      const primaryRule = userRuleResult.triggeredRules[0];

      // 1. ALWAYS create decision_trace (immutable audit)
      stepStart = Date.now();
      const traceId = await createDealDecisionTrace(supabase, {
        workspace_id: workspaceId,
        agent_run_id: agentRunId,
        entity_type: 'deal',
        entity_id: dealId,
        trace_type: 'rule_trigger',
        decision: 'flagged',
        input_snapshot: {
          days_in_stage: deal.signals.days_in_stage,
          activity_gap_days: deal.signals.activity_gap_days,
          human_activity_count: deal.signals.human_activity_count_since_stage_change,
          days_to_close: deal.signals.days_to_close,
        },
        triggered_rules: JSON.parse(JSON.stringify(userRuleResult.triggeredRules)),
        rule_based_risk_type: userRuleResult.riskType,
        rule_explanation: userRuleResult.explanation,
        entity_snapshot: entitySnapshot,
      });
      timings.create_trace_ms = Date.now() - stepStart;

      // 2. UPSERT finding (one per deal per month)
      stepStart = Date.now();
      const confidenceScore = calculateDealConfidenceScore({
        signalCount: userRuleResult.triggeredRules.length,
      });

      const findingResult = await upsertDealFinding(supabase, {
        workspace_id: workspaceId,
        deal_id: dealId,
        entity_type: 'deal',
        agent_configuration_id: agentConfigurationId,
        agent_run_id: agentRunId,
        finding_type: 'active_monitoring',
        flagged_month_start: monthStart,
        entity_snapshot_at_flag: entitySnapshot,
        current_signal: userRuleResult.riskType,
        current_signal_category: primaryRule.signalCategory,
        ai_summary: userRuleResult.explanation,
        confidence_score: confidenceScore,
        rule_based_risk_type: userRuleResult.riskType,
        supporting_data: {
          rule_source: 'user_rules',
          triggered_rules: JSON.parse(JSON.stringify(userRuleResult.triggeredRules)),
        },
        trace_id: traceId,
      });
      timings.upsert_finding_ms = Date.now() - stepStart;

      // Update trace with finding_id
      await supabase
        .from('decision_traces')
        .update({ finding_id: findingResult.id })
        .eq('id', traceId);

      findingsCreated = findingResult.wasCreated ? 1 : 0;
    }

    // Create not-flagged finding for audit trail if no risk was detected
    if (findingsCreated === 0) {
      try {
        // Create decision trace for audit trail (not_flagged — no activities, no rules)
        const notFlaggedTraceId = await createDealDecisionTrace(supabase, {
          workspace_id: workspaceId,
          agent_run_id: agentRunId,
          entity_type: 'deal',
          entity_id: dealId,
          trace_type: 'rule_trigger',
          decision: 'not_flagged',
          input_snapshot: {
            days_in_stage: deal.signals.days_in_stage,
            activity_gap_days: deal.signals.activity_gap_days,
            human_activity_count: deal.signals.human_activity_count_since_stage_change,
            days_to_close: deal.signals.days_to_close,
          },
          triggered_rules: [],
          rule_based_risk_type: null,
          rule_explanation: 'No user rules triggered and no activities to analyze.',
          entity_snapshot: entitySnapshot,
        });

        await upsertDealFinding(supabase, {
          workspace_id: workspaceId,
          deal_id: dealId,
          entity_type: 'deal',
          agent_configuration_id: agentConfigurationId,
          agent_run_id: agentRunId,
          finding_type: 'active_monitoring',
          flagged_month_start: monthStart,
          entity_snapshot_at_flag: null,
          current_signal: 'not_flagged',
          current_signal_category: 'Reviewed (Not Flagged)',
          ai_summary:
            'No risk signals detected — no activities to analyze and no user rules triggered.',
          confidence_score: 1.0,
          supporting_data: null,
          trace_id: notFlaggedTraceId,
        });
      } catch (err) {
        console.error(`[Atlas] Failed to create not-flagged finding for deal ${dealId}:`, err);
      }
    }

    timings.total_ms = Date.now() - totalStart;
    console.log(`[Atlas] Deal ${dealId} timings (no LLM - no activities):`, timings);

    return {
      activitiesAnalyzed: 0,
      findingsCreated,
      sentimentShiftDetected: false,
      userRuleResult,
      timings,
    };
  }

  // We have activities to analyze (deal-level, lead-level, or both)
  console.log(
    `[Atlas] Deal ${dealId}: ${activitiesToAnalyze.length} deal activities, ${leadActivityCount} lead activities to analyze`
  );

  // 4. Get LLM provider
  const provider = getDealLLMProviderForWorkspace(workspaceId);
  const cache = await provider.getOrCreateCache(workspaceId, llmOptions);

  // 5. Build deal context for LLM (with lead activities + custom fields)
  const dealContext = buildDealContext(deal, leadActivities);
  dealContext.customFieldBlock = customFieldBlock;

  // 6. Prepare task context
  const taskContext = {
    hasFutureTask: deal.signals.has_future_task,
    nextTaskAt: deal.signals.next_task_at,
    overdueTaskCount: deal.signals.overdue_task_count,
  };

  // 7. Call appropriate LLM method based on sync type
  let batchResult: BatchDealActivityAnalysisResult;

  stepStart = Date.now();
  if (analyzeAllActivities) {
    // Initial Sync: analyze all activities from scratch
    console.log(
      `[Atlas] Initial sync for deal ${dealId}: analyzing ${activitiesToAnalyze.length} activities`
    );
    batchResult = await provider.analyzeActivitiesInitialSync(
      workspaceId,
      cache,
      deal,
      activitiesToAnalyze,
      dealContext,
      leadActivities,
      taskContext,
      llmOptions
    );
  } else {
    // Daily Sync: analyze only new activities with previous context
    console.log(
      `[Atlas] Daily sync for deal ${dealId}: analyzing ${activitiesToAnalyze.length} new activities`
    );
    batchResult = await provider.analyzeActivitiesDailySync(
      workspaceId,
      cache,
      deal,
      activitiesToAnalyze,
      deal.signals.analyzed_activities,
      dealContext,
      leadActivities,
      taskContext,
      llmOptions
    );
  }
  timings.llm_api_call_ms = Date.now() - stepStart;

  // 8. Update activity records with per-activity results
  const activitiesAnalyzed = batchResult.activity_results.length;
  const analyzedAt = new Date().toISOString();

  stepStart = Date.now();
  for (const result of batchResult.activity_results) {
    await supabase
      .from('activities')
      .update({
        semantic_tags: result.semantic_tags,
        analyzed_at: analyzedAt,
      })
      .eq('id', result.activity_id);
  }
  timings.update_activities_ms = Date.now() - stepStart;

  // 9. Determine sentiment shift
  const previousSentiment = deal.signals.existing_sentiment_label;
  const latestSentiment = batchResult.overall_sentiment;
  const sentimentShiftDetected =
    batchResult.is_sentiment_shift ||
    (previousSentiment !== null && previousSentiment !== latestSentiment);

  // 10. ALWAYS create decision_trace (immutable audit log)
  stepStart = Date.now();
  const traceId = await createDealDecisionTrace(supabase, {
    workspace_id: workspaceId,
    agent_run_id: agentRunId,
    entity_type: 'deal',
    entity_id: dealId,
    trace_type: 'llm_analysis',
    decision: batchResult.requires_finding ? 'flagged' : 'not_flagged',
    input_snapshot: {
      days_in_stage: deal.signals.days_in_stage,
      activity_gap_days: deal.signals.activity_gap_days,
      human_activity_count: deal.signals.human_activity_count_since_stage_change,
      days_to_close: deal.signals.days_to_close,
      activities_analyzed_count: activitiesAnalyzed,
    },
    sentiment_label: latestSentiment,
    narrative_summary: batchResult.narrative_summary,
    semantic_tags: batchResult.all_tags_detected,
    finding_category: batchResult.finding_category,
    finding_explanation: batchResult.finding_explanation,
    llm_confidence_score: batchResult.confidence_score,
    triggered_rules:
      userRuleResult.triggeredRules.length > 0
        ? JSON.parse(JSON.stringify(userRuleResult.triggeredRules))
        : undefined,
    rule_based_risk_type: userRuleResult.riskType,
    activities_analyzed_ids: activitiesToAnalyze.map((a) => a.id),
    entity_snapshot: entitySnapshot,
  });
  timings.create_trace_ms = Date.now() - stepStart;

  // 11. UPSERT finding if warranted (one per deal per month)
  let findingsCreated = 0;
  if (batchResult.requires_finding && batchResult.finding_category) {
    const hasHighImpactTag = batchResult.all_tags_detected.some((tag) =>
      HIGH_IMPACT_DEAL_TAGS.includes(tag)
    );
    const avgActivityLength =
      activitiesToAnalyze.reduce((sum, a) => sum + (a.activity_notes?.length || 0), 0) /
      activitiesToAnalyze.length;
    const confidenceScore =
      batchResult.confidence_score ??
      calculateDealConfidenceScore({
        signalCount: 1,
        activityNotesLength: avgActivityLength,
        hasHighImpactTag,
      });

    // Combine existing tags with new tags
    const allTags = [
      ...new Set([
        ...(deal.signals.existing_semantic_tags || []),
        ...batchResult.all_tags_detected,
      ]),
    ];

    // Calculate priority tags (top 3 most important for UI display)
    const priorityTags = prioritizeDealTags(allTags, batchResult.all_tags_detected, 3);

    // Don't save failure messages to ai_summary
    const aiSummary =
      batchResult.narrative_summary === LLM_FAILURE_SUMMARY ? null : batchResult.narrative_summary;

    stepStart = Date.now();
    const findingResult = await upsertDealFinding(supabase, {
      workspace_id: workspaceId,
      deal_id: dealId,
      entity_type: 'deal',
      agent_configuration_id: agentConfigurationId,
      agent_run_id: agentRunId,
      finding_type: 'active_monitoring',
      flagged_month_start: monthStart,
      entity_snapshot_at_flag: entitySnapshot,
      current_signal: determineDealSignal(batchResult, userRuleResult),
      current_signal_category: batchResult.finding_category,
      confidence_score: confidenceScore,
      ai_summary: aiSummary,
      semantic_tags: allTags,
      priority_tags: priorityTags,
      sentiment_label: latestSentiment,
      rule_based_risk_type: userRuleResult.riskType,
      supporting_data: {
        semantic_tags: batchResult.all_tags_detected,
        activities_analyzed: activitiesAnalyzed,
        narrative_summary: batchResult.narrative_summary,
        custom_keywords_found: batchResult.custom_keywords_found,
        competitors_mentioned: batchResult.competitors_mentioned,
        is_sentiment_shift: batchResult.is_sentiment_shift,
        shift_explanation: batchResult.shift_explanation,
      },
      trace_id: traceId,
    });
    timings.upsert_finding_ms = Date.now() - stepStart;

    // Update trace with finding_id
    await supabase
      .from('decision_traces')
      .update({ finding_id: findingResult.id })
      .eq('id', traceId);

    findingsCreated = findingResult.wasCreated ? 1 : 0;
  }

  // Create not-flagged finding for audit trail if LLM decided no flag warranted
  if (findingsCreated === 0) {
    try {
      await upsertDealFinding(supabase, {
        workspace_id: workspaceId,
        deal_id: dealId,
        entity_type: 'deal',
        agent_configuration_id: agentConfigurationId,
        agent_run_id: agentRunId,
        finding_type: 'active_monitoring',
        flagged_month_start: monthStart,
        entity_snapshot_at_flag: null,
        current_signal: 'not_flagged',
        current_signal_category: 'Reviewed (Not Flagged)',
        ai_summary:
          batchResult.narrative_summary ||
          'Record analyzed — no risk signals or opportunities detected.',
        confidence_score: batchResult.confidence_score || 1.0,
        supporting_data: null,
        trace_id: traceId,
      });
    } catch (err) {
      console.error(`[Atlas] Failed to create not-flagged finding for deal ${dealId}:`, err);
    }
  }

  timings.total_ms = Date.now() - totalStart;

  // Log detailed timing breakdown
  console.log(`[Atlas] Deal ${dealId} timing breakdown:`, {
    total_ms: timings.total_ms,
    db_reads: {
      fetch_config_ms: timings.fetch_config_ms,
      fetch_deal_signals_ms: timings.fetch_deal_signals_ms,
      fetch_lead_activities_ms: timings.fetch_lead_activities_ms,
    },
    llm_api_call_ms: timings.llm_api_call_ms,
    db_writes: {
      update_activities_ms: timings.update_activities_ms,
      create_trace_ms: timings.create_trace_ms,
      upsert_finding_ms: timings.upsert_finding_ms,
    },
    evaluate_rules_ms: timings.evaluate_rules_ms,
  });

  return {
    activitiesAnalyzed,
    findingsCreated,
    sentimentShiftDetected,
    newSentimentLabel: latestSentiment || undefined,
    userRuleResult,
    timings,
  };
}

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

function buildDealContext(
  deal: DealWithEnhancedSignals,
  leadActivities: LeadActivityContext[] = []
): DealContext {
  return {
    dealName: deal.deal_name,
    amount: deal.amount,
    pipelineName: deal.signals.pipeline_name,
    stageName: deal.signals.current_stage_name,
    stageOrder: deal.signals.stage_order,
    totalStages: deal.signals.total_stages,
    daysInStage: deal.signals.days_in_stage,
    daysToClose: deal.signals.days_to_close,
    closeDatePushCount: deal.signals.close_date_push_count,
    associatedContacts: deal.signals.associated_contacts,
    previousSentiment: deal.signals.existing_sentiment_label,
    previousTags: deal.signals.existing_semantic_tags,
    leadActivities,
  };
}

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
 * Fetch activities from leads associated with this deal
 * Categorizes activities as pre-deal (before deal creation) or post-deal
 * For already-analyzed activities, only sends semantic tags (not raw notes)
 * For unanalyzed activities, includes full content (notes + metadata body)
 */
async function fetchLeadActivitiesForDeal(
  supabase: any,
  workspaceId: string,
  associatedContactIds: string[],
  dealCreatedAt: string | null
): Promise<LeadActivityContext[]> {
  if (!associatedContactIds || associatedContactIds.length === 0) {
    return [];
  }

  // Fetch leads that match the associated contact CRM IDs
  const { data: leads, error: leadsError } = await supabase
    .from('leads')
    .select('id, crm_id, full_name, email')
    .eq('workspace_id', workspaceId)
    .in('crm_id', associatedContactIds);

  if (leadsError || !leads || leads.length === 0) {
    return [];
  }

  const leadActivities: LeadActivityContext[] = [];
  const dealCreatedTime = dealCreatedAt ? new Date(dealCreatedAt).getTime() : null;

  for (const lead of leads) {
    // Fetch all activities for this lead (including metadata for full content extraction)
    const { data: activities, error: activitiesError } = await supabase
      .from('activities')
      .select(
        'id, activity_notes, metadata, activity_category, activity_direction, activity_timestamp, analyzed_at, semantic_tags'
      )
      .eq('lead_id', lead.id)
      .order('activity_timestamp', { ascending: true });

    if (activitiesError || !activities) {
      continue;
    }

    const preDealActivities: LeadActivitySummary[] = [];
    const postDealActivities: LeadActivitySummary[] = [];

    for (const activity of activities) {
      const activityTime = new Date(activity.activity_timestamp).getTime();
      const isPreDeal = dealCreatedTime ? activityTime < dealCreatedTime : false;

      const summary: LeadActivitySummary = {
        activityId: activity.id,
        timestamp: activity.activity_timestamp,
        category: activity.activity_category,
        direction: activity.activity_direction,
      };

      // For analyzed activities, only include semantic tags (not raw notes)
      // For unanalyzed activities, include full content (notes + metadata body)
      if (activity.analyzed_at) {
        summary.semanticTags = activity.semantic_tags || [];
      } else {
        // Extract full content from notes + metadata body
        const fullContent = getFullActivityContent(activity);
        if (fullContent) {
          summary.notes = fullContent;
        }
      }

      if (isPreDeal) {
        preDealActivities.push(summary);
      } else {
        postDealActivities.push(summary);
      }
    }

    leadActivities.push({
      leadId: lead.id,
      leadName: lead.full_name,
      leadEmail: lead.email,
      preDealActivities,
      postDealActivities,
    });
  }

  return leadActivities;
}

// =============================================================================
// FINDING UPSERT (One per entity per month)
// =============================================================================

interface UpsertDealFindingData extends DealFindingData {
  entity_type: 'deal';
  finding_type: 'active_monitoring' | 'resurrection';
  current_signal?: string | null;
  current_signal_category?: string;
  ai_summary?: string | null;
  semantic_tags?: string[];
  priority_tags?: string[];
  sentiment_label?: string | null;
  rule_based_risk_type?: string | null;
  trace_id?: string;
}

interface UpsertResult {
  id: string;
  wasCreated: boolean;
}

/**
 * UPSERT a deal finding - one per deal per month for deduplication.
 */
async function upsertDealFinding(
  supabase: any,
  data: UpsertDealFindingData
): Promise<UpsertResult> {
  const selectExistingFinding = () =>
    supabase
      .from('findings')
      .select(
        'id, trace_ids, trace_count, semantic_tags, first_flagged_at, entity_snapshot_at_flag, current_signal'
      )
      .eq('workspace_id', data.workspace_id)
      .eq('deal_id', data.deal_id)
      .eq('flagged_month_start', data.flagged_month_start)
      .eq('finding_type', data.finding_type)
      .eq('status', 'active')
      .maybeSingle();

  const applyExistingFindingUpdate = async (existingFinding: any): Promise<UpsertResult> => {
    // Don't downgrade a flagged finding to not_flagged
    if (
      existingFinding.current_signal &&
      existingFinding.current_signal !== 'not_flagged' &&
      data.current_signal === 'not_flagged'
    ) {
      return { id: existingFinding.id, wasCreated: false };
    }

    // UPDATE existing finding with latest state
    const existingTraceIds = existingFinding.trace_ids || [];
    const existingSemanticTags = existingFinding.semantic_tags || [];

    // Merge semantic tags (union of all traces)
    const mergedTags = [...new Set([...existingSemanticTags, ...(data.semantic_tags || [])])];

    const now = new Date().toISOString();
    const updateData: any = {
      // Latest signal state
      current_signal: data.current_signal,
      current_signal_category: data.current_signal_category,

      // Latest AI output
      ai_summary: data.ai_summary,
      sentiment_label: data.sentiment_label,
      rule_based_risk_type: data.rule_based_risk_type,
      confidence_score: data.confidence_score,
      confidence_tier: determineDealConfidenceTier(data.confidence_score || 0),

      // Merged tags
      semantic_tags: mergedTags,
      priority_tags: data.priority_tags,

      // Supporting data
      supporting_data: data.supporting_data,

      // Trace linkage
      trace_ids: data.trace_id ? [...existingTraceIds, data.trace_id] : existingTraceIds,
      trace_count: (existingFinding.trace_count || 0) + 1,
      last_flagged_at: now,
      updated_at: now,
    };

    // Preserve the first baseline snapshot for the month. Only backfill if missing.
    if (!existingFinding.entity_snapshot_at_flag && data.entity_snapshot_at_flag) {
      updateData.entity_snapshot_at_flag = data.entity_snapshot_at_flag;
    }

    const { error } = await supabase
      .from('findings')
      .update(updateData)
      .eq('id', existingFinding.id);

    if (error) {
      console.error('Failed to update deal finding:', error);
      throw new Error(`Failed to update finding: ${error.message}`);
    }

    console.log(
      `[Atlas] Updated existing finding ${existingFinding.id} for deal ${data.deal_id} (trace_count: ${(existingFinding.trace_count || 0) + 1})`
    );

    return { id: existingFinding.id, wasCreated: false };
  };

  // Check for existing finding this month
  const { data: existingFinding } = await selectExistingFinding();

  if (existingFinding) {
    return applyExistingFindingUpdate(existingFinding);
  }

  // INSERT new finding for this month
  const now = new Date().toISOString();
  const insertData: any = {
    workspace_id: data.workspace_id,
    deal_id: data.deal_id,
    entity_type: data.entity_type,
    agent_configuration_id: data.agent_configuration_id,
    agent_run_id: data.agent_run_id,

    finding_type: data.finding_type,
    flagged_month_start: data.flagged_month_start,

    current_signal: data.current_signal,
    current_signal_category: data.current_signal_category,
    confidence_score: data.confidence_score,
    confidence_tier: determineDealConfidenceTier(data.confidence_score || 0),

    ai_summary: data.ai_summary,
    semantic_tags: data.semantic_tags || [],
    priority_tags: data.priority_tags || [],
    sentiment_label: data.sentiment_label,
    rule_based_risk_type: data.rule_based_risk_type,

    supporting_data: data.supporting_data,
    entity_snapshot_at_flag: data.entity_snapshot_at_flag,

    trace_ids: data.trace_id ? [data.trace_id] : [],
    trace_count: 1,
    first_flagged_at: now,
    last_flagged_at: now,

    status: 'active',
    outcome: 'pending',
  };

  if (data.resurrection_cohort_id) {
    insertData.resurrection_cohort_id = data.resurrection_cohort_id;
  }

  const { data: finding, error } = await supabase
    .from('findings')
    .insert(insertData)
    .select('id')
    .single();

  if (error) {
    if ((error as any)?.code === '23505') {
      const { data: conflictedFinding, error: conflictLookupError } = await selectExistingFinding();
      if (conflictLookupError || !conflictedFinding) {
        console.error(
          'Failed to recover after finding unique conflict:',
          conflictLookupError || error
        );
        throw new Error(
          `Failed to recover finding after unique conflict: ${conflictLookupError?.message || error.message}`
        );
      }

      console.warn(
        `[Atlas] Recovered finding insert race for deal ${data.deal_id}; updating existing row ${conflictedFinding.id}`
      );
      return applyExistingFindingUpdate(conflictedFinding);
    }

    console.error('Failed to create deal finding:', error);
    throw new Error(`Failed to create finding: ${error.message}`);
  }

  console.log(`[Atlas] Created new finding ${finding.id} for deal ${data.deal_id}`);

  return { id: finding.id, wasCreated: true };
}

/**
 * Determine the current signal type based on LLM result and user rules.
 */
function determineDealSignal(
  batchResult: BatchDealActivityAnalysisResult,
  userRuleResult: UserRuleEvaluationResult
): string | null {
  // If LLM detected a finding category, map to signal type
  if (batchResult.finding_category) {
    const categoryInfo = DEAL_SIGNAL_CATEGORIES[batchResult.finding_category];
    if (categoryInfo) {
      return categoryInfo.type;
    }
  }

  // If user rules triggered
  if (userRuleResult.riskType === 'at_risk') return 'at_risk';
  if (userRuleResult.riskType === 'stalled') return 'stalled';

  return null;
}
