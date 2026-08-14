import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  getDateFilterResolveValue,
  matchesScopeDateFilter,
  resolveScopeFilterField,
  toHubSpotCustomFilterEntries,
  type ScopeDateFilter,
} from './scope-filters.js';

describe('nightly scope filter helpers', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves is_between date operator value', () => {
    const filter: ScopeDateFilter = {
      property: 'createdate',
      operator: 'is_between',
      value: '2026-01-01',
      value_end: '2026-01-15',
    };
    expect(getDateFilterResolveValue(filter, 'is_between')).toBe('2026-01-01,2026-01-15');
  });

  it('matches relative date filters using mapped local column', () => {
    const entity = {
      created_at: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    };
    const filter: ScopeDateFilter = {
      property: 'createdate',
      operator: 'last_n_days',
      duration_days: 10,
    };

    const matched = matchesScopeDateFilter(
      entity,
      filter,
      { createdate: 'created_at' },
      new Set<string>(),
      'test'
    );

    expect(matched).toBe(true);
  });

  it('fails unsupported date fields instead of silently skipping', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const matched = matchesScopeDateFilter(
      { created_at: new Date().toISOString() },
      { property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30 },
      { createdate: 'created_at' },
      new Set<string>(),
      'test'
    );

    expect(matched).toBe(false);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Unsupported date filter field cannot be evaluated locally'),
      expect.objectContaining({ property: 'lastmodifieddate' })
    );
  });

  it('requires custom filters to use explicit field key', () => {
    expect(resolveScopeFilterField({ field: '', operator: 'is_any_of', value: ['x'] })).toBe(null);
    expect(
      resolveScopeFilterField({ field: 'dealstage', operator: 'is_any_of', value: ['x'] })
    ).toBe('dealstage');
  });

  it('translates custom filters into HubSpot entries', () => {
    const entries = toHubSpotCustomFilterEntries(
      [
        { field: 'dealstage', operator: 'is_any_of', value: 'appointmentscheduled,qualifiedtobuy' },
        { field: 'amount', operator: 'between', value: { min: 100, max: 500 } },
        { field: 'owner_id', operator: 'is_known', value: '' },
      ],
      new Set<string>(),
      'test'
    );

    expect(entries).toEqual([
      {
        propertyName: 'dealstage',
        operator: 'IN',
        values: ['appointmentscheduled', 'qualifiedtobuy'],
      },
      {
        propertyName: 'amount',
        operator: 'GTE',
        value: '100',
      },
      {
        propertyName: 'amount',
        operator: 'LTE',
        value: '500',
      },
      {
        propertyName: 'owner_id',
        operator: 'HAS_PROPERTY',
      },
    ]);
  });
});
