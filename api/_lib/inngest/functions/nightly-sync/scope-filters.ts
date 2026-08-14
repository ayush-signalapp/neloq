import { evaluateDateOperator, type DateOperator } from '../../../shared/operators/index.js';
import { ABSOLUTE_DATE_OPERATORS as SHARED_ABSOLUTE_DATE_OPERATORS } from '../../../../../shared/operators/contract.js';
import {
  buildHubSpotCustomFilterEntries,
  type HubSpotFilterEntry,
} from '../../../shared/hubspot-custom-filters.js';

export interface ScopeDateFilter {
  property: string;
  duration_days?: number;
  operator?: string;
  value?: string;
  value_end?: string;
}

export interface ScopeCustomFilter {
  field: string;
  operator: string;
  value: unknown;
}

const ABSOLUTE_DATE_OPERATORS = new Set(SHARED_ABSOLUTE_DATE_OPERATORS);

function warnOnce(
  warnedSet: Set<string>,
  key: string,
  message: string,
  metadata?: Record<string, unknown>
) {
  if (warnedSet.has(key)) return;
  warnedSet.add(key);
  if (metadata) {
    console.warn(message, metadata);
    return;
  }
  console.warn(message);
}

export function resolveScopeFilterField(filter: ScopeCustomFilter): string | null {
  const candidate = typeof filter.field === 'string' ? filter.field : '';
  const normalized = candidate.trim();
  return normalized.length > 0 ? normalized : null;
}

export function getDateFilterResolveValue(
  filter: ScopeDateFilter,
  normalizedOperator: string
): number | string | undefined {
  if (ABSOLUTE_DATE_OPERATORS.has(normalizedOperator)) {
    if (normalizedOperator === 'is_between') {
      if (filter.value && filter.value_end) {
        return `${filter.value},${filter.value_end}`;
      }
      return undefined;
    }
    return filter.value;
  }
  return filter.duration_days;
}

export function matchesScopeDateFilter(
  entity: Record<string, unknown>,
  filter: ScopeDateFilter,
  fieldToColumn: Record<string, string>,
  warnedUnsupportedFields: Set<string>,
  contextLabel: string
): boolean {
  const property = String(filter?.property || '').trim();
  if (!property) {
    return true;
  }

  const columnName = fieldToColumn[property] || property;
  if (!(columnName in entity)) {
    warnOnce(
      warnedUnsupportedFields,
      `${contextLabel}:${property}`,
      `[${contextLabel}] Unsupported date filter field cannot be evaluated locally`,
      { property, columnName }
    );
    return false;
  }

  const entityValue = entity[columnName];
  if (entityValue === null || entityValue === undefined || entityValue === '') {
    return false;
  }

  const operator = String(filter.operator || 'last_n_days')
    .trim()
    .toLowerCase();
  const resolveValue = getDateFilterResolveValue(filter, operator);
  return evaluateDateOperator(entityValue as any, operator as DateOperator, resolveValue);
}

export function toHubSpotCustomFilterEntries(
  customFilters: ScopeCustomFilter[] = [],
  warnedInvalidFilters: Set<string>,
  contextLabel: string
): HubSpotFilterEntry[] {
  return buildHubSpotCustomFilterEntries(customFilters, {
    contextLabel,
    warnedKeys: warnedInvalidFilters,
    parseCsvArrayValues: true,
    resolveField: resolveScopeFilterField,
    skipInvalid: true,
    warn: (message, metadata) => {
      if (metadata) {
        console.warn(message, metadata);
        return;
      }
      console.warn(message);
    },
  });
}
