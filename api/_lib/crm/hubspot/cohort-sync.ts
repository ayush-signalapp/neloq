/* eslint-disable @typescript-eslint/no-explicit-any, no-console */
/**
 * Cohort Sync from HubSpot
 *
 * Synchronizes resurrection cohort data from HubSpot.
 * This module handles:
 * 1. Building HubSpot search filters from cohort criteria
 * 2. Fetching deals/leads from HubSpot matching cohort criteria
 * 3. Upserting to database with resurrection segment tags
 * 4. Checking data staleness for cache invalidation
 *
 * Used by the resurrection orchestrator before running agent analysis.
 */

import { createWorkspaceScopedClient } from '../../supabase/client.js';
import {
  transformHubSpotDeal,
  transformContactToLead,
  chunk,
  fetchAllRows,
} from '../../inngest/functions/initial-sync/utils.js';
import {
  SYSTEM_DEAL_PROPERTIES,
  SYSTEM_CONTACT_PROPERTIES,
} from '../../inngest/functions/initial-sync/types.js';
import {
  getWorkspaceFieldMappings,
  buildPropertyList,
} from '../../shared/workspace-field-mappings.js';
import type { CohortCriteria, CohortSyncResult } from '../../agents/resurrection/types.js';
import { getHubSpotCompatClient } from './compat-client.js';

// =============================================================================
// CONSTANTS
// =============================================================================

/**
 * Staleness threshold in hours.
 * Data older than this will trigger a fresh sync from HubSpot.
 */
export const STALENESS_THRESHOLD_HOURS = 24;

/**
 * Maximum pages to fetch per sync to prevent runaway queries.
 */
const MAX_PAGES_PER_SYNC = 100;

/**
 * Batch size for HubSpot API calls.
 */
const HUBSPOT_BATCH_SIZE = 100;

/**
 * Check if a local entity is fresh compared to its HubSpot version.
 * Returns true if local copy is up-to-date (no sync needed).
 * @internal Exported for testing
 */
export function isEntityFreshLocally(
  hubspotModifiedAt: string | null | undefined,
  localModifiedAt: string | null | undefined
): boolean {
  if (!hubspotModifiedAt || !localModifiedAt) return false;
  return new Date(hubspotModifiedAt) <= new Date(localModifiedAt);
}

type ExistingDealRow = {
  crm_id: string;
  is_active_sync: boolean | null;
  crm_record_url: string | null;
  last_modified_at: string | null;
};

type ExistingLeadRow = {
  crm_id: string;
  is_active_lead: boolean | null;
  is_deal_associated: boolean | null;
  crm_record_url: string | null;
  last_modified_at: string | null;
};

async function getHubSpotPortalId(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  workspaceId: string
): Promise<string | null> {
  const { data, error } = await supabase
    .from('integrations')
    .select('remote_id')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'hubspot')
    .maybeSingle();

  if (error) {
    console.warn(`[cohort-sync] Failed to fetch HubSpot portal ID: ${error.message}`);
    return null;
  }

  return data?.remote_id || null;
}

function preserveCrmRecordUrl<T extends { crm_record_url?: string | null }>(
  payload: T,
  existingRecord: { crm_record_url: string | null } | undefined,
  portalId: string | null
): T {
  // Never clear an existing URL when we cannot build a fresh one.
  if (!portalId && existingRecord && existingRecord.crm_record_url !== null) {
    payload.crm_record_url = existingRecord.crm_record_url;
  }
  return payload;
}

// =============================================================================
// COHORT FILTER BUILDERS
// =============================================================================

/**
 * Parse period string to date range.
 * Supports formats like: "Q4 2025", "Q1 2025", "2025-01-01 to 2025-03-31"
 */
