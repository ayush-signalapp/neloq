/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Base function for fetching activities of a specific engagement type
 * Used by all engagement type fetchers (emails, calls, meetings, notes, tasks, communications)
 *
 * SELF-CONTAINED BATCH PATTERN:
 * 1. Load record mappings (HubSpot CRM ID → Internal UUID) — loaded once, ~400KB
 * 2. Load activity type info — loaded once, small
 * 3. For each batch of contacts: fetch associations → read engagements → COALESCE upsert
 * 4. For each batch of deals: same, but sets deal_id instead of lead_id
 *
 * Each step does ALL work internally and returns only { processed, activities }.
 * This avoids cross-step state accumulation that caused Inngest memoization
 * overhead and Vercel serverless timeouts at scale (~7K+ records).
 *
 * DUAL-LINKAGE:
 * Activities can be linked to BOTH a lead AND a deal. The COALESCE upsert RPC
 * preserves existing non-null lead_id/deal_id when the incoming row has NULL.
 * Contact loop inserts {lead_id: X, deal_id: null}, deal loop upserts
 * {lead_id: null, deal_id: Y} → result is {lead_id: X, deal_id: Y}.
 */

import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { initSentry, Sentry } from '../../../sentry.js';
import {
  assertInitialSyncWorkerInvocationAuthorized,
  transformEngagement,
  chunk,
  fetchAllRows,
  logPrefix,
  logProgress,
} from './utils.js';
import type { EngagementType, ActivityInsert } from './types.js';
import { ENGAGEMENT_PROPERTIES } from './types.js';

const RECORDS_BATCH_SIZE = 25; // Records per step (reduced from 50 for timeout safety)
const ENGAGEMENT_BATCH_SIZE = 100; // HubSpot batch read limit
const MAX_ASSOCIATION_PAGES = 50; // Safety limit for high-association records

interface FetchActivitiesParams {
  workspaceId: string;
  jobId: string;
  invocationToken: string;
  engagementType: EngagementType;

  step: any; // Inngest step object — no public type export
}

/**
 * Fetch all activities of a specific type for all leads and deals
 */
