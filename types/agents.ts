/**
 * Agent Architecture Type Definitions
 *
 * This file contains types for the agent system including:
 * - Agent configurations and types
 * - Findings (agent output)
 * - Decision traces (audit trail)
 * - Workspace guidelines (learned rules)
 */

import type { Json } from './db-primitives';

// =============================================================================
// ENUMS & CONSTANTS
// =============================================================================

export const AgentTypes = {
  ACTIVE_DEAL_GUARDIAN: 'active_deal_guardian', // Atlas - monitors active deals
  ACTIVE_LEAD_MONITOR: 'active_lead_monitor', // Iris - monitors leads
  DEAL_RESURRECTION: 'deal_resurrection', // Phoenix - resurfaces lost deals
  LEAD_RESURRECTION: 'lead_resurrection', // Ember - resurfaces cold leads
} as const;

export type AgentType = (typeof AgentTypes)[keyof typeof AgentTypes];

export const SignalTypes = {
  AT_RISK: 'at_risk',
  STALLED: 'stalled',
  RESURFACE: 'resurface',
  OPPORTUNITY: 'opportunity',
} as const;

export type SignalType = (typeof SignalTypes)[keyof typeof SignalTypes];

export const ConfidenceTiers = {
  HIGH: 'high', // >= 0.75 - auto-surface
  MEDIUM: 'medium', // 0.50 - 0.74 - needs review
  LOW: 'low', // < 0.50 - hidden by default
} as const;

export type ConfidenceTier = (typeof ConfidenceTiers)[keyof typeof ConfidenceTiers];

export const EntityTypes = {
  DEAL: 'deal',
  LEAD: 'lead',
} as const;

export type EntityType = (typeof EntityTypes)[keyof typeof EntityTypes];

export const RunTypes = {
  SCHEDULED: 'scheduled',
  EVENT_TRIGGERED: 'event_triggered',
  MANUAL: 'manual',
} as const;

export type RunType = (typeof RunTypes)[keyof typeof RunTypes];

export const RunStatuses = {
  PENDING: 'pending',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
} as const;

export type RunStatus = (typeof RunStatuses)[keyof typeof RunStatuses];

export const DecisionTypes = {
  FLAGGED: 'flagged',
  NOT_FLAGGED: 'not_flagged',
  SKIPPED: 'skipped',
} as const;

export type DecisionType = (typeof DecisionTypes)[keyof typeof DecisionTypes];

export const FeedbackTypes = {
  FINDING_HELPFUL: 'finding_helpful',
  FINDING_NOT_HELPFUL: 'finding_not_helpful',
  FALSE_POSITIVE: 'false_positive',
  FALSE_NEGATIVE: 'false_negative',
  CONFIRMATION: 'confirmation',
  THRESHOLD_ADJUSTMENT: 'threshold_adjustment',
  RULE_SUGGESTION: 'rule_suggestion',
} as const;

export type FeedbackType = (typeof FeedbackTypes)[keyof typeof FeedbackTypes];

export const GuidelineTypes = {
  THRESHOLD_ADJUSTMENT: 'threshold_adjustment',
  EXCLUSION: 'exclusion',
  INCLUSION: 'inclusion',
  STYLE_PREFERENCE: 'style_preference',
  CUSTOM: 'custom',
} as const;

export type GuidelineType = (typeof GuidelineTypes)[keyof typeof GuidelineTypes];

// =============================================================================
// FINDINGS
// =============================================================================

export interface Finding {
  id: string;
  workspace_id: string;
  deal_id: string | null;
  lead_id: string | null;
  entity_type: EntityType;
  agent_configuration_id: string;
  agent_run_id: string | null;
  signal_category: string;
  confidence_score: number | null;
  confidence_tier: ConfidenceTier;
  explanation: string;
  reasoning_chain: ReasoningStep[] | null;
  contributing_factors: ContributingFactor[] | null;
  status: 'active' | 'dismissed' | 'resolved' | 'archived';
  value_at_stake: number | null;
  created_at: string;
  updated_at: string;
}

export interface ReasoningStep {
  step_number: number;
  step_type: 'rule_check' | 'signal_detection' | 'threshold_comparison' | 'llm_analysis';
  input: Json;
  output: Json;
  explanation: string;
}

export interface ContributingFactor {
  factor_name: string;
  factor_value: Json;
  weight: number;
  explanation: string;
}

