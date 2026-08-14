import { describe, expect, it } from 'vitest';
import { dealMatchesScopeFilters } from './fetch-incremental-property-changes-deals.js';

describe('dealMatchesScopeFilters', () => {
  const baseDeal = {
    stage: 'qualifiedtobuy',
    pipeline: 'pipeline-a',
    close_date: '2026-03-01T00:00:00.000Z',
    created_at: '2026-01-01T00:00:00.000Z',
    last_modified_at: '2026-02-10T00:00:00.000Z',
    amount: 15000,
    owner_id: 'owner-1',
    deal_name: 'Expansion deal',
  };

  it('returns false when stage is not in active_stages', () => {
    const matched = dealMatchesScopeFilters(baseDeal, {
      active_stages: ['appointmentscheduled'],
    });

    expect(matched).toBe(false);
  });

  it('returns false when a date filter does not match', () => {
    const matched = dealMatchesScopeFilters(baseDeal, {
      date_filters: [
        { property: 'closedate', operator: 'is_before', value: '2026-02-01T00:00:00.000Z' },
      ],
    });

    expect(matched).toBe(false);
  });

  it('returns false when a custom filter does not match', () => {
    const matched = dealMatchesScopeFilters(baseDeal, {
      custom_filters: [{ field: 'amount', operator: 'greater_than', value: 20000 }],
    });

    expect(matched).toBe(false);
  });

  it('returns true when stage, date, and custom filters all match', () => {
    const matched = dealMatchesScopeFilters(baseDeal, {
      active_stages: ['qualifiedtobuy'],
      date_filters: [
        { property: 'closedate', operator: 'is_after', value: '2026-02-01T00:00:00.000Z' },
      ],
      custom_filters: [{ field: 'amount', operator: 'greater_than', value: 10000 }],
    });

    expect(matched).toBe(true);
  });

  it('returns false for unsupported custom-filter fields', () => {
    const matched = dealMatchesScopeFilters(baseDeal, {
      custom_filters: [{ field: 'unknown_schema_key', operator: 'equals', value: 'x' }],
    });

    expect(matched).toBe(false);
  });
});
