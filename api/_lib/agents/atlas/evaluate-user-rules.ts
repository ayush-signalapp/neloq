/**
 * User-Configured Rule Evaluation for Atlas Agent (Deal Guardian)
 *
 * Evaluates deals against user-configured rules from active_agent_rules table.
 * These rules are created via the Atlas Rules Modal in Settings/Onboarding.
 *
 * Rule conditions supported:
 * - Time in stage (days/hours threshold)
 * - Activity count (with operator: gte, lt, eq)
 * - Activity window (since_last_stage_change or n_days)
 * - Activity type filters (email, call, meeting, etc.)
 * - Task hygiene (no future task, overdue task)
 */

import type { EnhancedDealSignals, DealSignalCategory } from './types.js';
import { evaluateValueOperator, normalizeOperator } from '../../shared/operators/index.js';

// =============================================================================
// TYPES
// =============================================================================

export type UserRuleBasedRiskType = 'at_risk' | 'stalled' | null;

/**
 * Database row from active_agent_rules table
 */
export interface ActiveAgentRule {
  id: string;
  workspace_id: string;
  agent_id: string | null;
  pipeline_id: string | null;
  target_status_or_stage: string;
  rule_type: 'at_risk' | 'stalled';

  // Time condition
  time_in_stage_value: number | null;
  time_in_stage_unit: 'days' | 'hours' | null;

  // Activity condition
  activity_count: number | null;
  activity_operator: 'gte' | 'lt' | 'eq' | null; // Canonical DB values per migration 20260211140500
  activity_scope: 'all_human' | 'selected' | null;
  activity_type_filters: string[] | null;
  activity_window_basis: 'since_last_stage_change' | 'n_days' | null;
  activity_window_value: number | null;
  activity_window_unit: 'days' | 'hours' | null;

  // Task condition
  check_future_task: boolean | null;
  overdue_task_value: number | null;
  overdue_task_unit: 'days' | 'hours' | null;
}

export interface TriggeredUserRule {
  ruleId: string;
  ruleType: 'at_risk' | 'stalled';
  targetStatusOrStage: string;
  conditionsMet: string[];
  signalCategory: DealSignalCategory;
}

export interface UserRuleEvaluationResult {
  riskType: UserRuleBasedRiskType;
  triggeredRules: TriggeredUserRule[];
  explanation: string;
}

// =============================================================================
// CONDITION EVALUATORS
// =============================================================================

/**
 * Evaluate time in stage condition
 */
function evaluateTimeCondition(
  signals: EnhancedDealSignals,
  rule: ActiveAgentRule
): { passed: boolean; description: string } | null {
  if (rule.time_in_stage_value === null) {
    return null; // Condition not configured
  }

  const threshold = rule.time_in_stage_value;
  const unit = rule.time_in_stage_unit || 'days';

  let actualValue: number | null;
  if (unit === 'hours') {
    actualValue = signals.hours_in_stage;
  } else {
    actualValue = signals.days_in_stage;
  }

  if (actualValue === null) {
    return { passed: false, description: `Time in stage unknown` };
  }

  const passed = actualValue >= threshold;
  const description = passed
    ? `Time in stage (${actualValue} ${unit}) >= threshold (${threshold} ${unit})`
    : `Time in stage (${actualValue} ${unit}) < threshold (${threshold} ${unit})`;

  return { passed, description };
}

/**
 * Get activity count based on scope and filters
 */
