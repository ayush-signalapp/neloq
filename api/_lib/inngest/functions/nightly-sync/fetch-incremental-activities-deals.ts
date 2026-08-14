/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Fetch Incremental Activities for Deals - Nightly Sync
 *
 * Two modes:
 * 1. For NEW deals: Fetch ALL activities via association
 * 2. For EXISTING deals: Use `hs_timestamp >= lastSyncAt` search filter
 *
 * This ensures new deals get their full activity history while
 * existing deals only get new activities.
 */

import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import {
  getHubSpotCompatClient,
  type HubSpotCompatClient,
} from '../../../crm/hubspot/compat-client.js';
import { transformEngagement, chunk, fetchAllRows } from '../initial-sync/utils.js';
import {
  ENGAGEMENT_TYPES,
  ENGAGEMENT_PROPERTIES,
  type EngagementType,
  type ActivityInsert,
} from '../initial-sync/types.js';

// =============================================================================
// TYPES
// =============================================================================

interface FetchIncrementalActivitiesDealsResult {
  activityCount: number;
}

// =============================================================================
// CONSTANTS
// =============================================================================

const BATCH_SIZE = 100;
const RECORDS_BATCH_SIZE = 50;
const MAX_ASSOCIATION_PAGES = 50;

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export async function fetchIncrementalActivitiesDeals(
  workspaceId: string,
  newDealCrmIds: string[],
  lastSyncAt: string
): Promise<FetchIncrementalActivitiesDealsResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  let totalActivities = 0;

  // Get deal CRM ID to internal ID mapping
  const deals = await fetchAllRows<{ id: string; crm_id: string }>((from, to) =>
    supabase
      .from('deals')
      .select('id, crm_id')
      .eq('workspace_id', workspaceId)
      .eq('is_active_sync', true)
      .range(from, to)
  );

  if (deals.length === 0) {
    return { activityCount: 0 };
  }

  const dealMap = new Map(deals.map((d) => [d.crm_id, d.id]));
  const newDealCrmIdSet = new Set(newDealCrmIds);

  // Load activity type info for is_human lookup
  const { data: activityTypes } = await supabase
    .from('activity_types')
    .select('id, activity_schema_key')
    .eq('workspace_id', workspaceId);

  const activityTypeMap = new Map<string, string>(
    (activityTypes || []).map((at: { activity_schema_key: string; id: string }) => [
      at.activity_schema_key,
      at.id,
    ])
  );

  // Separate new deals from existing deals
  const newDeals = deals.filter((d) => newDealCrmIdSet.has(d.crm_id));
  const existingDeals = deals.filter((d) => !newDealCrmIdSet.has(d.crm_id));

  console.log(
    `[Incremental Activities Deals] ${newDeals.length} new deals (fetch all), ${existingDeals.length} existing deals (fetch since ${lastSyncAt})`
  );

  // =========================================================================
  // Part 1: Fetch ALL activities for NEW deals via associations
  // =========================================================================
  if (newDeals.length > 0) {
    for (const engagementType of ENGAGEMENT_TYPES) {
      const count = await fetchActivitiesForNewDeals(
        workspaceId,
        hubspot,
        supabase,
        newDeals.map((d) => d.crm_id),
        dealMap,
        engagementType,
        activityTypeMap
      );
      totalActivities += count;
    }
  }

  // =========================================================================
  // Part 2: Fetch NEW activities for EXISTING deals via search API
  // =========================================================================
  if (existingDeals.length > 0) {
    for (const engagementType of ENGAGEMENT_TYPES) {
      const count = await fetchActivitiesForExistingDeals(
        workspaceId,
        hubspot,
        supabase,
        existingDeals.map((d) => d.crm_id),
        dealMap,
        engagementType,
        lastSyncAt,
        activityTypeMap
      );
      totalActivities += count;
    }
  }

  console.log(`[Incremental Activities Deals] Total activities fetched: ${totalActivities}`);

  return { activityCount: totalActivities };
}

/**
 * Fetch ALL activities for new deals via association API
 */
