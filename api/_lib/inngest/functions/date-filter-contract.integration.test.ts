import { describe, expect, it } from 'vitest';
import { ruleToDateFilter } from '../../../../src/lib/operators/index.js';
import { buildActiveLeadFilters } from '../../hubspot/filters.js';
import { normalizeScopeDateFilters } from './save-agent-rules.js';
import type { ScopeDateFilterPayload } from '../../contracts/settings-agents.js';

describe('date filter contract integration', () => {
  it('preserves absolute date payload values through FE -> save -> HubSpot builder', () => {
    const frontendRule = {
      conjunction: 'Where',
      field: 'createdate',
      operator: 'is_between',
      value: '2026-01-01',
      valueEnd: '2026-01-10',
      customDays: undefined,
    };

    const apiDateFilter = ruleToDateFilter(frontendRule as any);
    expect(apiDateFilter).not.toBeNull();

    const normalized = normalizeScopeDateFilters(
      [apiDateFilter! as unknown as ScopeDateFilterPayload],
      { property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30 },
      'lead monitor'
    );

    expect(normalized[0]).toMatchObject({
      property: 'createdate',
      operator: 'is_between',
      value: '2026-01-01',
      value_end: '2026-01-10',
    });

    const result = buildActiveLeadFilters({ date_filters: normalized as any });
    const createdateFilters = result[0].filters.filter((f: any) => f.propertyName === 'createdate');

    expect(createdateFilters).toHaveLength(2);
    expect(createdateFilters.some((f: any) => f.operator === 'GTE')).toBe(true);
    expect(createdateFilters.some((f: any) => f.operator === 'LTE')).toBe(true);

    const gte = createdateFilters.find((f: any) => f.operator === 'GTE');
    const lte = createdateFilters.find((f: any) => f.operator === 'LTE');
    expect(Number(gte.value)).toBeLessThan(Number(lte.value));
  });

  it('supports relative date filters through the same contract path', () => {
    const frontendRule = {
      conjunction: 'Where',
      field: 'lastmodifieddate',
      operator: 'last_n_days',
      value: 'last_n_days',
      customDays: 45,
    };

    const apiDateFilter = ruleToDateFilter(frontendRule as any);
    expect(apiDateFilter).toMatchObject({
      property: 'lastmodifieddate',
      operator: 'last_n_days',
      duration_days: 45,
    });

    const normalized = normalizeScopeDateFilters(
      [apiDateFilter! as unknown as ScopeDateFilterPayload],
      { property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30 },
      'lead monitor'
    );

    const result = buildActiveLeadFilters({ date_filters: normalized as any });
    expect(
      result[0].filters.some(
        (f: any) => f.propertyName === 'lastmodifieddate' && f.operator === 'GTE'
      )
    ).toBe(true);
  });
});