function getActivityCount(
  signals: EnhancedDealSignals,
  scope: 'all_human' | 'selected' | null,
  typeFilters: string[] | null
): number {
  // Default to all human activities
  if (!scope || scope === 'all_human' || !typeFilters || typeFilters.length === 0) {
    return signals.human_activity_count_since_stage_change;
  }

  // Sum up specific activity types
  let count = 0;
  const normalizedFilters = typeFilters.map((f) => f.toLowerCase());

  if (normalizedFilters.includes('email') || normalizedFilters.includes('emails')) {
    count += signals.email_count_since_stage_change;
  }
  if (normalizedFilters.includes('call') || normalizedFilters.includes('calls')) {
    count += signals.call_count_since_stage_change;
  }
  if (normalizedFilters.includes('meeting') || normalizedFilters.includes('meetings')) {
    count += signals.meeting_count_since_stage_change;
  }
  if (normalizedFilters.includes('note') || normalizedFilters.includes('notes')) {
    count += signals.note_count_since_stage_change;
  }
  if (normalizedFilters.includes('task') || normalizedFilters.includes('tasks')) {
    count += signals.task_count_since_stage_change;
  }

  return count;
}

/**
 * Evaluate activity count condition
 */
function evaluateActivityCondition(
  signals: EnhancedDealSignals,
  rule: ActiveAgentRule
): { passed: boolean; description: string } | null {
  if (rule.activity_count === null || rule.activity_operator === null) {
    return null; // Condition not configured
  }

  const threshold = rule.activity_count;
  const operator = rule.activity_operator;
  const normalizedOperator = normalizeOperator(operator);

  // Get the actual activity count based on scope and filters
  const actualCount = getActivityCount(signals, rule.activity_scope, rule.activity_type_filters);

  const passed = evaluateValueOperator(actualCount, normalizedOperator, threshold);
  const operatorSymbol =
    normalizedOperator === 'less_than'
      ? '<'
      : normalizedOperator === 'less_than_or_equal'
        ? '<='
        : normalizedOperator === 'greater_than'
          ? '>'
          : normalizedOperator === 'greater_than_or_equal'
            ? '>='
            : '=';
  const scopeDesc =
    rule.activity_scope === 'selected' && rule.activity_type_filters?.length
      ? `(${rule.activity_type_filters.join(', ')})`
      : '(all human)';

  const description = passed
    ? `Activity count ${scopeDesc}: ${actualCount} ${operatorSymbol} ${threshold}`
    : `Activity count ${scopeDesc}: ${actualCount} not ${operatorSymbol} ${threshold}`;

  return { passed, description };
}

/**
 * Evaluate task hygiene condition
 */
function evaluateTaskCondition(
  signals: EnhancedDealSignals,
  rule: ActiveAgentRule
): { passed: boolean; description: string } | null {
  // Check for "no future task" condition
  if (rule.check_future_task === true) {
    const passed = !signals.has_future_task;
    const description = passed ? 'No future task scheduled' : 'Future task is scheduled';
    return { passed, description };
  }

  // Check for "overdue task" condition
  if (rule.overdue_task_value !== null) {
    const threshold = rule.overdue_task_value;
    const unit = rule.overdue_task_unit || 'days';

    // Currently we only track overdue_task_days
    const actualOverdue = signals.overdue_task_days;

    if (actualOverdue === null) {
      return { passed: false, description: 'No overdue tasks' };
    }

    // Convert hours to days if needed for comparison
    const thresholdDays = unit === 'hours' ? threshold / 24 : threshold;
    const passed = actualOverdue >= thresholdDays;

    const description = passed
      ? `Task overdue by ${actualOverdue} days >= threshold (${threshold} ${unit})`
      : `Task overdue by ${actualOverdue} days < threshold (${threshold} ${unit})`;

    return { passed, description };
  }

  return null; // No task condition configured
}

// =============================================================================
// MAIN EVALUATION FUNCTION
// =============================================================================

/**
 * Evaluate a single rule against deal signals
 */
