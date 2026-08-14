/**
 * Rule Generation Module
 *
 * This module contains types and pure functions for generating agent rules
 * from a rule structure template. The key concept is:
 *
 *   Generated Rules = Active Statuses/Stages × Rule Structure
 *
 * This simplifies state management by computing rules on-the-fly instead of
 * storing and synchronizing individual rules.
 */

import type {
  SentenceRuleData,
  CriteriaType,
  Outcome,
  ActivityOperator,
  TaskCondition,
} from '@/components/natural-language-builder/types';

// =============================================================================
// TYPES
// =============================================================================

/**
 * Condition types that can be used in rule structures
 */
export type RuleConditionType = 'time_in_stage' | 'human_touchpoints' | 'no_future_task';

/**
 * Operator for numeric comparisons
 */
export type ComparisonOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq';

/**
 * Touchpoint type options - single type or 'all_human' for all
 */
export type TouchpointType = 'all_human' | 'calls' | 'emails' | 'meetings';

/**
 * Time reference for activity conditions
 */
export type SinceTrigger = 'last_stage_change' | 'n_days';

/**
 * Task condition types
 */
export type TaskConditionType = 'no_future_task' | 'overdue_task';

/**
 * A single condition in a rule structure
 */
export interface RuleCondition {
  type: RuleConditionType;
  enabled?: boolean;

  // For time_in_stage
  operator?: ComparisonOperator;
  value?: number;
  unit?: 'days' | 'hours';

  // For human_touchpoints
  touchpointOperator?: 'is' | 'gt' | 'lt';
  touchpointCount?: number;
  touchpointType?: TouchpointType;
  touchpointTypes?: string[]; // Array of selected types for multi-select
  sinceTrigger?: SinceTrigger;
  sinceNDaysValue?: number;
  sinceNDaysUnit?: 'days' | 'hours';

  // For task hygiene (no_future_task type)
  taskCondition?: TaskConditionType;
  overdueValue?: number;
  overdueUnit?: 'days' | 'hours';
}

/**
 * Rule structure template - defines conditions for At Risk and Stalled buckets
 * This is the "template" that gets applied to all active statuses/stages
 */
export interface RuleStructure {
  atRisk: RuleCondition[];
  stalled: RuleCondition[];
  trackCompetitorMentions: boolean;
  trackOtherKeywords: boolean;
}

/**
 * API-compatible condition format (matches get-calibration-data.ts AgentRule.conditions)
 */
export interface APICondition {
  property: string;
  operator: string;
  value: number | boolean;
  unit?: string;
  // Activity-related fields
  window_value?: number;
  window_basis?: 'since_last_stage_change' | 'n_days';
  window_unit?: 'days' | 'hours';
  scope?: string; // 'all_human' or specific types
  selected_types?: string[]; // Array of activity types like ['calls', 'emails', 'meetings']
  // Task-related fields
  check_future_task?: boolean;
  overdue_task_value?: number;
  overdue_task_unit?: 'days' | 'hours';
}

/**
 * API-compatible rule format (matches get-calibration-data.ts AgentRule)
 */
export interface APIRule {
  status_id?: string;
  stage_id?: string;
  label: string;
  bucket: string;
  conditions: APICondition[];
}

/**
 * Entity/status item with id and label
 */
export interface StatusOrStage {
  id: string;
  label: string;
}

// =============================================================================
// DEFAULT STRUCTURES
// =============================================================================

/**
 * Default rule structure for Lead Monitor agent
 * Note: enabled defaults to true for all conditions
 */
export const DEFAULT_LEAD_RULE_STRUCTURE: RuleStructure = {
  atRisk: [
    { type: 'time_in_stage', operator: 'gte', value: 7, unit: 'days', enabled: true },
    {
      type: 'human_touchpoints',
      touchpointOperator: 'is',
      touchpointCount: 0,
      touchpointType: 'all_human',
      sinceTrigger: 'last_stage_change',
      enabled: true,
    },
    { type: 'no_future_task', enabled: true },
  ],
  stalled: [
    { type: 'time_in_stage', operator: 'gte', value: 21, unit: 'days', enabled: true },
    {
      type: 'human_touchpoints',
      touchpointOperator: 'gt',
      touchpointCount: 4,
      touchpointType: 'all_human',
      sinceTrigger: 'last_stage_change',
      enabled: true,
    },
  ],
  trackCompetitorMentions: false,
  trackOtherKeywords: false,
};

