/**
 * Atlas Agent (Deal Guardian) Type Definitions
 *
 * Types for:
 * - Enhanced deal signals
 * - Activity analysis
 * - LLM outputs
 * - Signal categories
 * - Sentiment labels
 */

import type { Json } from '../../types/database';

// =============================================================================
// CONSTANTS
// =============================================================================

/**
 * Failure message returned by LLM providers when analysis fails.
 * Used to detect and filter out failed analysis results.
 */
export const LLM_FAILURE_SUMMARY = 'Analysis failed - returning neutral result';

// =============================================================================
// SEMANTIC TAGS
// =============================================================================

/**
 * Risk-related semantic tags that can be detected in deal activities
 *
 * REDUCED CORE SET: Focused on high-confidence, actionable signals
 * UI Mappings:
 * - timeline_slipping → "Defined Timeline"
 * - budget_concern → "Budget Fitment"
 * - competitor_active → "Evaluating Competition" (uses custom keywords)
 * - custom_keyword_detected → "Track Keywords" (user configured)
 * - champion_risk → "Champion Risk"
 * - ghosting_risk → "Ghosting Risk"
 * - decision_blocked → "Decision Blocked" (requires repeated mentions)
 */
export const DEAL_RISK_TAGS = [
  'timeline_slipping', // Close date being pushed or timeline concerns
  'ghosting_risk', // No response to outreach
  'champion_risk', // Key contact leaving or changed
  'competitor_active', // Actively evaluating competitors (uses custom keywords)
  'budget_concern', // Budget/pricing issues or freeze
  'decision_blocked', // Waiting on approval/stakeholder - requires REPEATED mentions
] as const;

export type DealRiskTag = (typeof DEAL_RISK_TAGS)[number];

/**
 * Opportunity-related semantic tags
 *
 * REDUCED CORE SET: Focused on high-confidence, actionable signals
 * UI Mappings:
 * - deal_committed → "Deal Committed"
 * - urgency_shift → "Urgency Shift"
 * - next_step_clear → "Next Step Clarity"
 * - positive_momentum → "Momentum"
 * - expansion_signal → "Expansion"
 */
export const DEAL_OPPORTUNITY_TAGS = [
  'deal_committed', // Verbal commit or contract requested
  'urgency_shift', // Timeline accelerating
  'next_step_clear', // Clear action items
  'positive_momentum', // Enthusiasm, praise, forward movement
  'expansion_signal', // Upsell opportunity
] as const;

export type DealOpportunityTag = (typeof DEAL_OPPORTUNITY_TAGS)[number];

/**
 * Informational semantic tags
 *
 * REDUCED CORE SET: Essential tracking tags
 */
export const DEAL_INFO_TAGS = [
  'decision_maker_engaged', // Direct communication with decision maker (renamed from stakeholder_identified)
  'pricing_discussed', // Pricing mentioned (neutral)
  'custom_keyword_detected', // User-configured keyword found
] as const;

export type DealInfoTag = (typeof DEAL_INFO_TAGS)[number];

export type DealSemanticTag = DealRiskTag | DealOpportunityTag | DealInfoTag;

/**
 * High-priority tags that should always appear in priority_tags
 * Ordered by importance (most important first)
 */
export const HIGH_PRIORITY_DEAL_TAGS: DealSemanticTag[] = [
  'competitor_active',
  'budget_concern',
  'ghosting_risk',
  'deal_committed',
  'champion_risk',
  'timeline_slipping',
  'decision_blocked',
];

/**
 * Medium-priority tags
 */
export const MEDIUM_PRIORITY_DEAL_TAGS: DealSemanticTag[] = [
  'urgency_shift',
  'positive_momentum',
  'expansion_signal',
  'decision_maker_engaged',
];

/**
 * Prioritize semantic tags for UI display
 * Returns top N tags based on impact and recency
 *
 * @param allTags - All tags detected across all activities
 * @param recentTags - Tags from the most recent batch of activities
 * @param limit - Maximum number of priority tags to return (default: 3)
 */
