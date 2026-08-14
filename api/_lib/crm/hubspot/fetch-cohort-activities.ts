/**
 * Fetch Cohort Activities from HubSpot
 *
 * Fetches activities (engagements) associated with resurrection cohort entities.
 * Used by the resurrection orchestrator to ensure fresh activity data before
 * running Phoenix (deal) or Ember (lead) analysis.
 *
 * This is a HubSpot-specific implementation. Future CRM providers (Salesforce,
 * Pipedrive) would have their own equivalent at e.g. `crm/salesforce/fetch-cohort-activities.ts`.
 *
 * Algorithm (adapted from initial-sync/fetch-activities-base.ts):
 *   Phase 1: Resolve entity DB UUIDs → CRM IDs (chunked .in() queries)
 *   Phase 2: Collect engagement IDs via association API (source-tracked)
 *   Phase 3: Stream-process: batch read 100 engagements → transform → upsert immediately
 *   Phase 4: Return aggregated results
 *
 * Designed to handle up to 70,000 associated activities per cohort run.
 */

import { HubSpotRateLimitError } from '../../hubspot/errors.js';
import { isHubSpotRetryableError } from '../../hubspot/retry-policy.js';
import { createWorkspaceScopedClient } from '../../supabase/client.js';
import {
  transformEngagement,
  chunk,
  fetchAllRows,
} from '../../inngest/functions/initial-sync/utils.js';
import { exponentialBackoffDelayMs, retryWithBackoff } from '../../utils/retry.js';
import { getTimeoutMs } from '../../utils/timeout.js';
import { getHubSpotCompatClient } from './compat-client.js';
import {
  ENGAGEMENT_PROPERTIES,
  ENGAGEMENT_TYPES,
  type EngagementType,
  type ActivityInsert,
} from '../../inngest/functions/initial-sync/types.js';

// =============================================================================
// CONSTANTS
// =============================================================================

/** Entities to process per batch during association fetching */
const ENTITY_BATCH_SIZE = 30;

/** HubSpot batch read limit */
const ENGAGEMENT_READ_BATCH_SIZE = 100;

/** DB upsert chunk size */
const DB_UPSERT_BATCH_SIZE = 500;

/** Max IDs per Supabase .in() query to avoid PostgREST URL overflow with UUIDs */
const DB_QUERY_BATCH_SIZE = 200;

/** Safety limit per entity per engagement type (5000 associations max) */
const MAX_ASSOCIATION_PAGES = 50;

/** Hard cap to prevent runaway fetches */
const MAX_TOTAL_ENGAGEMENTS = 70_000;

/** Max failed read batches before we fail the step to trigger orchestrator retry */
const MAX_READ_BATCH_FAILURE_RATE = 0.2;

/** Retry config for engagement hydration batches */
const COHORT_BATCH_READ_MAX_RETRIES = getTimeoutMs(process.env.COHORT_BATCH_READ_MAX_RETRIES, 2);
const COHORT_BATCH_RETRY_BASE_DELAY_MS = getTimeoutMs(
  process.env.COHORT_BATCH_RETRY_BASE_DELAY_MS,
  1000
);
const COHORT_BATCH_RETRY_MAX_DELAY_MS = getTimeoutMs(
  process.env.COHORT_BATCH_RETRY_MAX_DELAY_MS,
  15000
);

// =============================================================================
// TYPES
// =============================================================================

export interface FetchCohortActivitiesResult {
  activitiesSynced: number;
  entitiesProcessed: number;
  engagementBreakdown: Record<string, number>;
  errors: string[];
}

interface EntityCrmMapping {
  id: string; // Internal DB UUID
  crmId: string; // HubSpot CRM ID
}

interface EngagementSourceEntry {
  engagementId: string;
  sourceCrmId: string;
}

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Run a chunked .in() query and merge results.
 * Prevents PostgREST request-size limit errors on large ID arrays.
 */
async function chunkedInQuery<T>(
  supabase: any,
  table: string,
  column: string,
  ids: string[],
  selectColumns: string,
  workspaceId: string
): Promise<T[]> {
  if (ids.length === 0) return [];

  const batches = chunk(ids, DB_QUERY_BATCH_SIZE);
  const results: T[] = [];

  for (const batch of batches) {
    const { data, error } = await supabase
      .from(table)
      .select(selectColumns)
      .eq('workspace_id', workspaceId)
      .in(column, batch);

    if (error) {
      console.error(
        `[fetch-cohort-activities] Error querying ${table}.${column}: ${error.message}`
      );
      continue;
    }
    if (data) {
      results.push(...data);
    }
  }

  return results;
}

