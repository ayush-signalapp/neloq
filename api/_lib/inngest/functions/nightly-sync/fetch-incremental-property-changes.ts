/**
 * Fetch Incremental Property Changes for Nightly Sync
 *
 * Fetches property history changes since the last sync for:
 * - hs_lead_status -> status_change activities
 * - lifecyclestage -> lifecycle_change activities
 *
 * Uses HubSpot's propertiesWithHistory API parameter.
 * Only includes changes that occurred AFTER lastSyncAt.
 */

import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { chunk, fetchAllRows } from '../initial-sync/utils.js';
import type { ActivityInsert } from '../initial-sync/types.js';

// =============================================================================
// TYPES
// =============================================================================

interface FetchIncrementalPropertyChangesResult {
  propertyChangeCount: number;
}

interface PropertyHistoryEntry {
  value: string;
  timestamp: string;
  sourceType?: string;
  sourceId?: string;
}

interface HubSpotRecordWithHistory {
  id: string;
  properties: Record<string, string | undefined>;
  propertiesWithHistory?: Record<string, PropertyHistoryEntry[]>;
}

// =============================================================================
// CONSTANTS
// =============================================================================

const BATCH_SIZE = 50; // HubSpot batch limit for property history reads (lower than the standard 100)
const HISTORY_PROPERTIES = ['hs_lead_status', 'lifecyclestage'];
const BASIC_PROPERTIES = ['firstname', 'lastname', 'email'];

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export async function fetchIncrementalPropertyChanges(
  workspaceId: string,
  lastSyncAt: string
): Promise<FetchIncrementalPropertyChangesResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  // Get all leads that are either active leads OR deal-associated
  // Uses fetchAllRows to paginate past PostgREST's 1,000-row default limit
  const leads = await fetchAllRows<{ id: string; crm_id: string }>((from, to) =>
    supabase
      .from('leads')
      .select('id, crm_id')
      .eq('workspace_id', workspaceId)
      .or('is_active_lead.eq.true,is_deal_associated.eq.true')
      .range(from, to)
  );

  if (leads.length === 0) {
    console.log(`[Incremental Property Changes] No active leads found`);
    return { propertyChangeCount: 0 };
  }

  const crmIdToLeadId = new Map(leads.map((l) => [l.crm_id, l.id]));
  const crmIds = leads.map((l) => l.crm_id);
  const lastSyncTimestamp = new Date(lastSyncAt).getTime();

  console.log(`[Incremental Property Changes] Processing ${crmIds.length} leads`);

  let totalPropertyChanges = 0;

  // Process in batches
  const batches = chunk(crmIds, BATCH_SIZE);

  for (const [batchIndex, batch] of batches.entries()) {
    const response = await hubspot.batchReadContactsWithHistory(
      batch,
      BASIC_PROPERTIES,
      HISTORY_PROPERTIES
    );

    const records = response.results || [];
    const activitiesToInsert: ActivityInsert[] = [];

    for (const record of records) {
      const leadId = crmIdToLeadId.get(record.id);
      if (!leadId) continue;

      const historyData = record.propertiesWithHistory || {};

      // Process hs_lead_status history
      const statusHistory = historyData['hs_lead_status'] || [];
      for (const change of statusHistory) {
        if (!change.value || !change.timestamp) continue;

        // Only include changes since last sync
        const changeTimestamp = new Date(change.timestamp).getTime();
        if (changeTimestamp < lastSyncTimestamp) continue;

        activitiesToInsert.push(
          createPropertyChangeActivity({
            workspaceId,
            leadId,
            recordCrmId: record.id,
            propertyName: 'hs_lead_status',
            propertyLabel: 'Lead status',
            activityCategory: 'status_change',
            change,
          })
        );
      }

      // Process lifecyclestage history
      const lifecycleHistory = historyData['lifecyclestage'] || [];
      for (const change of lifecycleHistory) {
        if (!change.value || !change.timestamp) continue;

        // Only include changes since last sync
        const changeTimestamp = new Date(change.timestamp).getTime();
        if (changeTimestamp < lastSyncTimestamp) continue;

        activitiesToInsert.push(
          createPropertyChangeActivity({
            workspaceId,
            leadId,
            recordCrmId: record.id,
            propertyName: 'lifecyclestage',
            propertyLabel: 'Lifecycle stage',
            activityCategory: 'lifecycle_change',
            change,
          })
        );
      }
    }

    // Upsert activities
    if (activitiesToInsert.length > 0) {
      const { error } = await supabase.from('activities').upsert(activitiesToInsert, {
        onConflict: 'workspace_id,activity_schema_key',
        ignoreDuplicates: true,
      });

      if (error) {
        throw new Error(
          `[Incremental Property Changes] Failed upserting batch ${batchIndex}: ${error.message}`
        );
      }

      totalPropertyChanges += activitiesToInsert.length;
    }
  }

  console.log(`[Incremental Property Changes] Synced ${totalPropertyChanges} property changes`);

  return { propertyChangeCount: totalPropertyChanges };
}

/**
 * Create an activity record for a property change
 */
function createPropertyChangeActivity({
  workspaceId,
  leadId,
  recordCrmId,
  propertyName,
  propertyLabel,
  activityCategory,
  change,
}: {
  workspaceId: string;
  leadId: string;
  recordCrmId: string;
  propertyName: string;
  propertyLabel: string;
  activityCategory: 'status_change' | 'lifecycle_change';
  change: PropertyHistoryEntry;
}): ActivityInsert {
  // Create a unique schema key using record ID and timestamp
  const timestampMs = new Date(change.timestamp).getTime();
  const schemaKey = `HUBSPOT_${activityCategory.toUpperCase()}_${recordCrmId}_${timestampMs}`;

  // Note: is_human is derived dynamically via activities_with_is_human view.
  // System activities (property changes) have activity_type_id = NULL, which defaults to is_human = false
  return {
    workspace_id: workspaceId,
    lead_id: leadId,
    deal_id: null,
    activity_category: activityCategory,
    activity_schema_key: schemaKey,
    activity_timestamp: change.timestamp,
    activity_notes: `${propertyLabel} changed to: ${change.value}`,
    integration_name: 'hubspot',
    metadata: {
      property: propertyName,
      value: change.value,
      sourceType: change.sourceType || null,
      sourceId: change.sourceId || null,
    },
  };
}
