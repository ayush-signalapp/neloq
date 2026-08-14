/**
 * Universal Operators Module
 *
 * Backend operator utilities for normalization, evaluation, and CRM translation.
 * Core operator sets/labels/aliases are sourced from shared/operators/contract.ts.
 *
 * Usage:
 * - Save time (FE → BE): Use normalizeOperator() to standardize operator names
 * - Execution time (BE → CRM): Use resolveDateOperator() to convert symbolic operators to date ranges
 * - Evaluation time (BE): Use evaluateDateOperator() and evaluateValueOperator() for rule matching
 */

import {
  BACKEND_OPERATOR_ALIASES,
  DATE_OPERATORS as SHARED_DATE_OPERATORS,
  NO_VALUE_OPERATORS as SHARED_NO_VALUE_OPERATORS,
  MULTI_VALUE_OPERATORS as SHARED_MULTI_VALUE_OPERATORS,
  OPERATOR_LABELS as SHARED_OPERATOR_LABELS,
  HUBSPOT_OPERATOR_MAP,
  type HubSpotOperator,
} from '../../../../shared/operators/contract.js';

// ============================================================================
// TYPES
// ============================================================================

export type DateOperator =
  | 'last_n_days'
  | 'last_30_days'
  | 'last_60_days'
  | 'last_90_days'
  | 'last_180_days'
  | 'current_month'
  | 'last_month'
  | 'current_quarter'
  | 'before'
  | 'after'
  | 'is_between'
  | 'is_before'
  | 'is_after'
  | 'is_on'
  | 'since_creation'; // Special: means no date filter needed

export type ValueOperator =
  | 'equals'
  | 'not_equals'
  | 'eq'
  | 'neq'
  | 'greater_than'
  | 'greater_than_or_equal'
  | 'less_than'
  | 'less_than_or_equal'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'is_any_of'
  | 'is_none_of'
  | 'contains'
  | 'does_not_contain'
  | 'is'
  | 'is_not'
  | 'starts_with'
  | 'ends_with'
  | 'is_known'
  | 'is_unknown';

export type Operator = DateOperator | ValueOperator;

// ============================================================================
// CONSTANTS
// ============================================================================

/**
 * List of all date-based operators
 */
export const DATE_OPERATORS: readonly string[] = SHARED_DATE_OPERATORS;

/**
 * Operators that don't require a value input
 */
export const NO_VALUE_OPERATORS: readonly string[] = SHARED_NO_VALUE_OPERATORS;

/**
 * Operators that support multiple values (arrays)
 */
export const MULTI_VALUE_OPERATORS: readonly string[] = SHARED_MULTI_VALUE_OPERATORS;

/**
 * Map of operator aliases to their canonical form.
 * Used to normalize shorthand operators to standard names.
 */
export const OPERATOR_ALIASES: Record<string, string> = {
  ...BACKEND_OPERATOR_ALIASES,
};

/**
 * Human-readable labels for operators (for UI display)
 */
export const OPERATOR_LABELS: Record<string, string> = SHARED_OPERATOR_LABELS;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Check if an operator is a date-based operator
 */
export function isDateOperator(operator: string): boolean {
  return DATE_OPERATORS.includes(operator.toLowerCase());
}

/**
 * Check if an operator requires no value input
 */
export function isNoValueOperator(operator: string): boolean {
  return NO_VALUE_OPERATORS.includes(operator.toLowerCase());
}

/**
 * Check if an operator supports multiple values
 */
export function isMultiValueOperator(operator: string): boolean {
  return MULTI_VALUE_OPERATORS.includes(operator.toLowerCase());
}

/**
 * Normalize an operator to its canonical form.
 * Handles aliases and case differences.
 */
export function normalizeOperator(operator: string): string {
  const lowered = operator.toLowerCase().trim();
  return OPERATOR_ALIASES[lowered] || lowered;
}

/**
 * Get the human-readable label for an operator
 */
export function getOperatorLabel(operator: string): string {
  const normalized = normalizeOperator(operator);
  return OPERATOR_LABELS[normalized] || OPERATOR_LABELS[operator] || operator;
}

// ============================================================================
// DATE OPERATOR RESOLUTION (for execution time - converting to actual dates)
// ============================================================================

