import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  buildHubSpotCustomFilterEntries,
  type HubSpotCustomFilterInput,
} from './hubspot-custom-filters.js';

describe('buildHubSpotCustomFilterEntries', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('translates scalar, array, no-value, and between operators', () => {
    const entries = buildHubSpotCustomFilterEntries([
      { field: 'amount', operator: 'gte', value: 1000 },
      {
        field: 'dealstage',
        operator: 'is_any_of',
        value: ['appointmentscheduled', 'qualifiedtobuy'],
      },
      { field: 'hubspot_owner_id', operator: 'is_known', value: '' },
      { field: 'amount', operator: 'between', value: { min: 100, max: 500 } },
    ]);

    expect(entries).toEqual([
      { propertyName: 'amount', operator: 'GTE', value: '1000' },
      {
        propertyName: 'dealstage',
        operator: 'IN',
        values: ['appointmentscheduled', 'qualifiedtobuy'],
      },
      { propertyName: 'hubspot_owner_id', operator: 'HAS_PROPERTY' },
      { propertyName: 'amount', operator: 'GTE', value: '100' },
      { propertyName: 'amount', operator: 'LTE', value: '500' },
    ]);
  });

  it('supports parsing CSV values for array operators when enabled', () => {
    const entries = buildHubSpotCustomFilterEntries(
      [
        {
          field: 'dealstage',
          operator: 'is_any_of',
          value: 'appointmentscheduled, qualifiedtobuy',
        },
      ],
      { parseCsvArrayValues: true }
    );

    expect(entries).toEqual([
      {
        propertyName: 'dealstage',
        operator: 'IN',
        values: ['appointmentscheduled', 'qualifiedtobuy'],
      },
    ]);
  });

  it('translates starts_with operator with shared mapping', () => {
    const entries = buildHubSpotCustomFilterEntries([
      { field: 'firstname', operator: 'starts_with', value: 'Ay' },
    ]);

    expect(entries).toEqual([{ propertyName: 'firstname', operator: 'STARTS_WITH', value: 'Ay' }]);
  });

  it('falls back to property when field is absent', () => {
    const entries = buildHubSpotCustomFilterEntries([
      { property: 'dealstage', operator: 'is_any_of', value: ['appointmentscheduled'] },
    ]);

    expect(entries).toEqual([
      { propertyName: 'dealstage', operator: 'IN', values: ['appointmentscheduled'] },
    ]);
  });

  it('warns and skips invalid filters when skipInvalid=true', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const warnedKeys = new Set<string>();

    const entries = buildHubSpotCustomFilterEntries(
      [
        { operator: 'eq', value: 'x' } as HubSpotCustomFilterInput,
        { field: 'amount', operator: 'between', value: { min: 10 } },
        { field: 'dealstage', operator: 'is_any_of', value: [] },
      ],
      {
        contextLabel: 'test',
        skipInvalid: true,
        warnedKeys,
      }
    );

    expect(entries).toEqual([]);
    expect(warnSpy).toHaveBeenCalledTimes(3);
    expect(Array.from(warnedKeys).length).toBe(3);
  });

  it('throws on invalid filters when skipInvalid=false', () => {
    expect(() =>
      buildHubSpotCustomFilterEntries(
        [{ field: 'amount', operator: 'between', value: { min: 100 } }],
        { contextLabel: 'strict', skipInvalid: false }
      )
    ).toThrow('[strict] Skipping BETWEEN custom filter due to missing min/max');
  });
});
