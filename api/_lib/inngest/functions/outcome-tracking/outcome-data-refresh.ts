/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Outcome Data Refresh
 *
 * Runs BEFORE the outcome tracker to refresh stale data from HubSpot.
 * Triggered by: CRM dispatch (crm/outcome-data-refresh -> hubspot/outcome-data-refresh-requested)
 * Emits: outcome/track-requested (to trigger outcome tracker with fresh data)
 *
 * Why this exists:
 * The outcome tracker evaluates 6 months of findings, but the nightly sync
 * only refreshes data for current-month active records. Past-month and
 * resurrection records have stale stage/status/activity data.
 *
 * This function:
 * 1. Collects all entities with unresolved findings (active monitoring + resurrection)
 * 2. Batch-reads fresh properties (stage, status, lifecyclestage, amount) from HubSpot
 * 3. Fetches incremental human activities since last known activity
 * 4. Updates the database so the outcome tracker reads fresh data
 * 5. Emits outcome/track-requested to trigger the outcome tracker
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { chunk, fetchAllRows } from '../initial-sync/utils.js';

// =============================================================================
// TYPES
// =============================================================================

interface UnresolvedEntity {
  entityId: string; // Internal DB ID (lead.id or deal.id)
  crmId: string; // HubSpot CRM ID
  entityType: 'lead' | 'deal';
  earliestFindingAt: string;
}

interface _RefreshResult {
  dealsRefreshed: number;
  leadsRefreshed: number;
  activitiesFound: number;
  humanActivitiesUpdated: number;
}

// HubSpot engagement types that map to human activities
export type EngagementType = 'emails' | 'calls' | 'meetings' | 'notes' | 'tasks' | 'communications';

// Map activity_schema_key (from activity_types table) to HubSpot engagement type
/** @internal Exported for unit testing */
export const SCHEMA_KEY_TO_ENGAGEMENT_TYPE: Record<string, EngagementType> = {
  EMAIL: 'emails',
  CALL: 'calls',
  MEETING: 'meetings',
  NOTE: 'notes',
  TASK: 'tasks',
  SMS: 'communications',
  WHATS_APP: 'communications',
  LINKEDIN_MESSAGE: 'communications',
};

// =============================================================================
// CONSTANTS
// =============================================================================

/** @internal Exported for unit testing */
export const BATCH_SIZE = 100;
/** @internal Exported for unit testing */
export const SEARCH_PAGE_SIZE = 100; // HubSpot Search API max per page
/** @internal Exported for unit testing */
export const SEARCH_MAX_PAGES = 5; // Safety cap: 5 pages × 100 = 500 results max per engagement type
/** @internal Exported for unit testing */
export const SEARCH_DELAY_MS = 250; // 5 req/s account-level rate limit for Search API

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export const outcomeDataRefresh = inngest.createFunction(
  {
    id: 'outcome-data-refresh',
    concurrency: {
      limit: 3,
      key: 'event.data.workspaceId',
    },
    retries: 2,
  },
  { event: 'hubspot/outcome-data-refresh-requested' },
  async ({ event, step }) => {
    const { workspaceId } = event.data;

    console.log(`[Outcome Data Refresh] Starting for workspace ${workspaceId}`);

    // =========================================================================
    // Step 1: Collect unresolved entity IDs
    // =========================================================================
    const unresolvedEntities = await step.run('collect-unresolved-entities', async () => {
      return await collectUnresolvedEntities(workspaceId);
    });

    // Cast from Inngest Jsonify type back to our concrete types
    // (Inngest serializes step outputs to JSON, making properties optional in the type)
    const dealEntities = unresolvedEntities.dealEntities as unknown as UnresolvedEntity[];
    const leadEntities = unresolvedEntities.leadEntities as unknown as UnresolvedEntity[];

    // Early exit if nothing to refresh
    if (dealEntities.length === 0 && leadEntities.length === 0) {
      console.log(`[Outcome Data Refresh] No unresolved entities found, skipping refresh`);

      // Still emit outcome/track-requested so outcome tracker runs
      await step.run('emit-outcome-track', async () => {
        await inngest.send({
          name: 'outcome/track-requested',
          data: { workspaceId },
        });
      });

      return {
        workspaceId,
        dealsRefreshed: 0,
        leadsRefreshed: 0,
        activitiesFound: 0,
        humanActivitiesUpdated: 0,
      };
    }

    console.log(
      `[Outcome Data Refresh] Found ${dealEntities.length} unresolved deals, ${leadEntities.length} unresolved leads`
    );

    // =========================================================================
    // Step 2: Refresh deal properties from HubSpot
    // =========================================================================
    const dealRefreshResult = await step.run('refresh-deal-properties', async () => {
      if (dealEntities.length === 0) return { refreshed: 0 };
      return await refreshDealProperties(workspaceId, dealEntities);
    });

    // =========================================================================
    // Step 3: Refresh lead properties from HubSpot
    // =========================================================================
    const leadRefreshResult = await step.run('refresh-lead-properties', async () => {
      if (leadEntities.length === 0) return { refreshed: 0 };
      return await refreshLeadProperties(workspaceId, leadEntities);
    });

    // =========================================================================
    // Step 4: Fetch incremental human activities
    // =========================================================================
    const activityRefreshResult = await step.run('refresh-human-activities', async () => {
      return await refreshHumanActivities(workspaceId, dealEntities, leadEntities);
    });

    // =========================================================================
    // Step 5: Emit outcome/track-requested to trigger outcome tracker
    // =========================================================================
    await step.run('emit-outcome-track', async () => {
      await inngest.send({
        name: 'outcome/track-requested',
        data: { workspaceId },
      });
      console.log(
        `[Outcome Data Refresh] Emitted outcome/track-requested for workspace ${workspaceId}`
      );
    });

    const result = {
      workspaceId,
      dealsRefreshed: dealRefreshResult.refreshed,
      leadsRefreshed: leadRefreshResult.refreshed,
      activitiesFound: activityRefreshResult.activitiesFound,
      humanActivitiesUpdated: activityRefreshResult.humanActivitiesUpdated,
    };

    console.log(`[Outcome Data Refresh] Completed:`, result);
    return result;
  }
);

