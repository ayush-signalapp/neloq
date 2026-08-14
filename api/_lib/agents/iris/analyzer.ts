/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Activity Analyzer for Iris Agent
 *
 * Core analysis logic that:
 * - Analyzes activities with LLM (Initial Sync or Daily Sync)
 * - Updates activity records with semantic tags
 * - Detects sentiment shifts
 * - Creates findings when warranted (with deduplication)
 * - Implements confidence scoring
 */

import { createWorkspaceScopedClient } from '../../supabase/client.js';
import { getLLMProviderForWorkspace } from './llm/index.js';
import { computeSingleLeadSignals } from './signals.js';
import { evaluateUserRulesForLead } from './evaluate-user-rules.js';
import { getCustomFieldContext } from '../../shared/custom-field-context.js';
import type { UserRuleEvaluationResult } from './evaluate-user-rules.js';
import type {
  LLMAnalysisOptions,
  SignalsToWatch,
  FindingData,
  DecisionTraceData,
  SemanticTag,
  BatchActivityAnalysisResult,
} from './types.js';
import { prioritizeTags, determineConfidenceTier } from './types.js';

// =============================================================================
// CONFIGURATION
// =============================================================================

// Note: Deduplication is now monthly (one finding per entity per month)
// See upsertFinding() for the new deduplication logic

// =============================================================================
// TYPES
// =============================================================================

export interface AnalyzeLeadOptions {
  workspaceId: string;
  agentConfigurationId: string;
  agentRunId?: string;
  leadId: string;
  /** For initial sync, analyze all activities */
  analyzeAllActivities?: boolean;
}

export interface AnalysisResult {
  activitiesAnalyzed: number;
  findingsCreated: number;
  sentimentShiftDetected: boolean;
  newSentimentLabel?: string;
  userRuleResult?: UserRuleEvaluationResult;
  /** Detailed timing breakdown for performance analysis */
  timings?: LeadAnalysisTimings;
}

