/**
 * Shared operator contract used by both frontend and backend runtime modules.
 *
 * This file intentionally contains only pure constants/types so it is safe to
 * import from both Vite client bundles and server runtime code.
 */

// ============================================================================
// SHARED OPERATOR SETS
// ============================================================================

export const DATE_OPERATORS: readonly string[] = [
  'last_n_days',
  'last_30_days',
  'last_60_days',
  'last_90_days',
  'last_180_days',
  'current_month',
  'last_month',
  'current_quarter',
  'before',
  'after',
  'is_between',
  'is_before',
  'is_after',
  'is_on',
  'since_creation',
] as const;

export const NO_VALUE_OPERATORS: readonly string[] = [
  'is_known',
  'is_unknown',
  'last_30_days',
  'last_60_days',
  'last_90_days',
  'last_180_days',
  'current_month',
  'last_month',
  'current_quarter',
  'since_creation',
] as const;

export const ABSOLUTE_DATE_OPERATORS: readonly string[] = [
  'is_before',
  'is_after',
  'is_on',
  'is_between',
  'before',
  'after',
] as const;

export const MULTI_VALUE_OPERATORS: readonly string[] = [
  'is_any_of',
  'is_none_of',
  'in',
  'not_in',
] as const;

// ============================================================================
// SHARED OPERATOR LABELS + ALIASES
// ============================================================================

export const OPERATOR_LABELS: Record<string, string> = {
  // Equality
  is: 'is',
  is_not: 'is not',
  equals: 'equals',
  not_equals: 'not equals',
  eq: 'equals',
  neq: 'not equals',

  // Comparison
  gt: 'is greater than',
  gte: 'is greater than or equal to',
  lt: 'is less than',
  lte: 'is less than or equal to',
  greater_than: 'is greater than',
  greater_than_or_equal: 'is greater than or equal to',
  less_than: 'is less than',
  less_than_or_equal: 'is less than or equal to',
  is_greater_than: 'is greater than',
  is_less_than: 'is less than',

  // Array/Set
  is_any_of: 'is one of',
  is_none_of: 'is none of',
  in: 'is one of',
  not_in: 'is none of',

  // Existence
  is_known: 'is known',
  is_unknown: 'is unknown',

  // String
  contains: 'contains',
  does_not_contain: 'does not contain',
  starts_with: 'starts with',
  ends_with: 'ends with',

  // Date - Relative
  last_30_days: 'is in the last 30 days',
  last_60_days: 'is in the last 60 days',
  last_90_days: 'is in the last 90 days',
  last_180_days: 'is in the last 180 days',
  last_n_days: 'is in the last N days',
  current_month: 'is in current month',
  last_month: 'is in last month',
  current_quarter: 'is in current quarter',

  // Date - Absolute
  is_between: 'is between',
  is_before: 'is before',
  is_after: 'is after',
  before: 'is before',
  after: 'is after',
  is_on: 'is on',

  // Date - Special
  since_creation: 'since creation',
};

/**
 * Alias map used by backend runtime where canonical comparison operators are
 * the long-form names (greater_than, equals, ...).
 */
export const BACKEND_OPERATOR_ALIASES: Record<string, string> = {
  // Shorthand to full name
  gt: 'greater_than',
  gte: 'greater_than_or_equal',
  lt: 'less_than',
  lte: 'less_than_or_equal',
  eq: 'equals',
  neq: 'not_equals',
  // Symbol to full name
  '==': 'equals',
  '!=': 'not_equals',
  '>': 'greater_than',
  '>=': 'greater_than_or_equal',
  '<': 'less_than',
  '<=': 'less_than_or_equal',
  // Alternative names
  in: 'is_any_of',
  not_in: 'is_none_of',
  is_greater_than: 'greater_than',
  is_less_than: 'less_than',
};

/**
 * Alias map used by frontend runtime where canonical comparison operators are
 * short-form keys (gt, eq, ...).
 */
export const FRONTEND_OPERATOR_ALIASES: Record<string, string> = {
  equals: 'eq',
  not_equals: 'neq',
  greater_than: 'gt',
  greater_than_or_equal: 'gte',
  less_than: 'lt',
  less_than_or_equal: 'lte',
  is_greater_than: 'gt',
  is_less_than: 'lt',
  in: 'is_any_of',
  not_in: 'is_none_of',
  '==': 'eq',
  '!=': 'neq',
  '>': 'gt',
  '>=': 'gte',
  '<': 'lt',
  '<=': 'lte',
};

// ============================================================================
// HUBSPOT TRANSLATION CONTRACT
// ============================================================================

/**
 * HubSpot Search API supported operators.
 * Reference: https://developers.hubspot.com/docs/api/crm/search
 */
export type HubSpotOperator =
  | 'EQ'
  | 'NEQ'
  | 'GT'
  | 'GTE'
  | 'LT'
  | 'LTE'
  | 'IN'
  | 'NOT_IN'
  | 'CONTAINS_TOKEN'
  | 'NOT_CONTAINS_TOKEN'
  | 'STARTS_WITH'
  | 'HAS_PROPERTY'
  | 'NOT_HAS_PROPERTY'
  | 'BETWEEN';

export const HUBSPOT_OPERATOR_MAP: Record<string, HubSpotOperator> = {
  // Equality operators
  eq: 'EQ',
  equals: 'EQ',
  is: 'EQ',
  neq: 'NEQ',
  not_equals: 'NEQ',
  is_not: 'NEQ',

  // Comparison operators
  gt: 'GT',
  greater_than: 'GT',
  gte: 'GTE',
  greater_than_or_equal: 'GTE',
  lt: 'LT',
  less_than: 'LT',
  lte: 'LTE',
  less_than_or_equal: 'LTE',

  // Array/set operators
  in: 'IN',
  is_any_of: 'IN',
  not_in: 'NOT_IN',
  is_none_of: 'NOT_IN',

  // String operators
  contains: 'CONTAINS_TOKEN',
  does_not_contain: 'NOT_CONTAINS_TOKEN',
  not_contains: 'NOT_CONTAINS_TOKEN',
  starts_with: 'STARTS_WITH',

  // Existence operators
  is_known: 'HAS_PROPERTY',
  has_property: 'HAS_PROPERTY',
  is_unknown: 'NOT_HAS_PROPERTY',
  not_has_property: 'NOT_HAS_PROPERTY',

  // Range operator
  between: 'BETWEEN',
  is_between: 'BETWEEN',

  // Pass-through for already-translated operators (uppercase)
  EQ: 'EQ',
  NEQ: 'NEQ',
  GT: 'GT',
  GTE: 'GTE',
  LT: 'LT',
  LTE: 'LTE',
  IN: 'IN',
  NOT_IN: 'NOT_IN',
  CONTAINS_TOKEN: 'CONTAINS_TOKEN',
  NOT_CONTAINS_TOKEN: 'NOT_CONTAINS_TOKEN',
  STARTS_WITH: 'STARTS_WITH',
  HAS_PROPERTY: 'HAS_PROPERTY',
  NOT_HAS_PROPERTY: 'NOT_HAS_PROPERTY',
  BETWEEN: 'BETWEEN',
};
