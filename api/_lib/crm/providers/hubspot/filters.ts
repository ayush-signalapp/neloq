/**
 * HubSpot Filter Translation
 *
 * Translates canonical filters to HubSpot Search API format.
 */

import {
  buildHubSpotCustomFilterEntries,
  type HubSpotFilterEntry,
} from '../../../shared/hubspot-custom-filters.js';
import type { CanonicalFilter, CanonicalFilterGroup } from '../../types.js';
import { toHubSpotField } from './field-mappings.js';

// ============================================================================
// Filter Translation
// ============================================================================

interface HubSpotFilterGroup {
  filters: HubSpotFilterEntry[];
}

/**
 * Translate a single canonical filter to HubSpot format
 */
function translateFilter(
  filter: CanonicalFilter,
  entityType: 'deal' | 'contact'
): HubSpotFilterEntry[] {
  const value =
    filter.operator === 'is_known' || filter.operator === 'is_unknown'
      ? filter.value
      : filter.value === null || filter.value === undefined
        ? String(filter.value)
        : filter.value;

  return buildHubSpotCustomFilterEntries(
    [
      {
        field: toHubSpotField(filter.field, entityType),
        operator: filter.operator,
        value,
      },
    ],
    {
      contextLabel: 'hubspot-provider-translate-filters',
      parseCsvArrayValues: false,
      skipInvalid: false,
    }
  );
}

/**
 * Translate canonical filter groups to HubSpot format
 *
 * HubSpot uses:
 * - Filters within a filterGroup are AND-ed together
 * - Multiple filterGroups are OR-ed together
 *
 * So we need to restructure based on the canonical operator.
 */
export function translateFilters(
  filterGroups: CanonicalFilterGroup[],
  entityType: 'deal' | 'contact'
): HubSpotFilterGroup[] {
  const result: HubSpotFilterGroup[] = [];

  for (const group of filterGroups) {
    if (group.operator === 'AND') {
      // All filters in one group (AND-ed together)
      result.push({
        filters: group.filters.flatMap((f) => translateFilter(f, entityType)),
      });
    } else {
      // OR: each filter becomes its own group
      for (const filter of group.filters) {
        result.push({
          filters: translateFilter(filter, entityType),
        });
      }
    }
  }

  // If no filters, return empty group
  if (result.length === 0) {
    return [{ filters: [] }];
  }

  return result;
}