// =============================================================================
// STEP 1: COLLECT UNRESOLVED ENTITIES
// =============================================================================

async function collectUnresolvedEntities(workspaceId: string): Promise<{
  dealEntities: UnresolvedEntity[];
  leadEntities: UnresolvedEntity[];
}> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const sixMonthsAgoStr = sixMonthsAgo.toISOString().split('T')[0]; // YYYY-MM-DD

  // Query findings for unresolved entities created in the past 6 months.
  // The outcome tracker only evaluates the past 6 months, so we don't need
  // to refresh data for older findings.
  // Uses fetchAllRows to paginate past PostgREST max_rows (1,000).
  // A workspace can have 4,000+ active findings across 6 months.
  const findings = await fetchAllRows<any>(
    (from, to) =>
      supabase
        .from('findings')
        .select('deal_id, lead_id, entity_type, created_at')
        .eq('workspace_id', workspaceId)
        .eq('status', 'active')
        .gte('created_at', sixMonthsAgoStr)
        .range(from, to) as any
  );

  if (findings.length === 0) {
    return { dealEntities: [], leadEntities: [] };
  }

  // Group by entity and find earliest finding
  const dealEntityMap = new Map<string, string>(); // entityId → earliestCreatedAt
  const leadEntityMap = new Map<string, string>();

  for (const f of findings) {
    if (f.deal_id) {
      const existing = dealEntityMap.get(f.deal_id);
      if (!existing || new Date(f.created_at) < new Date(existing)) {
        dealEntityMap.set(f.deal_id, f.created_at);
      }
    }
    if (f.lead_id) {
      const existing = leadEntityMap.get(f.lead_id);
      if (!existing || new Date(f.created_at) < new Date(existing)) {
        leadEntityMap.set(f.lead_id, f.created_at);
      }
    }
  }

  // Get CRM IDs for deals
  const dealEntities: UnresolvedEntity[] = [];
  if (dealEntityMap.size > 0) {
    const dealIds = Array.from(dealEntityMap.keys());
    const dealBatches = chunk(dealIds, 500); // Supabase IN limit

    for (const batch of dealBatches) {
      const { data: deals } = await supabase.from('deals').select('id, crm_id').in('id', batch);

      for (const deal of deals || []) {
        if (deal.crm_id) {
          dealEntities.push({
            entityId: deal.id,
            crmId: deal.crm_id,
            entityType: 'deal',
            earliestFindingAt: dealEntityMap.get(deal.id)!,
          });
        }
      }
    }
  }

  // Get CRM IDs for leads
  const leadEntities: UnresolvedEntity[] = [];
  if (leadEntityMap.size > 0) {
    const leadIds = Array.from(leadEntityMap.keys());
    const leadBatches = chunk(leadIds, 500);

    for (const batch of leadBatches) {
      const { data: leads } = await supabase.from('leads').select('id, crm_id').in('id', batch);

      for (const lead of leads || []) {
        if (lead.crm_id) {
          leadEntities.push({
            entityId: lead.id,
            crmId: lead.crm_id,
            entityType: 'lead',
            earliestFindingAt: leadEntityMap.get(lead.id)!,
          });
        }
      }
    }
  }

  return { dealEntities, leadEntities };
}

