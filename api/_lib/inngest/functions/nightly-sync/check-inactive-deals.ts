/**
 * Check Inactive Deals for Nightly Sync
 *
 * Evaluates existing active deals against the Active Filters from
 * agent_configurations.configuration.scope.
 *
 * If a deal no longer matches the filters (e.g., stage changed to
 * a non-active stage), mark it as `is_active_sync = false`.
 *
 * Also updates is_deal_associated flag for contacts that are no longer
 * associated with any active deals.
 *
 * This uses LOCAL DB evaluation only - no HubSpot API calls.
 */

import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { fetchAllRows } from '../initial-sync/utils.js';
import { updateDealAssociatedContacts } from './update-deal-associated-contacts.js';
import { evaluateValueOperator } from '../../../shared/operators/index.js';
import {
  matchesScopeDateFilter,
  resolveScopeFilterField,
  type ScopeCustomFilter,
  type ScopeDateFilter,
} from './scope-filters.js';

// =============================================================================
// TYPES
// =============================================================================

interface CheckInactiveDealsResult {
  deactivatedCount: number;
  contactsUpdated: number;
}

interface ActiveFilters {
  active_stages?: string[];
  date_filters?: ScopeDateFilter[];
  custom_filters?: ScopeCustomFilter[];
  is_active?: boolean;
}

interface Deal {
  id: string;
  pipeline: string | null;
  stage: string | null;
  close_date: string | null;
  created_at: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export async function checkInactiveDeals(workspaceId: string): Promise<CheckInactiveDealsResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  // Get active filters from all Atlas agent configurations (one per pipeline)
  const { data: agentConfigs } = await supabase
    .from('agent_configurations')
    .select('pipeline_id, configuration')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', 'active_deal_guardian');

  const pipelineScopes = new Map<string, ActiveFilters>();
  for (const config of agentConfigs || []) {
    const configData =
      (config.configuration as { scope?: ActiveFilters; is_active?: boolean }) || {};
    const scope = configData.scope || {};
    const isActive = configData.is_active !== false && scope.is_active !== false;
    if (isActive && config.pipeline_id) {
      pipelineScopes.set(config.pipeline_id, scope);
    }
  }

  // If no active pipeline scopes configured, skip deactivation check
  if (pipelineScopes.size === 0) {
    console.info(`[Check Inactive Deals] No active pipeline scopes configured, skipping`);
    return { deactivatedCount: 0, contactsUpdated: 0 };
  }