/**
 * Get the activity_types.activity_schema_key for an engagement.
 * Matches the logic in initial-sync/fetch-activities-base.ts.
 */
function getActivityTypeKey(
  engagementType: EngagementType,
  properties: Record<string, string | undefined>
): string {
  if (engagementType === 'communications') {
    const channelType = properties.hs_communication_channel_type?.toUpperCase();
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
    return 'CUSTOM_CHANNEL_CONVERSATION';
  }

  const mapping: Record<EngagementType, string> = {
    emails: 'EMAIL',
    calls: 'CALL',
    meetings: 'MEETING',
    notes: 'NOTE',
    tasks: 'TASK',
    communications: 'CUSTOM_CHANNEL_CONVERSATION',
  };

  return mapping[engagementType] || engagementType.toUpperCase();
}

// =============================================================================
// CORE: FETCH COHORT ACTIVITIES BY TYPE
// =============================================================================

/**
 * Fetch activities of specified engagement types for cohort entities from HubSpot.
 *
 * Called by the resurrection orchestrator in 3 steps:
 *   Step 5a: ['emails', 'calls']
 *   Step 5b: ['meetings', 'notes']
 *   Step 5c: ['tasks', 'communications']
 *
 * For Phoenix (deal resurrection) with `includeAssociatedLeadActivities: true`,
 * also fetches activities associated with contacts linked to the deals.
 *
 * @param params.workspaceId - Workspace ID
 * @param params.entityType - 'deal' or 'lead'
 * @param params.entityIds - Internal DB UUIDs of cohort entities
 * @param params.engagementTypes - Which engagement types to process in this call
 * @param params.includeAssociatedLeadActivities - For Phoenix: also fetch contact activities
 * @returns Sync results with counts and error details
 */