// =============================================================================
// STEP 2: REFRESH DEAL PROPERTIES
// =============================================================================

async function refreshDealProperties(
  workspaceId: string,
  dealEntities: UnresolvedEntity[]
): Promise<{ refreshed: number }> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  const crmIds = dealEntities.map((e) => e.crmId);
  const crmIdToEntityId = new Map(dealEntities.map((e) => [e.crmId, e.entityId]));

  let refreshed = 0;
  const batches = chunk(crmIds, BATCH_SIZE);

  for (const batch of batches) {
    try {
      const { results, errors } = await hubspot.batchReadDealsRaw(batch, [
        'dealstage',
        'amount',
        'pipeline',
        'closedate',
        'hs_lastmodifieddate',
      ]);

      if (errors && errors.length > 0) {
        console.warn(`[Outcome Data Refresh] ${errors.length} errors reading deals from HubSpot`);
      }

      for (const deal of results || []) {
        const entityId = crmIdToEntityId.get(deal.id);
        if (!entityId) continue;

        const props = deal.properties || {};
        const { error } = await supabase
          .from('deals')
          .update({
            stage: props.dealstage || null,
            amount: props.amount ? parseFloat(props.amount) || null : null,
            pipeline: props.pipeline || null,
            close_date: props.closedate || null,
            updated_at: new Date().toISOString(),
          } as any)
          .eq('id', entityId);

        if (error) {
          console.error(`[Outcome Data Refresh] Failed to update deal ${entityId}:`, error);
        } else {
          refreshed++;
        }
      }
    } catch (err) {
      console.error(`[Outcome Data Refresh] Error batch-reading deals:`, err);
    }
  }

  console.log(
    `[Outcome Data Refresh] Refreshed ${refreshed}/${dealEntities.length} deal properties`
  );
  return { refreshed };
}

// =============================================================================
// STEP 3: REFRESH LEAD PROPERTIES
// =============================================================================

async function refreshLeadProperties(
  workspaceId: string,
  leadEntities: UnresolvedEntity[]
): Promise<{ refreshed: number }> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  const crmIds = leadEntities.map((e) => e.crmId);
  const crmIdToEntityId = new Map(leadEntities.map((e) => [e.crmId, e.entityId]));

  let refreshed = 0;
  const batches = chunk(crmIds, BATCH_SIZE);

  for (const batch of batches) {
    try {
      const { results, errors } = await hubspot.batchReadContactsRaw(batch, [
        'hs_lead_status',
        'lifecyclestage',
        'lastmodifieddate',
      ]);

      if (errors && errors.length > 0) {
        console.warn(`[Outcome Data Refresh] ${errors.length} errors reading leads from HubSpot`);
      }

      for (const contact of results || []) {
        const entityId = crmIdToEntityId.get(contact.id);
        if (!entityId) continue;

        const props = contact.properties || {};
        const { error } = await supabase
          .from('leads')
          .update({
            status: props.hs_lead_status || null,
            lifecyclestage: props.lifecyclestage || null,
            updated_at: new Date().toISOString(),
          } as any)
          .eq('id', entityId);

        if (error) {
          console.error(`[Outcome Data Refresh] Failed to update lead ${entityId}:`, error);
        } else {
          refreshed++;
        }
      }
    } catch (err) {
      console.error(`[Outcome Data Refresh] Error batch-reading leads:`, err);
    }
  }

  console.log(
    `[Outcome Data Refresh] Refreshed ${refreshed}/${leadEntities.length} lead properties`
  );
  return { refreshed };
}

// =============================================================================
// STEP 4: REFRESH HUMAN ACTIVITIES
// =============================================================================

/**
 * Fetch incremental human activities from HubSpot for unresolved entities.
 *
 * Strategy:
 * 1. Get the global lookback floor (earliest last_human_activity_at across all entities)
 * 2. Get workspace's human activity types from activity_types table
 * 3. Search HubSpot for engagements created since the floor
 * 4. Batch-read associations to match engagements to our entities
 * 5. Update last_human_activity_at where we find newer activities
 */
