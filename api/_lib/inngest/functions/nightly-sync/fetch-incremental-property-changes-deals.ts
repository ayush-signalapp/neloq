/**
 * Fetch Incremental Property Changes for Deals - Nightly Sync
 *
 * Fetches property history changes since the last sync for:
 * - dealstage -> deal_stage_change activities
 * - amount -> amount_change activities
 * - closedate -> close_date_change activities
 *
 * Uses HubSpot's propertiesWithHistory API parameter.
 * Only includes changes that occurred AFTER lastSyncAt.
 */

import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { chunk, fetchAllRows } from '../initial-sync/utils.js';
import type { ActivityInsert } from '../initial-sync/types.js';
import { evaluateValueOperator } from '../../../shared/operators/index.js';
import {
  matchesScopeDateFilter,
  resolveScopeFilterField,
  type ScopeCustomFilter,
  type ScopeDateFilter,
} from './scope-filters.js';

// =============================================================================
// TYPES
// =============================================================================

interface FetchIncrementalPropertyChangesDealsResult {
  propertyChangeCount: number;
  stageChanges: number;
  amountChanges: number;
  closeDateChanges: number;
  pipelineChanges: number;
  dealsReEvaluated: number;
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

interface PipelineScope {
  active_stages?: string[];
  date_filters?: ScopeDateFilter[];
  custom_filters?: ScopeCustomFilter[];
}

// =============================================================================
// CONSTANTS
// =============================================================================

const BATCH_SIZE = 50; // HubSpot batch limit for property history reads (lower than the standard 100)
const HISTORY_PROPERTIES = ['dealstage', 'amount', 'closedate', 'pipeline'];
const BASIC_PROPERTIES = ['dealname', 'pipeline'];
const FIELD_TO_COLUMN: Record<string, string> = {
  dealstage: 'stage',
  stage: 'stage',
  pipeline: 'pipeline',
  hs_lastmodifieddate: 'last_modified_at',
  closedate: 'close_date',
  close_date: 'close_date',
  createdate: 'created_at',
  created_at: 'created_at',
  amount: 'amount',
  hubspot_owner_id: 'owner_id',
  owner_id: 'owner_id',
  dealname: 'deal_name',
  deal_name: 'deal_name',
};
const WARNED_UNSUPPORTED_DATE_FIELDS = new Set<string>();
const WARNED_UNSUPPORTED_CUSTOM_FIELDS = new Set<string>();

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export async function fetchIncrementalPropertyChangesDeals(
  workspaceId: string,
  lastSyncAt: string
): Promise<FetchIncrementalPropertyChangesDealsResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  // Get all active deals (with current pipeline for change detection)
  // Uses fetchAllRows to paginate past PostgREST's 1,000-row default limit
  // Note: is_active_sync and close_date_push_count added via migration - use any cast
  const deals = await fetchAllRows<{
    id: string;
    crm_id: string;
    close_date_push_count: number | null;
    pipeline: string | null;
  }>((from, to) =>
    (
      supabase
        .from('deals')
        .select('id, crm_id, close_date_push_count, pipeline')
        .eq('workspace_id', workspaceId) as any
    )
      .eq('is_active_sync', true)
      .range(from, to)
  );

  if (deals.length === 0) {
    console.log(`[Incremental Property Changes Deals] No active deals found`);
    return {
      propertyChangeCount: 0,
      stageChanges: 0,
      amountChanges: 0,
      closeDateChanges: 0,
      pipelineChanges: 0,
      dealsReEvaluated: 0,
    };
  }

  const crmIdToDeal = new Map(
    deals.map((d) => [
      d.crm_id,
      { id: d.id, closeDatePushCount: d.close_date_push_count || 0, currentPipeline: d.pipeline },
    ])
  );
  const crmIds = deals.map((d) => d.crm_id);
  const lastSyncTimestamp = new Date(lastSyncAt).getTime();

  console.log(`[Incremental Property Changes Deals] Processing ${crmIds.length} deals`);

  let totalPropertyChanges = 0;
  let stageChanges = 0;
  let amountChanges = 0;
  let closeDateChanges = 0;
  let pipelineChanges = 0;
  let dealsReEvaluated = 0;

  // Track deals with close date changes for push count updates
  const closeDatePushUpdates = new Map<string, number>();
  // Track deals with pipeline changes for re-evaluation
  const pipelineChangeDeals = new Map<string, string>(); // dealId -> newPipelineId

