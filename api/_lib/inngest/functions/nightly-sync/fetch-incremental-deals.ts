/**
 * Fetch Incremental Deals for Nightly Sync
 *
 * Fetches deals from HubSpot that have been modified since the last sync.
 * Uses `hs_lastmodifieddate >= lastSyncAt` filter.
 *
 * Only fetches deals that match the Active Filters configured in the
 * Atlas agent configuration (pipeline stages).
 */

/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { transformHubSpotDeal, chunk, buildHubSpotRecordUrl } from '../initial-sync/utils.js';
import { SYSTEM_DEAL_PROPERTIES } from '../initial-sync/types.js';
import {
  getWorkspaceFieldMappings,
  buildPropertyList,
  getImportedFieldKeys,
  resolveField,
} from '../../../shared/workspace-field-mappings.js';
import { type ScopeCustomFilter, toHubSpotCustomFilterEntries } from './scope-filters.js';
import { toHubSpotProperties } from '../../../hubspot/response-guards.js';

// =============================================================================
// TYPES
// =============================================================================

interface FetchIncrementalDealsResult {
  newDealCrmIds: string[];
  dealCount: number;
}

interface ActiveFilters {
  active_stages?: string[];
  custom_filters?: ScopeCustomFilter[];
  is_active?: boolean;
}

// =============================================================================
// CONSTANTS
// =============================================================================

const BATCH_SIZE = 100;
const MAX_RESULTS = 10000; // Safety limit

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export async function fetchIncrementalDeals(
  workspaceId: string,
  lastSyncAt: string
): Promise<FetchIncrementalDealsResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  // Load workspace field mappings (with fallback to defaults)
  const dealMappings = await getWorkspaceFieldMappings(workspaceId, 'deal');
  const importedDealFields = await getImportedFieldKeys(workspaceId, 'deal');
  const dealPropertyList = buildPropertyList(
    dealMappings,
    SYSTEM_DEAL_PROPERTIES,
    importedDealFields
  );

  // Get HubSpot portal ID for building CRM record URLs
  const { data: integration } = await supabase
    .from('integrations')
    .select('remote_id')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'hubspot')
    .single();
  const portalId = integration?.remote_id || null;

  // Get active pipeline configurations from Atlas agent configurations
  const { data: agentConfigs } = await supabase
    .from('agent_configurations')
    .select('pipeline_id, configuration')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', 'active_deal_guardian');

  const activePipelineConfigs = (agentConfigs || [])
    .map((config) => {
      const configData =
        (config.configuration as { scope?: ActiveFilters; is_active?: boolean }) || {};
      const scope = configData.scope || {};
      const isActive = configData.is_active !== false && (scope as any).is_active !== false;
      return {
        pipelineId: config.pipeline_id,
        scope,
        isActive,
      };
    })
    .filter((config) => config.isActive && !!config.pipelineId && config.pipelineId !== 'N/A');

  console.log(`[Incremental Deals] Fetching deals modified since ${lastSyncAt}`);

  // If no active pipeline configurations, return empty
  if (activePipelineConfigs.length === 0) {
    console.log(`[Incremental Deals] No active deal pipeline configurations, skipping`);
    return { newDealCrmIds: [], dealCount: 0 };
  }

  // Fetch deals for each active pipeline configuration
  const allDeals: any[] = [];

  for (const pipelineConfig of activePipelineConfigs) {
    const filters = buildSearchFilters(
      lastSyncAt,
      pipelineConfig.pipelineId as string,
      pipelineConfig.scope.active_stages || [],
      pipelineConfig.scope.custom_filters
    );

    let after: string | undefined;
    let pipelineCount = 0;

    do {
      const response = await hubspot.searchDealsWithProperties(
        filters,
        dealPropertyList,
        BATCH_SIZE,
        after
      );

      const results = response.results || [];
      allDeals.push(...results);
      pipelineCount += results.length;

      after = response.paging?.next?.after;

      // Safety limit per pipeline
      if (pipelineCount >= MAX_RESULTS / activePipelineConfigs.length) {
        console.warn(
          `[Incremental Deals] Hit safety limit for pipeline ${pipelineConfig.pipelineId}`
        );
        break;
      }
    } while (after);
  }

  // Deduplicate deals (in case same deal matches multiple filters)
  const uniqueDeals = deduplicateDeals(allDeals);

  console.log(`[Incremental Deals] Fetched ${uniqueDeals.length} deals from HubSpot`);

  if (uniqueDeals.length === 0) {
    return { newDealCrmIds: [], dealCount: 0 };
  }

  // Get existing deals to identify new vs updated
  const crmIds = uniqueDeals.map((d) => d.id);
  const { data: existingDeals } = await supabase
    .from('deals')
    .select('crm_id')
    .eq('workspace_id', workspaceId)
    .in('crm_id', crmIds);

  const existingCrmIds = new Set((existingDeals || []).map((d) => d.crm_id));
  const newDealCrmIds = crmIds.filter((id) => !existingCrmIds.has(id));

  console.log(
    `[Incremental Deals] ${newDealCrmIds.length} new deals, ${crmIds.length - newDealCrmIds.length} updated`
  );

  // Separate new deals from existing deals for different handling
  const newDealsData = uniqueDeals.filter((deal) => !existingCrmIds.has(deal.id));
  const existingDealsData = uniqueDeals.filter((deal) => existingCrmIds.has(deal.id));

  // For NEW deals: Full upsert with all fields including is_active_sync = true
  if (newDealsData.length > 0) {
    const newDealsToUpsert = newDealsData.map((deal) =>
      transformHubSpotDeal(deal, workspaceId, true, portalId, dealMappings, importedDealFields)
    );

    const newDealBatches = chunk(newDealsToUpsert, BATCH_SIZE);
    for (const batch of newDealBatches) {
      const { error } = await supabase.from('deals').upsert(batch, {
        onConflict: 'workspace_id,crm_id',
      });

      if (error) {
        console.error(`[Incremental Deals] Error inserting new deals:`, error);
      }
    }
    console.log(`[Incremental Deals] Inserted ${newDealsData.length} new deals`);
  }

  // For EXISTING deals: Selective update - only update CRM fields, preserve ai_summary, associated_contact_ids, etc.
  if (existingDealsData.length > 0) {
    // Resolve configurable fields once for all batches
    const valueField = resolveField(dealMappings, 'deal_value') || 'amount';
    const ownerField = resolveField(dealMappings, 'deal_owner') || 'hubspot_owner_id';
    const closeDateField = resolveField(dealMappings, 'close_date') || 'closedate';

    const existingDealBatches = chunk(existingDealsData, BATCH_SIZE);
    for (const batch of existingDealBatches) {
      const updatedAt = new Date().toISOString();
      const dealsToUpsert = batch.map((deal) => {
        const props = toHubSpotProperties(deal?.properties);

        return {
          workspace_id: workspaceId,
          crm_id: deal.id,
          deal_name: props.dealname || null,
          amount: props[valueField] ? parseFloat(props[valueField]) || null : null,
          pipeline: props.pipeline || null,
          stage: props.dealstage || null,
          owner_id: props[ownerField] || null,
          close_date: props[closeDateField] || null,
          last_modified_at: props.hs_lastmodifieddate || null,
          // is_active_sync stays true since they still match the filters
          is_active_sync: true,
          // Populate crm_record_url if missing and portalId is available
          ...(portalId ? { crm_record_url: buildHubSpotRecordUrl(portalId, 'deal', deal.id) } : {}),
          // Import custom properties for existing deals too
          ...(importedDealFields.length > 0
            ? {
                custom_properties: Object.fromEntries(
                  importedDealFields.map((f) => [f, props[f] ?? null])
                ),
              }
            : {}),
          // Do NOT update: ai_summary, associated_contact_ids, priority_tags, last_activity_at, next_task_at
          updated_at: updatedAt,
        };
      });

      const { error } = await supabase.from('deals').upsert(dealsToUpsert as any, {
        onConflict: 'workspace_id,crm_id',
        ignoreDuplicates: false,
      });

      if (error) {
        console.error(
          `[Incremental Deals] Error updating existing deals batch (size=${batch.length}):`,
          error
        );
      }
    }

    console.log(`[Incremental Deals] Updated ${existingDealsData.length} existing deals`);
  }

  return {
    newDealCrmIds,
    dealCount: uniqueDeals.length,
  };
}

