/**
 * Resurrection Agents Type Definitions
 *
 * Shared types for Phoenix (deal resurrection) and Ember (lead resurrection) agents.
 * These types define the rule set configuration structure and evaluation results.
 */

// =============================================================================
// OPERATOR TYPES
// =============================================================================

/**
 * Operators for attribute-based filtering.
 * These are evaluated in pure JavaScript - no LLM calls.
 */
export type AttributeOperator =
  | 'greater_than'
  | 'greater_than_or_equal'
  | 'less_than'
  | 'less_than_or_equal'
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'does_not_contain'
  | 'is_any_of'
  | 'is_none_of'
  | 'is_known'
  | 'is_unknown'
  | 'before'
  | 'after'
  | 'last_n_days'
  | 'current_month'
  | 'current_quarter';

/**
 * Operators for activity count filtering.
 */
export type ActivityOperator = 'greater_than' | 'less_than' | 'equals';

/**
 * Timeframes for activity filtering.
 */
export type ActivityTimeframe = 'overall' | 'last_30_days' | 'last_90_days' | 'last_n_days';

/**
 * Activity types that can be filtered.
 */
export type ActivityFieldType =
  | 'total'
  | 'emails'
  | 'calls'
  | 'meetings'
  | 'notes'
  | 'tasks'
  | 'all_human_touchpoints';

// =============================================================================
// FILTER RULE TYPES
// =============================================================================

/**
 * A single attribute-based filter rule.
 * Evaluated against entity properties using pure JavaScript.
 */
export interface AttributeFilterRule {
  id: string;
  field: string; // CRM schema key (preferred) or legacy field name
  operator: AttributeOperator;
  value: string | string[]; // String for single value, array for is_any_of/is_none_of
  dataType?: 'string' | 'number' | 'date' | 'enumeration';
  fieldSchemaKey?: string; // Explicit schema key (optional)
  fieldLabel?: string; // Human-readable label (optional)
  fieldPath?: string; // Resolved DB field path used for evaluation (optional)
}

/**
 * A single activity count filter rule.
 * Evaluated by counting activities matching criteria.
 */
export interface ActivityFilterRule {
  id: string;
  activityField: ActivityFieldType;
  operator: ActivityOperator;
  count: number;
  timeframe: ActivityTimeframe;
  timeframeDays?: number; // For custom last_n_days
}

// =============================================================================
// SEMANTIC FILTER TYPES
// =============================================================================

/**
 * Custom loss reason defined by user.
 */
export interface CustomLossReason {
  name: string;
  keywords: string[];
}

/**
 * Semantic filters configuration.
 * These are evaluated using LLM analysis of activity content.
 */
export interface SemanticFiltersConfig {
  // Loss reasons to detect
  lossReasons: string[];
  lossReasonKeywords: Record<string, string[]>;
  customLossReasons: CustomLossReason[];

  // Relationship quality signals
  relationshipQuality: string[];
  relationshipQualityKeywords: Record<string, string[]>;

  // Deal quality signals (Phoenix only)
  dealQuality?: string[];
  dealQualityKeywords?: Record<string, string[]>;

  // Lead quality signals (Ember only)
  leadQuality?: string[];
  leadQualityKeywords?: Record<string, string[]>;
}

/**
 * Attribute filters configuration.
 */
export interface AttributeFiltersConfig {
  rules: AttributeFilterRule[];
  activityRules: ActivityFilterRule[];
}

/**
 * Exclusion rules configuration.
 */
export interface ExclusionsConfig {
  // Semantic exclusions (need LLM)
  lossReasons: string[]; // e.g., ['Product Mismatch', 'Acquired']
  personas: string[]; // e.g., ['Student/Researcher', 'Competitor']

  // Attribute-based exclusions (code-based)
  attributeRules: AttributeFilterRule[];
}

// =============================================================================
// RULE SET CONFIG (Main Structure)
// =============================================================================

/**
 * Complete resurrection rule set configuration.
 * This is the structure stored in resurrection_rule_sets.config
 */
export interface ResurrectionRuleSetConfig {
  name: string;
  sectionLogic: 'AND' | 'OR';
  semanticFilters: SemanticFiltersConfig;
  attributeFilters: AttributeFiltersConfig;
  exclusions: ExclusionsConfig;
}

// =============================================================================
// EVALUATION RESULT TYPES
// =============================================================================

/**
 * Result of attribute filter evaluation.
 */