  // Process in batches
  const batches = chunk(crmIds, BATCH_SIZE);

  for (const [batchIndex, batch] of batches.entries()) {
    const response = await hubspot.batchReadDealsWithHistory(
      batch,
      BASIC_PROPERTIES,
      HISTORY_PROPERTIES
    );

    const records = response.results || [];
    const activitiesToInsert: ActivityInsert[] = [];

    for (const record of records) {
      const dealInfo = crmIdToDeal.get(record.id);
      if (!dealInfo) continue;

      const historyData = record.propertiesWithHistory || {};

      // Process dealstage history
      const stageHistory = historyData['dealstage'] || [];
      for (const change of stageHistory) {
        if (!change.value || !change.timestamp) continue;

        // Only include changes since last sync
        const changeTimestamp = new Date(change.timestamp).getTime();
        if (changeTimestamp < lastSyncTimestamp) continue;

        activitiesToInsert.push(
          createPropertyChangeActivity({
            workspaceId,
            dealId: dealInfo.id,
            recordCrmId: record.id,
            propertyName: 'dealstage',
            propertyLabel: 'Deal stage',
            activityCategory: 'deal_stage_change',
            change,
          })
        );
        stageChanges++;
      }

      // Process amount history
      const amountHistory = historyData['amount'] || [];
      for (const change of amountHistory) {
        if (!change.timestamp) continue; // amount can be empty string or null

        // Only include changes since last sync
        const changeTimestamp = new Date(change.timestamp).getTime();
        if (changeTimestamp < lastSyncTimestamp) continue;

        activitiesToInsert.push(
          createPropertyChangeActivity({
            workspaceId,
            dealId: dealInfo.id,
            recordCrmId: record.id,
            propertyName: 'amount',
            propertyLabel: 'Deal amount',
            activityCategory: 'amount_change',
            change,
          })
        );
        amountChanges++;
      }

      // Process closedate history
      const closeDateHistory = historyData['closedate'] || [];
      let closeDateChangeCount = 0;
      for (const change of closeDateHistory) {
        if (!change.timestamp) continue;

        // Only include changes since last sync
        const changeTimestamp = new Date(change.timestamp).getTime();
        if (changeTimestamp < lastSyncTimestamp) continue;

        activitiesToInsert.push(
          createPropertyChangeActivity({
            workspaceId,
            dealId: dealInfo.id,
            recordCrmId: record.id,
            propertyName: 'closedate',
            propertyLabel: 'Close date',
            activityCategory: 'close_date_change',
            change,
          })
        );
        closeDateChangeCount++;
        closeDateChanges++;
      }

      // Track close date push count updates
      if (closeDateChangeCount > 0) {
        const newPushCount = dealInfo.closeDatePushCount + closeDateChangeCount;
        closeDatePushUpdates.set(dealInfo.id, newPushCount);
      }

      // Process pipeline history - detect pipeline changes
      const pipelineHistory = historyData['pipeline'] || [];
      for (const change of pipelineHistory) {
        if (!change.value || !change.timestamp) continue;

        // Only include changes since last sync
        const changeTimestamp = new Date(change.timestamp).getTime();
        if (changeTimestamp < lastSyncTimestamp) continue;

        // Check if this is a real pipeline change (new value differs from current)
        // Track the most recent pipeline change for this deal
        if (change.value !== dealInfo.currentPipeline) {
          activitiesToInsert.push(
            createPropertyChangeActivity({
              workspaceId,
              dealId: dealInfo.id,
              recordCrmId: record.id,
              propertyName: 'pipeline',
              propertyLabel: 'Pipeline',
              activityCategory: 'pipeline_change',
              change,
            })
          );
          pipelineChanges++;

          // Track for re-evaluation (only the latest pipeline)
          pipelineChangeDeals.set(dealInfo.id, change.value);
        }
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
          `[Incremental Property Changes Deals] Failed upserting batch ${batchIndex}: ${error.message}`
        );
      }

      totalPropertyChanges += activitiesToInsert.length;
    }
  }

  // Update close_date_push_count for deals with close date changes
  // Note: close_date_push_count and close_date_changed_at added via migration - use any cast
  if (closeDatePushUpdates.size > 0) {
    for (const [dealId, newPushCount] of closeDatePushUpdates) {
      const { error } = await supabase
        .from('deals')
        .update({
          close_date_push_count: newPushCount,
          close_date_changed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as any)
        .eq('id', dealId);

      if (error) {
        console.warn(
          `[Incremental Property Changes Deals] Error updating push count for deal ${dealId}:`,
          error
        );
      }
    }
    console.log(
      `[Incremental Property Changes Deals] Updated close_date_push_count for ${closeDatePushUpdates.size} deals`
    );
  }

  // Re-evaluate deals that changed pipelines against new pipeline's rules
  if (pipelineChangeDeals.size > 0) {
    dealsReEvaluated = await reEvaluateDealsForPipelineChange(
      supabase,
      workspaceId,
      pipelineChangeDeals
    );
    console.log(
      `[Incremental Property Changes Deals] Re-evaluated ${dealsReEvaluated} deals after pipeline change`
    );
  }

  console.log(
    `[Incremental Property Changes Deals] Synced ${totalPropertyChanges} property changes (stage: ${stageChanges}, amount: ${amountChanges}, closeDate: ${closeDateChanges}, pipeline: ${pipelineChanges})`
  );

  return {
    propertyChangeCount: totalPropertyChanges,
    stageChanges,
    amountChanges,
    closeDateChanges,
    pipelineChanges,
    dealsReEvaluated,
  };
}

