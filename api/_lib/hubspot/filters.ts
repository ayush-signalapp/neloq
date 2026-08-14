import {
  resolveDateOperator,
  dateRangeToHubSpotFilters,
  type DateOperator,
} from '../shared/operators/index.js';
import { ABSOLUTE_DATE_OPERATORS as SHARED_ABSOLUTE_DATE_OPERATORS } from '../../../shared/operators/contract.js';
import { buildHubSpotCustomFilterEntries } from '../shared/hubspot-custom-filters.js';

/**
 * Date filter from scope configuration.
 * May include operator for symbolic date filters (current_month, since_creation, etc.)
 */
interface DateFilter {
  property: string;
  duration_days: number;
  operator?: string; // e.g., 'last_n_days', 'current_month', 'since_creation'
  value?: string; // for absolute operators: is_before, is_after, is_on, is_between (start)
  value_end?: string; // for is_between (end date)
}

// Absolute date operators that store a date value rather than using duration_days
const ABSOLUTE_DATE_OPERATORS = new Set(SHARED_ABSOLUTE_DATE_OPERATORS);

/**
 * Get the value to pass to resolveDateOperator based on operator type.
 * Absolute operators use the stored date value(s); relative ones use duration_days.
 */
function getDateResolveValue(rule: DateFilter, operator: string): number | string | undefined {
  if (ABSOLUTE_DATE_OPERATORS.has(operator)) {
    if (operator === 'is_between' && rule.value && rule.value_end) {
      return `${rule.value},${rule.value_end}`;
    }
    return rule.value;
  }
  return rule.duration_days;
}

// HubSpot Search API allows a maximum of 6 filters per filter group
const HUBSPOT_MAX_FILTERS_PER_GROUP = 6;

function appendCustomFiltersWithBudget(
  filters: any[],
  customFilters: Array<{ field: string; operator: string; value: any }> | undefined,
  contextLabel: 'buildActiveDealFilters' | 'buildActiveLeadFilters'
) {
  if (!customFilters) return;

  const budget = HUBSPOT_MAX_FILTERS_PER_GROUP - filters.length;

  if (budget <= 0) {
    console.warn(
      `[${contextLabel}] No filter budget remaining for custom filters ` +
        `(${filters.length} system/scope filters already at limit of ${HUBSPOT_MAX_FILTERS_PER_GROUP})`
    );
    return;
  }

  const customEntries = buildHubSpotCustomFilterEntries(customFilters, {
    contextLabel,
    skipInvalid: false,
    resolveField: (filter) => {
      if (typeof filter.field !== 'string') return null;
      const normalized = filter.field.trim();
      return normalized.length > 0 ? normalized : null;
    },
  });

  if (customEntries.length > budget) {
    console.warn(
      `[${contextLabel}] Custom filters truncated: ${customEntries.length} resolved filters from ` +
        `${customFilters.length} custom rules, only ${budget} slots available ` +
        `(HubSpot max: ${HUBSPOT_MAX_FILTERS_PER_GROUP}, system/scope used: ${filters.length})`
    );
  }

  filters.push(...customEntries.slice(0, budget));
}

/**
 * Build HubSpot Search API filters for Active Deals
 *
 * Uses shared operators module to resolve symbolic date operators
 * (e.g., 'current_month', 'since_creation') to actual date ranges.
 *
 * Note: HubSpot enforces a max of 6 filters per filter group.
 * We drop the redundant hs_is_closed filter when active_stages is present
 * (active stages are by definition non-closed) and cap custom filters
 * to stay within the limit.
 */
