/**
 * Exclusion Filter Helpers
 *
 * Shared utilities for system-managed exclusion filters (e.g., "Skip unassigned").
 * These filters are injected into custom_filters by UI toggles and hidden from
 * the LogicFilterBuilder so users don't see raw filter rules for toggle-controlled behavior.
 *
 * Used by:
 * - InlinePipelineScope.tsx (deal scope)
 * - InlineLeadScope.tsx (lead scope)
 */

/** Minimal filter shape for matching — compatible with both frontend CustomFilter and backend ScopeCustomFilter */
export type FilterLike = { field: string; operator: string; value?: unknown };

/**
 * System-managed custom filter that excludes entities without an assigned owner.
 * Used by the "Skip unassigned deals/leads" toggle in scope configuration.
 *
 * The operator `is_known` maps to HubSpot's `HAS_PROPERTY` on fetch,
 * and `evaluateValueOperator` returns false for null/undefined/empty owner_id on deactivation.
 *
 * Cast to the consumer's filter type when spreading into typed arrays.
 */
export const EXCLUDE_UNASSIGNED_FILTER = {
  field: 'hubspot_owner_id',
  operator: 'is_known',
} as const;

/**
 * Check if a custom_filters array contains the exclude-unassigned system filter.
 */
export function hasExcludeUnassignedFilter(filters?: FilterLike[]): boolean {
  return filters?.some((f) => f.field === 'hubspot_owner_id' && f.operator === 'is_known') ?? false;
}

/**
 * Return a copy of the custom_filters array with the exclude-unassigned system filter removed.
 * Other filters are preserved unchanged.
 */
export function withoutExcludeUnassignedFilter<T extends FilterLike>(filters?: T[]): T[] {
  return (filters || []).filter(
    (f) => !(f.field === 'hubspot_owner_id' && f.operator === 'is_known')
  );
}
