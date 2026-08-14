// @vitest-environment node

/**
 * Tests for the universal operators module.
 *
 * This module is the backbone of agent rule evaluation — every attribute filter,
 * date range, and CRM query translation flows through these functions.
 * A bug here silently miscategorizes leads/deals or generates wrong CRM queries.
 *
 * 550+ lines of pure logic, zero existing tests.
 */

import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  isDateOperator,
  isNoValueOperator,
  isMultiValueOperator,
  normalizeOperator,
  getOperatorLabel,
  resolveDateOperator,
  dateRangeToHubSpotFilters,
  evaluateValueOperator,
  evaluateDateOperator,
  toHubSpotOperator,
  isHubSpotArrayOperator,
  isHubSpotNoValueOperator,
} from './index.js';

// =============================================================================
// Classification helpers
// =============================================================================

describe('isDateOperator', () => {
  it('returns true for known date operators', () => {
    expect(isDateOperator('last_n_days')).toBe(true);
    expect(isDateOperator('current_month')).toBe(true);
    expect(isDateOperator('since_creation')).toBe(true);
    expect(isDateOperator('is_between')).toBe(true);
  });

  it('returns false for value operators', () => {
    expect(isDateOperator('equals')).toBe(false);
    expect(isDateOperator('contains')).toBe(false);
    expect(isDateOperator('is_any_of')).toBe(false);
  });

  it('is case-insensitive', () => {
    expect(isDateOperator('LAST_30_DAYS')).toBe(true);
    expect(isDateOperator('Current_Month')).toBe(true);
  });
});

describe('isNoValueOperator', () => {
  it('returns true for operators that need no value', () => {
    expect(isNoValueOperator('is_known')).toBe(true);
    expect(isNoValueOperator('is_unknown')).toBe(true);
    expect(isNoValueOperator('since_creation')).toBe(true);
    expect(isNoValueOperator('last_30_days')).toBe(true);
  });

  it('returns false for operators requiring a value', () => {
    expect(isNoValueOperator('equals')).toBe(false);
    expect(isNoValueOperator('last_n_days')).toBe(false);
    expect(isNoValueOperator('is_any_of')).toBe(false);
  });
});

describe('isMultiValueOperator', () => {
  it('returns true for multi-value operators', () => {
    expect(isMultiValueOperator('is_any_of')).toBe(true);
    expect(isMultiValueOperator('is_none_of')).toBe(true);
  });

  it('returns false for single-value operators', () => {
    expect(isMultiValueOperator('equals')).toBe(false);
    expect(isMultiValueOperator('greater_than')).toBe(false);
  });
});

// =============================================================================
// Normalization
// =============================================================================

describe('normalizeOperator', () => {
  it('handles alias shortcuts (eq → equals, neq → not_equals)', () => {
    expect(normalizeOperator('eq')).toBe('equals');
    expect(normalizeOperator('neq')).toBe('not_equals');
  });

  it('normalizes case differences', () => {
    expect(normalizeOperator('EQUALS')).toBe('equals');
    expect(normalizeOperator('Contains')).toBe('contains');
  });

  it('trims whitespace', () => {
    expect(normalizeOperator('  equals  ')).toBe('equals');
  });

  it('returns lowered value when no alias matches', () => {
    expect(normalizeOperator('some_custom_op')).toBe('some_custom_op');
  });
});

describe('getOperatorLabel', () => {
  it('returns human-readable labels', () => {
    expect(getOperatorLabel('equals')).toBe('equals');
    expect(getOperatorLabel('greater_than')).toBe('is greater than');
    expect(getOperatorLabel('is_any_of')).toBe('is one of');
  });

  it('resolves labels via aliases', () => {
    expect(getOperatorLabel('eq')).toBe('equals');
    expect(getOperatorLabel('neq')).toBe('not equals');
  });

  it('falls back to raw operator for unknowns', () => {
    expect(getOperatorLabel('unknown_op')).toBe('unknown_op');
  });
});

// =============================================================================
// Date operator resolution
// =============================================================================