export function parsePeriodToDateRange(period: string): { start: Date; end: Date } | null {
  // Match quarter format: "Q1 2025", "Q4 2024", etc.
  const quarterMatch = period.match(/Q([1-4])\s*(\d{4})/i);
  if (quarterMatch) {
    const quarter = parseInt(quarterMatch[1], 10);
    const year = parseInt(quarterMatch[2], 10);

    const quarterStartMonths = [0, 3, 6, 9]; // Jan, Apr, Jul, Oct
    const startMonth = quarterStartMonths[quarter - 1];

    const start = new Date(year, startMonth, 1);
    const end = new Date(year, startMonth + 3, 0); // Last day of quarter
    end.setHours(23, 59, 59, 999);

    return { start, end };
  }

  // Match date range format: "2025-01-01 to 2025-03-31"
  const rangeMatch = period.match(/(\d{4}-\d{2}-\d{2})\s*to\s*(\d{4}-\d{2}-\d{2})/i);
  if (rangeMatch) {
    const start = new Date(rangeMatch[1]);
    const end = new Date(rangeMatch[2]);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }

  // Match year format: "2025"
  const yearMatch = period.match(/^(\d{4})$/);
  if (yearMatch) {
    const year = parseInt(yearMatch[1], 10);
    const start = new Date(year, 0, 1);
    const end = new Date(year, 11, 31, 23, 59, 59, 999);
    return { start, end };
  }

  // Match "Last N days" format
  const lastDaysMatch = period.match(/Last\s*(\d+)\s*days?/i);
  if (lastDaysMatch) {
    const days = parseInt(lastDaysMatch[1], 10);
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - days);
    start.setHours(0, 0, 0, 0);
    return { start, end };
  }

  return null;
}

/**
 * Build HubSpot search filters for resurrection deal cohort.
 *
 * @param criteria - Cohort criteria from UI
 * @returns HubSpot filter groups for search API
 */
export function buildResurrectionDealFilters(criteria: CohortCriteria): any[] {
  const filters: any[] = [];
  const segmentValue = criteria.segmentId || criteria.segment;
  const yAxis = criteria.yAxis || 'stages';
  const xAxis = criteria.xAxis || 'created_date';

  // Segment filter (stages only). For value tiers, we don't filter by stage here.
  if (yAxis === 'stages' && segmentValue && segmentValue !== '__other__') {
    filters.push({
      propertyName: 'dealstage',
      operator: 'EQ',
      value: segmentValue,
    });
  }

  // Filter by period bounds (from cohort snapshot selection)
  if (criteria.periodStart && criteria.periodEnd) {
    const dateField = xAxis === 'created_date' ? 'createdate' : 'notes_last_updated';
    filters.push({
      propertyName: dateField,
      operator: 'GTE',
      value: new Date(criteria.periodStart).getTime().toString(),
    });
    filters.push({
      propertyName: dateField,
      operator: 'LTE',
      value: new Date(criteria.periodEnd).getTime().toString(),
    });
  } else if (criteria.period) {
    // Fallback to parsing period label
    const dateRange = parsePeriodToDateRange(criteria.period);
    if (dateRange) {
      const dateField = xAxis === 'created_date' ? 'createdate' : 'notes_last_updated';
      filters.push({
        propertyName: dateField,
        operator: 'GTE',
        value: dateRange.start.getTime().toString(),
      });
      filters.push({
        propertyName: dateField,
        operator: 'LTE',
        value: dateRange.end.getTime().toString(),
      });
    }
  }

  // Filter by pipeline if specified
  const pipelineValue = criteria.pipelineId || criteria.pipeline;
  if (pipelineValue && pipelineValue !== 'all' && pipelineValue !== 'All Pipelines') {
    filters.push({
      propertyName: 'pipeline',
      operator: 'EQ',
      value: pipelineValue,
    });
  }

  return [{ filters }];
}

/**
 * Build HubSpot search filters for resurrection lead cohort.
 *
 * @param criteria - Cohort criteria from UI
 * @returns HubSpot filter groups for search API
 */
export function buildResurrectionLeadFilters(criteria: CohortCriteria): any[] {
  const filters: any[] = [];
  const segmentValue = criteria.segmentId || criteria.segment;
  const yAxis = criteria.yAxis || 'stages';
  const xAxis = criteria.xAxis || 'created_date';

  // Segment filter for stages or employee_count
  if (yAxis === 'stages' && segmentValue && segmentValue !== '__other__') {
    filters.push({
      propertyName: 'hs_lead_status',
      operator: 'EQ',
      value: segmentValue,
    });
  } else if (yAxis === 'employee_count' && segmentValue && segmentValue !== '__other__') {
    filters.push({
      propertyName: 'numemployees',
      operator: 'EQ',
      value: segmentValue,
    });
  }

  // Filter by period bounds (from cohort snapshot selection)
  if (criteria.periodStart && criteria.periodEnd) {
    const dateField = xAxis === 'created_date' ? 'createdate' : 'notes_last_updated';
    filters.push({
      propertyName: dateField,
      operator: 'GTE',
      value: new Date(criteria.periodStart).getTime().toString(),
    });
    filters.push({
      propertyName: dateField,
      operator: 'LTE',
      value: new Date(criteria.periodEnd).getTime().toString(),
    });
  } else if (criteria.period) {
    const dateRange = parsePeriodToDateRange(criteria.period);
    if (dateRange) {
      const dateField = xAxis === 'created_date' ? 'createdate' : 'notes_last_updated';
      filters.push({
        propertyName: dateField,
        operator: 'GTE',
        value: dateRange.start.getTime().toString(),
      });
      filters.push({
        propertyName: dateField,
        operator: 'LTE',
        value: dateRange.end.getTime().toString(),
      });
    }
  }

  return [{ filters }];
}

