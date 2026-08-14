/**
 * Resurrection Agents Module
 *
 * Shared utilities for Phoenix (deal resurrection) and Ember (lead resurrection) agents.
 *
 * This module provides:
 * - Type definitions for rule set configuration and evaluation
 * - Fast, code-based attribute and activity filter evaluation
 * - LLM-based semantic filter evaluation
 * - Exclusion rule evaluation
 * - Rule set evaluation orchestration
 */

// =============================================================================
// TYPE EXPORTS
// =============================================================================

export type {
  // Operator types
  AttributeOperator,
  ActivityOperator,
  ActivityTimeframe,
  ActivityFieldType,

  // Filter rule types
  AttributeFilterRule,
  ActivityFilterRule,
  CustomLossReason,

  // Configuration types
  SemanticFiltersConfig,
  AttributeFiltersConfig,
  ExclusionsConfig,
  ResurrectionRuleSetConfig,

  // Result types
  AttributeFilterResult,
  ActivityFilterResult,
  ExclusionFilterResult,
  SemanticFilterResult,
  RuleSetEvaluationResult,

  // Entity types
  ActivityForEvaluation,
  DealForEvaluation,
  LeadForEvaluation,
  EntityForEvaluation,

  // Cohort types
  CohortCriteria,
  CohortSyncResult,

  // Finding types
  ResurrectionFindingData,

  // Event types
  ResurrectionRunRequestedEventData,
  PhoenixChunkProcessEventData,
  EmberChunkProcessEventData,
} from './types.js';

// Constants
export {
  DEFAULT_PHOENIX_LOSS_REASONS,
  DEFAULT_EMBER_LOSS_REASONS,
  DEFAULT_RELATIONSHIP_QUALITY,
  DEFAULT_DEAL_QUALITY,
  DEFAULT_LEAD_QUALITY,
  DEFAULT_EXCLUSION_LOSS_REASONS,
  DEFAULT_EXCLUSION_PERSONAS,
  MIN_ACTIVITIES_FOR_ANALYSIS,
  MIN_ACTIVITY_CONTENT_LENGTH,
} from './types.js';

// =============================================================================
// ATTRIBUTE FILTER EXPORTS
// =============================================================================

export {
  evaluateAttributeFilters,
  getNestedValue,
  evaluateOperator,
  batchEvaluateAttributeFilters,
} from './attribute-filter.js';

// =============================================================================
// ACTIVITY FILTER EXPORTS
// =============================================================================

export {
  evaluateActivityFilters,
  countActivities,
  hasEnoughActivityData,
  getActivityDataSufficiencyDetails,
  getActivityStatistics,
  batchEvaluateActivityFilters,
} from './activity-filter.js';

// =============================================================================
// EXCLUSION FILTER EXPORTS
// =============================================================================

export {
  evaluateAttributeExclusions,
  prepareActivityContextForExclusion,
  buildSemanticExclusionPrompt,
  parseSemanticExclusionResponse,
  semanticExclusionToResult,
  evaluateAllExclusions,
  batchEvaluateAttributeExclusions,
  EXCLUSION_LOSS_REASON_KEYWORDS,
  EXCLUSION_PERSONA_KEYWORDS,
} from './exclusion-filter.js';

export type { SemanticExclusionLLMResponse } from './exclusion-filter.js';

// =============================================================================
// SEMANTIC FILTER EXPORTS
// =============================================================================

export {
  prepareActivityContext,
  buildSemanticFilterPrompt,
  parseSemanticFilterResponse,
  evaluateSemanticFilterResult,
  adjustConfidence,
  getConfidenceTier,
  LOSS_REASON_KEYWORDS,
  RELATIONSHIP_QUALITY_KEYWORDS,
  DEAL_QUALITY_KEYWORDS,
  LEAD_QUALITY_KEYWORDS,
} from './semantic-filter.js';

export type { SemanticFilterLLMResponse } from './semantic-filter.js';

// =============================================================================
// RULE EVALUATOR EXPORTS
// =============================================================================

export {
  evaluateFastFilters,
  batchEvaluateFastFilters,
  evaluateActivityFastFilters,
  evaluateRuleSet,
  generateResurrectionHeadline,
  generateResurrectionExplanation,
  deriveSignalCategories,
  createEntitySnapshot,
} from './rule-evaluator.js';

export type { LLMProvider, RuleEvaluationOptions, FastFilterOptions } from './rule-evaluator.js';
