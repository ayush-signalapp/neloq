/**
 * Frontend Operators Module
 *
 * Shared utilities for operator handling in the frontend.
 * This module provides:
 * - Type definitions for operators
 * - Helper functions to identify operator types
 * - Converters between FilterRule and API scope formats
 *
 * Note: Core operator sets/labels/aliases are sourced from
 * shared/operators/contract.ts
 */

import type { FilterRule } from '@/components/LogicFilterBuilder';
import {
  ABSOLUTE_DATE_OPERATORS as SHARED_ABSOLUTE_DATE_OPERATORS,
  DATE_OPERATORS as SHARED_DATE_OPERATORS,
  FRONTEND_OPERATOR_ALIASES,
  MULTI_VALUE_OPERATORS as SHARED_MULTI_VALUE_OPERATORS,
  NO_VALUE_OPERATORS as SHARED_NO_VALUE_OPERATORS,
  OPERATOR_LABELS as SHARED_OPERATOR_LABELS,
} from '../../../shared/operators/contract';

// ============================================================================
// TYPES
// ============================================================================

export interface DateFilter {
  property: string;
  duration_days: number;
  operator?: string;
  value?: string; // for absolute operators: is_before, is_after, is_on, is_between (start)
  value_end?: string; // for is_between (end date)
}

export interface CustomFilter {
  field: string;
  operator: string;
  value: string | string[];
}