export interface AttributeFilterResult {
  passes: boolean;
  matchedRules: string[];
  failedRule?: AttributeFilterRule;
  explanation?: string;
}

/**
 * Result of activity filter evaluation.
 */
export interface ActivityFilterResult {
  passes: boolean;
  matchedRules: string[];
  failedRule?: ActivityFilterRule;
  activityCounts?: Record<string, number>;
  explanation?: string;
}

/**
 * Result of exclusion rule evaluation.
 */
export interface ExclusionFilterResult {
  excluded: boolean;
  excludedBy?: string; // Which rule caused exclusion
  exclusionType?: 'attribute' | 'semantic_loss_reason' | 'semantic_persona';
  explanation?: string;
}

/**
 * Result of semantic filter evaluation (LLM-based).
 */
export interface SemanticFilterResult {
  passes: boolean;
  matchedCategories: {
    lossReasons: string[];
    relationshipQuality: string[];
    dealQuality?: string[]; // Phoenix only
    leadQuality?: string[]; // Ember only
  };
  confidence: number;
  explanation: string;
  rawLLMResponse?: string;
}

/**
 * Complete rule set evaluation result.
 */
export interface RuleSetEvaluationResult {
  passes: boolean;
  attributeResult: AttributeFilterResult;
  activityResult: ActivityFilterResult;
  exclusionResult: ExclusionFilterResult;
  semanticResult?: SemanticFilterResult; // Only populated if passed fast filters
  overallConfidence: number;
  explanation: string;
  skippedReason?: 'attribute_filter' | 'activity_filter' | 'exclusion' | 'insufficient_data';
}

// =============================================================================
// ENTITY TYPES FOR EVALUATION
// =============================================================================

/**
 * Activity record with fields needed for evaluation.
 */
export interface ActivityForEvaluation {
  id: string;
  activity_category: string;
  activity_notes: string | null;
  activity_direction: string | null;
  activity_timestamp: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metadata?: Record<string, any>;
  semantic_tags?: string[];
  analyzed_at?: string | null;
  source_entity_type?: 'deal' | 'lead';
  source_entity_id?: string;
  source_entity_label?: string;
}

/**
 * Deal with activities for resurrection evaluation.
 */
