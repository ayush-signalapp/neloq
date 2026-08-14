/**
 * Shared transformation utilities for converting UI-format sentence rules
 * into the API-format expected by the Zod schemas in settings-agents.ts.
 *
 * Extracted from AgentsSettingsPanel.tsx to be reused in OnboardingMeetAgents.tsx
 * and any other consumer that needs to transform SentenceRuleData[] → ApiRule[].
 */

import type { SentenceRuleData } from '@/components/natural-language-builder/types';

// =============================================================================
// Types — mirror the Zod schema shapes in settings-agents.ts
// =============================================================================

export interface ApiCondition {
  property: string;
  operator: string;
  value: number | boolean;
  unit?: string;
  window_basis?: string;
  window_value?: number;
  window_unit?: string;
  scope?: string;
  selected_types?: string[];
  check_future_task?: boolean;
  overdue_task_value?: number;
  overdue_task_unit?: string;
}

export interface ApiRule {
  status_id?: string;
  stage_id?: string;
  label: string;
  bucket: string;
  conditions: ApiCondition[];
}

// =============================================================================
// Helpers
// =============================================================================

export const normalizeValue = (value: string): string =>
  String(value || '')
    .trim()
    .toLowerCase();

export const normalizeActivityTypeForApi = (value: string): string => {
  const normalized = normalizeValue(value);
  if (normalized === 'all human touchpoints') return 'all_human';
  if (normalized === 'call') return 'calls';
  if (normalized === 'email') return 'emails';
  if (normalized === 'meeting') return 'meetings';
  return value;
};

export const mapBucketToOutcome = (ruleType: string): 'at_risk' | 'stalled' => {
  if (ruleType === 'stalled') return 'stalled';
  return 'at_risk';
};

export const mapOutcomeToBucket = (outcome: string): string => {
  if (outcome === 'stalled') return 'Stalled';
  if (outcome === 'resurfaced') return 'Needs Attention';
  return 'At Risk';
};

export const mapUiActivityOperatorToDb = (operator: string | undefined): 'eq' | 'gt' | 'lt' => {
  if (operator === 'is_greater') return 'gt';
  if (operator === 'is_less') return 'lt';
  return 'eq';
};

// =============================================================================
// Core transformation: SentenceRuleData → ApiCondition[]
// =============================================================================

export const getApiConditionsFromSentenceRule = (
  rule: Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'>,
  entityType: 'lead' | 'deal'
): ApiCondition[] => {
  switch (rule.criteriaType) {
    case 'time_in_stage':
      return [
        {
          property: entityType === 'lead' ? 'time_in_status' : 'time_in_stage',
          operator: 'gte',
          value: rule.timeValue ?? 7,
          unit: rule.timeUnit || 'days',
        },
      ];

    case 'rep_activity': {
      const selectedTypes = Array.isArray(rule.activityTypes) ? rule.activityTypes : [];
      const includesAllHuman = selectedTypes.some(
        (type) => normalizeValue(type) === 'all human touchpoints'
      );
      const isSelectedScope = selectedTypes.length > 0 && !includesAllHuman;

      return [
        {
          property: 'human_activity_count',
          operator: mapUiActivityOperatorToDb(rule.activityOperator),
          value: rule.activityCount ?? 0,
          window_basis: rule.activityTimeRef === 'n_days' ? 'n_days' : 'since_last_stage_change',
          ...(rule.activityTimeRef === 'n_days'
            ? {
                window_value: rule.activityTimeValue || 14,
                window_unit: rule.activityTimeUnit || 'days',
              }
            : {}),
          scope: isSelectedScope ? 'selected' : 'all_human',
          ...(isSelectedScope
            ? { selected_types: selectedTypes.map(normalizeActivityTypeForApi) }
            : {}),
        },
      ];
    }

    case 'task_hygiene':
      if (rule.taskCondition === 'overdue_task') {
        return [
          {
            property: 'overdue_task',
            operator: 'gt',
            value: rule.overdueValue || 1,
            unit: rule.overdueUnit || 'days',
            check_future_task: false,
            overdue_task_value: rule.overdueValue || 1,
            overdue_task_unit: rule.overdueUnit || 'days',
          },
        ];
      }
      return [
        {
          property: 'has_future_task',
          operator: 'eq',
          value: false,
          check_future_task: true,
        },
      ];

    default:
      return [];
  }
};

// =============================================================================
// Core transformation: SentenceRuleData[] → ApiRule[]
// =============================================================================

/**
 * Transform an array of UI sentence rules into the API rule format expected by Zod.
 *
 * @param rules - UI-format rules from the sentence builder
 * @param entityType - 'lead' for Iris rules, 'deal' for Atlas rules
 * @param idByLabel - Map from normalized label → ID  (e.g. "new" → "abc-123")
 * @param labelById - Map from ID → display label  (e.g. "abc-123" → "New")
 * @returns API-format rules ready for the Zod schema
 */
export const buildApiRulesFromSentenceRules = (
  rules: SentenceRuleData[],
  entityType: 'lead' | 'deal',
  idByLabel: Map<string, string>,
  labelById: Map<string, string>
): ApiRule[] => {
  const apiRules: ApiRule[] = [];

  for (const rule of rules) {
    const criteriaSources: Array<
      Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'>
    > = [
      rule,
      ...((rule.andConditions || []) as Array<
        Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'>
      >),
    ];
    const criteria = criteriaSources.flatMap((condition) =>
      getApiConditionsFromSentenceRule(condition, entityType)
    );

    if (criteria.length === 0) continue;

    const statuses = Array.isArray(rule.whereStatuses) ? rule.whereStatuses : [];

    for (const status of statuses) {
      const normalizedStatus = normalizeValue(status);
      const resolvedId = idByLabel.get(normalizedStatus) || status;
      const resolvedLabel = labelById.get(resolvedId) || status;

      apiRules.push({
        ...(entityType === 'lead' ? { status_id: resolvedId } : { stage_id: resolvedId }),
        label: resolvedLabel,
        bucket: mapOutcomeToBucket(rule.outcome),
        conditions: criteria,
      });
    }
  }

  return apiRules;
};
