import { describe, expect, it } from 'vitest';
import {
  normalizeActivityOperatorForStorage,
  normalizeScopeDateFilters,
  validateScopeFilterFields,
  type ScopeDateFilter,
} from './save-agent-rules.js';

describe('save-agent-rules date filter normalization', () => {
  it('uses canonical default when date_filters are missing', () => {
    const fallback: ScopeDateFilter = {
      property: 'lastmodifieddate',
      operator: 'last_n_days',
      duration_days: 30,
    };

    const normalized = normalizeScopeDateFilters(undefined, fallback, 'lead monitor');

    expect(normalized).toEqual([
      { property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30 },
    ]);
  });

  it('normalizes relative operator and duration', () => {
    const normalized = normalizeScopeDateFilters(
      [{ property: 'hs_lastmodifieddate', operator: 'last_n_days', duration_days: 14 }],
      { property: 'hs_lastmodifieddate', operator: 'last_n_days', duration_days: 30 },
      'deal guardian'
    );

    expect(normalized).toEqual([
      { property: 'hs_lastmodifieddate', operator: 'last_n_days', duration_days: 14 },
    ]);
  });

  it('preserves absolute is_between values', () => {
    const normalized = normalizeScopeDateFilters(
      [
        {
          property: 'createdate',
          operator: 'is_between',
          value: '2026-01-01',
          value_end: '2026-01-31',
        },
      ],
      { property: 'createdate', operator: 'last_n_days', duration_days: 30 },
      'lead monitor'
    );

    expect(normalized).toEqual([
      {
        property: 'createdate',
        operator: 'is_between',
        value: '2026-01-01',
        value_end: '2026-01-31',
      },
    ]);
  });

  it('throws for legacy GTE operator', () => {
    expect(() =>
      normalizeScopeDateFilters(
        [{ property: 'lastmodifieddate', operator: 'GTE', duration_days: 30 }],
        { property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30 },
        'lead monitor'
      )
    ).toThrow(/unsupported operator/i);
  });

  it('throws when absolute operator is missing required date value', () => {
    expect(() =>
      normalizeScopeDateFilters(
        [{ property: 'createdate', operator: 'is_after' }],
        { property: 'createdate', operator: 'last_n_days', duration_days: 30 },
        'lead monitor'
      )
    ).toThrow(/requires value/i);
  });
});

describe('save-agent-rules activity operator normalization', () => {
  it('normalizes greater-than operators to gte (canonical DB value per migration 20260211140500)', () => {
    expect(normalizeActivityOperatorForStorage('gte')).toBe('gte');
    expect(normalizeActivityOperatorForStorage('gt')).toBe('gte');
    expect(normalizeActivityOperatorForStorage('greater_than')).toBe('gte');
    expect(normalizeActivityOperatorForStorage('greater_than_or_equal')).toBe('gte');
  });

  it('normalizes equality and less-than families to canonical storage values', () => {
    expect(normalizeActivityOperatorForStorage('eq')).toBe('eq');
    expect(normalizeActivityOperatorForStorage('equals')).toBe('eq');
    expect(normalizeActivityOperatorForStorage('lt')).toBe('lt');
    expect(normalizeActivityOperatorForStorage('lte')).toBe('lt');
  });
});

describe('save-agent-rules scope field validation', () => {
  it('accepts date/custom filters that are in the object allowlist', () => {
    expect(() => {
      validateScopeFilterFields(
        [{ property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30 }],
        [{ field: 'hs_lead_status', operator: 'is_any_of', value: ['NEW'] }],
        new Set(['lastmodifieddate', 'hs_lead_status']),
        'lead monitor'
      );
    }).not.toThrow();
  });

  it('throws when any scope field is outside the object allowlist', () => {
    expect(() => {
      validateScopeFilterFields(
        [{ property: 'notes_last_updated', operator: 'last_n_days', duration_days: 30 }],
        [{ field: 'unknown_custom_field', operator: 'eq', value: 'x' }],
        new Set(['lastmodifieddate', 'hs_lead_status']),
        'lead monitor'
      );
    }).toThrow(/invalid lead monitor scope fields/i);
  });
});