/**
 * Default rule structure for Deal Guardian agent
 * Note: enabled defaults to true for all conditions
 */
export const DEFAULT_DEAL_RULE_STRUCTURE: RuleStructure = {
  atRisk: [
    { type: 'time_in_stage', operator: 'gte', value: 7, unit: 'days', enabled: true },
    {
      type: 'human_touchpoints',
      touchpointOperator: 'is',
      touchpointCount: 0,
      touchpointType: 'all_human',
      sinceTrigger: 'last_stage_change',
      enabled: true,
    },
    { type: 'no_future_task', enabled: true },
  ],
  stalled: [
    { type: 'time_in_stage', operator: 'gte', value: 21, unit: 'days', enabled: true },
    {
      type: 'human_touchpoints',
      touchpointOperator: 'gt',
      touchpointCount: 4,
      touchpointType: 'all_human',
      sinceTrigger: 'last_stage_change',
      enabled: true,
    },
  ],
  trackCompetitorMentions: false,
  trackOtherKeywords: false,
};

// =============================================================================
// PURE FUNCTIONS - API FORMAT
// =============================================================================

/**
 * Map a RuleCondition to API condition format
 */
function mapConditionToAPI(
  condition: RuleCondition,
  entityType: 'lead' | 'deal',
  timeInStageValue?: number
): APICondition {
  switch (condition.type) {
    case 'time_in_stage':
      return {
        property: entityType === 'lead' ? 'time_in_status' : 'time_in_stage',
        operator: condition.operator || 'gte',
        value: condition.value || 7,
        unit: condition.unit || 'days',
      };

    case 'human_touchpoints': {
      // Map touchpointOperator to API operator
      let operator = 'eq';
      if (condition.touchpointOperator === 'gt') operator = 'gte';
      else if (condition.touchpointOperator === 'lt') operator = 'lt';

      // Determine window basis from sinceTrigger
      const windowBasis =
        condition.sinceTrigger === 'n_days' ? 'n_days' : 'since_last_stage_change';

      // Map touchpointTypes to scope and selected_types
      let scope: string = 'all_human';
      let selectedTypes: string[] | undefined;

      if (condition.touchpointTypes && condition.touchpointTypes.length > 0) {
        // If specific types are selected (not "All human touchpoints")
        const hasAllHuman = condition.touchpointTypes.some(
          (t) => t.toLowerCase().includes('all') || t === 'all_human'
        );
        if (!hasAllHuman) {
          scope = 'selected';
          selectedTypes = condition.touchpointTypes;
        }
      } else if (condition.touchpointType && condition.touchpointType !== 'all_human') {
        // Legacy single touchpointType field
        scope = 'selected';
        selectedTypes = [condition.touchpointType];
      }

      const apiCondition: APICondition = {
        property: 'human_activity_count',
        operator,
        value: condition.touchpointCount ?? 0,
        window_basis: windowBasis,
        scope,
      };

      // Only include selected_types if scope is not all_human
      if (selectedTypes) {
        apiCondition.selected_types = selectedTypes;
      }

      // Only set window_value and window_unit for n_days basis
      // For since_last_stage_change, these should be null
      if (windowBasis === 'n_days') {
        apiCondition.window_value = condition.sinceNDaysValue || 14;
        apiCondition.window_unit = condition.sinceNDaysUnit || 'days';
      }
      // Note: window_value is intentionally NOT set for since_last_stage_change

      return apiCondition;
    }

    case 'no_future_task': {
      // Handle both task condition types: no_future_task and overdue_task
      const taskCondition = condition.taskCondition || 'no_future_task';

      if (taskCondition === 'overdue_task') {
        return {
          property: 'overdue_task',
          operator: 'gt',
          value: condition.overdueValue || 0,
          unit: condition.overdueUnit || 'days',
          check_future_task: false, // Explicitly false for overdue task
          overdue_task_value: condition.overdueValue || 0,
          overdue_task_unit: condition.overdueUnit || 'days',
        };
      }

      // Default: no_future_task - explicitly set overdue fields to null/undefined
      return {
        property: 'has_future_task',
        operator: 'eq',
        value: false,
        check_future_task: true,
        // Note: overdue_task_value and overdue_task_unit are intentionally NOT set
      };
    }

    default:
      // Fallback for unknown condition types
      return {
        property: 'time_in_status',
        operator: 'gte',
        value: 7,
        unit: 'days',
      };
  }
}