/**
 * Create an activity record for a property change
 */
function createPropertyChangeActivity({
  workspaceId,
  dealId,
  recordCrmId,
  propertyName,
  propertyLabel,
  activityCategory,
  change,
}: {
  workspaceId: string;
  dealId: string;
  recordCrmId: string;
  propertyName: string;
  propertyLabel: string;
  activityCategory: 'deal_stage_change' | 'amount_change' | 'close_date_change' | 'pipeline_change';
  change: PropertyHistoryEntry;
}): ActivityInsert {
  // Create a unique schema key using record ID and timestamp
  const timestampMs = new Date(change.timestamp).getTime();
  const schemaKey = `HUBSPOT_${activityCategory.toUpperCase()}_${recordCrmId}_${timestampMs}`;

  // Format the value for display
  let displayValue = change.value;
  if (propertyName === 'amount' && change.value) {
    displayValue = `$${parseFloat(change.value).toLocaleString()}`;
  } else if (propertyName === 'closedate' && change.value) {
    displayValue = new Date(parseInt(change.value, 10)).toLocaleDateString();
  }

  // Note: is_human is derived dynamically via activities_with_is_human view.
  // System activities (property changes) have activity_type_id = NULL, which defaults to is_human = false
  return {
    workspace_id: workspaceId,
    lead_id: null,
    deal_id: dealId,
    activity_category: activityCategory,
    activity_schema_key: schemaKey,
    activity_timestamp: change.timestamp,
    activity_notes: `${propertyLabel} changed to: ${displayValue || '(empty)'}`,
    integration_name: 'hubspot',
    metadata: {
      property: propertyName,
      value: change.value,
      sourceType: change.sourceType || null,
      sourceId: change.sourceId || null,
    },
  };
}

/**
 * Re-evaluate deals that changed pipelines against the new pipeline's agent rules
 *
 * Steps:
 * 1. Check if new pipeline is in scope (has an agent_configuration with agent_type = 'active_deal_guardian')
 * 2. If pipeline is in scope, fetch the new pipeline's agent rules
 * 3. Evaluate deal against the new pipeline's rules (active_stages, date_filters, custom_filters)
 * 4. Update is_active_sync and pipeline_changed_at accordingly
 */