// HubSpot Search API allows a maximum of 6 filters per filter group
const HUBSPOT_MAX_FILTERS_PER_GROUP = 6;

/**
 * Build HubSpot search filters for incremental deal fetch
 */
function buildSearchFilters(
  lastSyncAt: string,
  pipeline: string,
  activeStages: string[],
  customFilters?: ActiveFilters['custom_filters']
): any[] {
  const filters: any[] = [];
  const warnedInvalidFilters = new Set<string>();

  // Filter by last modified date
  filters.push({
    propertyName: 'hs_lastmodifieddate',
    operator: 'GTE',
    value: new Date(lastSyncAt).getTime().toString(),
  });

  // Filter by pipeline
  filters.push({
    propertyName: 'pipeline',
    operator: 'EQ',
    value: pipeline,
  });

  // Filter by active stages (or exclude closed if no explicit stages)
  if (activeStages.length > 0) {
    filters.push({
      propertyName: 'dealstage',
      operator: 'IN',
      values: activeStages,
    });
  } else {
    filters.push({
      propertyName: 'hs_is_closed',
      operator: 'EQ',
      value: 'false',
    });
  }

  // Add custom filters (if configured)
  // Cap to stay within HubSpot's 6-filter-per-group limit
  if (customFilters && customFilters.length > 0) {
    const customEntries = toHubSpotCustomFilterEntries(
      customFilters,
      warnedInvalidFilters,
      'fetch-incremental-deals'
    );
    const budget = HUBSPOT_MAX_FILTERS_PER_GROUP - filters.length;

    if (budget <= 0) {
      console.warn(
        `[fetch-incremental-deals] No filter budget remaining for custom filters ` +
          `(${filters.length} base filters already at limit of ${HUBSPOT_MAX_FILTERS_PER_GROUP})`
      );
    } else {
      if (customEntries.length > budget) {
        console.warn(
          `[fetch-incremental-deals] Custom filters truncated: ${customEntries.length} resolved filters, ` +
            `only ${budget} slots available (HubSpot max: ${HUBSPOT_MAX_FILTERS_PER_GROUP}, base used: ${filters.length})`
        );
      }

      filters.push(...customEntries.slice(0, budget));
    }
  }

  return [{ filters }];
}

/**
 * Deduplicate deals by CRM ID
 */
function deduplicateDeals(deals: any[]): any[] {
  const seen = new Map<string, any>();
  for (const deal of deals) {
    if (!seen.has(deal.id)) {
      seen.set(deal.id, deal);
    }
  }
  return Array.from(seen.values());
}