function evaluateRule(
  signals: EnhancedDealSignals,
  rule: ActiveAgentRule
): TriggeredUserRule | null {
  const conditionResults: { passed: boolean; description: string }[] = [];

  // Evaluate each condition type
  const timeResult = evaluateTimeCondition(signals, rule);
  if (timeResult) conditionResults.push(timeResult);

  const activityResult = evaluateActivityCondition(signals, rule);
  if (activityResult) conditionResults.push(activityResult);

  const taskResult = evaluateTaskCondition(signals, rule);
  if (taskResult) conditionResults.push(taskResult);

  // If no conditions configured, rule doesn't apply
  if (conditionResults.length === 0) {
    return null;
  }

  // ALL conditions must pass for the rule to trigger (AND logic)
  const allPassed = conditionResults.every((r) => r.passed);

  if (!allPassed) {
    return null;
  }

  // Map rule_type to signal_category
  // Note: For deals, 'stalled' maps to 'Decision Blocked' category
  const signalCategory: DealSignalCategory =
    rule.rule_type === 'at_risk' ? 'Ghosting' : 'Decision Blocked';

  return {
    ruleId: rule.id,
    ruleType: rule.rule_type,
    targetStatusOrStage: rule.target_status_or_stage,
    conditionsMet: conditionResults.filter((r) => r.passed).map((r) => r.description),
    signalCategory,
  };
}

/**
 * Evaluate user-configured rules for a deal
 *
 * @param supabase - Supabase client
 * @param workspaceId - Workspace ID
 * @param agentConfigurationId - Agent configuration ID (for active_deal_guardian)
 * @param pipelineId - Pipeline ID to filter rules
 * @param dealStage - Current deal stage to match rules against
 * @param signals - Enhanced deal signals
 */
export async function evaluateUserRulesForDeal(
  supabase: any,
  workspaceId: string,
  agentConfigurationId: string,
  pipelineId: string,
  dealStage: string | null,
  signals: EnhancedDealSignals
): Promise<UserRuleEvaluationResult> {
  // If no stage, can't match rules
  if (!dealStage) {
    return {
      riskType: null,
      triggeredRules: [],
      explanation: 'No deal stage to evaluate rules against.',
    };
  }

  // Fetch rules for this agent configuration, pipeline, and stage
  const { data: rules, error } = await supabase
    .from('active_agent_rules')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('agent_id', agentConfigurationId)
    .eq('pipeline_id', pipelineId)
    .eq('target_status_or_stage', dealStage);

  if (error) {
    console.error('[Atlas] Error fetching user rules:', error);
    return {
      riskType: null,
      triggeredRules: [],
      explanation: 'Error fetching user rules.',
    };
  }

  if (!rules || rules.length === 0) {
    return {
      riskType: null,
      triggeredRules: [],
      explanation: 'No user rules configured for this deal stage.',
    };
  }

  // Evaluate each rule
  const triggeredRules: TriggeredUserRule[] = [];

  for (const rule of rules as ActiveAgentRule[]) {
    const result = evaluateRule(signals, rule);
    if (result) {
      triggeredRules.push(result);
    }
  }

  // Determine overall risk type (at_risk takes precedence over stalled)
  let riskType: UserRuleBasedRiskType = null;

  if (triggeredRules.length > 0) {
    const hasAtRisk = triggeredRules.some((r) => r.ruleType === 'at_risk');
    const hasStalled = triggeredRules.some((r) => r.ruleType === 'stalled');

    if (hasAtRisk) {
      riskType = 'at_risk';
    } else if (hasStalled) {
      riskType = 'stalled';
    }
  }

  // Generate explanation
  let explanation = '';
  if (triggeredRules.length === 0) {
    explanation = 'Deal does not match any configured risk rules.';
  } else {
    const conditions = triggeredRules.flatMap((r) => r.conditionsMet);
    explanation = `User rules triggered: ${conditions.join('; ')}.`;
  }

  return {
    riskType,
    triggeredRules,
    explanation,
  };
}

/**
 * Generate a headline for user rule-based findings
 */
export function generateUserRuleHeadline(result: UserRuleEvaluationResult): string {
  if (result.triggeredRules.length === 0) {
    return 'Deal is progressing normally';
  }

  const primaryRule = result.triggeredRules[0];

  if (primaryRule.ruleType === 'at_risk') {
    return 'Deal at risk based on configured rules';
  } else {
    return 'Deal stalled based on configured rules';
  }
}