export async function fetchCohortActivitiesByType(params: {
  workspaceId: string;
  entityType: 'deal' | 'lead';
  entityIds: string[];
  engagementTypes: EngagementType[];
  includeAssociatedLeadActivities?: boolean;
}): Promise<FetchCohortActivitiesResult> {
  const {
    workspaceId,
    entityType,
    entityIds,
    engagementTypes,
    includeAssociatedLeadActivities = false,
  } = params;

  const log = (msg: string) =>
    console.log(`[fetch-cohort-activities] [workspace:${workspaceId.slice(0, 8)}] ${msg}`);

  if (entityIds.length === 0) {
    log('No entity IDs provided, skipping');
    return { activitiesSynced: 0, entitiesProcessed: 0, engagementBreakdown: {}, errors: [] };
  }

  const hubspot = await getHubSpotCompatClient(workspaceId);
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const errors: string[] = [];

  log(
    `Starting fetch for ${entityIds.length} ${entityType}s, types: [${engagementTypes.join(', ')}]`
  );

  // ===========================================================================
  // PHASE 1: Resolve CRM IDs
  // ===========================================================================
  log('Phase 1: Resolving CRM IDs');

  const table = entityType === 'deal' ? 'deals' : 'leads';
  const entitySelectColumns =
    entityType === 'deal' ? 'id, crm_id, associated_contact_ids' : 'id, crm_id';

  const entities = await chunkedInQuery<any>(
    supabase,
    table,
    'id',
    entityIds,
    entitySelectColumns,
    workspaceId
  );

  // Build entity CRM ID map: crmId → internal UUID
  const entityCrmMap = new Map<string, string>();
  for (const entity of entities) {
    if (entity.crm_id) {
      entityCrmMap.set(entity.crm_id, entity.id);
    }
  }

  log(`Phase 1: Resolved ${entityCrmMap.size} CRM IDs from ${entityIds.length} entity IDs`);

  // For Phoenix: also resolve associated contact CRM IDs → lead internal UUIDs
  const contactCrmMap = new Map<string, string>(); // contactCrmId → lead internal UUID
  if (entityType === 'deal' && includeAssociatedLeadActivities) {
    const allContactCrmIds = new Set<string>();
    for (const entity of entities) {
      const contactIds = entity.associated_contact_ids;
      if (Array.isArray(contactIds)) {
        for (const cid of contactIds) {
          if (typeof cid === 'string' || typeof cid === 'number') {
            allContactCrmIds.add(String(cid));
          }
        }
      }
    }

    if (allContactCrmIds.size > 0) {
      const contactCrmIdArray = Array.from(allContactCrmIds);
      const contacts = await chunkedInQuery<{ id: string; crm_id: string }>(
        supabase,
        'leads',
        'crm_id',
        contactCrmIdArray,
        'id, crm_id',
        workspaceId
      );

      for (const contact of contacts) {
        if (contact.crm_id) {
          contactCrmMap.set(contact.crm_id, contact.id);
        }
      }

      log(
        `Phase 1: Resolved ${contactCrmMap.size} associated contacts from ${allContactCrmIds.size} CRM IDs`
      );
    }
  }

  // ===========================================================================
  // Load activity type info for activity_type_id mapping
  // ===========================================================================
  const { data: activityTypesData } = await supabase
    .from('activity_types')
    .select('id, activity_schema_key, is_human')
    .eq('workspace_id', workspaceId);

  const activityTypeInfo = new Map<string, { id: string; is_human: boolean | null }>();
  for (const at of activityTypesData || []) {
    activityTypeInfo.set(at.activity_schema_key, { id: at.id, is_human: at.is_human });
  }

  // ===========================================================================
  // PHASE 2 + 3: For each engagement type, collect IDs then stream-process
  // ===========================================================================
  const engagementBreakdown: Record<string, number> = {};
  let totalActivitiesSynced = 0;
  let totalEngagementIdsCollected = 0;

  for (const engagementType of engagementTypes) {
    log(`Phase 2: Collecting ${engagementType} engagement IDs`);

    // Map: engagementId → { dealId, leadId }
    const engagementMappings = new Map<string, { dealId: string | null; leadId: string | null }>();

    // -----------------------------------------------------------------------
    // Collect from primary entities (deals or leads)
    // -----------------------------------------------------------------------
    const entityCrmIds = Array.from(entityCrmMap.keys());
    const entityBatches = chunk(entityCrmIds, ENTITY_BATCH_SIZE);
    const fromObjectType = entityType === 'deal' ? 'deals' : 'contacts';

    for (const batch of entityBatches) {
      for (const crmId of batch) {
        if (totalEngagementIdsCollected >= MAX_TOTAL_ENGAGEMENTS) {
          log(
            `WARNING: Hit MAX_TOTAL_ENGAGEMENTS cap (${MAX_TOTAL_ENGAGEMENTS}), stopping collection`
          );
          break;
        }

        try {
          let after: string | undefined;
          let pageCount = 0;

          do {
            const assocs = await hubspot.getAssociationsWithPagination(
              fromObjectType,
              crmId,
              engagementType,
              100,
              after
            );

            for (const assoc of assocs.results || []) {
              const existing = engagementMappings.get(assoc.id);
              const internalId = entityCrmMap.get(crmId)!;

              if (existing) {
                // Merge: add the entity link to existing mapping
                if (entityType === 'deal') {
                  existing.dealId = existing.dealId || internalId;
                } else {
                  existing.leadId = existing.leadId || internalId;
                }
              } else {
                engagementMappings.set(assoc.id, {
                  dealId: entityType === 'deal' ? internalId : null,
                  leadId: entityType === 'lead' ? internalId : null,
                });
                totalEngagementIdsCollected++;
              }
            }

            after = assocs.paging?.next?.after;
            pageCount++;

            if (pageCount >= MAX_ASSOCIATION_PAGES) {
              log(
                `Entity ${crmId} has ${pageCount * 100}+ ${engagementType} associations, truncating`
              );
              break;
            }
          } while (after);
        } catch (error: any) {
          const errorMsg = `Error fetching ${engagementType} associations for ${entityType} ${crmId}: ${error.message}`;
          log(errorMsg);
          errors.push(errorMsg);
        }
      }

      if (totalEngagementIdsCollected >= MAX_TOTAL_ENGAGEMENTS) break;
    }

    // -----------------------------------------------------------------------
    // For Phoenix: also collect from associated contacts
    // -----------------------------------------------------------------------
    if (entityType === 'deal' && includeAssociatedLeadActivities && contactCrmMap.size > 0) {
      const contactCrmIds = Array.from(contactCrmMap.keys());
      const contactBatches = chunk(contactCrmIds, ENTITY_BATCH_SIZE);

      log(
        `Phase 2: Also collecting ${engagementType} from ${contactCrmIds.length} associated contacts`
      );

      for (const batch of contactBatches) {
        for (const crmId of batch) {
          if (totalEngagementIdsCollected >= MAX_TOTAL_ENGAGEMENTS) break;

          try {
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

              for (const assoc of assocs.results || []) {
                const leadId = contactCrmMap.get(crmId)!;
                const existing = engagementMappings.get(assoc.id);

                if (existing) {
                  // Merge: add lead link to existing mapping (may already have deal_id)
                  existing.leadId = existing.leadId || leadId;
                } else {
                  engagementMappings.set(assoc.id, {
                    dealId: null,
                    leadId: leadId,
                  });
                  totalEngagementIdsCollected++;
                }
              }

              after = assocs.paging?.next?.after;
              pageCount++;

              if (pageCount >= MAX_ASSOCIATION_PAGES) {
                log(
                  `Contact ${crmId} has ${pageCount * 100}+ ${engagementType} associations, truncating`
                );
                break;
              }
            } while (after);
          } catch (error: any) {
            const errorMsg = `Error fetching ${engagementType} associations for contact ${crmId}: ${error.message}`;
            log(errorMsg);
            errors.push(errorMsg);
          }
        }

        if (totalEngagementIdsCollected >= MAX_TOTAL_ENGAGEMENTS) break;
      }
    }

    log(`Phase 2: Collected ${engagementMappings.size} unique ${engagementType} engagement IDs`);

    // -----------------------------------------------------------------------
    // Phase 3: Stream-process — batch read + transform + upsert immediately
    // -----------------------------------------------------------------------
    const engagementIds = Array.from(engagementMappings.keys());
    const readBatches = chunk(engagementIds, ENGAGEMENT_READ_BATCH_SIZE);
    const properties = ENGAGEMENT_PROPERTIES[engagementType];
    let typeActivityCount = 0;
    let failedReadBatches = 0;
    const maxFailedReadBatches = Math.max(
      1,
      Math.ceil(readBatches.length * MAX_READ_BATCH_FAILURE_RATE)
    );

    log(
      `Phase 3: Stream-processing ${engagementIds.length} ${engagementType} in ${readBatches.length} batches`
    );

    for (let batchIdx = 0; batchIdx < readBatches.length; batchIdx++) {
      const batch = readBatches[batchIdx];

      try {
        const batchActivityCount = await retryWithBackoff(
          async () => {
            // Batch read from HubSpot
            const result = await hubspot.batchReadEngagements(engagementType, batch, properties);
            const engagements = result.results || [];

            if (result.errors && result.errors.length > 0) {
              log(`${result.errors.length} ${engagementType} failed to fetch in batch ${batchIdx}`);
            }

            // Transform to ActivityInsert records
            const activities: ActivityInsert[] = [];

            for (const engagement of engagements) {
              const mapping = engagementMappings.get(engagement.id);
              if (!mapping) continue;

              const { leadId, dealId } = mapping;
              if (!leadId && !dealId) continue;

              const activity = transformEngagement(
                engagement,
                engagementType,
                workspaceId,
                leadId,
                dealId
              );

              // Apply activity_type_id FK for is_human lookup
              const activityTypeKey = getActivityTypeKey(engagementType, engagement.properties);
              const typeInfo = activityTypeInfo.get(activityTypeKey);
              if (typeInfo) {
                activity.activity_type_id = typeInfo.id;
              }

              activities.push(activity);
            }

            let batchUpsertedCount = 0;
            // Immediately upsert this batch (stream-process, don't accumulate)
            if (activities.length > 0) {
              // If batch is large, chunk the upsert itself
              const upsertBatches = chunk(activities, DB_UPSERT_BATCH_SIZE);
              for (const upsertBatch of upsertBatches) {
                const { error: upsertError } = await supabase
                  .from('activities')
                  .upsert(upsertBatch, {
                    onConflict: 'workspace_id,activity_schema_key',
                    ignoreDuplicates: false,
                  });

                if (upsertError) {
                  const errorMsg = `Error upserting ${engagementType} batch ${batchIdx}: ${upsertError.message}`;
                  log(errorMsg);
                  errors.push(errorMsg);
                } else {
                  batchUpsertedCount += upsertBatch.length;
                }
              }
            }

            return batchUpsertedCount;
          },
          {
            maxRetries: COHORT_BATCH_READ_MAX_RETRIES,
            baseDelayMs: COHORT_BATCH_RETRY_BASE_DELAY_MS,
            maxDelayMs: COHORT_BATCH_RETRY_MAX_DELAY_MS,
            shouldRetry: (error) => isHubSpotRetryableError(error),
            getDelayMs: (_, context) =>
              exponentialBackoffDelayMs(
                context.attempt,
                COHORT_BATCH_RETRY_BASE_DELAY_MS,
                COHORT_BATCH_RETRY_MAX_DELAY_MS
              ),
            onRetry: (error, context) => {
              const message = error instanceof Error ? error.message : String(error);
              log(
                `Retrying ${engagementType} batch ${batchIdx} (${context.attempt + 1}/${context.maxRetries + 1}) in ${context.delayMs}ms: ${message}`
              );
            },
          }
        );

        typeActivityCount += batchActivityCount;
      } catch (error: any) {
        // Explicitly bubble HubSpot 429 so orchestrator retries the whole step.
        if (error instanceof HubSpotRateLimitError) {
          throw error;
        }

        failedReadBatches++;
        const message = error instanceof Error ? error.message : String(error);
        const errorMsg = `Failed ${engagementType} batch ${batchIdx} after retries: ${message}`;
        log(errorMsg);
        errors.push(errorMsg);

        if (failedReadBatches > maxFailedReadBatches) {
          throw new Error(
            `Aborting ${engagementType} hydration: ${failedReadBatches}/${readBatches.length} read batches failed ` +
              `(max allowed ${maxFailedReadBatches}).`
          );
        }
      }

      // Log progress every 10 batches
      if ((batchIdx + 1) % 10 === 0 || batchIdx === readBatches.length - 1) {
        log(
          `Phase 3: ${engagementType} progress: ${batchIdx + 1}/${readBatches.length} batches, ${typeActivityCount} activities`
        );
      }
    }

    engagementBreakdown[engagementType] = typeActivityCount;
    totalActivitiesSynced += typeActivityCount;
    log(`Completed ${engagementType}: ${typeActivityCount} activities synced`);
  }

  // ===========================================================================
  // PHASE 4: Return results
  // ===========================================================================
  log(
    `Completed all types: ${totalActivitiesSynced} total activities synced for ${entityCrmMap.size} entities`
  );

  return {
    activitiesSynced: totalActivitiesSynced,
    entitiesProcessed: entityCrmMap.size,
    engagementBreakdown,
    errors,
  };
}