/**
 * Extract the time_in_stage value from a conditions array (for window_value calculation)
 */
function getTimeInStageValue(conditions: RuleCondition[]): number {
  const timeCondition = conditions.find((c) => c.type === 'time_in_stage');
  return timeCondition?.value || 7;
}

/**
 * Generate API-format rules from structure and statuses/stages
 *
 * @param statusesOrStages - Array of status/stage objects with id and label
 * @param structure - Rule structure template
 * @param entityType - 'lead' or 'deal'
 * @returns Array of API-compatible rules
 */
export function generateAPIRulesFromStructure(
  statusesOrStages: StatusOrStage[],
  structure: RuleStructure,
  entityType: 'lead' | 'deal'
): APIRule[] {
  const rules: APIRule[] = [];
  const idField = entityType === 'lead' ? 'status_id' : 'stage_id';

  // Filter to only enabled conditions (same as UI rule generation)
  const enabledAtRisk = filterEnabledConditions(structure.atRisk);
  const enabledStalled = filterEnabledConditions(structure.stalled);

  statusesOrStages.forEach((item) => {
    // Generate At Risk rule (only if there are enabled conditions)
    if (enabledAtRisk.length > 0) {
      const timeValue = getTimeInStageValue(enabledAtRisk);
      rules.push({
        [idField]: item.id,
        label: item.label,
        bucket: 'At Risk',
        conditions: enabledAtRisk.map((cond) => mapConditionToAPI(cond, entityType, timeValue)),
      } as APIRule);
    }

    // Generate Stalled rule (only if there are enabled conditions)
    if (enabledStalled.length > 0) {
      const timeValue = getTimeInStageValue(enabledStalled);
      rules.push({
        [idField]: item.id,
        label: item.label,
        bucket: 'Stalled',
        conditions: enabledStalled.map((cond) => mapConditionToAPI(cond, entityType, timeValue)),
      } as APIRule);
    }
  });

  return rules;
}

// =============================================================================
// PURE FUNCTIONS - UI FORMAT (SentenceRuleData)
// =============================================================================

/**
 * Generate a unique ID for rules
 */
const generateId = () => Math.random().toString(36).substring(2, 9);

/**
 * Map a RuleCondition to SentenceRuleData criteria fields
 * This is the single source of truth for converting RuleStructure conditions to UI format
 */
export function mapConditionToUICriteria(
  condition: RuleCondition
): Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'> {
  switch (condition.type) {
    case 'time_in_stage':
      return {
        criteriaType: 'time_in_stage' as CriteriaType,
        timeValue: condition.value || 7,
        timeUnit: (condition.unit || 'days') as 'days' | 'hours',
      };

    case 'human_touchpoints': {
      // Map touchpointOperator to ActivityOperator
      let activityOperator: ActivityOperator = 'is';
      if (condition.touchpointOperator === 'gt') activityOperator = 'is_greater';
      else if (condition.touchpointOperator === 'lt') activityOperator = 'is_less';

      // Map touchpointType to activity types array
      const activityTypesMap: Record<TouchpointType, string[]> = {
        all_human: ['All human touchpoints'],
        calls: ['Call'],
        emails: ['Email'],
        meetings: ['Meeting'],
      };

      // Use touchpointTypes if available, otherwise map from touchpointType
      const activityTypes =
        condition.touchpointTypes && condition.touchpointTypes.length > 0
          ? condition.touchpointTypes
          : activityTypesMap[condition.touchpointType || 'all_human'];

      return {
        criteriaType: 'rep_activity' as CriteriaType,
        activityOperator,
        activityCount: condition.touchpointCount ?? 0,
        activityTypes,
        activityTimeRef: condition.sinceTrigger === 'n_days' ? 'n_days' : 'last_stage_change',
        ...(condition.sinceTrigger === 'n_days'
          ? {
              activityTimeValue: condition.sinceNDaysValue || 14,
              activityTimeUnit: (condition.sinceNDaysUnit || 'days') as 'days' | 'hours',
            }
          : {}),
      };
    }

    case 'no_future_task': {
      // Handle both task condition types: no_future_task and overdue_task
      const taskCondition = condition.taskCondition || 'no_future_task';

      const result: Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'> = {
        criteriaType: 'task_hygiene' as CriteriaType,
        taskCondition: taskCondition as TaskCondition,
      };

      // Add overdue params if applicable
      if (taskCondition === 'overdue_task') {
        result.overdueValue = condition.overdueValue || 3;
        result.overdueUnit = (condition.overdueUnit || 'days') as 'days' | 'hours';
      }

      return result;
    }

    default:
      return {
        criteriaType: 'time_in_stage' as CriteriaType,
        timeValue: 7,
        timeUnit: 'days',
      };
  }
}