async function refreshHumanActivities(
  workspaceId: string,
  dealEntities: UnresolvedEntity[],
  leadEntities: UnresolvedEntity[]
): Promise<{ activitiesFound: number; humanActivitiesUpdated: number }> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  // Build lookup sets of CRM IDs we care about
  const dealCrmIdToEntityId = new Map(dealEntities.map((e) => [e.crmId, e.entityId]));
  const leadCrmIdToEntityId = new Map(leadEntities.map((e) => [e.crmId, e.entityId]));

  if (dealCrmIdToEntityId.size === 0 && leadCrmIdToEntityId.size === 0) {
    return { activitiesFound: 0, humanActivitiesUpdated: 0 };
  }

  // -------------------------------------------------------------------------
  // 4a: Determine global lookback floor
  // -------------------------------------------------------------------------
  // Get the earliest last_human_activity_at from DB for all unresolved entities
  let globalFloor: Date | null = null;

  if (dealEntities.length > 0) {
    const dealIds = dealEntities.map((e) => e.entityId);
    const dealBatches = chunk(dealIds, 500);
    for (const batch of dealBatches) {
      const { data: deals } = await supabase
        .from('deals')
        .select('id, last_human_activity_at')
        .in('id', batch);

      for (const deal of deals || []) {
        const ts = deal.last_human_activity_at ? new Date(deal.last_human_activity_at) : null;
        if (ts && (!globalFloor || ts < globalFloor)) {
          globalFloor = ts;
        }
      }
    }
  }

  if (leadEntities.length > 0) {
    const leadIds = leadEntities.map((e) => e.entityId);
    const leadBatches = chunk(leadIds, 500);
    for (const batch of leadBatches) {
      const { data: leads } = await supabase
        .from('leads')
        .select('id, last_human_activity_at')
        .in('id', batch);

      for (const lead of leads || []) {
        const ts = lead.last_human_activity_at ? new Date(lead.last_human_activity_at) : null;
        if (ts && (!globalFloor || ts < globalFloor)) {
          globalFloor = ts;
        }
      }
    }
  }

  // If no entities have last_human_activity_at, use the earliest finding date as fallback
  if (!globalFloor) {
    const allEntities = [...dealEntities, ...leadEntities];
    const earliestFinding = allEntities.reduce(
      (min, e) => {
        const d = new Date(e.earliestFindingAt);
        return !min || d < min ? d : min;
      },
      null as Date | null
    );

    globalFloor = earliestFinding || new Date(Date.now() - 90 * 24 * 60 * 60 * 1000); // 90 days ago fallback
  }

  const floorEpochMs = globalFloor.getTime().toString();
  console.log(`[Outcome Data Refresh] Activity lookback floor: ${globalFloor.toISOString()}`);

  // -------------------------------------------------------------------------
  // 4b: Get workspace's human activity types
  // -------------------------------------------------------------------------
  const { data: activityTypes } = await supabase
    .from('activity_types')
    .select('activity_schema_key, is_human')
    .eq('workspace_id', workspaceId)
    .eq('is_human', true);

  if (!activityTypes || activityTypes.length === 0) {
    console.log(
      `[Outcome Data Refresh] No human activity types configured, skipping activity refresh`
    );
    return { activitiesFound: 0, humanActivitiesUpdated: 0 };
  }

  // Map to unique HubSpot engagement types
  const engagementTypesToSearch = new Set<EngagementType>();
  for (const at of activityTypes) {
    const engType = SCHEMA_KEY_TO_ENGAGEMENT_TYPE[at.activity_schema_key];
    if (engType) {
      engagementTypesToSearch.add(engType);
    }
  }

  console.log(
    `[Outcome Data Refresh] Searching ${engagementTypesToSearch.size} engagement types: ${Array.from(engagementTypesToSearch).join(', ')}`
  );

  // -------------------------------------------------------------------------
  // 4c: Search for new engagements and match to entities
  // -------------------------------------------------------------------------
  // Track the latest activity timestamp per entity
  const latestActivityPerDeal = new Map<string, Date>(); // entityId → latest timestamp
  const latestActivityPerLead = new Map<string, Date>();
  let totalActivitiesFound = 0;

  for (const engType of engagementTypesToSearch) {
    // Respect Search API rate limit (5 req/s account-level)
    await sleep(SEARCH_DELAY_MS);

    // Search for engagements created since the global lookback floor
    // Paginate through all results (HubSpot caps at 100 per page)
    const searchFilters = [
      {
        filters: [
          {
            propertyName: 'hs_createdate',
            operator: 'GTE',
            value: floorEpochMs,
          },
        ],
      },
    ];

    // Collect all engagements across pages
    const allEngagements: any[] = [];
    let after: string | undefined = undefined;
    let page = 0;

    do {
      if (page > 0) await sleep(SEARCH_DELAY_MS); // Rate limit between pages

      const searchResult = await hubspot.searchEngagements(
        engType,
        searchFilters,
        ['hs_createdate', 'hs_timestamp'],
        SEARCH_PAGE_SIZE,
        after
      );

      const pageResults = searchResult.results || [];
      allEngagements.push(...pageResults);
      page++;

      // Check for next page
      after = searchResult.paging?.next?.after;
    } while (after && page < SEARCH_MAX_PAGES);

    if (allEngagements.length === 0) continue;

    console.log(
      `[Outcome Data Refresh] Found ${allEngagements.length} ${engType} engagements since ${globalFloor.toISOString()} (${page} page${page > 1 ? 's' : ''})`
    );
    totalActivitiesFound += allEngagements.length;

    // Build timestamp map for all engagements
    const engagementIds = allEngagements.map((e: any) => e.id);
    const engagementTimestamps = new Map<string, Date>();

    for (const eng of allEngagements) {
      const ts = eng.properties?.hs_timestamp || eng.properties?.hs_createdate;
      if (ts) {
        const date = /^\d+$/.test(ts) ? new Date(parseInt(ts, 10)) : new Date(ts);
        engagementTimestamps.set(eng.id, date);
      }
    }

    // Batch associations to deals
    if (dealCrmIdToEntityId.size > 0) {
      const engIdBatches = chunk(engagementIds, BATCH_SIZE);
      for (const batch of engIdBatches) {
        const assocResult = await hubspot.batchGetEngagementDealAssociations(engType, batch);

        for (const assoc of assocResult.results || []) {
          const engTimestamp = engagementTimestamps.get(assoc.from.id);
          if (!engTimestamp) continue;

          for (const to of assoc.to || []) {
            const entityId = dealCrmIdToEntityId.get(to.toObjectId);
            if (!entityId) continue;

            const existing = latestActivityPerDeal.get(entityId);
            if (!existing || engTimestamp > existing) {
              latestActivityPerDeal.set(entityId, engTimestamp);
            }
          }
        }
      }
    }

    // Batch associations to contacts (leads)
    if (leadCrmIdToEntityId.size > 0) {
      const engIdBatches = chunk(engagementIds, BATCH_SIZE);
      for (const batch of engIdBatches) {
        const assocResult = await hubspot.batchGetEngagementContactAssociations(engType, batch);

        for (const assoc of assocResult.results || []) {
          const engTimestamp = engagementTimestamps.get(assoc.from.id);
          if (!engTimestamp) continue;

          for (const to of assoc.to || []) {
            const entityId = leadCrmIdToEntityId.get(to.toObjectId);
            if (!entityId) continue;

            const existing = latestActivityPerLead.get(entityId);
            if (!existing || engTimestamp > existing) {
              latestActivityPerLead.set(entityId, engTimestamp);
            }
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 4d: Update last_human_activity_at where we found newer activities
  // -------------------------------------------------------------------------
  let humanActivitiesUpdated = 0;

  // Update deals
  for (const [entityId, latestTimestamp] of latestActivityPerDeal) {
    // Only update if newer than what's in DB
    const { data: currentDeal } = await supabase
      .from('deals')
      .select('last_human_activity_at')
      .eq('id', entityId)
      .single();

    const currentTs = currentDeal?.last_human_activity_at
      ? new Date(currentDeal.last_human_activity_at)
      : null;

    if (!currentTs || latestTimestamp > currentTs) {
      const { error } = await supabase
        .from('deals')
        .update({
          last_human_activity_at: latestTimestamp.toISOString(),
          updated_at: new Date().toISOString(),
        } as any)
        .eq('id', entityId);

      if (!error) humanActivitiesUpdated++;
    }
  }

  // Update leads
  for (const [entityId, latestTimestamp] of latestActivityPerLead) {
    const { data: currentLead } = await supabase
      .from('leads')
      .select('last_human_activity_at')
      .eq('id', entityId)
      .single();

    const currentTs = currentLead?.last_human_activity_at
      ? new Date(currentLead.last_human_activity_at)
      : null;

    if (!currentTs || latestTimestamp > currentTs) {
      const { error } = await supabase
        .from('leads')
        .update({
          last_human_activity_at: latestTimestamp.toISOString(),
          updated_at: new Date().toISOString(),
        } as any)
        .eq('id', entityId);

      if (!error) humanActivitiesUpdated++;
    }
  }

  console.log(
    `[Outcome Data Refresh] Updated ${humanActivitiesUpdated} entities with newer human activity timestamps`
  );
  return { activitiesFound: totalActivitiesFound, humanActivitiesUpdated };
}

// =============================================================================
// HELPERS
// =============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