export interface DateRange {
  start: Date | null;
  end: Date | null;
  skipFilter: boolean; // true for 'since_creation' - means no date filter needed
}

/**
 * Resolve a date operator to a concrete date range.
 *
 * This is the single source of truth for what each date operator means.
 * Used at execution time when agents need to build CRM queries.
 *
 * @param operator - The date operator (e.g., 'current_month', 'last_n_days')
 * @param value - Optional value for operators like 'last_n_days' (the N)
 * @param referenceDate - The reference date (defaults to now)
 * @returns DateRange with start/end dates, or skipFilter=true for 'since_creation'
 *
 * @example
 * // Get date range for "last 30 days"
 * const range = resolveDateOperator('last_n_days', 30);
 * // range.start = 30 days ago, range.end = now
 *
 * @example
 * // Check if we need to apply a date filter
 * const range = resolveDateOperator('since_creation');
 * if (range.skipFilter) {
 *   // No date filter needed - use all data
 * }
 */
export function resolveDateOperator(
  operator: DateOperator | string,
  value?: number | string,
  referenceDate: Date = new Date()
): DateRange {
  const now = referenceDate;
  const normalizedOp = operator.toLowerCase() as DateOperator;

  // Special case: since_creation means no date filter
  // The agent function should interpret this as "use all data from entity creation"
  if (normalizedOp === 'since_creation') {
    return { start: null, end: null, skipFilter: true };
  }

  switch (normalizedOp) {
    case 'last_n_days': {
      const days = typeof value === 'number' ? value : parseInt(String(value), 10);
      if (isNaN(days)) {
        return { start: null, end: null, skipFilter: true };
      }
      const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      start.setUTCHours(0, 0, 0, 0);
      return { start, end: now, skipFilter: false };
    }

    case 'last_30_days':
      return resolveDateOperator('last_n_days', 30, now);

    case 'last_60_days':
      return resolveDateOperator('last_n_days', 60, now);

    case 'last_90_days':
      return resolveDateOperator('last_n_days', 90, now);

    case 'last_180_days':
      return resolveDateOperator('last_n_days', 180, now);

    case 'current_month': {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      start.setUTCHours(0, 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      return { start, end, skipFilter: false };
    }

    case 'last_month': {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      start.setUTCHours(0, 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
      return { start, end, skipFilter: false };
    }

    case 'current_quarter': {
      const quarterStart = Math.floor(now.getMonth() / 3) * 3;
      const start = new Date(now.getFullYear(), quarterStart, 1);
      start.setUTCHours(0, 0, 0, 0);
      const end = new Date(now.getFullYear(), quarterStart + 3, 0, 23, 59, 59, 999);
      return { start, end, skipFilter: false };
    }

    case 'before':
    case 'is_before': {
      if (!value) {
        return { start: null, end: null, skipFilter: true };
      }
      const beforeDate = new Date(value);
      if (isNaN(beforeDate.getTime())) {
        return { start: null, end: null, skipFilter: true };
      }
      return { start: null, end: beforeDate, skipFilter: false };
    }

    case 'after':
    case 'is_after': {
      if (!value) {
        return { start: null, end: null, skipFilter: true };
      }
      const afterDate = new Date(value);
      if (isNaN(afterDate.getTime())) {
        return { start: null, end: null, skipFilter: true };
      }
      return { start: afterDate, end: null, skipFilter: false };
    }

    case 'is_on': {
      if (!value) {
        return { start: null, end: null, skipFilter: true };
      }
      const onDate = new Date(value);
      if (isNaN(onDate.getTime())) {
        return { start: null, end: null, skipFilter: true };
      }
      const start = new Date(onDate);
      start.setUTCHours(0, 0, 0, 0);
      const end = new Date(onDate);
      end.setUTCHours(23, 59, 59, 999);
      return { start, end, skipFilter: false };
    }

    case 'is_between': {
      // For is_between, value should be an object { start: string, end: string }
      // or a string in format "start,end"
      if (!value) {
        return { start: null, end: null, skipFilter: true };
      }

      let startStr: string;
      let endStr: string;

      if (typeof value === 'object' && 'start' in (value as any) && 'end' in (value as any)) {
        startStr = (value as any).start;
        endStr = (value as any).end;
      } else if (typeof value === 'string' && value.includes(',')) {
        [startStr, endStr] = value.split(',').map((s) => s.trim());
      } else {
        return { start: null, end: null, skipFilter: true };
      }

      const start = new Date(startStr);
      const end = new Date(endStr);

      if (isNaN(start.getTime()) || isNaN(end.getTime())) {
        return { start: null, end: null, skipFilter: true };
      }

      start.setUTCHours(0, 0, 0, 0);
      end.setUTCHours(23, 59, 59, 999);

      return { start, end, skipFilter: false };
    }

    default:
      // Unknown operator - skip filter to be safe
      return { start: null, end: null, skipFilter: true };
  }
}

/**
 * Convert a resolved date range to HubSpot filter format.
 *
 * @param range - The resolved date range
 * @param propertyName - The HubSpot property name (e.g., 'createdate')
 * @returns Array of HubSpot filter objects, or empty array if skipFilter is true
 */
export function dateRangeToHubSpotFilters(
  range: DateRange,
  propertyName: string
): Array<{ propertyName: string; operator: string; value: string }> {
  if (range.skipFilter) {
    return [];
  }

  const filters: Array<{ propertyName: string; operator: string; value: string }> = [];

  if (range.start) {
    filters.push({
      propertyName,
      operator: 'GTE',
      value: range.start.getTime().toString(),
    });
  }

  if (range.end) {
    filters.push({
      propertyName,
      operator: 'LTE',
      value: range.end.getTime().toString(),
    });
  }

  return filters;
}

// ============================================================================
// VALUE OPERATOR EVALUATION (for attribute-filter.ts - rule matching)
// ============================================================================

/**
 * Evaluate a value operator against entity data.
 *
 * Used by attribute-filter.ts to check if an entity matches a rule.
 *
 * @param entityValue - The value from the entity being evaluated
 * @param operator - The operator to apply
 * @param filterValue - The value to compare against
 * @returns boolean indicating if the comparison passes
 */
export function evaluateValueOperator(
  entityValue: any,
  operator: string,
  filterValue: any
): boolean {
  const normalizedOp = normalizeOperator(operator);

  // Null/existence checks
  if (normalizedOp === 'is_known') {
    return entityValue !== null && entityValue !== undefined && entityValue !== '';
  }
  if (normalizedOp === 'is_unknown') {
    return entityValue === null || entityValue === undefined || entityValue === '';
  }

  // Handle null entity values for other operators
  if (entityValue === null || entityValue === undefined) {
    // Negation operators pass for null values
    if (['not_equals', 'is_none_of', 'does_not_contain', 'is_not'].includes(normalizedOp)) {
      return true;
    }
    return false;
  }

  // Array operators
  if (normalizedOp === 'is_any_of') {
    const values = Array.isArray(filterValue)
      ? filterValue
      : String(filterValue)
          .split(',')
          .map((v) => v.trim());
    return values.some((v) => String(entityValue).toLowerCase() === String(v).toLowerCase());
  }

  if (normalizedOp === 'is_none_of') {
    const values = Array.isArray(filterValue)
      ? filterValue
      : String(filterValue)
          .split(',')
          .map((v) => v.trim());
    return !values.some((v) => String(entityValue).toLowerCase() === String(v).toLowerCase());
  }

  // String operators
  if (normalizedOp === 'contains') {
    return String(entityValue).toLowerCase().includes(String(filterValue).toLowerCase());
  }
  if (normalizedOp === 'does_not_contain') {
    return !String(entityValue).toLowerCase().includes(String(filterValue).toLowerCase());
  }
  if (normalizedOp === 'starts_with') {
    return String(entityValue).toLowerCase().startsWith(String(filterValue).toLowerCase());
  }
  if (normalizedOp === 'ends_with') {
    return String(entityValue).toLowerCase().endsWith(String(filterValue).toLowerCase());
  }

  // Equality operators (string comparison, case-insensitive)
  if (normalizedOp === 'equals' || normalizedOp === 'is') {
    return String(entityValue).toLowerCase() === String(filterValue).toLowerCase();
  }
  if (normalizedOp === 'not_equals' || normalizedOp === 'is_not') {
    return String(entityValue).toLowerCase() !== String(filterValue).toLowerCase();
  }

  // Numeric comparison operators
  const ev = parseFloat(String(entityValue));
  const fv = parseFloat(String(filterValue));

  // If both can be parsed as numbers, do numeric comparison
  if (!isNaN(ev) && !isNaN(fv)) {
    switch (normalizedOp) {
      case 'greater_than':
        return ev > fv;
      case 'greater_than_or_equal':
        return ev >= fv;
      case 'less_than':
        return ev < fv;
      case 'less_than_or_equal':
        return ev <= fv;
    }
  }

  // Fallback: unknown operator
  console.warn(`[operators] Unknown operator: ${operator} (normalized: ${normalizedOp})`);
  return false;
}

// ============================================================================
// DATE OPERATOR EVALUATION (for attribute-filter.ts - rule matching)
// ============================================================================

/**
 * Evaluate a date operator against entity data.
 *
 * Used by attribute-filter.ts to check if an entity's date field matches a rule.
 *
 * @param entityDate - The date value from the entity
 * @param operator - The date operator to apply
 * @param value - Optional value for operators like 'last_n_days'
 * @param referenceDate - The reference date (defaults to now)
 * @returns boolean indicating if the date matches the operator criteria
 */
export function evaluateDateOperator(
  entityDate: Date | string | number,
  operator: DateOperator | string,
  value?: number | string,
  referenceDate?: Date
): boolean {
  // Convert to Date if needed
  const date = entityDate instanceof Date ? entityDate : new Date(entityDate);

  if (isNaN(date.getTime())) {
    return false;
  }

  const range = resolveDateOperator(operator as DateOperator, value, referenceDate);

  // since_creation means no filter, so always passes
  if (range.skipFilter) {
    return true;
  }

  const timestamp = date.getTime();

  // Check against range
  if (range.start && range.end) {
    return timestamp >= range.start.getTime() && timestamp <= range.end.getTime();
  }

  if (range.start && !range.end) {
    // after/is_after case
    return timestamp >= range.start.getTime();
  }

  if (!range.start && range.end) {
    // before/is_before case
    return timestamp <= range.end.getTime();
  }

  return false;
}

// ============================================================================
// HUBSPOT OPERATOR TRANSLATION (for CRM API calls)
// ============================================================================

/**
 * Translate an app-level operator to HubSpot Search API operator.
 *
 * This function handles all operator formats used in the app and converts
 * them to the exact enum values required by HubSpot's Search API.
 *
 * @param operator - The app-level operator (e.g., 'is_any_of', 'contains', 'gte')
 * @returns The HubSpot API operator (e.g., 'IN', 'CONTAINS_TOKEN', 'GTE')
 * @throws Error if the operator is not recognized
 *
 * @example
 * toHubSpotOperator('is_any_of')  // Returns 'IN'
 * toHubSpotOperator('contains')   // Returns 'CONTAINS_TOKEN'
 * toHubSpotOperator('gte')        // Returns 'GTE'
 * toHubSpotOperator('GTE')        // Returns 'GTE' (pass-through)
 */
export function toHubSpotOperator(operator: string): HubSpotOperator {
  const normalizedOp = operator.toLowerCase().trim();
  const hubspotOp = HUBSPOT_OPERATOR_MAP[normalizedOp] || HUBSPOT_OPERATOR_MAP[operator];

  if (!hubspotOp) {
    console.warn(
      `[operators] Unknown operator for HubSpot translation: ${operator}, defaulting to EQ`
    );
    return 'EQ';
  }

  return hubspotOp;
}

/**
 * Check if an operator requires the 'values' array format (instead of single 'value')
 * in HubSpot API requests.
 */
export function isHubSpotArrayOperator(operator: string): boolean {
  const hubspotOp = toHubSpotOperator(operator);
  return hubspotOp === 'IN' || hubspotOp === 'NOT_IN';
}

/**
 * Check if an operator requires no value in HubSpot API requests.
 * (HAS_PROPERTY and NOT_HAS_PROPERTY don't need a value)
 */
export function isHubSpotNoValueOperator(operator: string): boolean {
  const hubspotOp = toHubSpotOperator(operator);
  return hubspotOp === 'HAS_PROPERTY' || hubspotOp === 'NOT_HAS_PROPERTY';
}