async function fetchActivitiesForNewDeals(
  workspaceId: string,
  hubspot: HubSpotCompatClient,
  supabase: any,
  crmIds: string[],
  dealMap: Map<string, string>,
  engagementType: EngagementType,
  activityTypeMap: Map<string, string>
): Promise<number> {
  const properties = ENGAGEMENT_PROPERTIES[engagementType];
  let count = 0;

  // Process in batches
  const batches = chunk(crmIds, RECORDS_BATCH_SIZE);

  for (const batch of batches) {
    // Map to store deal -> engagement associations
    const dealEngagementMap = new Map<string, string[]>();

    // Get associations for each deal
    for (const dealCrmId of batch) {
      const ids: string[] = [];
      let after: string | undefined;
      let pageCount = 0;

      do {
        const assocs = await hubspot.getAssociationsWithPagination(
          'deals',
          dealCrmId,
          engagementType,
          100,
          after
        );
        ids.push(...(assocs.results || []).map((a: any) => a.id));

        after = assocs.paging?.next?.after;
        pageCount++;

        if (pageCount >= MAX_ASSOCIATION_PAGES) {
          console.warn(
            `[Incremental Activities Deals] Deal ${dealCrmId} has ${MAX_ASSOCIATION_PAGES * 100}+ ` +
              `${engagementType} associations, truncating`
          );
          break;
        }
      } while (after);

      dealEngagementMap.set(dealCrmId, ids);
    }

    // Collect all unique engagement IDs
    const allEngagementIds: string[] = [];
    for (const ids of dealEngagementMap.values()) {
      allEngagementIds.push(...ids);
    }

    if (allEngagementIds.length === 0) continue;

    // Deduplicate
    const uniqueIds = [...new Set(allEngagementIds)];

    // Batch read engagements
    const engagementBatches = chunk(uniqueIds, BATCH_SIZE);
    for (const engagementBatch of engagementBatches) {
      const result = await hubspot.batchReadEngagements(
        engagementType,
        engagementBatch,
        properties
      );
      const engagements = result.results || [];

      // Create a map of engagement ID to engagement data
      const engagementById = new Map<string, any>(engagements.map((e: any) => [e.id, e]));

      // Transform and insert activities with proper deal associations
      const activities: ActivityInsert[] = [];
      for (const [dealCrmId, engagementIds] of dealEngagementMap) {
        const dealId = dealMap.get(dealCrmId);
        if (!dealId) continue;

        for (const engagementId of engagementIds) {
          const engagement = engagementById.get(engagementId);
          if (!engagement) continue;

          const activity = transformEngagement(
            engagement,
            engagementType,
            workspaceId,
            null,
            dealId
          );

          // Apply activity type FK for is_human lookup
          const activityTypeKey = getActivityTypeKey(engagementType, engagement.properties);
          const activityTypeId = activityTypeMap.get(activityTypeKey);
          if (activityTypeId) {
            activity.activity_type_id = activityTypeId;
          }

          activities.push(activity);
        }
      }

      if (activities.length > 0) {
        const { error: upsertError } = await supabase.from('activities').upsert(activities, {
          onConflict: 'workspace_id,activity_schema_key',
          ignoreDuplicates: true,
        });
        if (upsertError) {
          throw new Error(
            `[Incremental Activities Deals] Failed upserting ${engagementType} activities: ${upsertError.message}`
          );
        }
        count += activities.length;
      }
    }
  }

  return count;
}

/**
 * Fetch NEW activities for existing deals via search API with timestamp filter
 *
 * OPTIMIZED: Uses batch association API instead of per-engagement lookups
 * - Before: 1 API call per engagement to get associations
 * - After: 1 API call per 100 engagements (batch)
 */
