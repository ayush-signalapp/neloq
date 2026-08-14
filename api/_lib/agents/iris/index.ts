/**
 * Iris Agent (Lead Monitor) - Main Export
 *
 * Exports all public interfaces for the Iris agent.
 */

// Types
export * from './types.js';

// Signals computation
export {
  computeEnhancedLeadSignals,
  computeSingleLeadSignals,
  getAnalyzedActivitiesSummary,
} from './signals.js';

// Activity analysis
export {
  analyzeLead,
  type AnalyzeLeadOptions,
  type AnalysisResult,
  type LeadAnalysisTimings,
} from './analyzer.js';

// User rule evaluation
export {
  evaluateUserRulesForLead,
  generateUserRuleHeadline,
  type UserRuleEvaluationResult,
  type TriggeredUserRule,
  type UserRuleBasedRiskType,
} from './evaluate-user-rules.js';

// LLM providers
export {
  getLLMProvider,
  getLLMProviderForWorkspace,
  getDefaultProvider,
  type LLMProviderType,
} from './llm/index.js';