export function prioritizeDealTags(
  allTags: string[],
  recentTags: string[],
  limit: number = 3
): string[] {
  // Score each unique tag
  const uniqueTags = [...new Set(allTags)];

  const scored = uniqueTags.map((tag) => {
    let score = 0;

    // High priority tags get highest score
    const highPriorityIndex = HIGH_PRIORITY_DEAL_TAGS.indexOf(tag as DealSemanticTag);
    if (highPriorityIndex !== -1) {
      score += 100 - highPriorityIndex * 5; // 100, 95, 90, 85, 80, 75, 70...
    }

    // Medium priority tags get moderate score
    const mediumPriorityIndex = MEDIUM_PRIORITY_DEAL_TAGS.indexOf(tag as DealSemanticTag);
    if (mediumPriorityIndex !== -1) {
      score += 50 - mediumPriorityIndex * 5; // 50, 45, 40, 35...
    }

    // Recency bonus - tags from most recent analysis
    if (recentTags.includes(tag)) {
      score += 25;
    }

    // Frequency bonus - appears multiple times in all tags
    const frequency = allTags.filter((t) => t === tag).length;
    score += Math.min(frequency - 1, 3) * 5; // Up to +15 for frequent tags

    return { tag, score };
  });

  // Sort by score descending, return top N
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.tag);
}

// =============================================================================
// SIGNAL CATEGORIES (for Findings)
// =============================================================================

/**
 * Signal categories for findings
 *
 * REDUCED CORE SET: Aligned with UI display and high-confidence signals
 */
export const DEAL_SIGNAL_CATEGORIES = {
  // Risk categories
  Timeline: { type: 'at_risk' as const, triggers: ['timeline_slipping'] },
  'Champion Risk': { type: 'at_risk' as const, triggers: ['champion_risk'] },
  Competitor: { type: 'at_risk' as const, triggers: ['competitor_active'] },
  Budget: { type: 'at_risk' as const, triggers: ['budget_concern'] },
  Ghosting: { type: 'at_risk' as const, triggers: ['ghosting_risk'] },
  'Decision Blocked': { type: 'stalled' as const, triggers: ['decision_blocked'] },

  // Opportunity categories
  Urgency: { type: 'opportunity' as const, triggers: ['urgency_shift'] },
  Expansion: { type: 'opportunity' as const, triggers: ['expansion_signal'] },
  Momentum: { type: 'opportunity' as const, triggers: ['positive_momentum'] },
  'Ready to Close': {
    type: 'opportunity' as const,
    triggers: ['deal_committed', 'next_step_clear'],
  },
} as const;

export type DealSignalCategory = keyof typeof DEAL_SIGNAL_CATEGORIES;

// =============================================================================
// ACTIVITY ANALYSIS TYPES
// =============================================================================

/**
 * Activity data prepared for LLM analysis
 */
export interface ActivityForAnalysis {
  id: string;
  activity_notes: string;
  activity_category: string;
  activity_direction: string | null;
  activity_timestamp: string;
  is_human: boolean;
}

/**
 * Previously analyzed activity with semantic tags
 * Used to provide context in daily sync prompts
 */
export interface AnalyzedActivity {
  id: string;
  activity_category: string;
  activity_timestamp: string;
  semantic_tags: string[] | null;
  sentiment_score: number | null;
}

// =============================================================================
// CONTACT SUMMARY (for deal context)
// =============================================================================

export interface ContactSummary {
  id: string;
  name: string;
  email: string | null;
  role: string | null;
  company: string | null;
}

// =============================================================================
// ENHANCED DEAL SIGNALS
// =============================================================================

export type SentimentLabel = 'positive' | 'negative' | 'neutral' | 'mixed' | 'declining';

/**
 * Summary of previously analyzed activities for a deal
 */
export interface AnalyzedActivitiesSummary {
  total_count: number;
  positive_count: number;
  negative_count: number;
  neutral_count: number;
  tags_detected: DealSemanticTag[];
  last_analyzed_at: string | null;
  overall_sentiment: SentimentLabel | null;
}

