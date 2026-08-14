import { describe, it, expect } from 'vitest';
import {
  EXCLUDE_UNASSIGNED_FILTER,
  hasExcludeUnassignedFilter,
  withoutExcludeUnassignedFilter,
} from './exclusion-filters';

describe('EXCLUDE_UNASSIGNED_FILTER', () => {
  it('has the correct shape', () => {
    expect(EXCLUDE_UNASSIGNED_FILTER).toEqual({
      field: 'hubspot_owner_id',
      operator: 'is_known',
    });
  });
});

describe('hasExcludeUnassignedFilter', () => {
  it('returns false for undefined filters', () => {
    expect(hasExcludeUnassignedFilter(undefined)).toBe(false);
  });

  it('returns false for empty filters', () => {
    expect(hasExcludeUnassignedFilter([])).toBe(false);
  });

  it('returns false when filter is not present', () => {
    expect(
      hasExcludeUnassignedFilter([{ field: 'amount', operator: 'greater_than', value: '1000' }])
    ).toBe(false);
  });

  it('returns true when filter is present', () => {
    expect(hasExcludeUnassignedFilter([{ field: 'hubspot_owner_id', operator: 'is_known' }])).toBe(
      true
    );
  });

  it('returns true when filter is among other filters', () => {
    expect(
      hasExcludeUnassignedFilter([
        { field: 'amount', operator: 'greater_than', value: '1000' },
        { field: 'hubspot_owner_id', operator: 'is_known' },
        { field: 'dealstage', operator: 'is_any_of', value: ['stage1'] },
      ])
    ).toBe(true);
  });

  it('returns false for hubspot_owner_id with different operator', () => {
    expect(
      hasExcludeUnassignedFilter([{ field: 'hubspot_owner_id', operator: 'is_unknown' }])
    ).toBe(false);
  });

  it('returns false for is_known on a different field', () => {
    expect(hasExcludeUnassignedFilter([{ field: 'email', operator: 'is_known' }])).toBe(false);
  });
});

describe('withoutExcludeUnassignedFilter', () => {
  it('returns empty array for undefined filters', () => {
    expect(withoutExcludeUnassignedFilter(undefined)).toEqual([]);
  });

  it('returns empty array for empty filters', () => {
    expect(withoutExcludeUnassignedFilter([])).toEqual([]);
  });

  it('preserves all filters when none match', () => {
    const filters = [
      { field: 'amount', operator: 'greater_than', value: '1000' },
      { field: 'dealstage', operator: 'is_any_of', value: ['stage1'] },
    ];
    expect(withoutExcludeUnassignedFilter(filters)).toEqual(filters);
  });

  it('removes only the exclude-unassigned filter', () => {
    const otherFilter = { field: 'amount', operator: 'greater_than', value: '1000' };
    const filters = [otherFilter, { field: 'hubspot_owner_id', operator: 'is_known' }];
    expect(withoutExcludeUnassignedFilter(filters)).toEqual([otherFilter]);
  });

  it('preserves hubspot_owner_id filters with different operators', () => {
    const filter = { field: 'hubspot_owner_id', operator: 'equals', value: '12345' };
    expect(withoutExcludeUnassignedFilter([filter])).toEqual([filter]);
  });

  it('preserves original filter types via generic', () => {
    type RichFilter = { field: string; operator: string; value?: unknown; extra: number };
    const filters: RichFilter[] = [
      { field: 'amount', operator: 'gt', extra: 1 },
      { field: 'hubspot_owner_id', operator: 'is_known', extra: 2 },
    ];
    const result = withoutExcludeUnassignedFilter(filters);
    expect(result).toEqual([{ field: 'amount', operator: 'gt', extra: 1 }]);
    // Verify the generic preserves the extended type
    expect(result[0].extra).toBe(1);
  });
});