describe('resolveDateOperator', () => {
  afterEach(() => vi.useRealTimers());

  it('since_creation → skipFilter=true, no dates', () => {
    const range = resolveDateOperator('since_creation');
    expect(range.skipFilter).toBe(true);
    expect(range.start).toBeNull();
    expect(range.end).toBeNull();
  });

  it('last_n_days with valid N', () => {
    const ref = new Date('2026-03-15T12:00:00Z');
    const range = resolveDateOperator('last_n_days', 10, ref);
    expect(range.skipFilter).toBe(false);
    expect(range.start).toBeDefined();
    expect(range.end).toBe(ref);
    // Start should be ~10 days before reference
    const daysDiff = (ref.getTime() - range.start!.getTime()) / (24 * 60 * 60 * 1000);
    expect(daysDiff).toBeGreaterThanOrEqual(9.5);
    expect(daysDiff).toBeLessThanOrEqual(10.5);
  });

  it('last_n_days with NaN value → skipFilter', () => {
    const range = resolveDateOperator('last_n_days', 'not-a-number');
    expect(range.skipFilter).toBe(true);
  });

  it('last_30_days delegates to last_n_days', () => {
    const ref = new Date('2026-02-15T12:00:00Z');
    const range = resolveDateOperator('last_30_days', undefined, ref);
    expect(range.skipFilter).toBe(false);
    const daysDiff = (ref.getTime() - range.start!.getTime()) / (24 * 60 * 60 * 1000);
    expect(Math.round(daysDiff)).toBeGreaterThanOrEqual(29);
    expect(Math.round(daysDiff)).toBeLessThanOrEqual(31);
  });

  it('current_month returns full month range', () => {
    const ref = new Date(2026, 1, 15, 12, 0, 0); // Feb 15, 2026 local
    const range = resolveDateOperator('current_month', undefined, ref);
    expect(range.skipFilter).toBe(false);
    expect(range.start).toBeDefined();
    expect(range.end).toBeDefined();
    // Start should be before the reference, end should be after
    expect(range.start!.getTime()).toBeLessThan(ref.getTime());
    expect(range.end!.getTime()).toBeGreaterThan(ref.getTime());
    // The range should span roughly a month (25-32 days)
    const spanDays = (range.end!.getTime() - range.start!.getTime()) / (24 * 60 * 60 * 1000);
    expect(spanDays).toBeGreaterThan(25);
    expect(spanDays).toBeLessThan(32);
  });

  it('last_month returns previous month range', () => {
    const ref = new Date(2026, 1, 15, 12, 0, 0); // Feb 15, 2026 local
    const range = resolveDateOperator('last_month', undefined, ref);
    expect(range.skipFilter).toBe(false);
    expect(range.start).toBeDefined();
    expect(range.end).toBeDefined();
    // Both start and end should be before the reference date
    expect(range.start!.getTime()).toBeLessThan(ref.getTime());
    expect(range.end!.getTime()).toBeLessThan(ref.getTime());
    // Should span roughly a month
    const spanDays = (range.end!.getTime() - range.start!.getTime()) / (24 * 60 * 60 * 1000);
    expect(spanDays).toBeGreaterThan(27);
    expect(spanDays).toBeLessThan(32);
  });

  it('current_quarter computes correct boundaries', () => {
    const ref = new Date(2026, 1, 15, 12, 0, 0); // Feb 15, 2026 local → Q1
    const range = resolveDateOperator('current_quarter', undefined, ref);
    expect(range.skipFilter).toBe(false);
    expect(range.start).toBeDefined();
    expect(range.end).toBeDefined();
    // Start should be before reference, end after
    expect(range.start!.getTime()).toBeLessThan(ref.getTime());
    expect(range.end!.getTime()).toBeGreaterThan(ref.getTime());
    // Quarter spans ~90 days
    const spanDays = (range.end!.getTime() - range.start!.getTime()) / (24 * 60 * 60 * 1000);
    expect(spanDays).toBeGreaterThan(85);
    expect(spanDays).toBeLessThan(95);
  });

  it('before/is_before with valid date', () => {
    const range = resolveDateOperator('before', '2025-06-01');
    expect(range.skipFilter).toBe(false);
    expect(range.start).toBeNull();
    expect(range.end!.toISOString()).toContain('2025-06-01');
  });

  it('before without value → skipFilter', () => {
    const range = resolveDateOperator('before', undefined);
    expect(range.skipFilter).toBe(true);
  });

  it('after/is_after with valid date', () => {
    const range = resolveDateOperator('after', '2025-01-01');
    expect(range.skipFilter).toBe(false);
    expect(range.start!.toISOString()).toContain('2025-01-01');
    expect(range.end).toBeNull();
  });

  it('is_on creates single-day range', () => {
    const range = resolveDateOperator('is_on', '2025-06-15');
    expect(range.skipFilter).toBe(false);
    expect(range.start!.getUTCHours()).toBe(0);
    expect(range.end!.getUTCHours()).toBe(23);
  });

  it('is_between with comma-separated string', () => {
    const range = resolveDateOperator('is_between', '2025-01-01,2025-06-30');
    expect(range.skipFilter).toBe(false);
    expect(range.start).toBeDefined();
    expect(range.end).toBeDefined();
  });

  it('is_between with no value → skipFilter', () => {
    const range = resolveDateOperator('is_between', undefined);
    expect(range.skipFilter).toBe(true);
  });

  it('unknown operator → skipFilter', () => {
    const range = resolveDateOperator('nonexistent_op' as any);
    expect(range.skipFilter).toBe(true);
  });
});

