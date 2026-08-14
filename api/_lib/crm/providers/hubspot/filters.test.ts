import { describe, expect, it } from 'vitest';
import type { CanonicalFilterGroup } from '../../types.js';
import { translateFilters } from './filters.js';

describe('HubSpot provider filter translator', () => {
  it('translates AND groups with field and operator mappings', () => {
    const filterGroups: CanonicalFilterGroup[] = [
      {
        operator: 'AND',
        filters: [
          { field: 'status', operator: 'eq', value: 'NEW' },
          { field: 'owner_id', operator: 'in', value: ['100', '200'] },
          { field: 'phone', operator: 'is_unknown', value: null },
        ],
      },
    ];

    expect(translateFilters(filterGroups, 'contact')).toEqual([
      {
        filters: [
          { propertyName: 'hs_lead_status', operator: 'EQ', value: 'NEW' },
          { propertyName: 'hubspot_owner_id', operator: 'IN', values: ['100', '200'] },
          { propertyName: 'phone', operator: 'NOT_HAS_PROPERTY' },
        ],
      },
    ]);
  });

  it('splits OR groups into separate HubSpot filter groups', () => {
    const filterGroups: CanonicalFilterGroup[] = [
      {
        operator: 'OR',
        filters: [
          { field: 'stage', operator: 'eq', value: 'qualifiedtobuy' },
          { field: 'amount', operator: 'gte', value: 5000 },
        ],
      },
    ];

    expect(translateFilters(filterGroups, 'deal')).toEqual([
      {
        filters: [{ propertyName: 'dealstage', operator: 'EQ', value: 'qualifiedtobuy' }],
      },
      {
        filters: [{ propertyName: 'amount', operator: 'GTE', value: '5000' }],
      },
    ]);
  });

  it('normalizes scalar values for not_in operator to values array', () => {
    const filterGroups: CanonicalFilterGroup[] = [
      {
        operator: 'AND',
        filters: [{ field: 'owner_id', operator: 'not_in', value: '300' }],
      },
    ];

    expect(translateFilters(filterGroups, 'deal')).toEqual([
      {
        filters: [{ propertyName: 'hubspot_owner_id', operator: 'NOT_IN', values: ['300'] }],
      },
    ]);
  });

  it('maps string operators not_contains and starts_with', () => {
    const filterGroups: CanonicalFilterGroup[] = [
      {
        operator: 'AND',
        filters: [
          { field: 'email', operator: 'not_contains', value: '@spam.com' },
          { field: 'first_name', operator: 'starts_with', value: 'Ay' },
        ],
      },
    ];

    expect(translateFilters(filterGroups, 'contact')).toEqual([
      {
        filters: [
          { propertyName: 'email', operator: 'NOT_CONTAINS_TOKEN', value: '@spam.com' },
          { propertyName: 'firstname', operator: 'STARTS_WITH', value: 'Ay' },
        ],
      },
    ]);
  });

  it('returns a single empty filter group for empty input', () => {
    expect(translateFilters([], 'deal')).toEqual([{ filters: [] }]);
  });
});