async function reEvaluateDealsForPipelineChange(
  supabase: any,
  workspaceId: string,
  pipelineChangeDeals: Map<string, string> // dealId -> newPipelineId
): Promise<number> {
  let reEvaluatedCount = 0;

  if (pipelineChangeDeals.size === 0) {
    return reEvaluatedCount;
  }

  // Get all active_deal_guardian agent configurations for this workspace
  const { data: agentConfigs } = await supabase
    .from('agent_configurations')
    .select('id, pipeline_id, configuration')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', 'active_deal_guardian');

  if (!agentConfigs || agentConfigs.length === 0) {
    console.log(
      `[Pipeline Re-evaluation] No active_deal_guardian agent configs found, skipping re-evaluation`
    );
    return reEvaluatedCount;
  }

  // Build a map of pipeline_id -> agent configuration
  const pipelineToConfig = new Map<string, any>();
  for (const config of agentConfigs) {
    const configData =
      (config.configuration as { scope?: { is_active?: boolean }; is_active?: boolean }) || {};
    const scope = configData.scope || {};
    const isActive = configData.is_active !== false && scope.is_active !== false;
    if (isActive && config.pipeline_id) {
      pipelineToConfig.set(config.pipeline_id, config);
    }
  }

  // Process each deal that changed pipeline
  for (const [dealId, newPipelineId] of pipelineChangeDeals) {
    try {
      // Check if new pipeline is in any active scope
      const agentConfig = pipelineToConfig.get(newPipelineId);

      if (!agentConfig) {
        // New pipeline is not in any active scope - deactivate the deal
        const { error } = await supabase
          .from('deals')
          .update({
            is_active_sync: false,
            pipeline: newPipelineId,
            pipeline_changed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          } as any)
          .eq('id', dealId);

        if (!error) {
          reEvaluatedCount++;
          console.log(
            `[Pipeline Re-evaluation] Deal ${dealId}: Pipeline ${newPipelineId} not in scope, deactivated`
          );
        }
        continue;
      }

      // New pipeline is in scope - evaluate against pipeline rules
      const configuration =
        (agentConfig.configuration as { scope?: PipelineScope } | null)?.scope || {};

      // Get current deal data for evaluation
      const { data: deal } = await supabase
        .from('deals')
        .select(
          'stage, close_date, created_at, last_modified_at, amount, owner_id, deal_name, pipeline'
        )
        .eq('id', dealId)
        .single();

      if (!deal) continue;

      const qualifiesUnderScope = dealMatchesScopeFilters(
        deal as Record<string, unknown>,
        configuration
      );
      if (!qualifiesUnderScope) {
        const { error } = await supabase
          .from('deals')
          .update({
            is_active_sync: false,
            pipeline: newPipelineId,
            pipeline_changed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          } as any)
          .eq('id', dealId);

        if (!error) {
          reEvaluatedCount++;
          console.log(
            `[Pipeline Re-evaluation] Deal ${dealId}: no longer matches full scope filters, deactivated`
          );
        }
        continue;
      }

      // Deal qualifies under new pipeline rules - keep active and update pipeline info
      const { error } = await supabase
        .from('deals')
        .update({
          is_active_sync: true,
          pipeline: newPipelineId,
          pipeline_changed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as any)
        .eq('id', dealId);

      if (!error) {
        reEvaluatedCount++;
        console.log(
          `[Pipeline Re-evaluation] Deal ${dealId}: Qualifies under new pipeline ${newPipelineId}, kept active`
        );
      }
    } catch (error) {
      console.warn(`[Pipeline Re-evaluation] Error re-evaluating deal ${dealId}:`, error);
    }
  }

  return reEvaluatedCount;
}

export function dealMatchesScopeFilters(
  deal: Record<string, unknown>,
  scope: PipelineScope
): boolean {
  const activeStages = scope.active_stages || [];
  if (activeStages.length > 0) {
    const currentStage = typeof deal.stage === 'string' ? deal.stage : null;
    if (!currentStage || !activeStages.includes(currentStage)) {
      return false;
    }
  }

  if (scope.date_filters && scope.date_filters.length > 0) {
    for (const filter of scope.date_filters) {
      if (
        !matchesScopeDateFilter(
          deal,
          filter,
          FIELD_TO_COLUMN,
          WARNED_UNSUPPORTED_DATE_FIELDS,
          'pipeline-re-evaluation-deals'
        )
      ) {
        return false;
      }
    }
  }

  if (scope.custom_filters && scope.custom_filters.length > 0) {
    for (const filter of scope.custom_filters) {
      const filterField = resolveScopeFilterField(filter);
      if (!filterField) continue;

      const columnName = FIELD_TO_COLUMN[filterField] || filterField;
      if (!(columnName in deal)) {
        const warnKey = `${filterField}->${columnName}`;
        if (!WARNED_UNSUPPORTED_CUSTOM_FIELDS.has(warnKey)) {
          WARNED_UNSUPPORTED_CUSTOM_FIELDS.add(warnKey);
          console.warn(
            '[pipeline-re-evaluation-deals] Unsupported custom filter field cannot be evaluated locally',
            {
              field: filterField,
              columnName,
            }
          );
        }
        return false;
      }

      const entityValue = (deal as any)[columnName] ?? null;
      if (!evaluateValueOperator(entityValue, filter.operator, filter.value)) {
        return false;
      }
    }
  }

  return true;
}