/**
 * Map bucket string to Outcome type
 */
function bucketToOutcome(bucket: 'atRisk' | 'stalled'): Outcome {
  return bucket === 'atRisk' ? 'at_risk' : 'stalled';
}

/**
 * Filter conditions by enabled state
 * Only includes conditions where enabled !== false
 */
function filterEnabledConditions(conditions: RuleCondition[]): RuleCondition[] {
  return conditions.filter((c) => c.enabled !== false);
}

/**
 * Generate UI-format rules (SentenceRuleData) from structure and statuses/stages
 *
 * @param statusesOrStages - Array of status/stage objects with id and label
 * @param structure - Rule structure template
 * @returns Array of SentenceRuleData for the UI
 */
export function generateUIRulesFromStructure(
  statusesOrStages: StatusOrStage[],
  structure: RuleStructure
): SentenceRuleData[] {
  const rules: SentenceRuleData[] = [];

  // Filter to only enabled conditions
  const enabledAtRisk = filterEnabledConditions(structure.atRisk);
  const enabledStalled = filterEnabledConditions(structure.stalled);

  statusesOrStages.forEach((item) => {
    // Generate At Risk rule (only if there are enabled conditions)
    if (enabledAtRisk.length > 0) {
      const primaryCondition = enabledAtRisk[0];
      const primaryCriteria = mapConditionToUICriteria(primaryCondition);

      const rule: SentenceRuleData = {
        id: generateId(),
        whereStatuses: [item.label],
        ...primaryCriteria,
        outcome: 'at_risk',
      };

      // Add AND conditions (remaining enabled conditions)
      if (enabledAtRisk.length > 1) {
        rule.andConditions = enabledAtRisk.slice(1).map(mapConditionToUICriteria);
      }

      rules.push(rule);
    }

    // Generate Stalled rule (only if there are enabled conditions)
    if (enabledStalled.length > 0) {
      const primaryCondition = enabledStalled[0];
      const primaryCriteria = mapConditionToUICriteria(primaryCondition);

      const rule: SentenceRuleData = {
        id: generateId(),
        whereStatuses: [item.label],
        ...primaryCriteria,
        outcome: 'stalled',
      };

      // Add AND conditions (remaining enabled conditions)
      if (enabledStalled.length > 1) {
        rule.andConditions = enabledStalled.slice(1).map(mapConditionToUICriteria);
      }

      rules.push(rule);
    }
  });

  return rules;
}

/**
 * Pipeline-based rule set for deals (used by AtlasRulesModal)
 */
export interface PipelineRuleSet {
  id: string;
  pipeline: string;
  pipeline_id: string;
  rules: SentenceRuleData[];
  signals: string[];
}

/**
 * Generate UI-format rule sets for deals, organized by pipeline
 *
 * @param pipelines - Array of pipeline objects with id, name, and stages
 * @param structure - Rule structure template
 * @param signals - Array of signal names to include
 * @returns Array of PipelineRuleSet for the UI
 */
export function generateDealUIRulesFromStructure(
  pipelines: Array<{
    pipeline_id: string;
    pipeline_label: string;
    stages: StatusOrStage[];
  }>,
  structure: RuleStructure,
  signals: string[] = []
): PipelineRuleSet[] {
  return pipelines.map((pipeline) => ({
    id: generateId(),
    pipeline: pipeline.pipeline_label,
    pipeline_id: pipeline.pipeline_id,
    rules: generateUIRulesFromStructure(pipeline.stages, structure),
    signals,
  }));
}

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Extract simple settings from a RuleStructure for display in Adjust Modal
 * This is useful for showing summary values without the full condition details
 */
