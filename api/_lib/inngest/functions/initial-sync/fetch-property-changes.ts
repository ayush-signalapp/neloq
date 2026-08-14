/**
 * Fetch property change history for leads and deals during initial sync
 *
 * This fetches historical changes for:
 * - Leads: hs_lead_status, lifecyclestage
 * - Deals: dealstage
 *
 * These are stored as activities with categories:
 * - status_change: Lead status changed
 * - lifecycle_change: Lifecycle stage changed
 * - deal_stage_change: Deal stage changed
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { sendErrorAlert } from '../../../utils/email.js';
import {
  assertInitialSyncWorkerInvocationAuthorized,
  chunk,
  logPrefix,
  logProgress,
} from './utils.js';
import type { ActivityInsert } from './types.js';

const BATCH_SIZE = 50; // HubSpot batch limit for property history reads (lower than the standard 100)

// Properties to fetch history for
const LEAD_HISTORY_PROPERTIES = ['hs_lead_status', 'lifecyclestage'];
const DEAL_HISTORY_PROPERTIES = ['dealstage'];

// Basic properties to include in response (for identification)
const LEAD_BASIC_PROPERTIES = ['firstname', 'lastname', 'email'];
const DEAL_BASIC_PROPERTIES = ['dealname'];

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

interface FetchPropertyChangesResult {
  success: boolean;
  workspaceId: string;
  jobId: string;
  leadPropertyChanges: number;
  dealPropertyChanges: number;
}

export const fetchPropertyChanges = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-property-changes',
    retries: 2,
    concurrency: {
      limit: 5,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-property-changes' },
  async ({ event, step }): Promise<FetchPropertyChangesResult> => {
    const { workspaceId, jobId, invocationToken } = event.data;
    const log = (msg: string) =>
      console.log(`${logPrefix('property-changes', workspaceId)} ${msg}`);

    log(`Starting property change fetch for job: ${jobId}`);

    try {
      await step.run('validate-sync-job', async () => {
        await assertInitialSyncWorkerInvocationAuthorized(workspaceId, jobId, invocationToken);
        return { valid: true };
      });

      // ========================================================================
      // STEP 1: Load lead CRM IDs and their internal IDs
      // ========================================================================
      const leadMappings = await step.run('load-lead-mappings', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { data, error } = await supabase
          .from('leads')
          .select('id, crm_id')
          .eq('workspace_id', workspaceId);

        if (error) {
          throw new Error(`Failed to load leads: ${error.message}`);
        }

        return (data || []).map((l) => ({ crmId: l.crm_id, id: l.id }));
      });

      const leadMap = new Map<string, string>(leadMappings.map((l) => [l.crmId, l.id]));
      log(`Loaded ${leadMap.size} leads for property history fetch`);

      // ========================================================================
      // STEP 2: Load deal CRM IDs and their internal IDs
      // ========================================================================
      const dealMappings = await step.run('load-deal-mappings', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { data, error } = await supabase
          .from('deals')
          .select('id, crm_id')
          .eq('workspace_id', workspaceId);

        if (error) {
          throw new Error(`Failed to load deals: ${error.message}`);
        }

        return (data || []).map((d) => ({ crmId: d.crm_id, id: d.id }));
      });

      const dealMap = new Map<string, string>(dealMappings.map((d) => [d.crmId, d.id]));
      log(`Loaded ${dealMap.size} deals for property history fetch`);

      // ========================================================================
      // STEP 3: Fetch lead property history in batches
      // ========================================================================
      const leadCrmIds = Array.from(leadMap.keys());
      const leadBatches = chunk(leadCrmIds, BATCH_SIZE);
      let totalLeadPropertyChanges = 0;

      log(`Processing ${leadCrmIds.length} leads in ${leadBatches.length} batches`);

      for (let batchIndex = 0; batchIndex < leadBatches.length; batchIndex++) {
        const batch = leadBatches[batchIndex];

        const batchResult = await step.run(`fetch-lead-history-batch-${batchIndex}`, async () => {
          return await fetchAndStoreLeadPropertyHistory(workspaceId, batch, leadMap);
        });

        totalLeadPropertyChanges += batchResult.count;
        logProgress(
          'property-changes:leads',
          workspaceId,
          (batchIndex + 1) * BATCH_SIZE,
          leadCrmIds.length
        );
      }

      log(`Lead property changes stored: ${totalLeadPropertyChanges}`);

      // ========================================================================
      // STEP 4: Fetch deal property history in batches
      // ========================================================================
      const dealCrmIds = Array.from(dealMap.keys());
      const dealBatches = chunk(dealCrmIds, BATCH_SIZE);
      let totalDealPropertyChanges = 0;

      log(`Processing ${dealCrmIds.length} deals in ${dealBatches.length} batches`);

      for (let batchIndex = 0; batchIndex < dealBatches.length; batchIndex++) {
        const batch = dealBatches[batchIndex];

        const batchResult = await step.run(`fetch-deal-history-batch-${batchIndex}`, async () => {
          return await fetchAndStoreDealPropertyHistory(workspaceId, batch, dealMap);
        });

        totalDealPropertyChanges += batchResult.count;
        logProgress(
          'property-changes:deals',
          workspaceId,
          (batchIndex + 1) * BATCH_SIZE,
          dealCrmIds.length
        );
      }

      log(`Deal property changes stored: ${totalDealPropertyChanges}`);

      log(
        `Property change fetch completed: ${totalLeadPropertyChanges} lead changes, ${totalDealPropertyChanges} deal changes`
      );

      return {
        success: true,
        workspaceId,
        jobId,
        leadPropertyChanges: totalLeadPropertyChanges,
        dealPropertyChanges: totalDealPropertyChanges,
      };
    } catch (error) {
      await sendErrorAlert(error as Error, { workspaceId, jobId, step: 'fetch-property-changes' });
      throw error;
    }
  }
);

/**
 * Fetch property history for a batch of leads and store as activities
 */
