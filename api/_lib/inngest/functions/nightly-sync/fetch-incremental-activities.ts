/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Fetch Incremental Activities for Nightly Sync
 *
 * Two modes:
 * 1. For NEW leads: Fetch ALL activities via association
 * 2. For EXISTING leads: Use `hs_timestamp >= lastSyncAt` search filter
 *
 * This ensures new leads get their full activity history while
 * existing leads only get new activities.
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

interface FetchIncrementalActivitiesResult {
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

export async function fetchIncrementalActivities(
  workspaceId: string,
  newLeadCrmIds: string[],
  lastSyncAt: string
): Promise<FetchIncrementalActivitiesResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  let totalActivities = 0;

  // Get lead CRM ID to internal ID mapping
  // Fetch activities for leads that are either active leads OR deal-associated
  const leads = await fetchAllRows<{ id: string; crm_id: string }>((from, to) =>
    supabase
      .from('leads')
      .select('id, crm_id')
      .eq('workspace_id', workspaceId)
      .or('is_active_lead.eq.true,is_deal_associated.eq.true')
      .range(from, to)
  );

  if (leads.length === 0) {
    return { activityCount: 0 };
  }

  // Load activity type info for is_human lookup
  const { data: activityTypes } = await supabase
    .from('activity_types')
    .select('id, activity_schema_key')
    .eq('workspace_id', workspaceId);

  const activityTypeMap = new Map<string, string>(
    (activityTypes || []).map((at) => [at.activity_schema_key, at.id])
  );

  const leadMap = new Map(leads.map((l) => [l.crm_id, l.id]));
  const newLeadCrmIdSet = new Set(newLeadCrmIds);

  // Separate new leads from existing leads
  const newLeads = leads.filter((l) => newLeadCrmIdSet.has(l.crm_id));
  const existingLeads = leads.filter((l) => !newLeadCrmIdSet.has(l.crm_id));

  console.log(
    `[Incremental Activities] ${newLeads.length} new leads (fetch all), ${existingLeads.length} existing leads (fetch since ${lastSyncAt})`
  );

  // =========================================================================
  // Part 1: Fetch ALL activities for NEW leads via associations
  // =========================================================================
  if (newLeads.length > 0) {
    for (const engagementType of ENGAGEMENT_TYPES) {
      const count = await fetchActivitiesForNewLeads(
        workspaceId,
        hubspot,
        supabase,
        newLeads.map((l) => l.crm_id),
        leadMap,
        engagementType,
        activityTypeMap
      );
      totalActivities += count;
    }
  }

  // =========================================================================
  // Part 2: Fetch NEW activities for EXISTING leads via search API
  // =========================================================================
  if (existingLeads.length > 0) {
    for (const engagementType of ENGAGEMENT_TYPES) {
      const count = await fetchActivitiesForExistingLeads(
        workspaceId,
        hubspot,
        supabase,
        existingLeads.map((l) => l.crm_id),
        leadMap,
        engagementType,
        lastSyncAt,
        activityTypeMap
      );
      totalActivities += count;
    }
  }

  console.log(`[Incremental Activities] Total activities fetched: ${totalActivities}`);

  return { activityCount: totalActivities };
}

/**
 * Fetch ALL activities for new leads via association API
 */