// =============================================================================
// dateRangeToHubSpotFilters
// =============================================================================

describe('dateRangeToHubSpotFilters', () => {
  it('returns empty array for skipFilter=true', () => {
    const filters = dateRangeToHubSpotFilters(
      { start: null, end: null, skipFilter: true },
      'createdate'
    );
    expect(filters).toEqual([]);
  });

  it('returns GTE and LTE filters for full range', () => {
    const start = new Date('2025-01-01');
    const end = new Date('2025-06-30');
    const filters = dateRangeToHubSpotFilters({ start, end, skipFilter: false }, 'createdate');
    expect(filters).toHaveLength(2);
    expect(filters[0].operator).toBe('GTE');
    expect(filters[0].propertyName).toBe('createdate');
    expect(filters[1].operator).toBe('LTE');
  });

  it('returns only GTE for after (no end)', () => {
    const start = new Date('2025-01-01');
    const filters = dateRangeToHubSpotFilters(
      { start, end: null, skipFilter: false },
      'hs_createdate'
    );
    expect(filters).toHaveLength(1);
    expect(filters[0].operator).toBe('GTE');
  });

  it('returns only LTE for before (no start)', () => {
    const end = new Date('2025-12-31');
    const filters = dateRangeToHubSpotFilters({ start: null, end, skipFilter: false }, 'closedate');
    expect(filters).toHaveLength(1);
    expect(filters[0].operator).toBe('LTE');
  });

  it('uses timestamp milliseconds as string values', () => {
    const start = new Date('2025-01-01T00:00:00Z');
    const filters = dateRangeToHubSpotFilters(
      { start, end: null, skipFilter: false },
      'createdate'
    );
    expect(filters[0].value).toBe(start.getTime().toString());
  });
});

// =============================================================================
// Value operator evaluation
// =============================================================================

