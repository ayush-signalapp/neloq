import { describe, expect, it } from 'vitest';
import { generateMixedGranularityKeys, getSegmentHubSpotProperty } from './types';

describe('generateMixedGranularityKeys', () => {
  it('generates closed-period keys for a mid-quarter date', () => {
    const now = new Date(Date.UTC(2026, 1, 6)); // Feb 6, 2026 UTC
    const { monthKeys, quarterKeys, yearKeys } = generateMixedGranularityKeys(now);

    expect(monthKeys).toHaveLength(12);
    expect(monthKeys[0]).toBe('2025-02');
    expect(monthKeys[11]).toBe('2026-01');

    // Quarter cells are fetched only for quarters not fully covered by month keys.
    expect(quarterKeys).toEqual(['2024-Q1', '2024-Q2', '2024-Q3', '2024-Q4', '2025-Q1']);

    // 2024 is covered via quarter cells and skipped for year-level direct fetch.
    expect(yearKeys).toEqual([
      '2016',
      '2017',
      '2018',
      '2019',
      '2020',
      '2021',
      '2022',
      '2023',
      '2025',
    ]);
  });

  it('skips recent year/quarters when month keys fully cover them', () => {
    const now = new Date(Date.UTC(2026, 0, 15)); // Jan 15, 2026 UTC
    const { monthKeys, quarterKeys, yearKeys } = generateMixedGranularityKeys(now);

    expect(monthKeys[0]).toBe('2025-01');
    expect(monthKeys[11]).toBe('2025-12');
    expect(quarterKeys).toEqual(['2024-Q1', '2024-Q2', '2024-Q3', '2024-Q4']);
    expect(yearKeys).toEqual(['2016', '2017', '2018', '2019', '2020', '2021', '2022', '2023']);
  });
});

describe('getSegmentHubSpotProperty', () => {
  it('returns amount for deal values without overrides', () => {
    expect(getSegmentHubSpotProperty('deal', 'values')).toBe('amount');
  });

  it('returns custom property for deal values with override', () => {
    expect(getSegmentHubSpotProperty('deal', 'values', { dealValueProperty: 'arr_value' })).toBe(
      'arr_value'
    );
  });

  it('returns dealstage for deal stages regardless of overrides', () => {
    expect(getSegmentHubSpotProperty('deal', 'stages', { dealValueProperty: 'arr_value' })).toBe(
      'dealstage'
    );
  });

  it('returns hs_lead_status for lead stages', () => {
    expect(getSegmentHubSpotProperty('lead', 'stages')).toBe('hs_lead_status');
  });

  it('returns numemployees for lead employee_count', () => {
    expect(getSegmentHubSpotProperty('lead', 'employee_count')).toBe('numemployees');
  });

  it('returns null for unknown yAxis', () => {
    expect(getSegmentHubSpotProperty('deal', 'unknown' as any)).toBeNull();
  });
});