export async function fetchActivitiesForType({
  workspaceId,
  jobId,
  invocationToken,
  engagementType,
  step,
}: FetchActivitiesParams): Promise<{ count: number }> {
  initSentry();

  const log = (msg: string) =>
    console.info(`${logPrefix(`activities-${engagementType}`, workspaceId)} ${msg}`);

  log(`Starting ${engagementType} fetch (self-contained batch pattern)`);

  await step.run('validate-sync-job', async () => {
    await assertInitialSyncWorkerInvocationAuthorized(workspaceId, jobId, invocationToken);
    return { valid: true };
  });

  // Type definitions for step results
  interface RecordMapping {
    crmId: string;
    id: string;
  }
  interface ActivityTypeInfo {
    key: string;
    id: string;
    is_human: boolean | null;
  }

  // ========================================================================
  // STEP 1: Load record mappings (HubSpot CRM ID → Internal UUID)
  // Loaded once; read-only reference data used by all subsequent steps.
  // At 7K leads + 7K deals ≈ 400KB memoized — a single fixed-cost step.
  // ========================================================================
  const recordMappings = await step.run('load-record-maps', async () => {
    const supabase = await createWorkspaceScopedClient(workspaceId);

    const [leadsData, dealsData] = await Promise.all([
      fetchAllRows<{ id: string; crm_id: string }>((from, to) =>
        supabase.from('leads').select('id, crm_id').eq('workspace_id', workspaceId).range(from, to)
      ),
      fetchAllRows<{ id: string; crm_id: string }>((from, to) =>
        supabase.from('deals').select('id, crm_id').eq('workspace_id', workspaceId).range(from, to)
      ),
    ]);

    // Return arrays (JSON-serializable), not Maps
    return {
      leads: leadsData.map((l) => ({
        crmId: l.crm_id,
        id: l.id,
      })) as RecordMapping[],
      deals: dealsData.map((d) => ({
        crmId: d.crm_id,
        id: d.id,
      })) as RecordMapping[],
    };
  });

  // Convert to Maps after step (Maps are not JSON-serializable)
  const leadMap = new Map<string, string>(recordMappings.leads.map((l) => [l.crmId, l.id]));
  const dealMap = new Map<string, string>(recordMappings.deals.map((d) => [d.crmId, d.id]));

  log(`Loaded ${leadMap.size} leads and ${dealMap.size} deals`);

  // ========================================================================
  // STEP 2: Load activity type info for activity_type_id mapping
  // ========================================================================
  const activityTypeData = await step.run('load-activity-types', async () => {
    const supabase = await createWorkspaceScopedClient(workspaceId);

    const { data } = await supabase
      .from('activity_types')
      .select('id, activity_schema_key, is_human')
      .eq('workspace_id', workspaceId);

    // Return array (JSON-serializable), not Map
    return (data || []).map((at) => ({
      key: at.activity_schema_key,
      id: at.id,
      is_human: at.is_human,
    })) as ActivityTypeInfo[];
  });

  // Convert to Map after step
  const activityTypeInfo = new Map<string, { id: string; is_human: boolean | null }>(
    activityTypeData.map((at) => [at.key, { id: at.id, is_human: at.is_human }])
  );

  // ========================================================================
  // PHASE A: Process CONTACT batches (self-contained)
  //
  // Each step: fetch associations for 25 contacts → collect engagement IDs →
  // batch read engagements → transform → COALESCE upsert with lead_id set.
  // ========================================================================
  const contactCrmIds = Array.from(leadMap.keys());
  const contactBatches = chunk(contactCrmIds, RECORDS_BATCH_SIZE);

  log(
    `Phase A: Processing ${contactCrmIds.length} contacts in ${contactBatches.length} self-contained batches`
  );

  let totalContactActivities = 0;

  for (let batchIndex = 0; batchIndex < contactBatches.length; batchIndex++) {
    const batch = contactBatches[batchIndex] as string[];

    const batchResult = await step.run(
      `process-contact-${engagementType}-batch-${batchIndex}`,
      async () => {
        return await processRecordBatch({
          workspaceId,
          engagementType,
          recordType: 'contacts',
          recordCrmIds: batch,
          recordMap: leadMap,
          activityTypeInfo,
          setLeadId: true,
        });
      }
    );

    totalContactActivities += batchResult.activities;

    logProgress(
      `activities-${engagementType}:contacts`,
      workspaceId,
      (batchIndex + 1) * RECORDS_BATCH_SIZE,
      contactCrmIds.length
    );
  }

  log(`Phase A complete: ${totalContactActivities} ${engagementType} activities from contacts`);

  // ========================================================================
  // PHASE B: Process DEAL batches (self-contained)
  //
  // Same pattern, but sets deal_id instead. COALESCE upsert preserves any
  // existing lead_id from Phase A.
  // ========================================================================
  const dealCrmIds = Array.from(dealMap.keys());
  const dealBatches = chunk(dealCrmIds, RECORDS_BATCH_SIZE);

  log(
    `Phase B: Processing ${dealCrmIds.length} deals in ${dealBatches.length} self-contained batches`
  );

  let totalDealActivities = 0;

  for (let batchIndex = 0; batchIndex < dealBatches.length; batchIndex++) {
    const batch = dealBatches[batchIndex] as string[];

    const batchResult = await step.run(
      `process-deal-${engagementType}-batch-${batchIndex}`,
      async () => {
        return await processRecordBatch({
          workspaceId,
          engagementType,
          recordType: 'deals',
          recordCrmIds: batch,
          recordMap: dealMap,
          activityTypeInfo,
          setLeadId: false,
        });
      }
    );

    totalDealActivities += batchResult.activities;

    logProgress(
      `activities-${engagementType}:deals`,
      workspaceId,
      (batchIndex + 1) * RECORDS_BATCH_SIZE,
      dealCrmIds.length
    );
  }

  log(`Phase B complete: ${totalDealActivities} ${engagementType} activities from deals`);

  const totalActivities = totalContactActivities + totalDealActivities;
  log(`Completed: ${totalActivities} total ${engagementType} activities stored`);

  if (totalActivities === 0 && (contactCrmIds.length > 0 || dealCrmIds.length > 0)) {
    Sentry.captureMessage(
      `Zero activities captured for ${engagementType} despite ${contactCrmIds.length} contacts and ${dealCrmIds.length} deals`,
      { level: 'warning', extra: { workspaceId } }
    );
  }

  return { count: totalActivities };
}

// ============================================================================
// Self-Contained Batch Processor
// ============================================================================

interface ProcessRecordBatchParams {
  workspaceId: string;
  engagementType: EngagementType;
  recordType: 'contacts' | 'deals';
  recordCrmIds: string[];
  recordMap: Map<string, string>; // CRM ID → internal UUID
  activityTypeInfo: Map<string, { id: string; is_human: boolean | null }>;
  setLeadId: boolean; // true for contacts, false for deals
}

/**
 * Process a batch of records: fetch associations, read engagements, upsert activities.
 * Entirely self-contained — no cross-step state.
 */