describe('evaluateValueOperator', () => {
  // Existence checks
  it('is_known → true for non-empty values', () => {
    expect(evaluateValueOperator('hello', 'is_known', null)).toBe(true);
    expect(evaluateValueOperator(42, 'is_known', null)).toBe(true);
    expect(evaluateValueOperator(0, 'is_known', null)).toBe(true);
  });

  it('is_known → false for null/undefined/empty', () => {
    expect(evaluateValueOperator(null, 'is_known', null)).toBe(false);
    expect(evaluateValueOperator(undefined, 'is_known', null)).toBe(false);
    expect(evaluateValueOperator('', 'is_known', null)).toBe(false);
  });

  it('is_unknown → true for null/undefined/empty', () => {
    expect(evaluateValueOperator(null, 'is_unknown', null)).toBe(true);
    expect(evaluateValueOperator(undefined, 'is_unknown', null)).toBe(true);
    expect(evaluateValueOperator('', 'is_unknown', null)).toBe(true);
  });

  it('is_unknown → false for non-empty values', () => {
    expect(evaluateValueOperator('test', 'is_unknown', null)).toBe(false);
  });

  // Null handling for other operators
  it('null entity value returns false for positive operators', () => {
    expect(evaluateValueOperator(null, 'equals', 'anything')).toBe(false);
    expect(evaluateValueOperator(null, 'contains', 'x')).toBe(false);
  });

  it('null entity value returns true for negation operators', () => {
    expect(evaluateValueOperator(null, 'not_equals', 'anything')).toBe(true);
    expect(evaluateValueOperator(null, 'is_none_of', 'a,b')).toBe(true);
    expect(evaluateValueOperator(null, 'does_not_contain', 'x')).toBe(true);
    expect(evaluateValueOperator(null, 'is_not', 'anything')).toBe(true);
  });

  // Equality
  it('equals / is — case-insensitive string match', () => {
    expect(evaluateValueOperator('Active', 'equals', 'active')).toBe(true);
    expect(evaluateValueOperator('Active', 'is', 'active')).toBe(true);
    expect(evaluateValueOperator('Active', 'equals', 'inactive')).toBe(false);
  });

  it('not_equals / is_not — case-insensitive', () => {
    expect(evaluateValueOperator('Active', 'not_equals', 'inactive')).toBe(true);
    expect(evaluateValueOperator('Active', 'is_not', 'active')).toBe(false);
  });

  // Array operators
  it('is_any_of with array filter value', () => {
    expect(evaluateValueOperator('B', 'is_any_of', ['a', 'b', 'c'])).toBe(true);
    expect(evaluateValueOperator('D', 'is_any_of', ['a', 'b', 'c'])).toBe(false);
  });

  it('is_any_of with comma-separated string', () => {
    expect(evaluateValueOperator('b', 'is_any_of', 'a,b,c')).toBe(true);
    expect(evaluateValueOperator('d', 'is_any_of', 'a,b,c')).toBe(false);
  });

  it('is_none_of rejects matching values', () => {
    expect(evaluateValueOperator('B', 'is_none_of', ['a', 'b'])).toBe(false);
    expect(evaluateValueOperator('D', 'is_none_of', ['a', 'b'])).toBe(true);
  });

  // String operators
  it('contains — case-insensitive substring match', () => {
    expect(evaluateValueOperator('Hello World', 'contains', 'world')).toBe(true);
    expect(evaluateValueOperator('Hello World', 'contains', 'xyz')).toBe(false);
  });

  it('does_not_contain', () => {
    expect(evaluateValueOperator('Hello World', 'does_not_contain', 'xyz')).toBe(true);
    expect(evaluateValueOperator('Hello World', 'does_not_contain', 'hello')).toBe(false);
  });

  it('starts_with', () => {
    expect(evaluateValueOperator('Hello World', 'starts_with', 'hello')).toBe(true);
    expect(evaluateValueOperator('Hello World', 'starts_with', 'world')).toBe(false);
  });

  it('ends_with', () => {
    expect(evaluateValueOperator('Hello World', 'ends_with', 'world')).toBe(true);
    expect(evaluateValueOperator('Hello World', 'ends_with', 'hello')).toBe(false);
  });

  // Numeric comparisons
  it('greater_than — numeric comparison', () => {
    expect(evaluateValueOperator(10, 'greater_than', 5)).toBe(true);
    expect(evaluateValueOperator(5, 'greater_than', 10)).toBe(false);
    expect(evaluateValueOperator(5, 'greater_than', 5)).toBe(false);
  });

  it('greater_than_or_equal', () => {
    expect(evaluateValueOperator(5, 'greater_than_or_equal', 5)).toBe(true);
    expect(evaluateValueOperator(4, 'greater_than_or_equal', 5)).toBe(false);
  });

  it('less_than', () => {
    expect(evaluateValueOperator(3, 'less_than', 5)).toBe(true);
    expect(evaluateValueOperator(5, 'less_than', 5)).toBe(false);
  });

  it('less_than_or_equal', () => {
    expect(evaluateValueOperator(5, 'less_than_or_equal', 5)).toBe(true);
    expect(evaluateValueOperator(6, 'less_than_or_equal', 5)).toBe(false);
  });

  it('numeric comparison with string values', () => {
    expect(evaluateValueOperator('10', 'greater_than', '5')).toBe(true);
  });

  // Alias resolution
  it('handles aliased operators (eq, neq, gt, gte, lt, lte)', () => {
    expect(evaluateValueOperator('a', 'eq', 'A')).toBe(true);
    expect(evaluateValueOperator('a', 'neq', 'b')).toBe(true);
    expect(evaluateValueOperator(10, 'gt', 5)).toBe(true);
    expect(evaluateValueOperator(5, 'gte', 5)).toBe(true);
    expect(evaluateValueOperator(3, 'lt', 5)).toBe(true);
    expect(evaluateValueOperator(5, 'lte', 5)).toBe(true);
  });

  // Unknown operator
  it('returns false for unknown operator', () => {
    expect(evaluateValueOperator('test', 'nonexistent_op', 'test')).toBe(false);
  });
});

