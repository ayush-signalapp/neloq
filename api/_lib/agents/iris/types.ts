/**
 * Iris Agent (Lead Monitor) Type Definitions
 *
 * Types for:
 * - Enhanced lead signals
 * - Activity analysis
 * - LLM outputs
 * - Signal categories
 */

import type { Json } from '../../types/database';

// =============================================================================
// SEMANTIC TAGS
// =============================================================================

/**
 * Risk-related semantic tags that can be detected in activities
 *
 * REDUCED CORE SET: Focused on high-confidence, actionable signals
 * UI Mappings:
 * - decision_maker_engaged → "Decision Maker Engaged"
 * - budget_concern → "Budget Issues"
 * - competitor_active → "Evaluating Competition" (uses custom keywords)
 * - custom_keyword_detected → "Track Keywords" (user configured)
 * - ghosting_risk → "Ghosting Risk"
 */
export const RISK_TAGS = [
  'ghosting_risk', // No response to multiple outreach attempts
  'budget_concern', // Pricing/budget pushback or freeze
  'competitor_active', // Actively evaluating competitors (uses custom competitor keywords)
] as const;

export type RiskTag = (typeof RISK_TAGS)[number];

/**
 * Opportunity-related semantic tags
 *
 * REDUCED CORE SET: Focused on high-confidence, actionable signals
 */
export const OPPORTUNITY_TAGS = [
  'decision_maker_engaged', // Direct communication with decision maker (renamed from decision_maker_identified)
  'positive_momentum', // Enthusiasm, praise, forward movement
  'urgency_detected', // Time-sensitive language
  'next_step_clear', // Clear action items established
  'buying_signal', // Explicit interest in moving forward (deal/proposal, not just meeting)
] as const;

export type OpportunityTag = (typeof OPPORTUNITY_TAGS)[number];

/**
 * Informational semantic tags
 *
 * REDUCED CORE SET: Essential tracking tags
 */
export const INFO_TAGS = [
  'meeting_scheduled', // Future meeting set
  'technical_discussion', // Technical details being discussed
  'custom_keyword_detected', // User-configured keyword found
] as const;

export type InfoTag = (typeof INFO_TAGS)[number];

export type SemanticTag = RiskTag | OpportunityTag | InfoTag;

/**
 * High-priority tags that should always appear in priority_tags
 * Ordered by importance (most important first)
 */
export const HIGH_PRIORITY_TAGS: SemanticTag[] = [
  'competitor_active',
  'budget_concern',
  'ghosting_risk',
  'buying_signal',
  'decision_maker_engaged',
];

/**
 * Medium-priority tags
 */
export const MEDIUM_PRIORITY_TAGS: SemanticTag[] = [
  'urgency_detected',
  'positive_momentum',
  'next_step_clear',
];

/**
 * Prioritize semantic tags for UI display
 * Returns top N tags based on impact and recency
 *
 * @param allTags - All tags detected across all activities
 * @param recentTags - Tags from the most recent batch of activities
 * @param limit - Maximum number of priority tags to return (default: 3)
 */
