/**
 * Atlas Agent (Deal Guardian) - Main Export
 *
 * Exports all public interfaces for the Atlas agent.
 */

// Types
export * from './types.js';

// Signals computation
export {
  computeEnhancedDealSignals,
  computeSingleDealSignals,
  getAnalyzedActivitiesSummaryForDeal,
} from './signals.js';

// Health score computation - DEPRECATED
// Health score has been replaced by sentiment_label for consistency with Iris agent
// The following exports have been removed:
// - computeDealHealthScore
// - getHealthScoreStatus
// - getHealthScoreLabel
// - getHealthScoreColor

// Activity analysis
export {
  analyzeDeal,
  type AnalyzeDealOptions,
  type DealAnalysisResult,
  type DealAnalysisTimings,
} from './analyzer.js';

// User rule evaluation
export {
  evaluateUserRulesForDeal,
  generateUserRuleHeadline,
  type UserRuleEvaluationResult,
  type TriggeredUserRule,
  type UserRuleBasedRiskType,
} from './evaluate-user-rules.js';

// LLM providers
export {
  getDealLLMProvider,
  getDealLLMProviderForWorkspace,
  getDefaultDealProvider,
  type LLMProviderType,
} from './llm/index.js';