// =============================================================================
// Date operator evaluation
// =============================================================================

describe('evaluateDateOperator', () => {
  it('since_creation always passes', () => {
    expect(evaluateDateOperator('2020-01-01', 'since_creation')).toBe(true);
    expect(evaluateDateOperator(new Date(), 'since_creation')).toBe(true);
  });

  it('returns false for invalid date', () => {
    expect(evaluateDateOperator('not-a-date', 'last_30_days')).toBe(false);
  });

  it('last_n_days — date within range passes', () => {
    const ref = new Date('2026-02-15T12:00:00Z');
    const withinRange = new Date('2026-02-10');
    const outsideRange = new Date('2025-01-01');

    expect(evaluateDateOperator(withinRange, 'last_n_days', 30, ref)).toBe(true);
    expect(evaluateDateOperator(outsideRange, 'last_n_days', 30, ref)).toBe(false);
  });

  it('accepts Date objects, strings, and numbers', () => {
    const ref = new Date('2026-02-15T12:00:00Z');
    const date = new Date('2026-02-10');

    // Date object
    expect(evaluateDateOperator(date, 'last_n_days', 30, ref)).toBe(true);
    // ISO string
    expect(evaluateDateOperator('2026-02-10', 'last_n_days', 30, ref)).toBe(true);
    // Timestamp number
    expect(evaluateDateOperator(date.getTime(), 'last_n_days', 30, ref)).toBe(true);
  });

  it('after operator — passes when date is after threshold', () => {
    expect(evaluateDateOperator('2026-01-15', 'after', '2025-12-31')).toBe(true);
    expect(evaluateDateOperator('2025-01-01', 'after', '2025-12-31')).toBe(false);
  });

  it('before operator — passes when date is before threshold', () => {
    expect(evaluateDateOperator('2025-01-01', 'before', '2025-12-31')).toBe(true);
    expect(evaluateDateOperator('2026-06-01', 'before', '2025-12-31')).toBe(false);
  });
});

// =============================================================================
// HubSpot operator translation
// =============================================================================

describe('toHubSpotOperator', () => {
  it('translates common app operators', () => {
    expect(toHubSpotOperator('equals')).toBe('EQ');
    expect(toHubSpotOperator('not_equals')).toBe('NEQ');
    expect(toHubSpotOperator('is_any_of')).toBe('IN');
    expect(toHubSpotOperator('is_none_of')).toBe('NOT_IN');
    expect(toHubSpotOperator('contains')).toBe('CONTAINS_TOKEN');
    expect(toHubSpotOperator('is_known')).toBe('HAS_PROPERTY');
    expect(toHubSpotOperator('is_unknown')).toBe('NOT_HAS_PROPERTY');
  });

  it('handles shorthand aliases', () => {
    expect(toHubSpotOperator('eq')).toBe('EQ');
    expect(toHubSpotOperator('neq')).toBe('NEQ');
    expect(toHubSpotOperator('gte')).toBe('GTE');
    expect(toHubSpotOperator('lte')).toBe('LTE');
  });

  it('is case-insensitive', () => {
    expect(toHubSpotOperator('EQUALS')).toBe('EQ');
    expect(toHubSpotOperator('Contains')).toBe('CONTAINS_TOKEN');
  });

  it('defaults to EQ for unknown operators', () => {
    expect(toHubSpotOperator('completely_unknown')).toBe('EQ');
  });
});

describe('isHubSpotArrayOperator', () => {
  it('returns true for IN/NOT_IN operators', () => {
    expect(isHubSpotArrayOperator('is_any_of')).toBe(true);
    expect(isHubSpotArrayOperator('is_none_of')).toBe(true);
  });

  it('returns false for non-array operators', () => {
    expect(isHubSpotArrayOperator('equals')).toBe(false);
    expect(isHubSpotArrayOperator('contains')).toBe(false);
  });
});

describe('isHubSpotNoValueOperator', () => {
  it('returns true for HAS_PROPERTY/NOT_HAS_PROPERTY', () => {
    expect(isHubSpotNoValueOperator('is_known')).toBe(true);
    expect(isHubSpotNoValueOperator('is_unknown')).toBe(true);
  });

  it('returns false for operators requiring values', () => {
    expect(isHubSpotNoValueOperator('equals')).toBe(false);
    expect(isHubSpotNoValueOperator('greater_than')).toBe(false);
  });
});