export interface FindingInsert {
  workspace_id: string;
  deal_id?: string | null;
  lead_id?: string | null;
  entity_type: EntityType;
  agent_configuration_id: string;
  agent_run_id?: string | null;
  signal_category: string;
  confidence_score?: number | null;
  confidence_tier?: ConfidenceTier;
  explanation: string;
  reasoning_chain?: ReasoningStep[] | null;
  contributing_factors?: ContributingFactor[] | null;
  status?: 'active' | 'dismissed' | 'resolved' | 'archived';
  value_at_stake?: number | null;
}

export interface FindingUpdate {
  status?: 'active' | 'dismissed' | 'resolved' | 'archived';
}

// =============================================================================
// AGENT RUNS
// =============================================================================

export interface AgentRun {
  id: string;
  workspace_id: string;
  agent_configuration_id: string;
  run_type: RunType;
  status: RunStatus;
  records_processed: number;
  records_total: number | null;
  findings_created: number;
  duration_ms: number | null;
  inngest_run_id: string | null;
  error_message: string | null;
  error_details: Json | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  triggered_by_user_id?: string | null;
}

export interface AgentRunInsert {
  workspace_id: string;
  agent_configuration_id: string;
  run_type: RunType;
  status?: RunStatus;
  records_total?: number | null;
  inngest_run_id?: string | null;
}

export interface AgentRunUpdate {
  status?: RunStatus;
  records_processed?: number;
  findings_created?: number;
  duration_ms?: number | null;
  error_message?: string | null;
  error_details?: Json | null;
  started_at?: string | null;
  completed_at?: string | null;
}

// =============================================================================
// DECISION TRACES
// =============================================================================

export interface DecisionTrace {
  id: string;
  workspace_id: string;
  agent_run_id: string;
  entity_type: EntityType;
  entity_id: string;
  input_snapshot: L1SignalSnapshot;
  rules_evaluated: RuleEvaluation[] | null;
  chain_of_thought: string | null;
  confidence_calculation: ConfidenceCalculation | null;
  decision: DecisionType;
  finding_id: string | null;
  user_feedback: -1 | 0 | 1 | null;
  user_edits: Json | null;
  feedback_at: string | null;
  created_at: string;
}

export interface L1SignalSnapshot {
  // Time-based signals
  days_in_stage?: number;
  activity_gap_days?: number;
  last_activity_at?: string;
  stage_entered_at?: string;

  // Volume signals
  email_count?: number;
  meeting_count?: number;
  call_count?: number;
  total_activity_count?: number;

  // Relationship signals
  stakeholder_count?: number;

  // Value signals
  deal_value?: number;

  // Stage signals
  current_stage?: string;
  pipeline_id?: string;

  // Custom signals (extensible)
  [key: string]: Json | undefined;
}

export interface RuleEvaluation {
  rule_id: string;
  rule_name: string;
  result: boolean;
  explanation: string;
  threshold?: Json;
  actual_value?: Json;
}

export interface ConfidenceCalculation {
  base_score: number;
  adjustments: ConfidenceAdjustment[];
  final_score: number;
  tier: ConfidenceTier;
}

export interface ConfidenceAdjustment {
  reason: string;
  adjustment: number;
}

export interface DecisionTraceInsert {
  workspace_id: string;
  agent_run_id: string;
  entity_type: EntityType;
  entity_id: string;
  input_snapshot: L1SignalSnapshot;
  rules_evaluated?: RuleEvaluation[] | null;
  chain_of_thought?: string | null;
  confidence_calculation?: ConfidenceCalculation | null;
  decision: DecisionType;
  finding_id?: string | null;
}

export interface DecisionTraceUpdate {
  user_feedback?: -1 | 0 | 1 | null;
  user_edits?: Json | null;
  feedback_at?: string | null;
}

// =============================================================================
// FEEDBACK LOG
// =============================================================================

export interface FeedbackLog {
  id: string;
  workspace_id: string;
  finding_id: string | null;
  decision_trace_id: string | null;
  feedback_type: FeedbackType;
  feedback_data: Json | null;
  context_snapshot: Json | null;
  processed: boolean;
  processed_at: string | null;
  user_id: string | null;
  created_at: string;
}

export interface FeedbackLogInsert {
  workspace_id: string;
  finding_id?: string | null;
  decision_trace_id?: string | null;
  feedback_type: FeedbackType;
  feedback_data?: Json | null;
  context_snapshot?: Json | null;
  user_id?: string | null;
}

// =============================================================================
// WORKSPACE GUIDELINES
// =============================================================================