// =============================================================================
// STALENESS CHECK
// =============================================================================

/**
 * @deprecated No longer used by the resurrection orchestrator. Entity-level freshness
 * is now handled inline via `isEntityFreshLocally()` within the sync functions.
 *
 * Check if cohort data is stale and needs refresh from HubSpot.
 *
 * For resurrection cohorts, we use the most recent activity timestamp as a proxy
 * for sync freshness. Since resurrection targets closed/lost entities which don't
 * change frequently, checking activity recency is a reasonable approximation.
 *
 * @param workspaceId - Workspace ID
 * @param entityType - 'deal' or 'lead'
 * @param entityIds - Array of entity IDs to check (if empty, checks workspace-wide)
 * @returns True if data is stale (>48 hours since last activity sync)
 */
export async function isCohortDataStale(
  workspaceId: string,
  entityType: 'deal' | 'lead',
  pipelineId?: string | null
): Promise<{ isStale: boolean; oldestSyncedAt: string | null; staleSinceHours: number | null }> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const pipelineValue = entityType === 'deal' ? pipelineId || 'all' : null;

  let query = supabase
    .from('crm_sync_state')
    .select('last_synced_at')
    .eq('workspace_id', workspaceId)
    .eq('entity_type', entityType);

  query =
    pipelineValue === null ? query.is('pipeline_id', null) : query.eq('pipeline_id', pipelineValue);

  const { data, error } = await query.single();

  if (error) {
    console.error(`Error checking staleness: ${error.message}`);
    return { isStale: true, oldestSyncedAt: null, staleSinceHours: null };
  }

  if (!data?.last_synced_at) {
    return { isStale: true, oldestSyncedAt: null, staleSinceHours: null };
  }

  const activityDate = new Date(data.last_synced_at);
  const now = new Date();
  const hoursSinceActivity = (now.getTime() - activityDate.getTime()) / (1000 * 60 * 60);

  // For resurrection, we're more lenient - use double the threshold
  // This is a heuristic: if recent activities exist, the sync is likely up to date
  return {
    isStale: hoursSinceActivity > STALENESS_THRESHOLD_HOURS * 2,
    oldestSyncedAt: data.last_synced_at,
    staleSinceHours: Math.round(hoursSinceActivity * 10) / 10,
  };
}

// =============================================================================
// DEAL COHORT SYNC
// =============================================================================

/**
 * Sync deal cohort from HubSpot.
 *
 * @param workspaceId - Workspace ID
 * @param criteria - Cohort criteria
 * @param segmentTag - Tag to apply to synced deals (e.g., 'resurrection_cohort_xyz')
 * @returns Sync result with entity IDs
 */