/**
 * Pipeline stage information
 */
export interface PipelineStageInfo {
  stageId: string;
  label: string;
  displayOrder: number;
  isClosed: boolean;
  probability?: number;
}

/**
 * Enhanced L1 signals for deal analysis
 */
export interface EnhancedDealSignals {
  // ========== TIME SIGNALS ==========
  days_in_stage: number | null;
  hours_in_stage: number | null;
  stage_changed_at: string | null;

  activity_gap_days: number | null;
  human_activity_gap_days: number | null;
  last_activity_at: string | null;
  last_human_activity_at: string | null;

  // ========== CLOSE DATE SIGNALS ==========
  days_to_close: number | null;
  close_date: string | null;
  close_date_changed_at: string | null;
  close_date_push_count: number;
  is_close_date_past: boolean;
  days_overdue: number | null;

  // ========== AMOUNT SIGNALS ==========
  deal_amount: number | null;
  amount_changed_at: string | null;

  // ========== ACTIVITY COUNTS (Since Stage Change) ==========
  total_activity_count_since_stage_change: number;
  human_activity_count_since_stage_change: number;
  email_count_since_stage_change: number;
  call_count_since_stage_change: number;
  meeting_count_since_stage_change: number;
  note_count_since_stage_change: number;
  task_count_since_stage_change: number;

  // ========== DIRECTION SIGNALS (For Ghosting Detection) ==========
  outbound_count_since_stage_change: number;
  inbound_count_since_stage_change: number;
  response_ratio: number;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  days_since_last_inbound: number | null;
  days_since_last_outbound: number | null;

  // ========== TASK HYGIENE ==========
  has_future_task: boolean;
  next_task_at: string | null;
  overdue_task_days: number | null;
  overdue_task_count: number;

  // ========== STAKEHOLDER SIGNALS ==========
  associated_contact_count: number;
  associated_contacts: ContactSummary[];

  // ========== PIPELINE/STAGE CONTEXT ==========
  pipeline_id: string | null;
  pipeline_name: string;
  current_stage_id: string | null;
  current_stage_name: string;
  stage_order: number;
  total_stages: number;
  is_final_stage: boolean;
  stages_remaining: number;

  // ========== EXISTING SEMANTIC DATA ==========
  existing_semantic_tags: string[];
  existing_sentiment_label: SentimentLabel | null;

  // ========== ACTIVITY ANALYSIS STATE ==========
  unanalyzed_activities: ActivityForAnalysis[];
  /** Previously analyzed activities with their semantic tags (for daily sync context) */
  analyzed_activities: AnalyzedActivity[];
  analyzed_activities_summary: AnalyzedActivitiesSummary;
}

/**
 * Deal with enhanced signals attached
 */
export interface DealWithEnhancedSignals {
  id: string;
  workspace_id: string;
  crm_id: string;
  deal_name: string | null;
  amount: number | null;
  pipeline: string | null;
  stage: string | null;
  close_date: string | null;
  stage_changed_at: string | null;
  last_activity_at: string | null;
  last_human_activity_at: string | null;
  owner_id: string | null;
  engagement_score: number | null;
  sentiment_label: string | null;
  semantic_tags: string[] | null;
  ai_summary: string | null;
  signals: EnhancedDealSignals;
}

// =============================================================================
// SIGNALS TO WATCH CONFIGURATION
// =============================================================================

/**
 * Structure of signals_to_watch JSONB column in agent_configurations
 * for the Deal Guardian agent
 */
export interface DealSignalsToWatch {
  // Predefined semantic signals (from UI dropdown)
  semantic_signals: string[];

  // Custom competitor names (user-entered)
  competitors: string[];

  // Custom keywords to track (user-entered)
  custom_keywords: string[];
}

// =============================================================================
// LLM PROVIDER TYPES
// =============================================================================

/**
 * Options passed to LLM analysis
 */
