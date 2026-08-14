// @vitest-environment node

/**
 * Tests for attribute-filter.ts
 *
 * Covers:
 * 1. getNestedValue — dot-notation path traversal with array support
 * 2. evaluateOperator — numeric, string, null, and date operators
 * 3. evaluateAttributeFilters — full rule set evaluation
 * 4. batchEvaluateAttributeFilters — batch processing
 */

import { describe, expect, it } from 'vitest';
import {
  getNestedValue,
  evaluateOperator,
  evaluateAttributeFilters,
  batchEvaluateAttributeFilters,
} from './attribute-filter.js';
import type { AttributeFilterRule } from './types.js';

// =============================================================================
// getNestedValue
// =============================================================================

describe('getNestedValue', () => {
  it('returns top-level property', () => {
    expect(getNestedValue({ name: 'Acme' }, 'name')).toBe('Acme');
  });

  it('returns nested property via dot notation', () => {
    const obj = { company: { revenue: 500_000 } };
    expect(getNestedValue(obj, 'company.revenue')).toBe(500_000);
  });

  it('returns deeply nested property', () => {
    const obj = { a: { b: { c: { d: 42 } } } };
    expect(getNestedValue(obj, 'a.b.c.d')).toBe(42);
  });

  it('returns array element via bracket notation', () => {
    const obj = { contacts: [{ email: 'a@b.com' }, { email: 'c@d.com' }] };
    expect(getNestedValue(obj, 'contacts[1].email')).toBe('c@d.com');
  });

  it('returns array element at index 0', () => {
    const obj = { items: ['first', 'second'] };
    expect(getNestedValue(obj, 'items[0]')).toBe('first');
  });

  it('returns undefined for missing path', () => {
    expect(getNestedValue({ a: 1 }, 'b')).toBeUndefined();
  });

  it('returns undefined for missing nested path', () => {
    expect(getNestedValue({ a: { b: 1 } }, 'a.c.d')).toBeUndefined();
  });

  it('returns undefined for null object', () => {
    expect(getNestedValue(null as any, 'a')).toBeUndefined();
  });

  it('returns undefined for empty path', () => {
    expect(getNestedValue({ a: 1 }, '')).toBeUndefined();
  });

  it('returns undefined when traversing through null', () => {
    const obj = { a: null };
    expect(getNestedValue(obj, 'a.b')).toBeUndefined();
  });

  it('handles numeric string keys on objects', () => {
    const obj = { data: { '0': 'zero', '1': 'one' } };
    expect(getNestedValue(obj, 'data.0')).toBe('zero');
  });
});

// =============================================================================
// evaluateOperator
// =============================================================================

describe('evaluateOperator', () => {
  // ── Numeric comparisons ──────────────────────────────────────────────
  describe('numeric operators', () => {
    it('greater_than — passes', () => {
      expect(evaluateOperator(100, 'greater_than', '50')).toBe(true);
    });

    it('greater_than — fails', () => {
      expect(evaluateOperator(10, 'greater_than', '50')).toBe(false);
    });

    it('less_than — passes', () => {
      expect(evaluateOperator(10, 'less_than', '50')).toBe(true);
    });

    it('less_than — fails', () => {
      expect(evaluateOperator(100, 'less_than', '50')).toBe(false);
    });

    it('equals — passes with numeric match', () => {
      expect(evaluateOperator(42, 'equals', '42')).toBe(true);
    });

    it('not_equals — passes', () => {
      expect(evaluateOperator(42, 'not_equals', '99')).toBe(true);
    });
  });

  // ── String operators ─────────────────────────────────────────────────
  describe('string operators', () => {
    it('contains — passes with substring', () => {
      expect(evaluateOperator('hello world', 'contains', 'world')).toBe(true);
    });

    it('contains — fails', () => {
      expect(evaluateOperator('hello', 'contains', 'world')).toBe(false);
    });

    it('does_not_contain — passes', () => {
      expect(evaluateOperator('hello', 'does_not_contain', 'world')).toBe(true);
    });
  });

  // ── Multi-value operators ────────────────────────────────────────────
  describe('multi-value operators', () => {
    it('is_any_of — passes when value is in list', () => {
      expect(evaluateOperator('active', 'is_any_of', ['active', 'pending'])).toBe(true);
    });

    it('is_any_of — fails when value is not in list', () => {
      expect(evaluateOperator('closed', 'is_any_of', ['active', 'pending'])).toBe(false);
    });

    it('is_none_of — passes when value is not in list', () => {
      expect(evaluateOperator('closed', 'is_none_of', ['active', 'pending'])).toBe(true);
    });

    it('is_none_of — fails when value is in list', () => {
      expect(evaluateOperator('active', 'is_none_of', ['active', 'pending'])).toBe(false);
    });
  });

  // ── Null-check operators ─────────────────────────────────────────────
  describe('null-check operators', () => {
    it('is_known — passes for truthy value', () => {
      expect(evaluateOperator('something', 'is_known', '')).toBe(true);
    });

    it('is_known — fails for null', () => {
      expect(evaluateOperator(null, 'is_known', '')).toBe(false);
    });

    it('is_known — fails for undefined', () => {
      expect(evaluateOperator(undefined, 'is_known', '')).toBe(false);
    });

    it('is_unknown — passes for null', () => {
      expect(evaluateOperator(null, 'is_unknown', '')).toBe(true);
    });

    it('is_unknown — passes for undefined', () => {
      expect(evaluateOperator(undefined, 'is_unknown', '')).toBe(true);
    });

    it('is_unknown — fails for truthy value', () => {
      expect(evaluateOperator('something', 'is_unknown', '')).toBe(false);
    });
  });
});

