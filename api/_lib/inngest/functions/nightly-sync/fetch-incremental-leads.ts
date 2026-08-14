/**
 * Fetch Incremental Leads for Nightly Sync
 *
 * Fetches leads from HubSpot that have been modified since the last sync.
 * Uses `lastmodifieddate >= lastSyncAt` filter.
 *
 * Only fetches leads that match the Active Filters configured in the
 * Iris agent configuration.
 */

/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { transformContactToLead, chunk, buildHubSpotRecordUrl } from '../initial-sync/utils.js';
import { SYSTEM_CONTACT_PROPERTIES } from '../initial-sync/types.js';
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

interface FetchIncrementalLeadsResult {
  newLeadCrmIds: string[];
  leadCount: number;
}

interface ActiveFilters {
  active_statuses?: string[];
  custom_filters?: ScopeCustomFilter[];
}

// =============================================================================
// CONSTANTS
// =============================================================================

const BATCH_SIZE = 100;
const MAX_RESULTS = 10000; // Safety limit

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export async function fetchIncrementalLeads(
  workspaceId: string,
  lastSyncAt: string
): Promise<FetchIncrementalLeadsResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  // Load workspace field mappings (with fallback to defaults)
  const leadMappings = await getWorkspaceFieldMappings(workspaceId, 'lead');
  const importedLeadFields = await getImportedFieldKeys(workspaceId, 'contact');
  const leadPropertyList = buildPropertyList(
    leadMappings,
    SYSTEM_CONTACT_PROPERTIES,
    importedLeadFields
  );

  // Get HubSpot portal ID for building CRM record URLs
  const { data: integration } = await supabase
    .from('integrations')
    .select('remote_id')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'hubspot')
    .single();
  const portalId = integration?.remote_id || null;

  // Get active filters from Iris agent configuration
  const { data: agentConfig } = await supabase
    .from('agent_configurations')
    .select('configuration')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', 'active_lead_monitor')
    .single();

  const scope = (agentConfig?.configuration as { scope?: ActiveFilters })?.scope;
  const activeStatuses = scope?.active_statuses || [];

  // Build HubSpot search filters
  const filters = buildSearchFilters(lastSyncAt, activeStatuses, scope?.custom_filters);

  console.log(`[Incremental Leads] Fetching leads modified since ${lastSyncAt}`);

  // Fetch leads from HubSpot
  const allLeads: any[] = [];
  let after: string | undefined;
  let totalFetched = 0;

  do {
    const response = await hubspot.searchContactsWithProperties(
      filters,
      leadPropertyList,
      BATCH_SIZE,
      after
    );

    const results = response.results || [];
    allLeads.push(...results);
    totalFetched += results.length;

    after = response.paging?.next?.after;

    // Safety limit
    if (totalFetched >= MAX_RESULTS) {
      console.warn(`[Incremental Leads] Hit safety limit of ${MAX_RESULTS} leads`);
      break;
    }
  } while (after);

  console.log(`[Incremental Leads] Fetched ${allLeads.length} leads from HubSpot`);

  if (allLeads.length === 0) {
    return { newLeadCrmIds: [], leadCount: 0 };
  }

  // Get existing leads to identify new vs updated
  const crmIds = allLeads.map((l) => l.id);
  const { data: existingLeads } = await supabase
    .from('leads')
    .select('crm_id')
    .eq('workspace_id', workspaceId)
    .in('crm_id', crmIds);

  const existingCrmIds = new Set((existingLeads || []).map((l) => l.crm_id));
  const newLeadCrmIds = crmIds.filter((id) => !existingCrmIds.has(id));

  console.log(
    `[Incremental Leads] ${newLeadCrmIds.length} new leads, ${crmIds.length - newLeadCrmIds.length} updated`
  );

  // Separate new leads from existing leads for different handling
  const newLeadsData = allLeads.filter((contact) => !existingCrmIds.has(contact.id));
  const existingLeadsData = allLeads.filter((contact) => existingCrmIds.has(contact.id));

  // For NEW leads: Full upsert with all fields including is_active_lead = true
  if (newLeadsData.length > 0) {
    const newLeadsToUpsert = newLeadsData.map((contact) =>
      transformContactToLead(
        contact,
        workspaceId,
        { isActiveLead: true },
        portalId,
        leadMappings,
        importedLeadFields
      )
    );

    const newLeadBatches = chunk(newLeadsToUpsert, BATCH_SIZE);
    for (const batch of newLeadBatches) {
      const { error } = await supabase.from('leads').upsert(batch as any, {
        onConflict: 'workspace_id,crm_id',
      });

      if (error) {
        console.error(`[Incremental Leads] Error inserting new leads:`, error);
      }
    }
    console.log(`[Incremental Leads] Inserted ${newLeadsData.length} new leads`);
  }

  // For EXISTING leads: Selective update - only update CRM fields, preserve ai_summary, is_deal_associated, etc.
  if (existingLeadsData.length > 0) {
    // Resolve configurable fields once for all batches
    const ownerField = resolveField(leadMappings, 'lead_owner') || 'hubspot_owner_id';
    const sourceField = resolveField(leadMappings, 'lead_source') || 'hs_object_source_label';

    const existingLeadBatches = chunk(existingLeadsData, BATCH_SIZE);
    for (const batch of existingLeadBatches) {
      const updatedAt = new Date().toISOString();
      const leadsToUpsert = batch.map((contact) => {
        const props = toHubSpotProperties(contact?.properties);
        const firstName = props.firstname || '';
        const lastName = props.lastname || '';

        return {
          workspace_id: workspaceId,
          crm_id: contact.id,
          first_name: firstName || null,
          last_name: lastName || null,
          full_name: `${firstName} ${lastName}`.trim() || null,
          email: props.email || null,
          phone: props.phone || null,
          company_name: props.company || null,
          employee_count: props.numemployees || null,
          owner_id: props[ownerField] || null,
          status: props.hs_lead_status || null,
          lifecyclestage: props.lifecyclestage || null,
          source: props[sourceField] || null,
          last_modified_at: props.lastmodifieddate || null,
          // is_active_lead stays true since they still match the filters
          is_active_lead: true,
          // Populate crm_record_url if missing and portalId is available
          ...(portalId
            ? { crm_record_url: buildHubSpotRecordUrl(portalId, 'contact', contact.id) }
            : {}),
          // Import custom properties for existing leads too
          ...(importedLeadFields.length > 0
            ? {
                custom_properties: Object.fromEntries(
                  importedLeadFields.map((f) => [f, props[f] ?? null])
                ),
              }
            : {}),
          // Do NOT update: ai_summary, is_deal_associated, priority_tags, last_activity_at, next_task_at
          updated_at: updatedAt,
        };
      });

      const { error } = await supabase.from('leads').upsert(leadsToUpsert as any, {
        onConflict: 'workspace_id,crm_id',
        ignoreDuplicates: false,
      });

      if (error) {
        console.error(
          `[Incremental Leads] Error updating existing leads batch (size=${batch.length}):`,
          error
        );
      }
    }

    console.log(`[Incremental Leads] Updated ${existingLeadsData.length} existing leads`);
  }

  return {
    newLeadCrmIds,
    leadCount: allLeads.length,
  };
}