  // Get all currently active deals
  // Uses fetchAllRows to paginate past PostgREST's 1,000-row default limit
  // Note: is_active_sync column added via migration - use any cast
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let activeDeals: any[];
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    activeDeals = await fetchAllRows<any>((from, to) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from('deals').select('*').eq('workspace_id', workspaceId) as any)
        .eq('is_active_sync', true)
        .range(from, to)
    );
  } catch (fetchError) {
    console.error(`[Check Inactive Deals] Error fetching active deals:`, fetchError);
    return { deactivatedCount: 0, contactsUpdated: 0 };
  }

  if (activeDeals.length === 0) {
    console.info(`[Check Inactive Deals] No active deals found`);
    return { deactivatedCount: 0, contactsUpdated: 0 };
  }

  console.info(
    `[Check Inactive Deals] Checking ${activeDeals.length} active deals against filters`
  );

  // Find deals that no longer match the pipeline/stage filters
  const dealsToDeactivate: string[] = [];

  for (const deal of activeDeals as Deal[]) {
    if (!matchesActiveFilters(deal, pipelineScopes)) {
      dealsToDeactivate.push(deal.id);
    }
  }

  if (dealsToDeactivate.length === 0) {
    console.info(`[Check Inactive Deals] All deals still match active filters`);
    return { deactivatedCount: 0, contactsUpdated: 0 };
  }

  console.info(`[Check Inactive Deals] Found ${dealsToDeactivate.length} deals to deactivate`);

  // Deactivate deals in batches of 200 (PostgREST URL safety for .in() with UUIDs)
  const BATCH_SIZE = 200;
  for (let i = 0; i < dealsToDeactivate.length; i += BATCH_SIZE) {
    const batch = dealsToDeactivate.slice(i, i + BATCH_SIZE);

    // Note: is_active_sync column added via migration - use any cast
    const { error: updateError } = await (supabase
      .from('deals')
      .update({
        is_active_sync: false,
        updated_at: new Date().toISOString(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .in('id', batch) as any);

    if (updateError) {
      console.error(`[Check Inactive Deals] Error deactivating deals:`, updateError);
    }
  }

  console.info(`[Check Inactive Deals] Deactivated ${dealsToDeactivate.length} deals`);

  // Update is_deal_associated flag for contacts that no longer have active deals
  const { contactsUpdated } = await updateDealAssociatedContacts(workspaceId, dealsToDeactivate);

  return { deactivatedCount: dealsToDeactivate.length, contactsUpdated };
}

const FIELD_TO_COLUMN: Record<string, string> = {
  dealstage: 'stage',
  stage: 'stage',
  pipeline: 'pipeline',
  hs_lastmodifieddate: 'last_modified_at',
  closedate: 'close_date',
  close_date: 'close_date',
  createdate: 'created_at',
  created_at: 'created_at',
  amount: 'amount',
  hubspot_owner_id: 'owner_id',
  owner_id: 'owner_id',
  dealname: 'deal_name',
  deal_name: 'deal_name',
};

const WARNED_UNSUPPORTED_DATE_FIELDS = new Set<string>();
const WARNED_UNSUPPORTED_CUSTOM_FIELDS = new Set<string>();

/**
 * Check if a deal matches the active filters
 */
function matchesActiveFilters(deal: Deal, pipelineScopes: Map<string, ActiveFilters>): boolean {
  if (!deal.pipeline) {
    return false;
  }

  const scope = pipelineScopes.get(deal.pipeline);
  if (!scope) {
    return false;
  }

  // Check active stage filter (primary filter)
  if (scope.active_stages && scope.active_stages.length > 0) {
    if (!deal.stage || !scope.active_stages.includes(deal.stage)) {
      return false;
    }
  }

  // Check date filters (if configured)
  if (scope?.date_filters && scope.date_filters.length > 0) {
    for (const filter of scope.date_filters) {
      if (
        !matchesScopeDateFilter(
          deal,
          filter,
          FIELD_TO_COLUMN,
          WARNED_UNSUPPORTED_DATE_FIELDS,
          'check-inactive-deals'
        )
      ) {
        return false;
      }
    }
  }

  // Check custom filters (if configured)
  if (scope?.custom_filters && scope.custom_filters.length > 0) {
    for (const filter of scope.custom_filters) {
      const filterField = resolveScopeFilterField(filter);
      if (!filterField) continue;

      const columnName = FIELD_TO_COLUMN[filterField] || filterField;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let entityValue: any;

      if (columnName in deal) {
        entityValue = (deal as any)[columnName] ?? null; // eslint-disable-line @typescript-eslint/no-explicit-any
      } else if (
        deal.custom_properties &&
        filterField in (deal.custom_properties as Record<string, unknown>)
      ) {
        // Fallback: check custom_properties JSONB for imported custom fields
        entityValue = (deal.custom_properties as Record<string, unknown>)[filterField] ?? null;
      } else {
        // Field truly unknown — skip this filter (treat as pass-through)
        // rather than treating as non-matching which would deactivate all deals
        const warnKey = `${filterField}->${columnName}`;
        if (!WARNED_UNSUPPORTED_CUSTOM_FIELDS.has(warnKey)) {
          WARNED_UNSUPPORTED_CUSTOM_FIELDS.add(warnKey);
          console.warn(
            '[check-inactive-deals] Skipping unevaluable custom filter field (custom_properties fallback missed)',
            { field: filterField, columnName }
          );
        }
        continue;
      }
      if (!evaluateValueOperator(entityValue, filter.operator, filter.value)) {
        return false;
      }
    }
  }

  return true;
}