// =============================================================================
// evaluateAttributeFilters
// =============================================================================

describe('evaluateAttributeFilters', () => {
  it('passes with empty rules array', () => {
    const result = evaluateAttributeFilters({ id: 'd1' } as any, []);
    expect(result.passes).toBe(true);
    expect(result.matchedRules).toEqual([]);
    expect(result.explanation).toContain('No attribute filters');
  });

  it('passes with null rules', () => {
    const result = evaluateAttributeFilters({ id: 'd1' } as any, null as any);
    expect(result.passes).toBe(true);
  });

  it('passes when all rules match', () => {
    const entity = { id: 'd1', amount: 50_000, stage: 'closedlost' };
    const rules: AttributeFilterRule[] = [
      { id: '1', field: 'amount', operator: 'greater_than', value: '10000' },
      { id: '2', field: 'stage', operator: 'equals', value: 'closedlost' },
    ];

    const result = evaluateAttributeFilters(entity, rules);
    expect(result.passes).toBe(true);
    expect(result.matchedRules).toHaveLength(2);
  });

  it('fails on first non-matching rule', () => {
    const entity = { id: 'd1', amount: 5_000, stage: 'closedlost' };
    const rules: AttributeFilterRule[] = [
      { id: '1', field: 'amount', operator: 'greater_than', value: '10000' },
      { id: '2', field: 'stage', operator: 'equals', value: 'closedlost' },
    ];

    const result = evaluateAttributeFilters(entity, rules);
    expect(result.passes).toBe(false);
    expect(result.failedRule?.id).toBe('1');
    expect(result.explanation).toContain('Failed');
    expect(result.explanation).toContain('amount');
  });

  it('uses fieldPath when field is not set', () => {
    const entity = { id: 'd1', company: { revenue: 1_000_000 } };
    const rules: AttributeFilterRule[] = [
      {
        id: '1',
        field: '',
        operator: 'greater_than',
        value: '500000',
        fieldPath: 'company.revenue',
      },
    ];

    const result = evaluateAttributeFilters(entity, rules);
    expect(result.passes).toBe(true);
  });

  it('handles errors in rule evaluation gracefully', () => {
    // An entity where getNestedValue might succeed but comparison fails
    const entity = { id: 'd1' };
    const rules: AttributeFilterRule[] = [
      // Missing field value → evaluateOperator gets undefined → depends on operator
      { id: '1', field: 'nonexistent', operator: 'greater_than', value: '10' },
    ];

    const result = evaluateAttributeFilters(entity, rules);
    // Should either fail or pass depending on how undefined is handled
    // Key: it should NOT throw
    expect(typeof result.passes).toBe('boolean');
  });

  it('includes explanation with all rules when passing', () => {
    const entity = { id: 'd1', status: 'active' };
    const rules: AttributeFilterRule[] = [
      { id: '1', field: 'status', operator: 'is_known', value: '' },
    ];

    const result = evaluateAttributeFilters(entity, rules);
    expect(result.passes).toBe(true);
    expect(result.explanation).toContain('1 attribute filter');
  });
});

// =============================================================================
// batchEvaluateAttributeFilters
// =============================================================================

describe('batchEvaluateAttributeFilters', () => {
  const rules: AttributeFilterRule[] = [
    { id: '1', field: 'amount', operator: 'greater_than', value: '10000' },
  ];

  it('returns passing IDs for entities that match', () => {
    const entities = [
      { id: 'e1', amount: 50_000 },
      { id: 'e2', amount: 5_000 },
      { id: 'e3', amount: 20_000 },
    ];

    const { passingIds, results } = batchEvaluateAttributeFilters(entities, rules);
    expect(passingIds).toEqual(['e1', 'e3']);
    expect(results.size).toBe(3);
    expect(results.get('e1')?.passes).toBe(true);
    expect(results.get('e2')?.passes).toBe(false);
    expect(results.get('e3')?.passes).toBe(true);
  });

  it('returns all IDs when no rules', () => {
    const entities = [
      { id: 'e1', amount: 100 },
      { id: 'e2', amount: 200 },
    ];

    const { passingIds } = batchEvaluateAttributeFilters(entities, []);
    expect(passingIds).toEqual(['e1', 'e2']);
  });

  it('handles empty entity list', () => {
    const { passingIds, results } = batchEvaluateAttributeFilters([], rules);
    expect(passingIds).toEqual([]);
    expect(results.size).toBe(0);
  });
});
