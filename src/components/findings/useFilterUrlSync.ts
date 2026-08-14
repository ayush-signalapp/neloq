/**
 * useFilterUrlSync
 *
 * Synchronizes advanced filter state (FilterGroup) with URL search params.
 * Encodes the FilterGroup as base64 JSON in a `filters` URL param.
 *
 * Review fixes applied:
 * - #4:  Unicode-safe encoding via encodeURIComponent/decodeURIComponent
 * - #6:  Memoized on specific param string, not entire searchParams object
 * - #7:  Uses replace: true to avoid excessive browser history entries
 * - #9:  Validates field names against VALID_FILTER_FIELD_KEYS on decode
 */

import { useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { AdvancedFilterGroup, AdvancedFilterCondition } from '@/hooks/queries/useFindingsList';
import { VALID_FILTER_FIELD_KEYS } from './filter-definitions';

const URL_PARAM_KEY = 'filters';

/**
 * Reads the current advanced filter state from the URL.
 * Returns undefined if no filters param or if decoding fails.
 *
 * Review fix #9: validates field names and silently drops invalid conditions.
 */
export function useFilterFromUrl(): AdvancedFilterGroup | undefined {
  const [searchParams] = useSearchParams();
  // Review fix #6: memo on the specific param string, not entire searchParams
  const encoded = searchParams.get(URL_PARAM_KEY);

  return useMemo(() => {
    if (!encoded) return undefined;

    try {
      // Review fix #4: Unicode-safe decoding
      const json = decodeURIComponent(atob(encoded));
      const parsed = JSON.parse(json);

      // Basic shape validation — full validation happens server-side
      if (!parsed?.conjunction || !Array.isArray(parsed?.conditions)) {
        return undefined;
      }

      // Review fix #9: filter out conditions with unknown field names
      // Allow custom.* prefix for workspace-specific custom attribute fields
      const validConditions = parsed.conditions.filter((c: AdvancedFilterCondition) => {
        if (!('field' in c) || !('operator' in c)) return false;
        if (!VALID_FILTER_FIELD_KEYS.has(c.field) && !c.field.startsWith('custom.')) {
          console.warn(`[useFilterUrlSync] Dropping unknown filter field from URL: '${c.field}'`);
          return false;
        }
        return true;
      });

      if (validConditions.length === 0) return undefined;

      return {
        conjunction: parsed.conjunction,
        conditions: validConditions,
      } as AdvancedFilterGroup;
    } catch {
      console.warn('[useFilterUrlSync] Failed to decode filters param');
      return undefined;
    }
  }, [encoded]);
}

/**
 * Returns a stable callback that updates the URL with the given filter group.
 * Pass undefined to remove the filters param.
 * Resets page to 1 when filters change.
 *
 * Review fix #7: uses replace: true to avoid excessive history entries.
 */
export function useSetFilterUrl() {
  const [, setSearchParams] = useSearchParams();

  return useCallback(
    (group: AdvancedFilterGroup | undefined) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (group && group.conditions.length > 0) {
            // Review fix #4: Unicode-safe encoding
            const json = JSON.stringify(group);
            next.set(URL_PARAM_KEY, btoa(encodeURIComponent(json)));
          } else {
            next.delete(URL_PARAM_KEY);
          }
          // Reset to page 1 when filters change
          next.delete('page');
          return next;
        },
        { replace: true } // review fix #7
      );
    },
    [setSearchParams]
  );
}
