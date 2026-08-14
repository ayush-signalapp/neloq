import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildActiveDealFilters, buildActiveLeadFilters } from './filters.js';

describe('HubSpot active filter builders', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('builds lead filters for relative last_n_days date operators', () => {
    const result = buildActiveLeadFilters({
      date_filters: [{ property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30 }],
      active_statuses: ['NEW'],
    });

    const filters = result[0].filters;
    expect(
      filters.some((f: any) => f.propertyName === 'lastmodifieddate' && f.operator === 'GTE')
    ).toBe(true);
    expect(
      filters.some((f: any) => f.propertyName === 'hs_lead_status' && f.operator === 'IN')
    ).toBe(true);
  });

  it('builds lead filters for absolute is_between operator', () => {
    const result = buildActiveLeadFilters({
      date_filters: [
        {
          property: 'createdate',
          operator: 'is_between',
          duration_days: 0,
          value: '2026-01-01',
          value_end: '2026-01-10',
        },
      ],
    });

    const filters = result[0].filters;
    const createdateFilters = filters.filter((f: any) => f.propertyName === 'createdate');

    expect(createdateFilters.some((f: any) => f.operator === 'GTE')).toBe(true);
    expect(createdateFilters.some((f: any) => f.operator === 'LTE')).toBe(true);
  });

  it('builds deal filters with pipeline + date filters', () => {
    const result = buildActiveDealFilters({
      pipeline_id: 'pipeline-1',
      date_filters: [
        { property: 'hs_lastmodifieddate', operator: 'current_month', duration_days: 0 },
      ],
    });

    const filters = result[0].filters;
    expect(filters.some((f: any) => f.propertyName === 'pipeline' && f.operator === 'EQ')).toBe(
      true
    );
    expect(
      filters.some((f: any) => f.propertyName === 'hs_lastmodifieddate' && f.operator === 'GTE')
    ).toBe(true);
    expect(
      filters.some((f: any) => f.propertyName === 'hs_lastmodifieddate' && f.operator === 'LTE')
    ).toBe(true);
  });

  it('skips and warns when date operator/value cannot be resolved', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = buildActiveLeadFilters({
      date_filters: [
        { property: 'createdate', operator: 'is_between', duration_days: 0, value: '2026-01-01' },
      ],
    });

    const filters = result[0].filters;
    expect(filters.some((f: any) => f.propertyName === 'createdate')).toBe(false);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Skipping date filter'),
      expect.objectContaining({ property: 'createdate', operator: 'is_between' })
    );
  });
});