// =============================================================================
// TIMESTAMP RECOMPUTATION
// =============================================================================

/**
 * Recompute entity-level timestamp fields for specific cohort entities.
 *
 * The nightly `compute-activity-timestamps` job only updates active entities:
 *   - Deals: is_active_sync = true
 *   - Leads: is_active_lead = true OR is_deal_associated = true
 *
 * Resurrection cohort entities are intentionally inactive. After fetching fresh
 * activities, their entity-level fields (last_activity_at, last_human_activity_at,
 * next_task_at) need to be updated for accurate fast-filter evaluation and LLM context.
 *
 * This function runs targeted SQL scoped to the specific entity IDs only.
 * It does NOT modify the nightly compute function or affect active entities.
 *
 * @param params.workspaceId - Workspace ID
 * @param params.entityType - 'deal' or 'lead'
 * @param params.entityIds - Internal DB UUIDs of cohort entities
 * @returns Count of entities updated
 */
export async function recomputeTimestampsForEntities(params: {
  workspaceId: string;
  entityType: 'deal' | 'lead';
  entityIds: string[];
}): Promise<{ updatedCount: number }> {
  const { workspaceId, entityType, entityIds } = params;

  if (entityIds.length === 0) {
    return { updatedCount: 0 };
  }

  const log = (msg: string) =>
    console.log(`[recompute-timestamps] [workspace:${workspaceId.slice(0, 8)}] ${msg}`);

  const supabase = await createWorkspaceScopedClient(workspaceId);
  const table = entityType === 'deal' ? 'deals' : 'leads';
  const fkColumn = entityType === 'deal' ? 'deal_id' : 'lead_id';

  log(`Recomputing timestamps for ${entityIds.length} ${entityType}s`);

  let updatedCount = 0;

  // Process in chunks to avoid oversized queries
  const idBatches = chunk(entityIds, DB_QUERY_BATCH_SIZE);

  for (const batch of idBatches) {
    // 1. Compute last_activity_at: MAX(activity_timestamp)
    const lastActivityData = await fetchAllRows<any>((from, to) =>
      supabase
        .from('activities')
        .select(`${fkColumn}, activity_timestamp`)
        .eq('workspace_id', workspaceId)
        .in(fkColumn, batch)
        .order('activity_timestamp', { ascending: false })
        .range(from, to)
    );

    // Group by entity to find max timestamp
    const lastActivityMap = new Map<string, string>();
    for (const row of lastActivityData) {
      const entityId = row[fkColumn] as string;
      if (entityId && !lastActivityMap.has(entityId)) {
        lastActivityMap.set(entityId, row.activity_timestamp);
      }
    }

    // 2. Compute last_human_activity_at: MAX(activity_timestamp) WHERE is_human_computed = true
    // We need to join with activity_types via the activities_with_is_human view logic
    // Since we can't easily do the join in supabase-js, we use activity_type_id → is_human
    const humanActivityData = await fetchAllRows<any>((from, to) =>
      supabase
        .from('activities')
        .select(`${fkColumn}, activity_timestamp, activity_type_id`)
        .eq('workspace_id', workspaceId)
        .in(fkColumn, batch)
        .order('activity_timestamp', { ascending: false })
        .range(from, to)
    );

    // Load activity types is_human mapping
    const { data: activityTypes } = await supabase
      .from('activity_types')
      .select('id, is_human')
      .eq('workspace_id', workspaceId);

    const isHumanMap = new Map<string, boolean>();
    for (const at of activityTypes || []) {
      isHumanMap.set(at.id, at.is_human === true);
    }

    const lastHumanActivityMap = new Map<string, string>();
    for (const row of humanActivityData) {
      const entityId = row[fkColumn] as string;
      if (!entityId || lastHumanActivityMap.has(entityId)) continue;
      // Check if this activity type is human
      const isHuman = row.activity_type_id ? isHumanMap.get(row.activity_type_id) : false;
      if (isHuman) {
        lastHumanActivityMap.set(entityId, row.activity_timestamp);
      }
    }

    // 3. Compute next_task_at: MIN(due_date) for incomplete future tasks
    const now = new Date().toISOString();
    const taskData = await fetchAllRows<any>((from, to) =>
      supabase
        .from('activities')
        .select(`${fkColumn}, metadata`)
        .eq('workspace_id', workspaceId)
        .eq('activity_category', 'task')
        .in(fkColumn, batch)
        .range(from, to)
    );

    const nextTaskMap = new Map<string, string>();
    for (const row of taskData) {
      const entityId = row[fkColumn] as string;
      if (!entityId) continue;

      const metadata = row.metadata as Record<string, any> | null;
      if (!metadata) continue;

      const dueDate = metadata.due_date as string | undefined;
      const isCompleted = metadata.is_completed === true;

      if (dueDate && !isCompleted && dueDate > now) {
        const existing = nextTaskMap.get(entityId);
        if (!existing || dueDate < existing) {
          nextTaskMap.set(entityId, dueDate);
        }
      }
    }

    // 4. Update entities in batch
    // Always set all three fields (including null) so stale values are cleared
    // when an entity no longer has qualifying activities.
    for (const entityId of batch) {
      const updates: Record<string, any> = {
        last_activity_at: lastActivityMap.get(entityId) || null,
        last_human_activity_at: lastHumanActivityMap.get(entityId) || null,
        next_task_at: nextTaskMap.get(entityId) || null,
      };

      const { error } = await supabase.from(table).update(updates).eq('id', entityId);

      if (error) {
        log(`Error updating timestamps for ${entityType} ${entityId}: ${error.message}`);
      } else {
        updatedCount++;
      }
    }
  }

  log(`Recomputed timestamps for ${updatedCount} ${entityType}s`);
  return { updatedCount };
}