export async function syncDealCohortFromHubSpot(
  workspaceId: string,
  criteria: CohortCriteria,
  _segmentTag?: string
): Promise<CohortSyncResult> {
  const hubspot = await getHubSpotCompatClient(workspaceId);
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const portalId = await getHubSpotPortalId(supabase, workspaceId);

  // Load workspace field mappings (with fallback to defaults)
  const dealMappings = await getWorkspaceFieldMappings(workspaceId, 'deal');
  const dealPropertyList = buildPropertyList(dealMappings, SYSTEM_DEAL_PROPERTIES);

  const filters = buildResurrectionDealFilters(criteria);
  const syncedAt = new Date().toISOString();
  const allDealIds: string[] = [];

  let cursor: string | undefined;
  let pageNumber = 0;
  let totalFromCrm = 0;
  let upsertedCount = 0;
  let skippedFreshCount = 0;

  console.log(
    `[cohort-sync] Starting deal sync for workspace ${workspaceId.slice(0, 8)} with criteria:`,
    criteria
  );

  while (pageNumber < MAX_PAGES_PER_SYNC) {
    const response = await hubspot.searchDealsWithProperties(
      filters,
      dealPropertyList,
      HUBSPOT_BATCH_SIZE,
      cursor
    );

    if (!response.results || response.results.length === 0) {
      break;
    }

    totalFromCrm += response.results.length;

    const crmIds = response.results.map((deal: any) => deal.id);
    const { data: existingDeals, error: existingDealsError } = await supabase
      .from('deals')
      .select('crm_id, is_active_sync, crm_record_url, last_modified_at')
      .eq('workspace_id', workspaceId)
      .in('crm_id', crmIds);

    if (existingDealsError) {
      console.error(`[cohort-sync] Error fetching existing deals: ${existingDealsError.message}`);
      throw existingDealsError;
    }

    const existingDealMap = new Map<string, ExistingDealRow>(
      (existingDeals || []).map((deal: ExistingDealRow) => [deal.crm_id, deal])
    );

    // Filter to only missing or stale deals
    const dealsNeedingSync = response.results.filter((deal: any) => {
      const existing = existingDealMap.get(deal.id);
      if (!existing) return true; // Missing locally → sync
      return !isEntityFreshLocally(deal.properties?.hs_lastmodifieddate, existing.last_modified_at);
    });

    skippedFreshCount += response.results.length - dealsNeedingSync.length;

    // Transform and upsert only missing/stale deals.
    // Preserve existing active-sync state and URL when updating existing records.
    if (dealsNeedingSync.length > 0) {
      const dealsToUpsert = dealsNeedingSync.map((deal: any) => {
        const existingDeal = existingDealMap.get(deal.id);
        const transformed = transformHubSpotDeal(
          deal,
          workspaceId,
          false,
          portalId,
          dealMappings
        ) as any;

        if (existingDeal) {
          transformed.is_active_sync = existingDeal.is_active_sync;
        }

        return preserveCrmRecordUrl(transformed, existingDeal, portalId);
      });

      const { error } = await supabase.from('deals').upsert(dealsToUpsert, {
        onConflict: 'workspace_id,crm_id',
        ignoreDuplicates: false,
      });

      if (error) {
        console.error(`[cohort-sync] Error upserting deals: ${error.message}`);
        throw error;
      }

      upsertedCount += dealsNeedingSync.length;
    }

    // Collect ALL deal IDs (internal UUIDs) — including fresh ones
    const { data: syncedDeals } = await supabase
      .from('deals')
      .select('id')
      .eq('workspace_id', workspaceId)
      .in(
        'crm_id',
        response.results.map((d: any) => d.id)
      );

    if (syncedDeals) {
      allDealIds.push(...syncedDeals.map((d) => d.id));
    }

    cursor = response.paging?.next?.after;
    if (!cursor) break;

    pageNumber++;
    console.log(
      `[cohort-sync] Fetched page ${pageNumber}, total deals so far: ${allDealIds.length}`
    );
  }

  console.log(
    `[cohort-sync] Completed deal sync: ${allDealIds.length} deals ` +
      `(${upsertedCount} upserted, ${skippedFreshCount} fresh)`
  );

  const pipelineValue = criteria.pipelineId || criteria.pipeline || 'all';
  await supabase.from('crm_sync_state').upsert(
    {
      workspace_id: workspaceId,
      entity_type: 'deal',
      pipeline_id: pipelineValue,
      last_synced_at: syncedAt,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'workspace_id,entity_type,pipeline_id' }
  );

  return {
    syncedCount: allDealIds.length,
    entityIds: allDealIds,
    syncedAt,
    staleBefore: upsertedCount > 0,
    totalFromCrm,
    upsertedCount,
    skippedFreshCount,
  };
}

// =============================================================================
// LEAD COHORT SYNC
// =============================================================================

/**
 * Sync lead cohort from HubSpot.
 *
 * @param workspaceId - Workspace ID
 * @param criteria - Cohort criteria
 * @param segmentTag - Tag to apply to synced leads (e.g., 'resurrection_cohort_xyz')
 * @returns Sync result with entity IDs
 */