export function extractSimpleSettings(structure: RuleStructure): {
  atRiskDays: number;
  atRiskNoActivity: boolean;
  atRiskNoFutureTask: boolean;
  stalledDays: number;
  competitorMentions: boolean;
  otherKeywords: boolean;
} {
  // Find time_in_stage conditions
  const atRiskTimeCondition = structure.atRisk.find((c) => c.type === 'time_in_stage');
  const stalledTimeCondition = structure.stalled.find((c) => c.type === 'time_in_stage');

  // Check for specific conditions in atRisk
  const hasNoActivityCondition = structure.atRisk.some(
    (c) => c.type === 'human_touchpoints' && c.touchpointCount === 0
  );
  const hasNoFutureTaskCondition = structure.atRisk.some((c) => c.type === 'no_future_task');

  return {
    atRiskDays: atRiskTimeCondition?.value || 7,
    atRiskNoActivity: hasNoActivityCondition,
    atRiskNoFutureTask: hasNoFutureTaskCondition,
    stalledDays: stalledTimeCondition?.value || 21,
    competitorMentions: structure.trackCompetitorMentions,
    otherKeywords: structure.trackOtherKeywords,
  };
}

/**
 * Update RuleStructure from simple settings changes
 * Preserves condition structure while updating specific values
 */
export function updateStructureFromSettings(
  structure: RuleStructure,
  settings: Partial<{
    atRiskDays: number;
    stalledDays: number;
    competitorMentions: boolean;
    otherKeywords: boolean;
  }>
): RuleStructure {
  return {
    atRisk: structure.atRisk.map((cond) => {
      if (cond.type === 'time_in_stage' && settings.atRiskDays !== undefined) {
        return { ...cond, value: settings.atRiskDays };
      }
      return cond;
    }),
    stalled: structure.stalled.map((cond) => {
      if (cond.type === 'time_in_stage' && settings.stalledDays !== undefined) {
        return { ...cond, value: settings.stalledDays };
      }
      return cond;
    }),
    trackCompetitorMentions: settings.competitorMentions ?? structure.trackCompetitorMentions,
    trackOtherKeywords: settings.otherKeywords ?? structure.trackOtherKeywords,
  };
}

/**
 * Add a condition to a bucket in the rule structure
 */
export function addConditionToStructure(
  structure: RuleStructure,
  bucket: 'atRisk' | 'stalled',
  condition: RuleCondition
): RuleStructure {
  return {
    ...structure,
    [bucket]: [...structure[bucket], condition],
  };
}

/**
 * Remove a condition from a bucket in the rule structure
 */
export function removeConditionFromStructure(
  structure: RuleStructure,
  bucket: 'atRisk' | 'stalled',
  index: number
): RuleStructure {
  return {
    ...structure,
    [bucket]: structure[bucket].filter((_, i) => i !== index),
  };
}

/**
 * Update a specific condition in the rule structure
 */
export function updateConditionInStructure(
  structure: RuleStructure,
  bucket: 'atRisk' | 'stalled',
  index: number,
  updates: Partial<RuleCondition>
): RuleStructure {
  return {
    ...structure,
    [bucket]: structure[bucket].map((cond, i) => (i === index ? { ...cond, ...updates } : cond)),
  };
}

/**
 * Signal configuration for API payload
 */
export interface SignalForAPI {
  label: string;
  keywords?: string[];
  rulebroadmatch?: boolean;
}

/**
 * Build signals array for API payload based on rule structure
 * Note: This returns basic signal labels. Keywords should be added separately
 * from the globalSignalConfig in the calling code.
 */
export function buildSignalsFromStructure(structure: RuleStructure): string[] {
  const signals: string[] = [];

  if (structure.trackCompetitorMentions) {
    signals.push('Evaluating Competition');
  }
  if (structure.trackOtherKeywords) {
    // Use consistent label that matches globalSignalConfig
    signals.push('Track other keywords');
  }

  return signals;
}