export interface DealForEvaluation {
  id: string;
  deal_name: string;
  amount: number | null;
  pipeline: string | null;
  stage: string | null;
  close_date: string | null;
  created_at: string | null;
  owner_id: string | null;
  last_activity_at: string | null;
  last_human_activity_at: string | null;
  stage_changed_at: string | null;
  associated_contact_ids: string[];
  associated_contacts?: Array<{
    id: string;
    full_name: string | null;
    email: string | null;
    last_activity_at?: string | null;
    last_human_activity_at?: string | null;
    status?: string | null;
  }>;
  activities: ActivityForEvaluation[];
  // Additional fields for attribute filtering
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

/**
 * Lead with activities for resurrection evaluation.
 */
export interface LeadForEvaluation {
  id: string;
  full_name: string | null;
  email: string | null;
  company_name: string | null;
  status: string | null;
  source: string | null;
  created_at: string | null;
  owner_id: string | null;
  last_activity_at: string | null;
  last_human_activity_at: string | null;
  stage_changed_at: string | null;
  employee_count: string | null;
  activities: ActivityForEvaluation[];
  // Additional fields for attribute filtering
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

/**
 * Union type for entity evaluation.
 */
export type EntityForEvaluation = DealForEvaluation | LeadForEvaluation;

// =============================================================================
// COHORT TYPES
// =============================================================================

/**
 * Cohort criteria from the UI.
 */
export interface CohortCriteria {
  segment: string; // e.g., "Closed Lost"
  period: string; // e.g., "Q4 2025"
  pipeline?: string; // Phoenix only
  // New fields for cohort snapshot-driven selection
  segmentId?: string; // CRM value (stage/status or tier id)
  segmentLabel?: string;
  periodStart?: string; // ISO date
  periodEnd?: string; // ISO date
  periodLabel?: string;
  yAxis?: 'stages' | 'values' | 'employee_count';
  xAxis?: 'created_date' | 'last_interaction';
  pipelineId?: string | null;
}

/**
 * Cohort sync result.
 */
export interface CohortSyncResult {
  syncedCount: number;
  entityIds: string[];
  syncedAt: string;
  staleBefore: boolean;
  /** Total entities matching criteria found in CRM */
  totalFromCrm: number;
  /** Entities actually written to DB (missing + stale) */
  upsertedCount: number;
  /** Entities skipped because local copy was fresh */
  skippedFreshCount: number;
}

// =============================================================================
// FINDING TYPES
// =============================================================================

/**
 * Data needed to create a resurrection finding.
 */
export interface ResurrectionFindingData {
  workspace_id: string;
  entity_id: string;
  entity_type: 'deal' | 'lead';
  agent_configuration_id: string;
  agent_run_id: string;
  resurrection_cohort_id: string;
  current_signal_category: string;
  headline: string;
  explanation: string;
  confidence_score: number;
  confidence_tier: 'high' | 'medium' | 'low';
  matched_filters: {
    lossReasons: string[];
    relationshipQuality: string[];
    dealQuality?: string[];
    leadQuality?: string[];
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entity_snapshot: Record<string, any>;
}

// =============================================================================
// EVENT TYPES
// =============================================================================

/**
 * Event data for resurrection run request.
 */
export interface ResurrectionRunRequestedEventData {
  workspaceId: string;
  agentConfigurationId: string;
  runType: 'manual';
  resurrectionCohortId: string;
  cohortName: string;
  triggeredByUserId: string;
  agentRunId: string;
}

/**
 * Event data for Phoenix chunk processing.
 */
export interface PhoenixChunkProcessEventData {
  workspaceId: string;
  agentConfigurationId: string;
  agentRunId: string;
  resurrectionCohortId: string;
  ruleSetConfig: ResurrectionRuleSetConfig;
  dealIds: string[];
  chunkIndex: number;
  totalChunks: number;
}

/**
 * Event data for Ember chunk processing.
 */
export interface EmberChunkProcessEventData {
  workspaceId: string;
  agentConfigurationId: string;
  agentRunId: string;
  resurrectionCohortId: string;
  ruleSetConfig: ResurrectionRuleSetConfig;
  leadIds: string[];
  chunkIndex: number;
  totalChunks: number;
}

// =============================================================================
// CONSTANTS
// =============================================================================

/**
 * Default loss reasons for Phoenix (deal resurrection).
 */
export const DEFAULT_PHOENIX_LOSS_REASONS = [
  'Budget Constraints',
  'Timing Issue',
  'Competitor Win',
  'Feature Gap',
  'Internal Priorities',
  'Went Dark',
  'Decision Maker Left',
  'Pricing Concerns',
] as const;

/**
 * Default loss reasons for Ember (lead resurrection).
 */
export const DEFAULT_EMBER_LOSS_REASONS = [
  'Budget Constraints',
  'Timing Issue',
  'Competitor Evaluating',
  'Feature Gap',
  'Internal Priorities',
  'No Response',
  'Wrong Persona',
  'Pricing Concerns',
] as const;

/**
 * Default relationship quality signals.
 */
export const DEFAULT_RELATIONSHIP_QUALITY = [
  'Decision Maker Engaged',
  'Multi-Threaded',
  'Executive Sponsor',
  'Technical Champion',
  'Strong Rapport',
] as const;

/**
 * Default deal quality signals (Phoenix).
 */
export const DEFAULT_DEAL_QUALITY = [
  'High Intent Shown',
  'Almost Closed',
  'Clear Use Case',
  'Budget Approved',
  'Timeline Defined',
] as const;

/**
 * Default lead quality signals (Ember).
 */
export const DEFAULT_LEAD_QUALITY = [
  'High Engagement',
  'Decision Maker',
  'Clear Use Case',
  'Budget Indicated',
  'Active Evaluation',
] as const;

/**
 * Default exclusion loss reasons.
 */
export const DEFAULT_EXCLUSION_LOSS_REASONS = [
  'Product Mismatch',
  'Acquired',
  'Out of Business',
  'Churned Customer',
  'Do Not Contact',
] as const;

/**
 * Default exclusion personas.
 */
export const DEFAULT_EXCLUSION_PERSONAS = [
  'Student/Researcher',
  'Competitor',
  'Job Seeker',
  'Personal Use',
  'Consultant',
] as const;

/**
 * Minimum activity data threshold for LLM analysis.
 * Entities with fewer activities will be skipped.
 */
export const MIN_ACTIVITIES_FOR_ANALYSIS = 1;

/**
 * Minimum activity content length for meaningful analysis.
 */
export const MIN_ACTIVITY_CONTENT_LENGTH = 50;