export async function syncLeadCohortFromHubSpot(
  workspaceId: string,
  criteria: CohortCriteria,
  _segmentTag?: string
): Promise<CohortSyncResult> {
  const hubspot = await getHubSpotCompatClient(workspaceId);
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const portalId = await getHubSpotPortalId(supabase, workspaceId);

  // Load workspace field mappings (with fallback to defaults)
  const leadMappings = await getWorkspaceFieldMappings(workspaceId, 'lead');
  const leadPropertyList = buildPropertyList(leadMappings, SYSTEM_CONTACT_PROPERTIES);

  const filters = buildResurrectionLeadFilters(criteria);
  const syncedAt = new Date().toISOString();
  const allLeadIds: string[] = [];

  let cursor: string | undefined;
  let pageNumber = 0;
  let totalFromCrm = 0;
  let upsertedCount = 0;
  let skippedFreshCount = 0;

  console.log(
    `[cohort-sync] Starting lead sync for workspace ${workspaceId.slice(0, 8)} with criteria:`,
    criteria
  );

  while (pageNumber < MAX_PAGES_PER_SYNC) {
    const response = await hubspot.searchContactsWithProperties(
      filters,
      leadPropertyList,
      HUBSPOT_BATCH_SIZE,
      cursor
    );

    if (!response.results || response.results.length === 0) {
      break;
    }

    totalFromCrm += response.results.length;

    const crmIds = response.results.map((contact: any) => contact.id);
    const { data: existingLeads, error: existingLeadsError } = await supabase
      .from('leads')
      .select('crm_id, is_active_lead, is_deal_associated, crm_record_url, last_modified_at')
      .eq('workspace_id', workspaceId)
      .in('crm_id', crmIds);

    if (existingLeadsError) {
      console.error(`[cohort-sync] Error fetching existing leads: ${existingLeadsError.message}`);
      throw existingLeadsError;
    }

    const existingLeadMap = new Map<string, ExistingLeadRow>(
      (existingLeads || []).map((lead: ExistingLeadRow) => [lead.crm_id, lead])
    );

    // Filter to only missing or stale leads
    const leadsNeedingSync = response.results.filter((contact: any) => {
      const existing = existingLeadMap.get(contact.id);
      if (!existing) return true; // Missing locally → sync
      return !isEntityFreshLocally(contact.properties?.lastmodifieddate, existing.last_modified_at);
    });

    skippedFreshCount += response.results.length - leadsNeedingSync.length;

    // Transform and upsert only missing/stale leads.
    // Preserve existing lead/deal-association flags and URL when updating existing records.
    if (leadsNeedingSync.length > 0) {
      const leadsToUpsert = leadsNeedingSync.map((contact: any) => {
        const existingLead = existingLeadMap.get(contact.id);
        const transformed = transformContactToLead(
          contact,
          workspaceId,
          { isActiveLead: false, isDealAssociated: false },
          portalId,
          leadMappings
        ) as any;

        if (existingLead) {
          transformed.is_active_lead = existingLead.is_active_lead;
          transformed.is_deal_associated = existingLead.is_deal_associated;
        }

        return preserveCrmRecordUrl(transformed, existingLead, portalId);
      });

      // Note: New columns (is_active_lead, is_deal_associated) added via migration
      // Use any cast until Supabase types are regenerated
      const { error } = await supabase.from('leads').upsert(leadsToUpsert as any, {
        onConflict: 'workspace_id,crm_id',
        ignoreDuplicates: false,
      });

      if (error) {
        console.error(`[cohort-sync] Error upserting leads: ${error.message}`);
        throw error;
      }

      upsertedCount += leadsNeedingSync.length;
    }

    // Collect ALL lead IDs (internal UUIDs) — including fresh ones
    const { data: syncedLeads } = await supabase
      .from('leads')
      .select('id')
      .eq('workspace_id', workspaceId)
      .in(
        'crm_id',
        response.results.map((c: any) => c.id)
      );

    if (syncedLeads) {
      allLeadIds.push(...syncedLeads.map((l) => l.id));
    }

    cursor = response.paging?.next?.after;
    if (!cursor) break;

    pageNumber++;
    console.log(
      `[cohort-sync] Fetched page ${pageNumber}, total leads so far: ${allLeadIds.length}`
    );
  }

  console.log(
    `[cohort-sync] Completed lead sync: ${allLeadIds.length} leads ` +
      `(${upsertedCount} upserted, ${skippedFreshCount} fresh)`
  );

  await supabase.from('crm_sync_state').upsert(
    {
      workspace_id: workspaceId,
      entity_type: 'lead',
      pipeline_id: null,
      last_synced_at: syncedAt,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'workspace_id,entity_type,pipeline_id' }
  );

  return {
    syncedCount: allLeadIds.length,
    entityIds: allLeadIds,
    syncedAt,
    staleBefore: upsertedCount > 0,
    totalFromCrm,
    upsertedCount,
    skippedFreshCount,
  };
}