export interface LLMAnalysisOptions {
  competitors: string[];
  customKeywords: string[];
}

/**
 * Cache handle for LLM prompt caching
 */
export interface LLMCacheHandle {
  provider: 'claude' | 'gemini';
  cache_name?: string; // For Gemini
  created_at: string;
}

/**
 * Token usage tracking for LLM cost calculation
 */
export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  provider: 'claude' | 'gemini';
}

/**
 * Common interface for LLM providers (Deal-specific)
 */
export interface IDealLLMProvider {
  /**
   * Create or get cached system context
   */
  getOrCreateCache(workspaceId: string, options?: LLMAnalysisOptions): Promise<LLMCacheHandle>;

  /**
   * Analyze activities for initial sync (first-time analysis)
   *
   * Used when all activities need to be analyzed from scratch.
   */
  analyzeActivitiesInitialSync(
    workspaceId: string,
    cache: LLMCacheHandle,
    deal: DealWithEnhancedSignals,
    activities: ActivityForAnalysis[],
    dealContext: DealContext,
    leadActivities: LeadActivityContext[],
    taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
    options?: LLMAnalysisOptions
  ): Promise<BatchDealActivityAnalysisResult>;

  /**
   * Analyze activities for daily sync (incremental analysis)
   *
   * Used when only new activities need to be analyzed, with context from previous analysis.
   */
  analyzeActivitiesDailySync(
    workspaceId: string,
    cache: LLMCacheHandle,
    deal: DealWithEnhancedSignals,
    newActivities: ActivityForAnalysis[],
    previouslyAnalyzedActivities: AnalyzedActivity[],
    dealContext: DealContext,
    leadActivities: LeadActivityContext[],
    taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
    options?: LLMAnalysisOptions
  ): Promise<BatchDealActivityAnalysisResult>;

  /**
   * Get accumulated token usage since last reset
   */
  getTokenUsage(): TokenUsage;

  /**
   * Reset token usage counters (call at start of agent run)
   */
  resetTokenUsage(): void;
}

/**
 * Lead activity context for deal analysis
 */
export interface LeadActivityContext {
  /** Lead basic info */
  leadId: string;
  leadName: string | null;
  leadEmail: string | null;

  /** Activities before deal was created */
  preDealActivities: LeadActivitySummary[];

  /** Activities after deal was created */
  postDealActivities: LeadActivitySummary[];
}

/**
 * Summary of a lead activity for deal context
 * For already-analyzed activities, we only send summary (no raw notes)
 */
export interface LeadActivitySummary {
  activityId: string;
  timestamp: string;
  category: string;
  direction: string | null;
  /** Only included if activity was not previously analyzed */
  notes?: string;
  /** Included if activity was previously analyzed */
  semanticTags?: string[];
  /** Included if activity was previously analyzed */
  sentimentScore?: number;
}

/**
 * Deal context for LLM analysis
 */
export interface DealContext {
  dealName: string | null;
  amount: number | null;
  pipelineName: string;
  stageName: string;
  stageOrder: number;
  totalStages: number;
  daysInStage: number | null;
  daysToClose: number | null;
  closeDatePushCount: number;
  associatedContacts: ContactSummary[];
  previousSentiment: SentimentLabel | null;
  previousTags: string[];

  /** Activities from associated leads */
  leadActivities: LeadActivityContext[];

  /** Custom field context block for LLM (from is_llm_context attributes) */
  customFieldBlock?: string | null;
}

// =============================================================================
// BATCH ANALYSIS TYPES
// =============================================================================

/**
 * Lead stance indicating their role/attitude in the deal
 */
export type LeadStance = 'champion' | 'neutral' | 'blocker' | 'disengaged';

/**
 * Per-lead insight from holistic deal analysis
 */
export interface LeadInsight {
  lead_email: string;
  stance: LeadStance;
  summary: string;
  key_tags: DealSemanticTag[];
}

/**
 * Severity level for unresolved concerns
 */