async function fetchActivitiesForNewLeads(
  workspaceId: string,
  hubspot: HubSpotCompatClient,
  supabase: any,
  crmIds: string[],
  leadMap: Map<string, string>,
  engagementType: EngagementType,
  activityTypeMap: Map<string, string>
): Promise<number> {
  const properties = ENGAGEMENT_PROPERTIES[engagementType];
  let count = 0;

  // Process in batches
  const batches = chunk(crmIds, RECORDS_BATCH_SIZE);

  for (const batch of batches) {
    // Track which contact each engagement belongs to
    const engagementToContact = new Map<string, string>();

    // Get associations for each contact
    for (const crmId of batch) {
      let after: string | undefined;
      let pageCount = 0;

      do {
        const assocs = await hubspot.getAssociationsWithPagination(
          'contacts',
          crmId,
          engagementType,
          100,
          after
        );

        for (const a of assocs.results || []) {
          // Only set if not already claimed by another contact
          if (!engagementToContact.has(a.id)) {
            engagementToContact.set(a.id, crmId);
          }
        }

        after = assocs.paging?.next?.after;
        pageCount++;

        if (pageCount >= MAX_ASSOCIATION_PAGES) {
          console.warn(
            `[Incremental Activities] Contact ${crmId} has ${MAX_ASSOCIATION_PAGES * 100}+ ` +
              `${engagementType} associations, truncating`
          );
          break;
        }
      } while (after);
    }

    if (engagementToContact.size === 0) continue;

    const uniqueIds = [...engagementToContact.keys()];

    // Batch read engagements
    const engagementBatches = chunk(uniqueIds, BATCH_SIZE);
    for (const engagementBatch of engagementBatches) {
      const result = await hubspot.batchReadEngagements(
        engagementType,
        engagementBatch,
        properties
      );
      const engagements = result.results || [];

      // Transform and upsert
      const activities: ActivityInsert[] = [];
      for (const eng of engagements) {
        // Look up the specific contact this engagement belongs to
        const contactCrmId = engagementToContact.get(eng.id);
        if (!contactCrmId) continue;

        const leadId = leadMap.get(contactCrmId);
        if (!leadId) continue;

        const activity = transformEngagement(eng, engagementType, workspaceId, leadId, null);

        // Apply activity type FK for is_human lookup
        const activityTypeKey = getActivityTypeKey(engagementType, eng.properties);
        const activityTypeId = activityTypeMap.get(activityTypeKey);
        if (activityTypeId) {
          activity.activity_type_id = activityTypeId;
        }

        activities.push(activity);
      }

      if (activities.length > 0) {
        const { error: upsertError } = await supabase.from('activities').upsert(activities, {
          onConflict: 'workspace_id,activity_schema_key',
          ignoreDuplicates: true,
        });
        if (upsertError) {
          throw new Error(
            `[Incremental Activities] Failed upserting ${engagementType} activities: ${upsertError.message}`
          );
        }
        count += activities.length;
      }
    }
  }

  return count;
}

/**
 * Fetch NEW activities for existing leads via search API with timestamp filter
 *
 * OPTIMIZED: Uses batch association API instead of per-engagement lookups
 * - Before: 1 API call per engagement to get associations
 * - After: 1 API call per 100 engagements (batch)
 */
async function fetchActivitiesForExistingLeads(
  workspaceId: string,
  hubspot: HubSpotCompatClient,
  supabase: any,
  crmIds: string[],
  leadMap: Map<string, string>,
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
      console.warn(`[Incremental Activities] Hit safety limit for ${engagementType}`);
      break;
    }
  } while (after);

  if (allEngagements.length === 0) {
    return 0;
  }

  console.log(`[Incremental Activities] Found ${allEngagements.length} new ${engagementType}`);

  // OPTIMIZED: Batch fetch associations for all engagements
  const crmIdSet = new Set(crmIds);
  const engagementBatches = chunk(allEngagements, BATCH_SIZE);

  for (const batch of engagementBatches) {
    const engagementIds = batch.map((e: any) => e.id);
    const engagementById = new Map(batch.map((e: any) => [e.id, e]));

    // Batch get associations for up to 100 engagements at once
    const associationsResult = await hubspot.batchGetEngagementContactAssociations(
      engagementType,
      engagementIds
    );

    // Map engagement ID to associated contact IDs
    const engagementToContacts = new Map<string, string[]>();
    for (const assoc of associationsResult.results || []) {
      const engagementId = assoc.from.id;
      const contactIds = (assoc.to || []).map((t) => t.toObjectId);
      engagementToContacts.set(engagementId, contactIds);
    }

    // Process each engagement and find matching lead
    const activitiesToUpsert: ActivityInsert[] = [];

    for (const engagementId of engagementIds) {
      const contactIds = engagementToContacts.get(engagementId) || [];

      // Find first contact that's in our lead set
      const matchingContactId = contactIds.find((id: string) => crmIdSet.has(id));
      if (!matchingContactId) continue;

      const leadId = leadMap.get(matchingContactId);
      if (!leadId) continue;

      const engagement = engagementById.get(engagementId);
      if (!engagement) continue;

      const activity = transformEngagement(engagement, engagementType, workspaceId, leadId, null);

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
          `[Incremental Activities] Failed upserting ${engagementType} activities: ${upsertError.message}`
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