// =============================================================================
// NOTE: Activity sync for cohorts is now handled by the dedicated module:
// api/_lib/crm/hubspot/fetch-cohort-activities.ts
//
// The resurrection orchestrator calls fetchCohortActivitiesByType() directly,
// split across 3 steps by engagement type group.
// =============================================================================

// =============================================================================
// DEAL CONTACTS SYNC FOR PHOENIX
// =============================================================================

/**
 * Sync contacts associated with deals in the cohort.
 * Used by Phoenix agent to get relationship context.
 *
 * @param workspaceId - Workspace ID
 * @param dealIds - Internal database IDs of deals
 * @returns Contact IDs synced
 */
export async function syncDealContactsForCohort(
  workspaceId: string,
  dealIds: string[]
): Promise<{ contactIds: string[]; contactCount: number }> {
  if (dealIds.length === 0) {
    return { contactIds: [], contactCount: 0 };
  }

  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);
  const portalId = await getHubSpotPortalId(supabase, workspaceId);

  // Load workspace field mappings (with fallback to defaults)
  const leadMappings = await getWorkspaceFieldMappings(workspaceId, 'lead');
  const leadPropertyList = buildPropertyList(leadMappings, SYSTEM_CONTACT_PROPERTIES);

  // Get CRM IDs for deals (chunked to avoid PostgREST URL overflow at 200+ UUIDs)
  const IN_CHUNK_SIZE = 200;
  let deals: { id: string; crm_id: string }[];
  try {
    deals = [];
    for (const idChunk of chunk(dealIds, IN_CHUNK_SIZE)) {
      const chunkRows = await fetchAllRows<{ id: string; crm_id: string }>((from, to) =>
        supabase
          .from('deals')
          .select('id, crm_id')
          .eq('workspace_id', workspaceId)
          .in('id', idChunk)
          .range(from, to)
      );
      deals.push(...chunkRows);
    }
  } catch (error: any) {
    console.error(`[cohort-sync] Error fetching deals: ${error.message}`);
    return { contactIds: [], contactCount: 0 };
  }

  console.log(`[cohort-sync] Fetching contacts for ${deals.length} deals`);

  // Process in batches
  const allContactCrmIds = new Set<string>();
  const dealContactMap = new Map<string, string[]>();

  for (const batch of chunk(deals, HUBSPOT_BATCH_SIZE)) {
    const batchCrmIds = batch.map((d) => d.crm_id);

    try {
      const associations = await hubspot.batchGetDealContactAssociations(batchCrmIds);

      for (const result of associations.results || []) {
        const dealCrmId = result.from?.id;
        const contactCrmIds = (result.to || []).map((t: any) => t.toObjectId);

        if (dealCrmId && contactCrmIds.length > 0) {
          dealContactMap.set(dealCrmId, contactCrmIds);
          contactCrmIds.forEach((id: string) => allContactCrmIds.add(id));
        }
      }
    } catch (err) {
      console.error(`[cohort-sync] Error fetching deal-contact associations:`, err);
    }
  }

  console.log(
    `[cohort-sync] Found ${allContactCrmIds.size} unique contacts across ${deals.length} deals`
  );

  if (allContactCrmIds.size === 0) {
    return { contactIds: [], contactCount: 0 };
  }

  // Batch read contacts and upsert
  const contactCrmIdArray = Array.from(allContactCrmIds);
  const allContactInternalIds: string[] = [];

  for (const batch of chunk(contactCrmIdArray, HUBSPOT_BATCH_SIZE)) {
    try {
      const contacts = await hubspot.batchReadContactsRaw(batch, leadPropertyList);

      const contactCrmIds = (contacts.results || []).map((contact: any) => contact.id);
      const { data: existingLeads, error: existingLeadsError } = await supabase
        .from('leads')
        .select('crm_id, is_active_lead, is_deal_associated, crm_record_url')
        .eq('workspace_id', workspaceId)
        .in('crm_id', contactCrmIds);

      if (existingLeadsError) {
        console.error(
          `[cohort-sync] Error fetching existing contacts: ${existingLeadsError.message}`
        );
        throw existingLeadsError;
      }

      const existingLeadMap = new Map<string, ExistingLeadRow>(
        (existingLeads || []).map((lead: ExistingLeadRow) => [lead.crm_id, lead])
      );

      // Note: These are deal-associated contacts in resurrection cohorts.
      // Preserve existing flags on updates to avoid cross-workflow state flips.
      const leadsToUpsert = (contacts.results || []).map((contact: any) => {
        const existingLead = existingLeadMap.get(contact.id);
        const transformed = transformContactToLead(
          contact,
          workspaceId,
          { isActiveLead: false, isDealAssociated: false },
          portalId,
          leadMappings
        ) as any;

        if (existingLead) {
          transformed.is_active_lead = existingLead.is_active_lead;
          transformed.is_deal_associated = existingLead.is_deal_associated;
        }

        return preserveCrmRecordUrl(transformed, existingLead, portalId);
      });

      if (leadsToUpsert.length > 0) {
        // Note: New columns (is_active_lead, is_deal_associated) added via migration
        // Use any cast until Supabase types are regenerated
        const { error } = await supabase.from('leads').upsert(leadsToUpsert as any, {
          onConflict: 'workspace_id,crm_id',
          ignoreDuplicates: false,
        });

        if (error) {
          console.error(`[cohort-sync] Error upserting contacts: ${error.message}`);
        }
      }

      // Get internal IDs (paginated for safety)
      const syncedContacts = await fetchAllRows<{ id: string }>((from, to) =>
        supabase
          .from('leads')
          .select('id')
          .eq('workspace_id', workspaceId)
          .in('crm_id', batch)
          .range(from, to)
      );
      allContactInternalIds.push(...syncedContacts.map((c) => c.id));
    } catch (err) {
      console.error(`[cohort-sync] Error batch reading contacts:`, err);
    }
  }

  // Update deals with associated contact CRM IDs (preserve CRM IDs in column)
  for (const deal of deals) {
    const contactCrmIds = dealContactMap.get(deal.crm_id) || [];
    if (contactCrmIds.length > 0) {
      await supabase
        .from('deals')
        .update({ associated_contact_ids: contactCrmIds })
        .eq('id', deal.id);
    }
  }

  console.log(`[cohort-sync] Synced ${allContactInternalIds.length} contacts for deals`);

  return {
    contactIds: allContactInternalIds,
    contactCount: allContactInternalIds.length,
  };
}