async function fetchActivitiesForExistingDeals(
  workspaceId: string,
  hubspot: HubSpotCompatClient,
  supabase: any,
  crmIds: string[],
  dealMap: Map<string, string>,
  engagementType: EngagementType,
  lastSyncAt: string,
  activityTypeMap: Map<string, string>
): Promise<number> {
  const properties = ENGAGEMENT_PROPERTIES[engagementType];
  const lastSyncTimestamp = new Date(lastSyncAt).getTime();
  let count = 0;

  // Use search API to find activities after lastSyncAt
  const filters = [
    {
      filters: [
        {
          propertyName: 'hs_timestamp',
          operator: 'GTE',
          value: lastSyncTimestamp.toString(),
        },
      ],
    },
  ];

  let after: string | undefined;
  const allEngagements: any[] = [];

  do {
    const response = await hubspot.searchEngagements(
      engagementType,
      filters,
      properties,
      BATCH_SIZE,
      after
    );

    const results = response.results || [];
    allEngagements.push(...results);
    after = response.paging?.next?.after;

    // Safety limit
    if (allEngagements.length >= 5000) {
      console.warn(`[Incremental Activities Deals] Hit safety limit for ${engagementType}`);
      break;
    }
  } while (after);

  if (allEngagements.length === 0) {
    return 0;
  }

  console.log(
    `[Incremental Activities Deals] Found ${allEngagements.length} new ${engagementType}`
  );

  // OPTIMIZED: Batch fetch associations for all engagements
  const crmIdSet = new Set(crmIds);
  const engagementBatches = chunk(allEngagements, BATCH_SIZE);

  for (const batch of engagementBatches) {
    const engagementIds = batch.map((e: any) => e.id);
    const engagementById = new Map(batch.map((e: any) => [e.id, e]));

    // Batch get associations for up to 100 engagements at once
    const associationsResult = await hubspot.batchGetEngagementDealAssociations(
      engagementType,
      engagementIds
    );

    // Map engagement ID to associated deal IDs
    const engagementToDeals = new Map<string, string[]>();
    for (const assoc of associationsResult.results || []) {
      const engagementId = assoc.from.id;
      const dealIds = (assoc.to || []).map((t) => t.toObjectId);
      engagementToDeals.set(engagementId, dealIds);
    }

    // Process each engagement and find matching deal
    const activitiesToUpsert: ActivityInsert[] = [];

    for (const engagementId of engagementIds) {
      const dealIds = engagementToDeals.get(engagementId) || [];

      // Find first deal that's in our deal set
      const matchingDealCrmId = dealIds.find((id: string) => crmIdSet.has(id));
      if (!matchingDealCrmId) continue;

      const dealId = dealMap.get(matchingDealCrmId);
      if (!dealId) continue;

      const engagement = engagementById.get(engagementId);
      if (!engagement) continue;

      const activity = transformEngagement(engagement, engagementType, workspaceId, null, dealId);

      // Apply activity type FK for is_human lookup
      const activityTypeKey = getActivityTypeKey(engagementType, engagement.properties);
      const activityTypeId = activityTypeMap.get(activityTypeKey);
      if (activityTypeId) {
        activity.activity_type_id = activityTypeId;
      }

      activitiesToUpsert.push(activity);
    }

    // Batch upsert activities
    if (activitiesToUpsert.length > 0) {
      const { error: upsertError } = await supabase.from('activities').upsert(activitiesToUpsert, {
        onConflict: 'workspace_id,activity_schema_key',
        ignoreDuplicates: true,
      });
      if (upsertError) {
        throw new Error(
          `[Incremental Activities Deals] Failed upserting ${engagementType} activities: ${upsertError.message}`
        );
      }
      count += activitiesToUpsert.length;
    }
  }

  return count;
}

/**
 * Get the activity_types.activity_schema_key for an engagement
 *
 * Maps engagement types to the format used in activity_types table:
 * - Standard engagements: emails -> EMAIL, calls -> CALL, meetings -> MEETING, notes -> NOTE, tasks -> TASK
 * - Communications: use channel type directly (LINKEDIN_MESSAGE, WHATS_APP, SMS)
 */
function getActivityTypeKey(
  engagementType: EngagementType,
  properties: Record<string, string | undefined>
): string {
  // For communications, use the channel type (already uppercase in HubSpot)
  if (engagementType === 'communications') {
    const channelType = properties.hs_communication_channel_type?.toUpperCase();
    // Return the channel type if it's a known type, otherwise fall back to a generic key
    if (
      channelType &&
      [
        'LINKEDIN_MESSAGE',
        'WHATS_APP',
        'SMS',
        'PHYSICAL_MAIL',
        'CUSTOM_CHANNEL_CONVERSATION',
      ].includes(channelType)
    ) {
      return channelType;
    }
    return 'CUSTOM_CHANNEL_CONVERSATION'; // Fallback for unknown communication types
  }

  // For standard engagements, map to uppercase singular form
  const mapping: Record<EngagementType, string> = {
    emails: 'EMAIL',
    calls: 'CALL',
    meetings: 'MEETING',
    notes: 'NOTE',
    tasks: 'TASK',
    communications: 'CUSTOM_CHANNEL_CONVERSATION', // Shouldn't reach here, but fallback
  };

  return mapping[engagementType] || engagementType.toUpperCase();
}