export function prioritizeTags(
  allTags: string[],
  recentTags: string[],
  limit: number = 3
): string[] {
  // Score each unique tag
  const uniqueTags = [...new Set(allTags)];

  const scored = uniqueTags.map((tag) => {
    let score = 0;

    // High priority tags get highest score
    const highPriorityIndex = HIGH_PRIORITY_TAGS.indexOf(tag as SemanticTag);
    if (highPriorityIndex !== -1) {
      score += 100 - highPriorityIndex * 5; // 100, 95, 90, 85, 80...
    }

    // Medium priority tags get moderate score
    const mediumPriorityIndex = MEDIUM_PRIORITY_TAGS.indexOf(tag as SemanticTag);
    if (mediumPriorityIndex !== -1) {
      score += 50 - mediumPriorityIndex * 5; // 50, 45, 40...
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
 * Note: 'Stalled' category is used by static rules for time-based detection
 */
export const SIGNAL_CATEGORIES = {
  // Risk categories (LLM-detected)
  Ghosting: { type: 'at_risk' as const, triggers: ['ghosting_risk'] },
  Competitor: { type: 'at_risk' as const, triggers: ['competitor_active'] },
  Budget: { type: 'at_risk' as const, triggers: ['budget_concern'] },

  // Risk categories (static rules)
  Stalled: { type: 'stalled' as const, triggers: [] }, // Time-based detection by static rules

  // Opportunity categories
  Urgency: { type: 'opportunity' as const, triggers: ['urgency_detected'] },
  Momentum: { type: 'opportunity' as const, triggers: ['positive_momentum', 'buying_signal'] },
  'Decision Maker': { type: 'opportunity' as const, triggers: ['decision_maker_engaged'] },
  'Ready to Engage': {
    type: 'opportunity' as const,
    triggers: ['next_step_clear', 'buying_signal'],
  },
} as const;

export type SignalCategory = keyof typeof SIGNAL_CATEGORIES;

// =============================================================================
// ACTIVITY ANALYSIS TYPES
// =============================================================================

/**
 * Activity data prepared for LLM analysis
 */
export interface ActivityForAnalysis {
  id: string;
  /** Combined subject/title + body content for analysis */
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
// ENHANCED LEAD SIGNALS
// =============================================================================

export type SentimentLabel = 'positive' | 'negative' | 'neutral' | 'mixed' | 'declining';

/**
 * Summary of previously analyzed activities for a lead
 */
export interface AnalyzedActivitiesSummary {
  total_count: number;
  positive_count: number;
  negative_count: number;
  neutral_count: number;
  tags_detected: SemanticTag[];
  last_analyzed_at: string | null;
  overall_sentiment: SentimentLabel | null;
}

/**
 * Enhanced L1 signals for lead analysis
 */
export interface EnhancedLeadSignals {
  // ========== TIME SIGNALS ==========
  days_in_status: number | null;
  hours_in_status: number | null;
  stage_changed_at: string | null;

  activity_gap_days: number | null;
  human_activity_gap_days: number | null;
  last_activity_at: string | null;
  last_human_activity_at: string | null;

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
 * Lead with enhanced signals attached
 */
export interface LeadWithEnhancedSignals {
  id: string;
  workspace_id: string;
  full_name: string | null;
  company_name: string | null;
  status: string | null;
  lifecyclestage: string | null;
  stage_changed_at: string | null;
  last_activity_at: string | null;
  last_human_activity_at: string | null;
  owner_id: string | null;
  engagement_score: number | null;
  sentiment_label: string | null;
  semantic_tags: string[] | null;
  ai_summary: string | null;
  signals: EnhancedLeadSignals;
}

// =============================================================================
// SIGNALS TO WATCH CONFIGURATION
// =============================================================================

/**
 * Structure of signals_to_watch JSONB column in agent_configurations
 */
export interface SignalsToWatch {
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
 * Common interface for LLM providers
 */
export interface ILLMProvider {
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
    lead: LeadWithEnhancedSignals,
    activities: ActivityForAnalysis[],
    taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
    options?: LLMAnalysisOptions,
    customFieldBlock?: string | null
  ): Promise<BatchActivityAnalysisResult>;

  /**
   * Analyze activities for daily sync (incremental analysis)
   *
   * Used when only new activities need to be analyzed, with context from previous analysis.
   */
  analyzeActivitiesDailySync(
    workspaceId: string,
    cache: LLMCacheHandle,
    lead: LeadWithEnhancedSignals,
    newActivities: ActivityForAnalysis[],
    previouslyAnalyzedActivities: AnalyzedActivity[],
    taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
    options?: LLMAnalysisOptions,
    customFieldBlock?: string | null
  ): Promise<BatchActivityAnalysisResult>;

  /**
   * Get accumulated token usage since last reset
   */
  getTokenUsage(): TokenUsage;

  /**
   * Reset token usage counters (call at start of agent run)
   */
  resetTokenUsage(): void;
}

// =============================================================================
// BATCH ANALYSIS TYPES
// =============================================================================

/**
 * Result of batch activity analysis (multiple activities at once)
 */
export interface BatchActivityAnalysisResult {
  /** Per-activity results */
  activity_results: Array<{
    activity_id: string;
    semantic_tags: SemanticTag[];
    sentiment_score: number;
    key_phrases: string[];
  }>;

  /** Aggregated analysis across all activities */
  overall_sentiment: SentimentLabel;
  narrative_summary: string;

  /** Finding recommendation (if any) */
  requires_finding: boolean;
  finding_category?: SignalCategory;
  finding_explanation?: string;
  confidence_score?: number;

  /** Detected signals */
  all_tags_detected: SemanticTag[];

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
 * Event emitted when a new activity is created (CRM-agnostic)
 */
export interface ActivityCreatedEvent {
  workspaceId: string;
  leadId: string;
  activityId: string;
}

/**
 * Event to trigger initial sync for Iris agent
 */
export interface IrisInitialSyncEvent {
  workspaceId: string;
  agentConfigurationId: string;
}

/**
 * Event to trigger daily sync for Iris agent
 */
export interface IrisDailySyncEvent {
  workspaceId: string;
  agentConfigurationId: string;
}

// =============================================================================
// FINDING CREATION TYPES
// =============================================================================

/**
 * Data needed to create a finding from analysis
 */
export interface FindingData {
  workspace_id: string;
  lead_id: string;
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
 * Data needed to create a decision trace (immutable audit record)
 */
export interface DecisionTraceData {
  workspace_id: string;
  agent_run_id?: string;
  entity_type: 'lead' | 'deal';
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
export function determineConfidenceTier(score: number): 'high' | 'medium' | 'low' {
  if (score >= 0.75) return 'high';
  if (score >= 0.5) return 'medium';
  return 'low';
}
