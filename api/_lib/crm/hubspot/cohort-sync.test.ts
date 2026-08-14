/**
 * Tests for cohort-sync.ts
 *
 * Covers:
 * - parsePeriodToDateRange: parsing period strings to date ranges
 * - buildResurrectionDealFilters: HubSpot deal filter construction
 * - buildResurrectionLeadFilters: HubSpot lead filter construction
 * - loadCohortEntitiesWithActivities: dedup behavior with null-safe pattern
 */

import { describe, expect, it } from 'vitest';
import {
  parsePeriodToDateRange,
  buildResurrectionDealFilters,
  buildResurrectionLeadFilters,
  isEntityFreshLocally,
} from './cohort-sync.js';
import type { CohortCriteria } from '../../agents/resurrection/types.js';

// ---------------------------------------------------------------------------
// TESTS: parsePeriodToDateRange
// ---------------------------------------------------------------------------

describe('parsePeriodToDateRange', () => {
  it('parses quarter format "Q1 2025"', () => {
    const result = parsePeriodToDateRange('Q1 2025');
    expect(result).not.toBeNull();
    expect(result!.start.getFullYear()).toBe(2025);
    expect(result!.start.getMonth()).toBe(0); // January
    expect(result!.start.getDate()).toBe(1);
    expect(result!.end.getFullYear()).toBe(2025);
    expect(result!.end.getMonth()).toBe(2); // March
    expect(result!.end.getDate()).toBe(31);
  });

  it('parses quarter format "Q4 2024"', () => {
    const result = parsePeriodToDateRange('Q4 2024');
    expect(result).not.toBeNull();
    expect(result!.start.getMonth()).toBe(9); // October
    expect(result!.end.getMonth()).toBe(11); // December
    expect(result!.end.getDate()).toBe(31);
  });

  it('parses quarter format case-insensitively "q2 2025"', () => {
    const result = parsePeriodToDateRange('q2 2025');
    expect(result).not.toBeNull();
    expect(result!.start.getMonth()).toBe(3); // April
    expect(result!.end.getMonth()).toBe(5); // June
  });

  it('parses date range format "2025-01-01 to 2025-03-31"', () => {
    const result = parsePeriodToDateRange('2025-01-01 to 2025-03-31');
    expect(result).not.toBeNull();
    expect(result!.start.getFullYear()).toBe(2025);
    expect(result!.start.getMonth()).toBe(0);
    expect(result!.start.getDate()).toBe(1);
    expect(result!.end.getMonth()).toBe(2);
    expect(result!.end.getDate()).toBe(31);
  });

  it('parses year format "2025"', () => {
    const result = parsePeriodToDateRange('2025');
    expect(result).not.toBeNull();
    expect(result!.start.getFullYear()).toBe(2025);
    expect(result!.start.getMonth()).toBe(0);
    expect(result!.start.getDate()).toBe(1);
    expect(result!.end.getFullYear()).toBe(2025);
    expect(result!.end.getMonth()).toBe(11);
    expect(result!.end.getDate()).toBe(31);
  });

  it('parses "Last 30 days" format', () => {
    const result = parsePeriodToDateRange('Last 30 days');
    expect(result).not.toBeNull();
    // Start should be ~30 days ago
    const diff = result!.end.getTime() - result!.start.getTime();
    const daysDiff = diff / (1000 * 60 * 60 * 24);
    // Allow some tolerance for time-of-day differences
    expect(daysDiff).toBeGreaterThanOrEqual(29);
    expect(daysDiff).toBeLessThanOrEqual(31);
  });

  it('parses "Last 7 days" format', () => {
    const result = parsePeriodToDateRange('Last 7 days');
    expect(result).not.toBeNull();
  });

  it('parses singular "Last 1 day" format', () => {
    const result = parsePeriodToDateRange('Last 1 day');
    expect(result).not.toBeNull();
  });

  it('returns null for unparseable formats', () => {
    expect(parsePeriodToDateRange('invalid')).toBeNull();
    expect(parsePeriodToDateRange('')).toBeNull();
    expect(parsePeriodToDateRange('next week')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// TESTS: buildResurrectionDealFilters
// ---------------------------------------------------------------------------

describe('buildResurrectionDealFilters', () => {
  it('builds filter with dealstage for stages yAxis', () => {
    const filters = buildResurrectionDealFilters({
      segment: '',
      period: '',
      yAxis: 'stages',
      segmentId: 'closedlost',
    } as CohortCriteria);

    expect(filters).toHaveLength(1);
    const innerFilters = filters[0].filters;
    expect(innerFilters).toContainEqual({
      propertyName: 'dealstage',
      operator: 'EQ',
      value: 'closedlost',
    });
  });

  it('skips dealstage filter for __other__ segment', () => {
    const filters = buildResurrectionDealFilters({
      segment: '',
      period: '',
      yAxis: 'stages',
      segmentId: '__other__',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    const stageFilter = innerFilters.find((f: any) => f.propertyName === 'dealstage');
    expect(stageFilter).toBeUndefined();
  });

  it('does not add dealstage filter for value_tiers yAxis', () => {
    const filters = buildResurrectionDealFilters({
      segment: '',
      period: '',
      yAxis: 'value_tiers' as CohortCriteria['yAxis'],
      segmentId: 'tier_1',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    const stageFilter = innerFilters.find((f: any) => f.propertyName === 'dealstage');
    expect(stageFilter).toBeUndefined();
  });

  it('adds date range filters from periodStart/periodEnd', () => {
    const filters = buildResurrectionDealFilters({
      segment: '',
      period: '',
      periodStart: '2025-01-01',
      periodEnd: '2025-03-31',
      xAxis: 'created_date',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    const gteFilter = innerFilters.find(
      (f: any) => f.propertyName === 'createdate' && f.operator === 'GTE'
    );
    const lteFilter = innerFilters.find(
      (f: any) => f.propertyName === 'createdate' && f.operator === 'LTE'
    );
    expect(gteFilter).toBeDefined();
    expect(lteFilter).toBeDefined();
  });

  it('uses notes_last_updated for activity_date xAxis', () => {
    const filters = buildResurrectionDealFilters({
      segment: '',
      period: '',
      periodStart: '2025-01-01',
      periodEnd: '2025-03-31',
      xAxis: 'activity_date' as CohortCriteria['xAxis'],
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    const dateFilter = innerFilters.find((f: any) => f.propertyName === 'notes_last_updated');
    expect(dateFilter).toBeDefined();
  });

  it('falls back to period label when periodStart/periodEnd not provided', () => {
    const filters = buildResurrectionDealFilters({
      segment: '',
      period: 'Q1 2025',
      xAxis: 'created_date',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    expect(innerFilters.length).toBeGreaterThanOrEqual(2);
  });

  it('adds pipeline filter', () => {
    const filters = buildResurrectionDealFilters({
      segment: '',
      period: '',
      pipelineId: 'pipeline-123',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    const pipelineFilter = innerFilters.find((f: any) => f.propertyName === 'pipeline');
    expect(pipelineFilter).toBeDefined();
    expect(pipelineFilter.value).toBe('pipeline-123');
  });

  it('skips pipeline filter for "all"', () => {
    const filters = buildResurrectionDealFilters({
      segment: '',
      period: '',
      pipeline: 'all',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    const pipelineFilter = innerFilters.find((f: any) => f.propertyName === 'pipeline');
    expect(pipelineFilter).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// TESTS: buildResurrectionLeadFilters
// ---------------------------------------------------------------------------

describe('buildResurrectionLeadFilters', () => {
  it('builds filter with hs_lead_status for stages yAxis', () => {
    const filters = buildResurrectionLeadFilters({
      segment: '',
      period: '',
      yAxis: 'stages',
      segmentId: 'UNQUALIFIED',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    expect(innerFilters).toContainEqual({
      propertyName: 'hs_lead_status',
      operator: 'EQ',
      value: 'UNQUALIFIED',
    });
  });

  it('builds filter with numemployees for employee_count yAxis', () => {
    const filters = buildResurrectionLeadFilters({
      segment: '',
      period: '',
      yAxis: 'employee_count',
      segmentId: '50-100',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    expect(innerFilters).toContainEqual({
      propertyName: 'numemployees',
      operator: 'EQ',
      value: '50-100',
    });
  });

  it('skips segment filter for __other__', () => {
    const filters = buildResurrectionLeadFilters({
      segment: '',
      period: '',
      yAxis: 'stages',
      segmentId: '__other__',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    const statusFilter = innerFilters.find((f: any) => f.propertyName === 'hs_lead_status');
    expect(statusFilter).toBeUndefined();
  });

  it('adds date range filters from periodStart/periodEnd', () => {
    const filters = buildResurrectionLeadFilters({
      segment: '',
      period: '',
      periodStart: '2025-01-01',
      periodEnd: '2025-06-30',
      xAxis: 'created_date',
    } as CohortCriteria);

    const innerFilters = filters[0].filters;
    expect(innerFilters.length).toBe(2);
    expect(innerFilters[0].propertyName).toBe('createdate');
    expect(innerFilters[0].operator).toBe('GTE');
    expect(innerFilters[1].operator).toBe('LTE');
  });
});

// ---------------------------------------------------------------------------
// TESTS: isEntityFreshLocally
// ---------------------------------------------------------------------------

describe('isEntityFreshLocally', () => {
  it('returns false when hubspot date is null', () => {
    expect(isEntityFreshLocally(null, '2026-01-01T00:00:00Z')).toBe(false);
  });

  it('returns false when local date is null', () => {
    expect(isEntityFreshLocally('2026-01-01T00:00:00Z', null)).toBe(false);
  });

  it('returns false when hubspot date is undefined', () => {
    expect(isEntityFreshLocally(undefined, '2026-01-01T00:00:00Z')).toBe(false);
  });

  it('returns false when local date is undefined', () => {
    expect(isEntityFreshLocally('2026-01-01T00:00:00Z', undefined)).toBe(false);
  });

  it('returns false (stale) when hubspot modified is newer than local', () => {
    expect(isEntityFreshLocally('2026-03-16T12:00:00Z', '2026-03-15T12:00:00Z')).toBe(false);
  });

  it('returns true (fresh) when hubspot modified equals local', () => {
    expect(isEntityFreshLocally('2026-03-16T12:00:00Z', '2026-03-16T12:00:00Z')).toBe(true);
  });

  it('returns true (fresh) when hubspot modified is older than local', () => {
    expect(isEntityFreshLocally('2026-03-14T12:00:00Z', '2026-03-16T12:00:00Z')).toBe(true);
  });
});