/**
 * Build signals array with keywords for API payload
 * @param structure - Rule structure with signal flags
 * @param signalConfig - Global signal config with keywords
 * @returns Array of signal objects with labels and keywords
 * @deprecated Use buildSignalsFromList instead for full signal support
 */
export function buildSignalsWithKeywords(
  structure: RuleStructure,
  signalConfig: Record<string, { keywords?: string[]; trackOther?: boolean }>
): SignalForAPI[] {
  const signals: SignalForAPI[] = [];

  if (structure.trackCompetitorMentions) {
    const config = signalConfig['Evaluating Competition'];
    signals.push({
      label: 'Evaluating Competition',
      ...(config?.keywords?.length && { keywords: config.keywords }),
    });
  }
  if (structure.trackOtherKeywords) {
    const config = signalConfig['Track other keywords'];
    signals.push({
      label: 'Track other keywords',
      ...(config?.keywords?.length && { keywords: config.keywords }),
    });
  }

  return signals;
}

/**
 * Build signals array with keywords from a list of signal labels
 * This is the preferred method as it supports all signals, not just the two in RuleStructure
 * @param signalLabels - Array of signal labels (e.g., from savedLeadMonitorSignals)
 * @param signalConfig - Global signal config with keywords
 * @returns Array of signal objects with labels and keywords
 */
export function buildSignalsFromList(
  signalLabels: string[],
  signalConfig: Record<string, { keywords?: string[]; trackOther?: boolean }>
): SignalForAPI[] {
  return signalLabels.map((label) => {
    const config = signalConfig[label];
    return {
      label,
      ...(config?.keywords?.length && { keywords: config.keywords }),
    };
  });
}

// =============================================================================
// BULLET POINT GENERATION FOR AGENT CARDS
// =============================================================================

/**
 * Generate human-readable bullet points from a RuleStructure for agent cards
 * Only generates from the atRisk conditions (primary display)
 */
export function generateBulletPointsFromStructure(
  structure: RuleStructure,
  entityType: 'lead' | 'deal'
): string[] {
  const bullets: string[] = [];
  const entityLabel = entityType === 'deal' ? 'stage' : 'status';

  // Process atRisk conditions
  for (const condition of structure.atRisk) {
    if (condition.enabled === false) continue;

    switch (condition.type) {
      case 'time_in_stage': {
        const value = condition.value || 7;
        const unit = condition.unit || 'days';
        const operator = condition.operator || 'gte';
        const opSymbol = operator === 'gte' || operator === 'gt' ? '>' : '<';
        bullets.push(`Have been in the same ${entityLabel} for ${opSymbol}${value} ${unit}`);
        break;
      }

      case 'human_touchpoints': {
        const count = condition.touchpointCount ?? 0;
        const opText =
          condition.touchpointOperator === 'is'
            ? ''
            : condition.touchpointOperator === 'gt'
              ? '>'
              : condition.touchpointOperator === 'lt'
                ? '<'
                : '';

        let sincePart = 'since last stage change';
        if (condition.sinceTrigger === 'n_days') {
          const nDaysValue = condition.sinceNDaysValue || 14;
          const nDaysUnit = condition.sinceNDaysUnit || 'days';
          sincePart = `in the last ${nDaysValue} ${nDaysUnit}`;
        }

        if (opText) {
          bullets.push(
            `Have ${opText}${count} ${count === 1 ? 'activity' : 'activities'} ${sincePart}`
          );
        } else {
          bullets.push(`Have ${count} ${count === 1 ? 'activity' : 'activities'} ${sincePart}`);
        }
        break;
      }

      case 'no_future_task': {
        if (condition.taskCondition === 'overdue_task') {
          const overdueValue = condition.overdueValue || 1;
          const overdueUnit = condition.overdueUnit || 'days';
          bullets.push(`And there is an overdue task by more than ${overdueValue} ${overdueUnit}`);
        } else {
          bullets.push('And do not have a future task');
        }
        break;
      }
    }
  }

  return bullets;
}

/**
 * Check if two rule structures are equal
 */
export function areStructuresEqual(a: RuleStructure, b: RuleStructure): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Create a deep copy of a rule structure
 */
export function cloneStructure(structure: RuleStructure): RuleStructure {
  return JSON.parse(JSON.stringify(structure));
}