/** Granular timing breakdown for lead analysis */
export interface LeadAnalysisTimings {
  /** Total analysis time in ms */
  total_ms: number;
  /** Time to fetch agent config from DB */
  fetch_config_ms: number;
  /** Time to compute lead signals (fetch lead + activities) */
  fetch_lead_signals_ms: number;
  /** Time to evaluate user rules */
  evaluate_rules_ms: number;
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
// LEAD ANALYSIS
// =============================================================================

/**
 * Analyze a lead's activities using Initial Sync or Daily Sync flow
 *
 * NEW ARCHITECTURE (2026-02-03):
 * 1. ALWAYS create decision_trace (immutable audit log)
 * 2. UPSERT finding (one per lead per month for deduplication)
 * 3. NO updates to leads table for AI columns (moved to findings)
 *
 * @param options.analyzeAllActivities - If true, uses Initial Sync (all activities).
 *                                       If false, uses Daily Sync (new activities only).
 */
export async function analyzeLead(options: AnalyzeLeadOptions): Promise<AnalysisResult> {
  const { workspaceId, agentConfigurationId, agentRunId, leadId, analyzeAllActivities } = options;

  // Initialize timing tracker
  const timings: LeadAnalysisTimings = {
    total_ms: 0,
    fetch_config_ms: 0,
    fetch_lead_signals_ms: 0,
    evaluate_rules_ms: 0,
    llm_api_call_ms: 0,
    update_activities_ms: 0,
    create_trace_ms: 0,
    upsert_finding_ms: 0,
  };
  const totalStart = Date.now();

  const supabase = await createWorkspaceScopedClient(workspaceId);

  // 1. Get agent configuration
  let stepStart = Date.now();
  const { data: agentConfig } = await supabase
    .from('agent_configurations')
    .select('signals_to_watch')
    .eq('id', agentConfigurationId)
    .single();
  timings.fetch_config_ms = Date.now() - stepStart;

  const signalsToWatch = agentConfig?.signals_to_watch as unknown as SignalsToWatch | null;
  const llmOptions: LLMAnalysisOptions = {
    competitors: signalsToWatch?.competitors || [],
    customKeywords: signalsToWatch?.custom_keywords || [],
  };

  // 2. Get lead with signals (includes activities to analyze)
  stepStart = Date.now();
  const lead = await computeSingleLeadSignals(workspaceId, leadId, {
    includeAllActivities: analyzeAllActivities,
    activityLimit: 100,
  });
  timings.fetch_lead_signals_ms = Date.now() - stepStart;

  if (!lead) {
    throw new Error(`Lead not found: ${leadId}`);
  }

  const activitiesToAnalyze = lead.signals.unanalyzed_activities;

  // =========================================================================
  // ALWAYS evaluate user-configured rules (even for leads without activity notes)
  // =========================================================================
  stepStart = Date.now();
  const userRuleResult = await evaluateUserRulesForLead(
    supabase,
    workspaceId,
    agentConfigurationId,
    lead.status,
    lead.signals
  );
  timings.evaluate_rules_ms = Date.now() - stepStart;

  // Get current month start for finding deduplication
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

  // Build entity snapshot for audit trail
  const entitySnapshot = {
    status: lead.status,
    lifecyclestage: lead.lifecyclestage,
    last_activity_at: lead.last_activity_at,
    stage_changed_at: lead.stage_changed_at,
    company_name: lead.company_name,
  };

  // If no activities to analyze with LLM, still process user rules
  if (activitiesToAnalyze.length === 0) {
    let findingsCreated = 0;

    // Create decision trace and finding if user rules detected risk
    if (userRuleResult.riskType === 'at_risk' || userRuleResult.riskType === 'stalled') {
      const primaryRule = userRuleResult.triggeredRules[0];

      // 1. ALWAYS create decision_trace (immutable audit)
      stepStart = Date.now();
      const traceId = await createDecisionTrace(supabase, {
        workspace_id: workspaceId,
        agent_run_id: agentRunId,
        entity_type: 'lead',
        entity_id: leadId,
        trace_type: 'rule_trigger',
        decision: 'flagged',
        input_snapshot: {
          days_in_status: lead.signals.days_in_status,
          activity_gap_days: lead.signals.activity_gap_days,
          human_activity_count: lead.signals.human_activity_count_since_stage_change,
        },
        triggered_rules: JSON.parse(JSON.stringify(userRuleResult.triggeredRules)),
        rule_based_risk_type: userRuleResult.riskType,
        rule_explanation: userRuleResult.explanation,
        entity_snapshot: entitySnapshot,
      });
      timings.create_trace_ms = Date.now() - stepStart;

      // 2. UPSERT finding (one per lead per month)
      stepStart = Date.now();
      const confidenceScore = calculateConfidenceScore('user_rules', {
        signalCount: userRuleResult.triggeredRules.length,
      });

      const findingResult = await upsertFinding(supabase, {
        workspace_id: workspaceId,
        lead_id: leadId,
        entity_type: 'lead',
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
        const notFlaggedTraceId = await createDecisionTrace(supabase, {
          workspace_id: workspaceId,
          agent_run_id: agentRunId,
          entity_type: 'lead',
          entity_id: leadId,
          trace_type: 'rule_trigger',
          decision: 'not_flagged',
          input_snapshot: {
            days_in_status: lead.signals.days_in_status,
            activity_gap_days: lead.signals.activity_gap_days,
            human_activity_count: lead.signals.human_activity_count_since_stage_change,
          },
          triggered_rules: [],
          rule_based_risk_type: null,
          rule_explanation: 'No user rules triggered and no activities to analyze.',
          entity_snapshot: entitySnapshot,
        });

        await upsertFinding(supabase, {
          workspace_id: workspaceId,
          lead_id: leadId,
          entity_type: 'lead',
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
        console.error(`[Iris] Failed to create not-flagged finding for lead ${leadId}:`, err);
      }
    }

    timings.total_ms = Date.now() - totalStart;
    console.log(`[Iris] Lead ${leadId} timings (no LLM):`, timings);

    return {
      activitiesAnalyzed: 0,
      findingsCreated,
      sentimentShiftDetected: false,
      userRuleResult,
      timings,
    };
  }

  // 3. Load custom field context for LLM (is_llm_context fields from custom_properties)
  const { data: leadRecord } = await supabase
    .from('leads')
    .select('custom_properties')
    .eq('id', leadId)
    .single();
  const customFieldBlock = await getCustomFieldContext(
    workspaceId,
    'lead',
    leadRecord?.custom_properties as Record<string, unknown> | null
  );

  // 4. Get LLM provider
  const provider = getLLMProviderForWorkspace(workspaceId);
  const cache = await provider.getOrCreateCache(workspaceId, llmOptions);

  // 5. Prepare task context
  const taskContext = {
    hasFutureTask: lead.signals.has_future_task,
    nextTaskAt: lead.signals.next_task_at,
    overdueTaskCount: lead.signals.overdue_task_count,
  };

  // 5. Call appropriate LLM method based on sync type
  let batchResult: BatchActivityAnalysisResult;

  stepStart = Date.now();
  if (analyzeAllActivities) {
    // Initial Sync: analyze all activities from scratch
    console.log(
      `[Iris] Initial sync for lead ${leadId}: analyzing ${activitiesToAnalyze.length} activities`
    );
    batchResult = await provider.analyzeActivitiesInitialSync(
      workspaceId,
      cache,
      lead,
      activitiesToAnalyze,
      taskContext,
      llmOptions,
      customFieldBlock
    );
  } else {
    // Daily Sync: analyze only new activities with previous context
    console.log(
      `[Iris] Daily sync for lead ${leadId}: analyzing ${activitiesToAnalyze.length} new activities`
    );
    batchResult = await provider.analyzeActivitiesDailySync(
      workspaceId,
      cache,
      lead,
      activitiesToAnalyze,
      lead.signals.analyzed_activities,
      taskContext,
      llmOptions,
      customFieldBlock
    );
  }
  timings.llm_api_call_ms = Date.now() - stepStart;

  // 6. Update activity records with per-activity results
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

  // 7. Determine sentiment shift
  const previousSentiment = lead.signals.existing_sentiment_label;
  const latestSentiment = batchResult.overall_sentiment;
  const sentimentShiftDetected =
    batchResult.is_sentiment_shift ||
    (previousSentiment !== null && previousSentiment !== latestSentiment);

  // 8. ALWAYS create decision_trace (immutable audit log)
  stepStart = Date.now();
  const traceId = await createDecisionTrace(supabase, {
    workspace_id: workspaceId,
    agent_run_id: agentRunId,
    entity_type: 'lead',
    entity_id: leadId,
    trace_type: 'llm_analysis',
    decision: batchResult.requires_finding ? 'flagged' : 'not_flagged',
    input_snapshot: {
      days_in_status: lead.signals.days_in_status,
      activity_gap_days: lead.signals.activity_gap_days,
      human_activity_count: lead.signals.human_activity_count_since_stage_change,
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

  // 9. UPSERT finding if warranted (one per lead per month)
  let findingsCreated = 0;
  if (batchResult.requires_finding && batchResult.finding_category) {
    const hasHighImpactTag = batchResult.all_tags_detected.some((tag) =>
      HIGH_IMPACT_TAGS.includes(tag)
    );
    const avgActivityLength =
      activitiesToAnalyze.reduce((sum, a) => sum + (a.activity_notes?.length || 0), 0) /
      activitiesToAnalyze.length;
    const confidenceScore =
      batchResult.confidence_score ??
      calculateConfidenceScore('llm', {
        signalCount: 1,
        activityNotesLength: avgActivityLength,
        hasHighImpactTag,
      });

    // Combine existing tags with new tags
    const allTags = [
      ...new Set([
        ...(lead.signals.existing_semantic_tags || []),
        ...batchResult.all_tags_detected,
      ]),
    ];

    // Calculate priority tags (top 3 most important for UI display)
    const priorityTags = prioritizeTags(allTags, batchResult.all_tags_detected, 3);

    stepStart = Date.now();
    const findingResult = await upsertFinding(supabase, {
      workspace_id: workspaceId,
      lead_id: leadId,
      entity_type: 'lead',
      agent_configuration_id: agentConfigurationId,
      agent_run_id: agentRunId,
      finding_type: 'active_monitoring',
      flagged_month_start: monthStart,
      entity_snapshot_at_flag: entitySnapshot,
      current_signal: determineSignal(batchResult, userRuleResult),
      current_signal_category: batchResult.finding_category,
      confidence_score: confidenceScore,
      ai_summary: batchResult.narrative_summary,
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
      await upsertFinding(supabase, {
        workspace_id: workspaceId,
        lead_id: leadId,
        entity_type: 'lead',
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
      console.error(`[Iris] Failed to create not-flagged finding for lead ${leadId}:`, err);
    }
  }

  timings.total_ms = Date.now() - totalStart;

  // Log detailed timing breakdown
  console.log(`[Iris] Lead ${leadId} timing breakdown:`, {
    total_ms: timings.total_ms,
    db_reads: {
      fetch_config_ms: timings.fetch_config_ms,
      fetch_lead_signals_ms: timings.fetch_lead_signals_ms,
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
// DECISION TRACE CREATION (Immutable Audit Log)
// =============================================================================

/**
 * Create an immutable decision trace record.
 * Every analysis (LLM or rule-based) creates a trace for audit purposes.
 */
async function createDecisionTrace(supabase: any, data: DecisionTraceData): Promise<string> {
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
    console.error('Failed to create decision trace:', error);
    throw new Error(`Failed to create decision trace: ${error.message}`);
  }

  return trace.id;
}

// =============================================================================
// CONFIDENCE SCORING
// =============================================================================

/**
 * Calculate confidence score for a finding.
 *
 * Base scores:
 * - Static rules (time-based): 0.90 (deterministic)
 * - LLM with clear signal: 0.80
 * - LLM with inferred signal: 0.65
 *
 * Adjustments:
 * - +0.05 for detailed activity notes (>200 chars)
 * - +0.02 per corroborating signal (max +0.10)
 * - -0.05 if activity is >7 days old
 */
function calculateConfidenceScore(
  source: 'user_rules' | 'llm',
  options: {
    signalCount?: number;
    activityNotesLength?: number;
    activityAgeInDays?: number;
    hasHighImpactTag?: boolean;
  }
): number {
  // Base score by source - user rules get high confidence as they're explicitly configured
  let score = source === 'user_rules' ? 0.9 : options.hasHighImpactTag ? 0.8 : 0.65;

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

/**
 * High-impact tags that warrant higher confidence
 */
const HIGH_IMPACT_TAGS: SemanticTag[] = [
  'competitor_active',
  'budget_concern',
  'ghosting_risk',
  'buying_signal',
  'decision_maker_engaged',
];

// =============================================================================
// FINDING UPSERT (One per entity per month)
// =============================================================================

interface UpsertFindingData extends FindingData {
  entity_type: 'lead' | 'deal';
  finding_type: 'active_monitoring' | 'resurrection';
  current_signal?: string | null;
  current_signal_category?: string;
  ai_summary?: string;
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
 * UPSERT a finding - one per entity per month for deduplication.
 *
 * If a finding already exists for this entity this month:
 * - UPDATE with latest state (merge tags, update summary, add trace)
 *
 * If no finding exists:
 * - INSERT new finding
 */
async function upsertFinding(supabase: any, data: UpsertFindingData): Promise<UpsertResult> {
  const selectExistingFinding = () =>
    supabase
      .from('findings')
      .select(
        'id, trace_ids, trace_count, semantic_tags, first_flagged_at, entity_snapshot_at_flag, current_signal'
      )
      .eq('workspace_id', data.workspace_id)
      .eq('lead_id', data.lead_id)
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
      // Latest signal state (most recent trace wins)
      current_signal: data.current_signal,
      current_signal_category: data.current_signal_category,

      // Latest AI output
      ai_summary: data.ai_summary,
      sentiment_label: data.sentiment_label,
      rule_based_risk_type: data.rule_based_risk_type,
      confidence_score: data.confidence_score,
      confidence_tier: determineConfidenceTier(data.confidence_score || 0),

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
      console.error('Failed to update finding:', error);
      throw new Error(`Failed to update finding: ${error.message}`);
    }

    console.log(
      `[Iris] Updated existing finding ${existingFinding.id} for lead ${data.lead_id} (trace_count: ${(existingFinding.trace_count || 0) + 1})`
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
    lead_id: data.lead_id,
    entity_type: data.entity_type,
    agent_configuration_id: data.agent_configuration_id,
    agent_run_id: data.agent_run_id,

    finding_type: data.finding_type,
    flagged_month_start: data.flagged_month_start,

    current_signal: data.current_signal,
    current_signal_category: data.current_signal_category,
    confidence_score: data.confidence_score,
    confidence_tier: determineConfidenceTier(data.confidence_score || 0),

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
        `[Iris] Recovered finding insert race for lead ${data.lead_id}; updating existing row ${conflictedFinding.id}`
      );
      return applyExistingFindingUpdate(conflictedFinding);
    }

    console.error('Failed to create finding:', error);
    throw new Error(`Failed to create finding: ${error.message}`);
  }

  console.log(`[Iris] Created new finding ${finding.id} for lead ${data.lead_id}`);

  return { id: finding.id, wasCreated: true };
}

/**
 * Determine the current signal type based on LLM result and user rules.
 * Uses recency-based logic: latest analysis wins.
 */
function determineSignal(
  batchResult: BatchActivityAnalysisResult,
  userRuleResult: UserRuleEvaluationResult
): string | null {
  // If LLM detected a finding category, use it
  if (batchResult.finding_category) {
    if (['Ghosting', 'Competitor', 'Budget'].includes(batchResult.finding_category)) {
      return 'at_risk';
    }
    if (['Stalled'].includes(batchResult.finding_category)) {
      return 'stalled';
    }
    if (
      ['Urgency', 'Momentum', 'Decision Maker', 'Ready to Engage'].includes(
        batchResult.finding_category
      )
    ) {
      return 'opportunity';
    }
  }

  // If user rules triggered
  if (userRuleResult.riskType === 'at_risk') return 'at_risk';
  if (userRuleResult.riskType === 'stalled') return 'stalled';

  // No signal detected
  return null;
}