async function fetchAndStoreLeadPropertyHistory(
  workspaceId: string,
  crmIds: string[],
  leadMap: Map<string, string>
): Promise<{ count: number }> {
  if (crmIds.length === 0) {
    return { count: 0 };
  }

  const hubspot = await getHubSpotCompatClient(workspaceId);
  const supabase = await createWorkspaceScopedClient(workspaceId);

  const response = await hubspot.batchReadContactsWithHistory(
    crmIds,
    LEAD_BASIC_PROPERTIES,
    LEAD_HISTORY_PROPERTIES
  );

  const records = (response.results || []) as HubSpotRecordWithHistory[];
  const activities: ActivityInsert[] = [];

  for (const record of records) {
    const leadId = leadMap.get(record.id);
    if (!leadId) continue;

    const historyData = record.propertiesWithHistory || {};

    // Process hs_lead_status history
    const statusHistory = historyData['hs_lead_status'] || [];
    for (const change of statusHistory) {
      if (!change.value || !change.timestamp) continue;

      activities.push(
        createPropertyChangeActivity({
          workspaceId,
          leadId,
          dealId: null,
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

      activities.push(
        createPropertyChangeActivity({
          workspaceId,
          leadId,
          dealId: null,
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
  if (activities.length > 0) {
    const { error } = await supabase.from('activities').upsert(activities, {
      onConflict: 'workspace_id,activity_schema_key',
      ignoreDuplicates: true,
    });

    if (error) {
      throw new Error(`[property-changes] Error upserting lead activities: ${error.message}`);
    }
  }

  return { count: activities.length };
}

/**
 * Fetch property history for a batch of deals and store as activities
 */
async function fetchAndStoreDealPropertyHistory(
  workspaceId: string,
  crmIds: string[],
  dealMap: Map<string, string>
): Promise<{ count: number }> {
  if (crmIds.length === 0) {
    return { count: 0 };
  }

  const hubspot = await getHubSpotCompatClient(workspaceId);
  const supabase = await createWorkspaceScopedClient(workspaceId);

  const response = await hubspot.batchReadDealsWithHistory(
    crmIds,
    DEAL_BASIC_PROPERTIES,
    DEAL_HISTORY_PROPERTIES
  );

  const records = (response.results || []) as HubSpotRecordWithHistory[];
  const activities: ActivityInsert[] = [];

  for (const record of records) {
    const dealId = dealMap.get(record.id);
    if (!dealId) continue;

    const historyData = record.propertiesWithHistory || {};

    // Process dealstage history
    const stageHistory = historyData['dealstage'] || [];
    for (const change of stageHistory) {
      if (!change.value || !change.timestamp) continue;

      activities.push(
        createPropertyChangeActivity({
          workspaceId,
          leadId: null,
          dealId,
          recordCrmId: record.id,
          propertyName: 'dealstage',
          propertyLabel: 'Deal stage',
          activityCategory: 'deal_stage_change',
          change,
        })
      );
    }
  }

  // Upsert activities
  if (activities.length > 0) {
    const { error } = await supabase.from('activities').upsert(activities, {
      onConflict: 'workspace_id,activity_schema_key',
      ignoreDuplicates: true,
    });

    if (error) {
      throw new Error(`[property-changes] Error upserting deal activities: ${error.message}`);
    }
  }

  return { count: activities.length };
}

/**
 * Create an activity record for a property change
 */
function createPropertyChangeActivity({
  workspaceId,
  leadId,
  dealId,
  recordCrmId,
  propertyName,
  propertyLabel,
  activityCategory,
  change,
}: {
  workspaceId: string;
  leadId: string | null;
  dealId: string | null;
  recordCrmId: string;
  propertyName: string;
  propertyLabel: string;
  activityCategory: 'status_change' | 'lifecycle_change' | 'deal_stage_change';
  change: PropertyHistoryEntry;
}): ActivityInsert {
  // Create a unique schema key using record ID and timestamp
  // Format: HUBSPOT_STATUS_CHANGE_12345_1705123456789
  const timestampMs = new Date(change.timestamp).getTime();
  const schemaKey = `HUBSPOT_${activityCategory.toUpperCase()}_${recordCrmId}_${timestampMs}`;

  // Note: is_human is derived dynamically via activities_with_is_human view.
  // System activities (property changes) have activity_type_id = NULL, which defaults to is_human = false
  return {
    workspace_id: workspaceId,
    lead_id: leadId,
    deal_id: dealId,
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