export function buildActiveDealFilters(config: {
  pipeline_id?: string;
  active_stages?: string[];
  date_filters?: DateFilter[];
  custom_filters?: Array<{ field: string; operator: string; value: any }>;
  team_ids?: string[];
}): any[] {
  const filters: any[] = [];

  // LAYER 1: System filter - exclude closed deals
  // Skip when active_stages is present — active stages are by definition non-closed,
  // and this saves a filter slot toward HubSpot's 6-per-group limit
  if (!config.active_stages || config.active_stages.length === 0) {
    filters.push({
      propertyName: 'hs_is_closed',
      operator: 'EQ',
      value: 'false',
    });
  }

  // LAYER 2A: Pipeline scope
  if (config.pipeline_id) {
    filters.push({
      propertyName: 'pipeline',
      operator: 'EQ',
      value: config.pipeline_id,
    });
  }

  // LAYER 2B: Time window - use shared operators for date resolution
  if (config.date_filters) {
    for (const rule of config.date_filters) {
      // Determine the operator: use stored operator or default to 'last_n_days'
      const operator = (rule.operator || 'last_n_days') as DateOperator;
      const resolveValue = getDateResolveValue(rule, operator);

      // Resolve the symbolic operator to a concrete date range
      const dateRange = resolveDateOperator(operator, resolveValue);

      // Skip if no filter needed (e.g., 'since_creation')
      if (dateRange.skipFilter) {
        if (operator !== 'since_creation') {
          console.warn(
            `[buildActiveDealFilters] Skipping date filter due to unresolved operator/value`,
            { property: rule.property, operator, value: resolveValue }
          );
        }
        continue;
      }

      // Convert date range to HubSpot filter format
      const hsFilters = dateRangeToHubSpotFilters(dateRange, rule.property);
      filters.push(...hsFilters);
    }
  }

  // LAYER 2C: Active stages
  if (config.active_stages && config.active_stages.length > 0) {
    filters.push({
      propertyName: 'dealstage',
      operator: 'IN',
      values: config.active_stages,
    });
  }

  // LAYER 2D: Team scope
  if (config.team_ids && config.team_ids.length > 0) {
    filters.push({
      propertyName: 'hubspot_team_id',
      operator: 'IN',
      values: config.team_ids,
    });
  }

  // LAYER 3: User custom filters - translate operators to HubSpot format
  // Cap to stay within HubSpot's 6-filter-per-group limit
  appendCustomFiltersWithBudget(filters, config.custom_filters, 'buildActiveDealFilters');

  return [{ filters }];
}

/**
 * Build HubSpot Search API filters for Active Leads
 *
 * Uses shared operators module to resolve symbolic date operators
 * (e.g., 'current_month', 'since_creation') to actual date ranges.
 */
export function buildActiveLeadFilters(config: {
  active_statuses?: string[];
  date_filters?: DateFilter[];
  custom_filters?: Array<{ field: string; operator: string; value: any }>;
  team_ids?: string[];
}): any[] {
  const filters: any[] = [];

  // Time window - use shared operators for date resolution
  if (config.date_filters && config.date_filters.length > 0) {
    for (const rule of config.date_filters) {
      // Determine the operator: use stored operator or default to 'last_n_days'
      const operator = (rule.operator || 'last_n_days') as DateOperator;
      const resolveValue = getDateResolveValue(rule, operator);

      // Resolve the symbolic operator to a concrete date range
      const dateRange = resolveDateOperator(operator, resolveValue);

      // Skip if no filter needed (e.g., 'since_creation')
      if (dateRange.skipFilter) {
        if (operator !== 'since_creation') {
          console.warn(
            `[buildActiveLeadFilters] Skipping date filter due to unresolved operator/value`,
            { property: rule.property, operator, value: resolveValue }
          );
        }
        continue;
      }

      // Convert date range to HubSpot filter format
      const hsFilters = dateRangeToHubSpotFilters(dateRange, rule.property);
      filters.push(...hsFilters);
    }
  }

  // Active statuses
  if (config.active_statuses && config.active_statuses.length > 0) {
    filters.push({
      propertyName: 'hs_lead_status',
      operator: 'IN',
      values: config.active_statuses,
    });
  }

  // Team scope
  if (config.team_ids && config.team_ids.length > 0) {
    filters.push({
      propertyName: 'hubspot_team_id',
      operator: 'IN',
      values: config.team_ids,
    });
  }

  // Custom filters - translate operators to HubSpot format
  // Cap to stay within HubSpot's 6-filter-per-group limit
  appendCustomFiltersWithBudget(filters, config.custom_filters, 'buildActiveLeadFilters');

  return [{ filters }];
}