export interface WorkspaceGuideline {
  id: string;
  workspace_id: string;
  rule_type: GuidelineType;
  rule_content: string;
  rule_config: Json | null;
  source_traces: string[] | null;
  source_feedback: string[] | null;
  confidence: number | null;
  applied_count: number;
  last_applied_at: string | null;
  is_active: boolean;
  is_auto_generated: boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceGuidelineInsert {
  workspace_id: string;
  rule_type: GuidelineType;
  rule_content: string;
  rule_config?: Json | null;
  source_traces?: string[] | null;
  source_feedback?: string[] | null;
  confidence?: number | null;
  is_auto_generated?: boolean;
}

// =============================================================================
// AGENT CONFIGURATION (extends existing)
// =============================================================================

export interface AgentConfiguration {
  id: string;
  workspace_id: string;
  agent_type: AgentType;
  pipeline_id: string | null;
  stage_id: string | null;
  configuration: AgentConfig;
  signals_to_watch: SignalConfig[];
  updated_at: string | null;
}

export interface AgentConfig {
  // Thresholds
  days_in_stage_threshold?: number;
  activity_gap_threshold?: number;
  min_stakeholder_count?: number;

  // Filters
  min_deal_value?: number;
  excluded_stages?: string[];

  // L2 settings
  enable_llm_analysis?: boolean;
  llm_trigger_confidence?: number;

  // Custom settings
  [key: string]: Json | undefined;
}

export interface SignalConfig {
  signal_category: string;
  enabled: boolean;
  weight: number;
  threshold?: Json;
  custom_config?: Json;
}

// =============================================================================
// EVENT TYPES (for Inngest)
// =============================================================================

export interface AgentRunRequestedEvent {
  workspaceId: string;
  agentConfigurationId: string;
  runType: RunType;
  entityIds?: string[]; // Optional: specific entities to process
  triggeredBy?: string; // User ID or 'system'

  // Resurrection-specific fields (Phoenix/Ember)
  resurrectionCohortId?: string; // Pre-created cohort ID
  cohortName?: string; // Denormalized for quick display
}

export interface AgentRunCompleteEvent {
  workspaceId: string;
  agentRunId: string;
  agentConfigurationId: string;
  status: RunStatus;
  findingsCreated: number;
  recordsProcessed: number;
}

export interface CRMDealsUpdatedEvent {
  workspaceId: string;
  dealIds: string[];
  updateType: 'created' | 'updated' | 'deleted';
}

export interface CRMLeadsUpdatedEvent {
  workspaceId: string;
  leadIds: string[];
  updateType: 'created' | 'updated' | 'deleted';
}

// =============================================================================
// RESURRECTION AGENT EVENT TYPES
// =============================================================================

/**
 * Event data for resurrection run request (Phoenix/Ember agents).
 */
export interface ResurrectionRunRequestedEvent {
  workspaceId: string;
  agentConfigurationId: string;
  runType: RunType;
  resurrectionCohortId: string;
  cohortName: string;
  triggeredBy: string;
}

/**
 * Event data for Phoenix chunk processing.
 */
export interface PhoenixChunkProcessEvent {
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
export interface EmberChunkProcessEvent {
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
// RESURRECTION RULE SET TYPES
// =============================================================================

/**
 * Operators for attribute-based filtering.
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
 * A single attribute-based filter rule.
 */
export interface AttributeFilterRule {
  id: string;
  field: string;
  operator: AttributeOperator;
  value: string | string[];
  dataType?: 'string' | 'number' | 'date' | 'enumeration';
}

/**
 * A single activity count filter rule.
 */
export interface ActivityFilterRule {
  id: string;
  activityField:
    | 'total'
    | 'emails'
    | 'calls'
    | 'meetings'
    | 'notes'
    | 'tasks'
    | 'all_human_touchpoints';
  operator: 'greater_than' | 'less_than' | 'equals';
  count: number;
  timeframe: 'overall' | 'last_30_days' | 'last_90_days';
}

/**
 * Semantic filters configuration for resurrection agents.
 */
export interface SemanticFiltersConfig {
  lossReasons: string[];
  lossReasonKeywords: Record<string, string[]>;
  customLossReasons: { name: string; keywords: string[] }[];
  relationshipQuality: string[];
  relationshipQualityKeywords: Record<string, string[]>;
  dealQuality?: string[];
  dealQualityKeywords?: Record<string, string[]>;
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
  lossReasons: string[];
  personas: string[];
  attributeRules: AttributeFilterRule[];
}

/**
 * Complete resurrection rule set configuration.
 */
export interface ResurrectionRuleSetConfig {
  name: string;
  sectionLogic: 'AND' | 'OR';
  semanticFilters: SemanticFiltersConfig;
  attributeFilters: AttributeFiltersConfig;
  exclusions: ExclusionsConfig;
}