// HubSpot Search API allows a maximum of 6 filters per filter group
const HUBSPOT_MAX_FILTERS_PER_GROUP = 6;

/**
 * Build HubSpot search filters for incremental lead fetch
 */
function buildSearchFilters(
  lastSyncAt: string,
  activeStatuses: string[],
  customFilters?: ActiveFilters['custom_filters']
): any[] {
  const filters: any[] = [];
  const warnedInvalidFilters = new Set<string>();

  // Filter by last modified date
  filters.push({
    propertyName: 'lastmodifieddate',
    operator: 'GTE',
    value: new Date(lastSyncAt).getTime().toString(),
  });

  // Filter by active statuses (if configured)
  if (activeStatuses.length > 0) {
    filters.push({
      propertyName: 'hs_lead_status',
      operator: 'IN',
      values: activeStatuses,
    });
  }

  // Add custom filters (if configured)
  // Cap to stay within HubSpot's 6-filter-per-group limit
  if (customFilters && customFilters.length > 0) {
    const customEntries = toHubSpotCustomFilterEntries(
      customFilters,
      warnedInvalidFilters,
      'fetch-incremental-leads'
    );
    const budget = HUBSPOT_MAX_FILTERS_PER_GROUP - filters.length;

    if (budget <= 0) {
      console.warn(
        `[fetch-incremental-leads] No filter budget remaining for custom filters ` +
          `(${filters.length} base filters already at limit of ${HUBSPOT_MAX_FILTERS_PER_GROUP})`
      );
    } else {
      if (customEntries.length > budget) {
        console.warn(
          `[fetch-incremental-leads] Custom filters truncated: ${customEntries.length} resolved filters, ` +
            `only ${budget} slots available (HubSpot max: ${HUBSPOT_MAX_FILTERS_PER_GROUP}, base used: ${filters.length})`
        );
      }

      filters.push(...customEntries.slice(0, budget));
    }
  }

  return [{ filters }];
}