async function processRecordBatch({
  workspaceId,
  engagementType,
  recordType,
  recordCrmIds,
  recordMap,
  activityTypeInfo,
  setLeadId,
}: ProcessRecordBatchParams): Promise<{ processed: number; activities: number }> {
  if (recordCrmIds.length === 0) {
    return { processed: 0, activities: 0 };
  }

  const hubspot = await getHubSpotCompatClient(workspaceId);
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const properties = ENGAGEMENT_PROPERTIES[engagementType];

  // 1. Fetch associations for each record in the batch
  //    This is a per-record API with cursor pagination
  const engagementSourceMap = new Map<string, string>(); // engagement ID → source record CRM ID
  let associationErrors = 0;

  for (const crmId of recordCrmIds) {
    try {
      let after: string | undefined;
      let pageCount = 0;

      do {
        const assocs = await hubspot.getAssociationsWithPagination(
          recordType,
          crmId,
          engagementType,
          100,
          after
        );

        for (const assoc of assocs.results || []) {
          // If same engagement appears from multiple records in this batch,
          // first one wins — the linkage is still valid
          if (!engagementSourceMap.has(assoc.id)) {
            engagementSourceMap.set(assoc.id, crmId);
          }
        }

        after = assocs.paging?.next?.after;
        pageCount++;

        if (pageCount >= MAX_ASSOCIATION_PAGES) {
          console.warn(
            `${logPrefix(`activities-${engagementType}`, workspaceId)} ${recordType.slice(0, -1)} ${crmId} has ${pageCount * 100}+ associations, truncating`
          );
          break;
        }
      } while (after);
    } catch (error) {
      associationErrors++;
      if (associationErrors === 1) {
        Sentry.addBreadcrumb({
          category: 'initial-sync',
          message: `First association fetch error for ${recordType} ${engagementType}`,
          level: 'warning',
          data: { workspaceId, crmId, error: String(error) },
        });
      }
      console.warn(
        `${logPrefix(`activities-${engagementType}`, workspaceId)} Error fetching associations for ${recordType.slice(0, -1)} ${crmId}:`,
        error
      );
    }
  }

  if (associationErrors > 0 && associationErrors === recordCrmIds.length) {
    Sentry.captureMessage(
      `All ${associationErrors}/${recordCrmIds.length} association fetches failed for ${engagementType} ${recordType}`,
      { level: 'error', extra: { workspaceId, engagementType, recordType } }
    );
  }

  if (engagementSourceMap.size === 0) {
    return { processed: recordCrmIds.length, activities: 0 };
  }

  // 2. Batch read engagements from HubSpot
  const engagementIds = Array.from(engagementSourceMap.keys());
  const engagementChunks = chunk(engagementIds, ENGAGEMENT_BATCH_SIZE);
  const allActivities: ActivityInsert[] = [];

  for (const engagementChunk of engagementChunks) {
    try {
      const result = await hubspot.batchReadEngagements(
        engagementType,
        engagementChunk,
        properties
      );
      const engagements = result.results || [];

      if (result.errors && result.errors.length > 0) {
        console.warn(
          `${logPrefix(`activities-${engagementType}`, workspaceId)} ${result.errors.length} engagements failed to fetch`
        );
      }

      for (const engagement of engagements) {
        const sourceCrmId = engagementSourceMap.get(engagement.id);
        if (!sourceCrmId) continue;

        const internalId = recordMap.get(sourceCrmId);
        if (!internalId) continue;

        // Set lead_id or deal_id based on record type
        const leadId = setLeadId ? internalId : null;
        const dealId = setLeadId ? null : internalId;

        // Guard: only upsert if at least one linkage exists
        if (!leadId && !dealId) continue;

        const activity = transformEngagement(
          engagement,
          engagementType,
          workspaceId,
          leadId,
          dealId
        );

        // Apply activity_type_id for is_human lookup via view
        const activityTypeKey = getActivityTypeKey(engagementType, engagement.properties);
        const typeInfo = activityTypeInfo.get(activityTypeKey);
        if (typeInfo) {
          activity.activity_type_id = typeInfo.id;
        }

        allActivities.push(activity);
      }
    } catch (error) {
      console.warn(
        `${logPrefix(`activities-${engagementType}`, workspaceId)} Error batch reading engagements:`,
        error
      );
    }
  }

  // 3. COALESCE upsert — preserves existing lead_id/deal_id
  if (allActivities.length > 0) {
    const { error } = await supabase.rpc('upsert_activities_with_coalesce', {
      p_activities: allActivities as unknown as string,
    });

    if (error) {
      Sentry.captureException(new Error(`Activity upsert RPC failed: ${error.message}`), {
        tags: { workspaceId, engagementType, recordType },
        extra: { activityCount: allActivities.length, errorCode: error.code },
      });
      console.warn(
        `${logPrefix(`activities-${engagementType}`, workspaceId)} Error upserting activities: ${error.message}`
      );
      return { processed: recordCrmIds.length, activities: 0 };
    }
  }

  return { processed: recordCrmIds.length, activities: allActivities.length };
}

// ============================================================================
// Helpers
// ============================================================================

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