export type ConcernSeverity = 'high' | 'medium' | 'low';

/**
 * An unresolved concern from the deal timeline
 */
export interface UnresolvedConcern {
  stakeholder: string;
  concern: string;
  date: string;
  severity: ConcernSeverity;
}

/**
 * Result of batch activity analysis (multiple activities at once)
 */
export interface BatchDealActivityAnalysisResult {
  /** Per-activity results */
  activity_results: Array<{
    activity_id: string;
    semantic_tags: DealSemanticTag[];
    sentiment_score: number;
    key_phrases: string[];
  }>;

  /** Per-lead insights from holistic analysis */
  lead_insights?: LeadInsight[];

  /** Unresolved concerns detected in the timeline */
  unresolved_concerns?: UnresolvedConcern[];

  /** Aggregated analysis across all activities */
  overall_sentiment: SentimentLabel;
  narrative_summary: string;

  /** Finding recommendation (if any) */
  requires_finding: boolean;
  finding_category?: DealSignalCategory;
  finding_explanation?: string;
  confidence_score?: number;

  /** Detected signals (aggregated from deal + lead activities) */
  all_tags_detected: DealSemanticTag[];

  /** Sentiment shift detection (for daily sync) */
  is_sentiment_shift?: boolean;
  shift_explanation?: string;

  /** Custom tracking */
  custom_keywords_found?: string[];
  competitors_mentioned?: string[];
}

// =============================================================================
// INNGEST EVENT TYPES
// =============================================================================

/**
 * Event to trigger initial sync for Atlas agent
 */
export interface AtlasInitialSyncEvent {
  workspaceId: string;
  agentConfigurationId: string;
}

/**
 * Event to trigger daily sync for Atlas agent
 */
export interface AtlasDailySyncEvent {
  workspaceId: string;
  agentConfigurationId: string;
}

// =============================================================================
// FINDING CREATION TYPES
// =============================================================================

/**
 * Data needed to create a finding from analysis
 */
export interface DealFindingData {
  workspace_id: string;
  deal_id: string;
  agent_configuration_id: string;
  agent_run_id?: string;
  confidence_score?: number;
  supporting_data?: Json;
  flagged_month_start?: string;
  resurrection_cohort_id?: string;
  entity_snapshot_at_flag?: Json;
}

// =============================================================================
// DECISION TRACE TYPES (Immutable Audit Log)
// =============================================================================

/**
 * Data needed to create a decision trace for deals (immutable audit record)
 */
export interface DealDecisionTraceData {
  workspace_id: string;
  agent_run_id?: string;
  entity_type: 'deal';
  entity_id: string;
  trace_type: 'llm_analysis' | 'rule_trigger';
  decision: 'flagged' | 'not_flagged' | 'skipped';
  input_snapshot?: Json;

  // LLM outputs
  sentiment_label?: string | null;
  narrative_summary?: string;
  semantic_tags?: string[];
  finding_category?: string;
  finding_explanation?: string;
  llm_confidence_score?: number;

  // Rule outputs
  triggered_rules?: Json;
  rule_explanation?: string;
  rule_based_risk_type?: string | null;

  // Context
  activities_analyzed_ids?: string[];
  entity_snapshot?: Json;
}

// =============================================================================
// CONFIDENCE TIER HELPER
// =============================================================================

/**
 * Determine confidence tier from score.
 * Used for filtering and stats display in the UI.
 */
export function determineDealConfidenceTier(score: number): 'high' | 'medium' | 'low' {
  if (score >= 0.75) return 'high';
  if (score >= 0.5) return 'medium';
  return 'low';
}

// =============================================================================
// HEALTH SCORE TYPES - DEPRECATED
// =============================================================================
// Health score computation has been deprecated in favor of sentiment_label.
// The following types have been removed:
// - HealthScoreFactors
// - HEALTH_SCORE_THRESHOLDS
// - HealthScoreStatus
// Use sentiment_label ('positive' | 'negative' | 'neutral' | 'mixed' | 'declining') instead.