// =============================================================================
// COHORT DATA LOADER
// =============================================================================

/**
 * Load cohort entities from database with their activities.
 * Used by orchestrator after sync to prepare for filtering.
 *
 * @param workspaceId - Workspace ID
 * @param entityType - 'deal' or 'lead'
 * @param entityIds - Internal database IDs
 * @returns Entities with activities
 */
export async function loadCohortEntitiesWithActivities(
  workspaceId: string,
  entityType: 'deal' | 'lead',
  entityIds: string[],
  options: { includeContactActivities?: boolean } = {}
): Promise<any[]> {
  if (entityIds.length === 0) {
    return [];
  }

  const supabase = await createWorkspaceScopedClient(workspaceId);
  const table = entityType === 'deal' ? 'deals' : 'leads';
  const activityColumn = entityType === 'deal' ? 'deal_id' : 'lead_id';

  // Load entities (chunked .in() to avoid URL overflow + paginated for >1,000 rows)
  const IN_CHUNK_SIZE = 200;
  let entities: any[];
  try {
    entities = [];
    for (const idChunk of chunk(entityIds, IN_CHUNK_SIZE)) {
      const chunkRows = await fetchAllRows<any>((from, to) =>
        supabase
          .from(table)
          .select('*')
          .eq('workspace_id', workspaceId)
          .in('id', idChunk)
          .range(from, to)
      );
      entities.push(...chunkRows);
    }
  } catch (error: any) {
    console.error(`[cohort-sync] Error loading entities: ${error.message}`);
    return [];
  }

  // Load activities for all entities (chunked + paginated)
  const activities: any[] = [];
  try {
    for (const idChunk of chunk(entityIds, IN_CHUNK_SIZE)) {
      const chunkRows = await fetchAllRows<any>((from, to) =>
        supabase
          .from('activities')
          .select('*')
          .eq('workspace_id', workspaceId)
          .in(activityColumn, idChunk)
          .range(from, to)
      );
      activities.push(...chunkRows);
    }
  } catch (error: any) {
    console.error(`[cohort-sync] Error loading activities: ${error.message}`);
  }

  // Group activities by entity
  const activitiesByEntity = new Map<string, any[]>();
  for (const activity of activities) {
    const entityId = activity[activityColumn];
    if (!activitiesByEntity.has(entityId)) {
      activitiesByEntity.set(entityId, []);
    }
    activitiesByEntity.get(entityId)!.push(activity);
  }

  // Optionally include contact activities for deals (Phoenix)
  if (entityType === 'deal' && options.includeContactActivities) {
    const contactCrmIds = entities.flatMap((deal: any) => {
      const ids = deal.associated_contact_ids;
      if (Array.isArray(ids)) {
        return ids.filter(
          (id): id is string | number => typeof id === 'string' || typeof id === 'number'
        );
      }
      return [];
    });

    if (contactCrmIds.length > 0) {
      // Chunked + paginated contact CRM ID lookup
      const contacts: { id: string; crm_id: string }[] = [];
      try {
        for (const crmIdChunk of chunk(contactCrmIds as string[], IN_CHUNK_SIZE)) {
          const chunkRows = await fetchAllRows<{ id: string; crm_id: string }>((from, to) =>
            supabase
              .from('leads')
              .select('id, crm_id')
              .eq('workspace_id', workspaceId)
              .in('crm_id', crmIdChunk)
              .range(from, to)
          );
          contacts.push(...chunkRows);
        }
      } catch (error: any) {
        console.error(`[cohort-sync] Error loading contacts: ${error.message}`);
      }

      const contactIdMap = new Map<string, string>();
      for (const c of contacts) {
        if (c.crm_id === null || c.crm_id === undefined) continue;
        contactIdMap.set(String(c.crm_id), c.id);
      }

      const contactLeadIds = Array.from(contactIdMap.values());

      // Chunked + paginated contact activity loading
      const contactActivities: any[] = [];
      try {
        for (const leadIdChunk of chunk(contactLeadIds, IN_CHUNK_SIZE)) {
          const chunkRows = await fetchAllRows<any>((from, to) =>
            supabase
              .from('activities')
              .select('*')
              .eq('workspace_id', workspaceId)
              .in('lead_id', leadIdChunk)
              .range(from, to)
          );
          contactActivities.push(...chunkRows);
        }
      } catch (error: any) {
        console.error(`[cohort-sync] Error loading contact activities: ${error.message}`);
      }

      if (contactActivities.length > 0) {
        // Attach contact activities to each deal by associated_contact_ids
        for (const deal of entities) {
          const crmIds: Array<string | number> = Array.isArray((deal as any).associated_contact_ids)
            ? (deal as any).associated_contact_ids
            : [];
          const leadIds = crmIds
            .map((id) => contactIdMap.get(String(id)))
            .filter((id): id is string => Boolean(id));
          const related = contactActivities.filter((a) => leadIds.includes(a.lead_id));
          if (!activitiesByEntity.has(deal.id)) {
            activitiesByEntity.set(deal.id, []);
          }
          activitiesByEntity.get(deal.id)!.push(...related);
        }
      }
    }
  }

  // Attach activities to entities, deduplicating by activity_schema_key.
  // When includeContactActivities is true, the same HubSpot engagement can appear
  // both as a deal activity (via deal_id) and a contact activity (via lead_id).
  // Dedup ensures each unique engagement appears only once per entity.
  // Activities without a schema key (e.g. from non-HubSpot integrations) are kept as-is.
  return entities.map((entity) => {
    const raw = activitiesByEntity.get(entity.id) || [];
    const seenKeys = new Set<string>();
    const deduped = raw.filter((a) => {
      const key = a.activity_schema_key;
      if (!key) return true; // keep null-key activities (can't dedup them)
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });
    return { ...entity, activities: deduped };
  });
}

// =============================================================================
// EXPORTS
// =============================================================================

export {
  // Types re-exported for convenience
  type CohortCriteria,
  type CohortSyncResult,
} from '../../agents/resurrection/types.js';