export interface OperatorOption {
  value: string;
  label: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

/**
 * Date operators that should be stored in date_filters (not custom_filters)
 */
export const DATE_OPERATORS: readonly string[] = SHARED_DATE_OPERATORS;

/**
 * Operators that don't require a value input
 */
export const NO_VALUE_OPERATORS: readonly string[] = SHARED_NO_VALUE_OPERATORS;

/**
 * Absolute date operators that require a stored date value
 */
export const ABSOLUTE_DATE_OPERATORS: readonly string[] = SHARED_ABSOLUTE_DATE_OPERATORS;

/**
 * Operators that support multiple values (arrays)
 */
export const MULTI_VALUE_OPERATORS: readonly string[] = SHARED_MULTI_VALUE_OPERATORS;

/**
 * Human-readable labels for operators (for UI display)
 */
export const OPERATOR_LABELS: Record<string, string> = SHARED_OPERATOR_LABELS;

/**
 * Normalize legacy/operator aliases to canonical keys.
 */
export const OPERATOR_ALIASES: Record<string, string> = {
  ...FRONTEND_OPERATOR_ALIASES,
};

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Check if an operator is a date-based operator
 */
export function isDateOperator(operator: string): boolean {
  return DATE_OPERATORS.includes(normalizeOperator(operator));
}

/**
 * Check if an operator requires no value input
 */
export function isNoValueOperator(operator: string): boolean {
  return NO_VALUE_OPERATORS.includes(normalizeOperator(operator));
}

/**
 * Check if an operator supports multiple values
 */
export function isMultiValueOperator(operator: string): boolean {
  return MULTI_VALUE_OPERATORS.includes(normalizeOperator(operator));
}

/**
 * Check if an operator is an absolute date operator (requires a stored date value)
 */
export function isAbsoluteDateOperator(operator: string): boolean {
  return ABSOLUTE_DATE_OPERATORS.includes(normalizeOperator(operator));
}

/**
 * Normalize legacy/operator aliases to canonical keys.
 */
export function normalizeOperator(operator: string): string {
  const normalized = operator.toLowerCase();
  return OPERATOR_ALIASES[normalized] || normalized;
}

/**
 * Check if an operator requires user value input.
 */
export function operatorRequiresValue(operator: string): boolean {
  return !isNoValueOperator(operator);
}

/**
 * Get the human-readable label for an operator
 */
export function getOperatorLabel(operator: string): string {
  const normalized = normalizeOperator(operator);
  return OPERATOR_LABELS[normalized] || OPERATOR_LABELS[operator] || operator;
}

/**
 * Get default operator options for a field data type.
 */
export function getOperatorsForDataType(dataType?: string): OperatorOption[] {
  switch (dataType) {
    case 'enumeration':
      return [
        { value: 'is_any_of', label: getOperatorLabel('is_any_of') },
        { value: 'is_none_of', label: getOperatorLabel('is_none_of') },
      ];
    case 'datetime':
      return [
        { value: 'last_n_days', label: getOperatorLabel('last_n_days') },
        { value: 'current_month', label: getOperatorLabel('current_month') },
        { value: 'current_quarter', label: getOperatorLabel('current_quarter') },
        { value: 'is_before', label: getOperatorLabel('is_before') },
        { value: 'is_after', label: getOperatorLabel('is_after') },
      ];
    case 'number':
      return [
        { value: 'gt', label: getOperatorLabel('gt') },
        { value: 'gte', label: getOperatorLabel('gte') },
        { value: 'lt', label: getOperatorLabel('lt') },
        { value: 'lte', label: getOperatorLabel('lte') },
        { value: 'eq', label: getOperatorLabel('eq') },
        { value: 'neq', label: getOperatorLabel('neq') },
      ];
    default:
      return [
        { value: 'eq', label: getOperatorLabel('eq') },
        { value: 'neq', label: getOperatorLabel('neq') },
        { value: 'contains', label: getOperatorLabel('contains') },
        { value: 'does_not_contain', label: getOperatorLabel('does_not_contain') },
      ];
  }
}

/**
 * Parse a comma-separated string into a trimmed, non-empty array of values.
 * Used throughout the codebase for multi-value operator handling.
 *
 * @example
 * parseCommaSeparatedValues('New, Open, In Progress')
 * // ['New', 'Open', 'In Progress']
 */
export function parseCommaSeparatedValues(value: string): string[] {
  return value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

// ============================================================================
// CONVERTERS: FilterRule → API Format
// ============================================================================

/**
 * Convert a FilterRule with a date operator to the API date_filter format.
 * Returns null if the rule is not a date operator.
 *
 * @example
 * const rule = { field: 'createdate', operator: 'current_month', value: 'current_month' };
 * const dateFilter = ruleToDateFilter(rule);
 * // { property: 'createdate', duration_days: 0, operator: 'current_month' }
 */
export function ruleToDateFilter(rule: FilterRule): DateFilter | null {
  if (!isDateOperator(rule.operator)) {
    return null;
  }

  const filter: DateFilter = {
    property: rule.field,
    // For last_n_days, use customDays; for others (current_month, etc.), duration_days is 0
    duration_days: rule.operator === 'last_n_days' ? rule.customDays || 30 : 0,
    operator: rule.operator,
  };

  // Store actual date value(s) for absolute date operators
  if (isAbsoluteDateOperator(rule.operator)) {
    if (rule.operator === 'is_between') {
      // is_between: value is the start date, valueEnd is the end date
      filter.value = rule.value;
      filter.value_end = rule.valueEnd;
    } else {
      // is_before, is_after, is_on: value is the date
      filter.value = rule.value;
    }
  }

  return filter;
}

/**
 * Convert a FilterRule to the API custom_filter format.
 * Handles value normalization (string with commas → array).
 *
 * @example
 * const rule = { field: 'hs_lead_status', operator: 'is_any_of', value: 'New, Open' };
 * const customFilter = ruleToCustomFilter(rule);
 * // { field: 'hs_lead_status', operator: 'is_any_of', value: ['New', 'Open'] }
 */
export function ruleToCustomFilter(rule: FilterRule): CustomFilter {
  let processedValue: string | string[] = rule.value;

  // Always convert to array for multi-value operators (is_any_of, is_none_of)
  // so the backend receives a consistent shape regardless of value count
  if (isMultiValueOperator(rule.operator) && typeof rule.value === 'string') {
    processedValue = parseCommaSeparatedValues(rule.value);
  }

  return {
    field: rule.field,
    operator: rule.operator,
    value: processedValue,
  };
}

// ============================================================================
// CONVERTERS: API Format → FilterRule
// ============================================================================

/**
 * Convert an API date_filter to FilterRule format.
 *
 * @example
 * const df = { property: 'createdate', duration_days: 0, operator: 'current_month' };
 * const rule = dateFilterToRule(df, 'Where');
 * // { conjunction: 'Where', field: 'createdate', operator: 'current_month', value: 'current_month' }
 */
export function dateFilterToRule(df: DateFilter, conjunction: 'Where' | 'And' = 'And'): FilterRule {
  // Use stored operator if available, otherwise default to last_n_days
  const operator = df.operator || 'last_n_days';

  // For absolute date operators, restore the stored date value(s)
  if (isAbsoluteDateOperator(operator)) {
    return {
      conjunction,
      field: df.property,
      operator,
      value: df.value || '',
      ...(operator === 'is_between' && { valueEnd: df.value_end }),
    };
  }

  return {
    conjunction,
    field: df.property,
    operator,
    value: operator, // For relative date operators, value is the operator name
    // Only set customDays for last_n_days operator
    ...(operator === 'last_n_days' && { customDays: df.duration_days }),
  };
}

/**
 * Convert an API custom_filter to FilterRule format.
 *
 * @example
 * const cf = { field: 'hs_lead_status', operator: 'is_any_of', value: ['New', 'Open'] };
 * const rule = customFilterToRule(cf, 'And');
 * // { conjunction: 'And', field: 'hs_lead_status', operator: 'is_any_of', value: 'New, Open' }
 */
export function customFilterToRule(
  cf: CustomFilter,
  conjunction: 'Where' | 'And' = 'And'
): FilterRule {
  return {
    conjunction,
    field: cf.field,
    operator: cf.operator,
    value: Array.isArray(cf.value) ? cf.value.join(', ') : cf.value,
  };
}

// ============================================================================
// BATCH CONVERTERS
// ============================================================================

/**
 * Convert an array of FilterRules to the API scope format.
 * Separates rules into date_filters and custom_filters based on operator type.
 *
 * @param rules - Array of FilterRules from LogicFilterBuilder
 * @param options - Configuration options
 * @returns Object with date_filters and custom_filters arrays
 *
 * @example
 * const rules = [
 *   { field: 'createdate', operator: 'last_n_days', customDays: 30 },
 *   { field: 'hs_lead_status', operator: 'is_any_of', value: 'New, Open' }
 * ];
 * const { date_filters, custom_filters } = rulesToScopeFilters(rules);
 */
export function rulesToScopeFilters(
  rules: FilterRule[],
  options?: {
    /** Fields to exclude from processing (e.g., fields handled separately like dealstage) */
    excludeFields?: string[];
  }
): {
  date_filters: DateFilter[];
  custom_filters: CustomFilter[];
} {
  const date_filters: DateFilter[] = [];
  const custom_filters: CustomFilter[] = [];
  const excludeFields = options?.excludeFields || [];

  rules.forEach((rule) => {
    // Skip rules with empty field
    if (!rule.field) return;

    // Skip excluded fields
    if (excludeFields.includes(rule.field)) return;

    // Handle date operators
    if (isDateOperator(rule.operator)) {
      const dateFilter = ruleToDateFilter(rule);
      if (dateFilter) {
        date_filters.push(dateFilter);
      }
    }
    // Handle all other operators
    else {
      custom_filters.push(ruleToCustomFilter(rule));
    }
  });

  return { date_filters, custom_filters };
}

/**
 * Convert API scope filters back to FilterRules for LogicFilterBuilder.
 *
 * @param date_filters - Array of date filters from API
 * @param custom_filters - Array of custom filters from API
 * @returns Array of FilterRules
 */
export function scopeFiltersToRules(
  date_filters: DateFilter[] = [],
  custom_filters: CustomFilter[] = []
): FilterRule[] {
  const rules: FilterRule[] = [];

  // Add date filters first
  date_filters.forEach((df) => {
    rules.push(dateFilterToRule(df, rules.length === 0 ? 'Where' : 'And'));
  });

  // Add custom filters
  custom_filters.forEach((cf) => {
    rules.push(customFilterToRule(cf, rules.length === 0 ? 'Where' : 'And'));
  });

  return rules;
}

// ============================================================================
// RE-EXPORT CONSOLIDATED SCOPE TYPES
// ============================================================================

export type {
  LeadCurrentScope,
  LeadScopePayload,
  PipelineScopeItem,
  DealCurrentScope,
  DealScopePayload,
} from './scope-types';
