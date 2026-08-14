/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Resurrection Agent Orchestrator
 *
 * Specialized orchestrator for Phoenix (deal resurrection) and Ember (lead resurrection) agents.
 *
 * This orchestrator handles:
 * 1. Loading cohort and rule set configuration
 * 2. Syncing cohort entities from HubSpot (with entity-level freshness optimization)
 * 3. Fetching fresh activities for resurrection entities
 * 4. For Phoenix: fetching associated contacts and their activities
 * 5. Applying fast filters (attribute, activity, exclusions) in DB
 * 6. Creating agent run record
 * 7. Chunking filtered entities for parallel LLM processing
 * 8. Emitting chunk process events
 *
 * The evaluation order is optimized to minimize LLM costs:
 * Fast filters first (code-based) -> LLM filters last (expensive)
 */

import { initSentry, Sentry } from '../../../sentry.js';
import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';

import {
  syncDealCohortByProvider,
  syncLeadCohortByProvider,
  syncDealContactsForCohortByProvider,
} from '../../../crm/resurrection-dispatch.js';
import {
  batchEvaluateFastFilters,
  type ResurrectionRuleSetConfig,
} from '../../../agents/resurrection/index.js';
import { normalizeRuleSetConfig } from '../../../agents/resurrection/normalize-rule-set.js';
import { mapValueToSegment } from '../../../cohort-snapshot/segments.js';
import type {
  ResurrectionRunRequestedEventData,
  PhoenixChunkProcessEventData,
  EmberChunkProcessEventData,
  CohortCriteria,
} from '../../../agents/resurrection/types.js';
import type { RunStatus } from '../../../../../types/agents';
import { buildChunkDispatchLifecycleResult } from './lifecycle.js';
import { fetchAllRows } from '../initial-sync/utils.js';

// =============================================================================
// CONSTANTS
// =============================================================================

/**
 * Chunk size for resurrection processing.
 * Smaller than active agent chunks since each entity requires LLM call.
 */
const RESURRECTION_CHUNK_SIZE = 50;

/**
 * Batch size for deal contact sync steps.
 * Each batch resolves associations for this many deals via HubSpot batch API.
 */
const CONTACT_SYNC_BATCH_SIZE = 500;

// =============================================================================
// EVENT TYPES
// =============================================================================

type _ResurrectionEvents = {
  'resurrection/run-requested': { data: ResurrectionRunRequestedEventData };
  'phoenix/chunk-process': { data: PhoenixChunkProcessEventData };
  'ember/chunk-process': { data: EmberChunkProcessEventData };
};

// =============================================================================
// ORCHESTRATOR FUNCTION
// =============================================================================

export const resurrectionOrchestrator = inngest.createFunction(
  {
    id: 'resurrection-orchestrator',
    concurrency: {
      limit: 3,
      key: 'event.data.workspaceId',
    },
    retries: 3,
    onFailure: async ({ event, error }) => {
      initSentry();

      const failureData = (event.data as any)?.event?.data || (event.data as any);
      const workspaceId = failureData?.workspaceId as string | undefined;
      const agentRunId = failureData?.agentRunId as string | undefined;
      const resurrectionCohortId = failureData?.resurrectionCohortId as string | undefined;

      if (!workspaceId) {
        console.error('[resurrection-orchestrator] onFailure missing workspaceId');
        return;
      }

      const supabase = await createWorkspaceScopedClient(workspaceId);

      const runContext = await markAgentRunFailed({
        supabase,
        workspaceId,
        agentRunId,
      });

      await markResurrectionSnapshotFailed({
        supabase,
        workspaceId,
        resurrectionCohortId: runContext.resurrectionCohortId || resurrectionCohortId || null,
        agentRunId: runContext.agentRunId || agentRunId || null,
        runStartedAt: runContext.runStartedAt || null,
      });

      // Emit failure event for email notification
      const resolvedAgentRunId = runContext.agentRunId || agentRunId;
      if (resolvedAgentRunId) {
        await inngest.send({
          name: 'resurrection/run-failed',
          data: {
            workspaceId,
            agentRunId: resolvedAgentRunId,
            resurrectionCohortId:
              runContext.resurrectionCohortId || resurrectionCohortId || undefined,
            agentType: null,
          },
        });
      }

      console.error(
        `[resurrection-orchestrator] Failed for workspace ${workspaceId}, run ${agentRunId || 'unknown'}:`,
        error.message
      );

      Sentry.captureException(error, {
        tags: { inngest_function: 'resurrection-orchestrator' },
        extra: { workspaceId, agentRunId: resolvedAgentRunId || agentRunId, resurrectionCohortId },
      });
      await Sentry.flush(2000);
    },
  },
  { event: 'resurrection/run-requested' },
  async ({ event, step }) => {
    const {
      workspaceId,
      agentConfigurationId,
      resurrectionCohortId,
      cohortName,
      triggeredByUserId,
      agentRunId,
    } = event.data;

    const supabase = await createWorkspaceScopedClient(workspaceId);
    const startTime = Date.now();

    console.log(`[resurrection-orchestrator] Starting run for cohort: ${cohortName}`);

    // -------------------------------------------------------------------------
    // Step 1: Load cohort and agent configuration
    // -------------------------------------------------------------------------
    interface LoadConfigResult {
      cohort: {
        id: string;
        agent_type: string;
        segment: string | null;
        period: string | null;
        filter_criteria: Record<string, any> | null;
        rule_set_ids: string[] | null;
        cohort_snapshot_ids: string[] | null;
        cohort_selections: any[] | null;
      };
      agentConfig: { id: string };
      ruleSetConfig: ResurrectionRuleSetConfig;
      crmProvider: string | null;
      snapshotsById: Record<string, any>;
    }

    const {
      cohort,
      agentConfig: _agentConfig,
      ruleSetConfig,
      crmProvider,
      snapshotsById,
    } = await step.run('load-config', async (): Promise<LoadConfigResult> => {
      return Sentry.startSpan(
        { name: 'resurrection.load_config', op: 'inngest.step' },
        async (span) => {
          // Load cohort
          const { data: cohortData, error: cohortError } = await supabase
            .from('resurrection_cohorts')
            .select('*')
            .eq('id', resurrectionCohortId)
            .single();

          if (cohortError || !cohortData) {
            throw new Error(`Cohort not found: ${resurrectionCohortId}`);
          }

          // Load agent configuration
          const { data: configData, error: configError } = await supabase
            .from('agent_configurations')
            .select('*')
            .eq('id', agentConfigurationId)
            .single();

          if (configError || !configData) {
            throw new Error(`Agent configuration not found: ${agentConfigurationId}`);
          }

          // Load rule set (single rule set per run for now)
          const ruleSetIds = (cohortData.rule_set_ids as string[] | null) || [];
          if (ruleSetIds.length === 0) {
            throw new Error('No rule set configured for cohort');
          }

          const { data: ruleSetData, error: ruleSetError } = await supabase
            .from('resurrection_rule_sets')
            .select('*')
            .eq('id', ruleSetIds[0])
            .single();

          if (ruleSetError || !ruleSetData) {
            throw new Error(`Rule set not found: ${ruleSetIds[0]}`);
          }

          // Safely cast the rule set config from Json
          const config = ruleSetData.config as unknown as ResurrectionRuleSetConfig;

          const { data: integration } = await supabase
            .from('integrations')
            .select('provider')
            .eq('workspace_id', workspaceId)
            .eq('is_active', true)
            .in('provider', ['hubspot', 'pipedrive', 'salesforce'])
            .or('category.eq.crm,category.is.null')
            .single();

          const cohortSelections = (cohortData.cohort_selections as any[]) || [];
          const snapshotIds = Array.isArray(cohortData.cohort_snapshot_ids)
            ? cohortData.cohort_snapshot_ids
            : [];
          const selectionSnapshotIds = cohortSelections
            .map((s) => s?.snapshot_id)
            .filter((id: any): id is string => typeof id === 'string' && id.length > 0);
          const uniqueSnapshotIds = Array.from(new Set([...snapshotIds, ...selectionSnapshotIds]));

          const snapshotsById: Record<string, any> = {};
          if (uniqueSnapshotIds.length > 0) {
            const { data: snapshots } = await supabase
              .from('cohort_snapshots')
              .select(
                'id, segment_metadata, value_percentiles, snapshot_date, y_axis, x_axis, group_by, date_range, pipeline_id'
              )
              .in('id', uniqueSnapshotIds);

            for (const snap of snapshots || []) {
              snapshotsById[snap.id] = snap;
            }
          }

          span.setAttribute('crm_provider', integration?.provider ?? 'none');
          span.setAttribute('agent_type', cohortData.agent_type);

          return {
            cohort: {
              id: cohortData.id,
              agent_type: cohortData.agent_type,
              segment: cohortData.segment,
              period: cohortData.period,
              filter_criteria: cohortData.filter_criteria as Record<string, any> | null,
              rule_set_ids: ruleSetIds,
              cohort_snapshot_ids: cohortData.cohort_snapshot_ids as string[] | null,
              cohort_selections: cohortSelections,
            },
            agentConfig: { id: configData.id },
            ruleSetConfig: config,
            crmProvider: integration?.provider ?? null,
            snapshotsById,
          };
        }
      ); // end Sentry.startSpan
    });

    // Cast ruleSetConfig to proper type (step.run wraps return in Jsonify which makes properties optional)
    const typedRuleSetConfig = ruleSetConfig as ResurrectionRuleSetConfig;
    const normalizedCrmProvider =
      typeof crmProvider === 'string' ? crmProvider.trim().toLowerCase() : null;

    if (!normalizedCrmProvider) {
      throw new Error(
        `[resurrection-orchestrator] No active CRM provider for workspace ${workspaceId}`
      );
    }

    // Determine entity type from agent_type
    const isPhoenix = cohort.agent_type === 'deal_resurrection';
    const entityType: 'deal' | 'lead' = isPhoenix ? 'deal' : 'lead';
    const selections = normalizeCohortSelections(cohort);
    const normalizedRuleSetConfig = normalizeRuleSetConfig(typedRuleSetConfig, {
      provider: normalizedCrmProvider,
      entityType,
    }) as ResurrectionRuleSetConfig;

    // -------------------------------------------------------------------------
    // Step 2: Sync cohort entities from HubSpot (always, with entity-level freshness)
    // -------------------------------------------------------------------------
    for (let i = 0; i < selections.length; i++) {
      const selection = selections[i];
      await step.run(`sync-cohort-selection-${i}`, async () => {
        return Sentry.startSpan(
          { name: 'resurrection.sync_cohort_selection', op: 'inngest.step' },
          async (span) => {
            span.setAttribute('selection_index', i);
            span.setAttribute('total_selections', selections.length);

            console.log(
              `[resurrection-orchestrator] Syncing selection ${i + 1}/${selections.length} via provider: ${normalizedCrmProvider}`
            );
            const segmentTag = `cohort_${resurrectionCohortId.slice(0, 8)}`;
            const criteria: CohortCriteria = {
              segment: selection.segment_label || selection.segment_id || '',
              period: selection.period_label || '',
              pipeline: selection.pipeline_id || undefined,
              segmentId: selection.segment_id,
              segmentLabel: selection.segment_label,
              periodStart: selection.period_start,
              periodEnd: selection.period_end,
              periodLabel: selection.period_label,
              yAxis: selection.y_axis,
              xAxis: selection.x_axis,
              pipelineId: selection.pipeline_id,
            };

            let syncResult;
            if (isPhoenix) {
              syncResult = await syncDealCohortByProvider({
                provider: normalizedCrmProvider,
                workspaceId,
                criteria,
                segmentTag,
              });
            } else {
              syncResult = await syncLeadCohortByProvider({
                provider: normalizedCrmProvider,
                workspaceId,
                criteria,
                segmentTag,
              });
            }

            span.setAttribute('entities_found_in_crm', syncResult.totalFromCrm);
            span.setAttribute('entities_upserted', syncResult.upsertedCount);
            span.setAttribute('entities_skipped_fresh', syncResult.skippedFreshCount);

            console.log(
              `[resurrection-orchestrator] Synced selection ${i + 1}/${selections.length}: ` +
                `${syncResult.totalFromCrm} in CRM, ${syncResult.upsertedCount} upserted, ` +
                `${syncResult.skippedFreshCount} skipped (fresh)`
            );

            return syncResult;
          }
        );
      });
    }

    // Load existing entity IDs from database based on selections
    const entityIds = await step.run('load-existing-entities', async (): Promise<string[]> => {
      return Sentry.startSpan(
        { name: 'resurrection.load_entities', op: 'inngest.step' },
        async (span) => {
          let result: string[];

          if (selections.length > 0) {
            result = await loadEntityIdsForSelections({
              supabase,
              workspaceId,
              entityType,
              selections,
              snapshotsById,
            });
          } else if (isPhoenix) {
            // Legacy fallback for older cohorts without selections (paginated)
            const segmentCandidates = buildSegmentCandidates(
              cohort.segment,
              cohort.filter_criteria
            );
            const data = await fetchAllRows<{ id: string }>((from, to) => {
              let q = supabase.from('deals').select('id').eq('workspace_id', workspaceId);

              if (segmentCandidates.length === 1) {
                q = q.eq('stage', segmentCandidates[0]);
              } else if (segmentCandidates.length > 1) {
                q = q.in('stage', segmentCandidates);
              }

              return q.range(from, to);
            });

            result = data.map((e) => e.id);
          } else {
            const segmentCandidates = buildSegmentCandidates(
              cohort.segment,
              cohort.filter_criteria
            );
            const data = await fetchAllRows<{ id: string }>((from, to) => {
              let q = supabase.from('leads').select('id').eq('workspace_id', workspaceId);

              if (segmentCandidates.length === 1) {
                q = q.eq('status', segmentCandidates[0]);
              } else if (segmentCandidates.length > 1) {
                q = q.in('status', segmentCandidates);
              }

              return q.range(from, to);
            });

            result = data.map((e) => e.id);
          }

          span.setAttribute('entity_count', result.length);
          return result;
        }
      );
    });

    console.log(
      `[resurrection-orchestrator] Using ${entityIds.length} entities after cohort filtering`
    );

    if (entityIds.length === 0) {
      console.log(`[resurrection-orchestrator] No entities found for cohort, completing early`);
      console.log('[resurrection-orchestrator] Run drop-off summary', {
        resurrectionCohortId,
        agentRunId: agentRunId || null,
        entityCount: 0,
        fastFilterPassCount: 0,
        fastFilterDropOff: 0,
        semanticDropOff: 0,
      });

      await step.run('create-empty-snapshot', async () => {
        await upsertOutcomeSnapshotOrThrow({
          supabase,
          workspaceId,
          resurrectionCohortId,
          agentRunId: agentRunId || null,
          agentType: cohort.agent_type,
          cohortName,
          analyzedCount: 0,
          opportunities: 0,
          status: 'completed',
          progressPercent: 100,
        });
      });

      // Create agent run with zero entities
      await step.run('create-empty-run', async () => {
        const payload = {
          workspace_id: workspaceId,
          agent_configuration_id: agentConfigurationId,
          resurrection_cohort_id: resurrectionCohortId,
          cohort_name: cohortName,
          run_type: 'manual',
          status: 'completed' as RunStatus,
          started_at: new Date(startTime).toISOString(),
          completed_at: new Date().toISOString(),
          duration_ms: Date.now() - startTime,
          records_total: 0,
          records_processed: 0,
          findings_created: 0,
          inngest_run_id: event.id,
          triggered_by_user_id: triggeredByUserId,
        };

        if (agentRunId) {
          const { error: updateError, data: updated } = await supabase
            .from('agent_runs')
            .update(payload)
            .eq('id', agentRunId)
            .select('id')
            .single();

          if (!updateError && updated) {
            return;
          }
        }

        const { data: inserted } = await supabase
          .from('agent_runs')
          .insert(payload)
          .select('id')
          .single();

        if (inserted?.id) {
          await supabase
            .from('resurrection_cohorts')
            .update({ agent_run_id: inserted.id })
            .eq('id', resurrectionCohortId);
        }
      });

      return {
        status: 'completed',
        entityCount: 0,
        filteredCount: 0,
        findingsCreated: 0,
      };
    }

    // -------------------------------------------------------------------------
    // Step 4: For Phoenix, fetch associated contacts
    // -------------------------------------------------------------------------
    if (isPhoenix) {
      const contactSyncBatches = chunkArray(entityIds, CONTACT_SYNC_BATCH_SIZE);

      for (let i = 0; i < contactSyncBatches.length; i++) {
        await step.run(`sync-deal-contacts-batch-${i}`, async () => {
          return Sentry.startSpan(
            { name: 'resurrection.sync_contacts_batch', op: 'inngest.step' },
            async (span) => {
              span.setAttribute('batch_index', i);
              span.setAttribute('batch_size', contactSyncBatches[i].length);

              const result = await syncDealContactsForCohortByProvider({
                provider: normalizedCrmProvider,
                workspaceId,
                dealIds: contactSyncBatches[i],
              });
              span.setAttribute('contact_count', result.contactCount);
              console.log(
                `[resurrection-orchestrator] Synced contacts batch ${i + 1}/${contactSyncBatches.length}: ${result.contactCount} contacts`
              );
              return result;
            }
          );
        });
      }
    }

    // -------------------------------------------------------------------------
    // NOTE: Activity fetching (Steps 5a-5c) and timestamp recomputation (Step 6)
    // have been moved to chunk processors (Two-Phase Architecture — D3).
    // Each chunk processor fetches its own activities from HubSpot in parallel.
    // -------------------------------------------------------------------------

    // -------------------------------------------------------------------------
    // Step 5: Apply attribute-only fast filters
    // Activity-based filters (layer 2 + layer 4) run in chunk processors after
    // activities are fetched. This step only applies attribute filters (layer 1)
    // and attribute exclusions (layer 3) to reduce the entity set before chunking.
    // -------------------------------------------------------------------------
    const filterResult = await step.run('apply-attribute-fast-filters', async () => {
      return Sentry.startSpan(
        { name: 'resurrection.attribute_fast_filters', op: 'inngest.step' },
        async (span) => {
          // Load entities WITHOUT activities (attribute-only mode doesn't need them)
          // Chunked .in() to avoid URL overflow at 200+ UUIDs
          const table = entityType === 'deal' ? 'deals' : 'leads';
          const entities: any[] = [];
          for (const idChunk of chunkArray(entityIds, 200)) {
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

          console.log(
            `[resurrection-orchestrator] Loaded ${entities.length} entities for attribute filtering`
          );

          // Apply attribute-only fast filters (skip activity-based layers)
          const result = batchEvaluateFastFilters(entities, normalizedRuleSetConfig, {
            attributeOnly: true,
          });

          span.setAttribute('total_before', result.totalBefore);
          span.setAttribute('passing_count', result.passingIds.length);
          span.setAttribute('drop_off', result.totalBefore - result.passingIds.length);

          console.log(`[resurrection-orchestrator] Attribute fast filter results:`, {
            passing: result.passingIds.length,
            skipped: result.skippedCounts,
          });

          return {
            passingIds: result.passingIds,
            skippedCounts: result.skippedCounts,
            totalBefore: result.totalBefore,
          };
        }
      );
    });

    if (filterResult.passingIds.length === 0) {
      console.log(`[resurrection-orchestrator] No entities passed fast filters, completing early`);
      console.log('[resurrection-orchestrator] Run drop-off summary', {
        resurrectionCohortId,
        agentRunId: agentRunId || null,
        entityCount: filterResult.totalBefore,
        fastFilterPassCount: 0,
        fastFilterDropOff: filterResult.totalBefore,
        fastFilterSkipped: filterResult.skippedCounts,
        semanticDropOff: 0,
      });

      await step.run('create-empty-snapshot', async () => {
        await upsertOutcomeSnapshotOrThrow({
          supabase,
          workspaceId,
          resurrectionCohortId,
          agentRunId: agentRunId || null,
          agentType: cohort.agent_type,
          cohortName,
          analyzedCount: filterResult.totalBefore,
          opportunities: 0,
          status: 'completed',
          progressPercent: 100,
        });
      });

      // Create agent run with zero findings
      await step.run('create-no-findings-run', async () => {
        const payload = {
          workspace_id: workspaceId,
          agent_configuration_id: agentConfigurationId,
          resurrection_cohort_id: resurrectionCohortId,
          cohort_name: cohortName,
          run_type: 'manual',
          status: 'completed' as RunStatus,
          started_at: new Date(startTime).toISOString(),
          completed_at: new Date().toISOString(),
          duration_ms: Date.now() - startTime,
          records_total: filterResult.totalBefore,
          records_processed: filterResult.totalBefore,
          findings_created: 0,
          inngest_run_id: event.id,
          triggered_by_user_id: triggeredByUserId,
        };

        if (agentRunId) {
          const { error: updateError, data: updated } = await supabase
            .from('agent_runs')
            .update(payload)
            .eq('id', agentRunId)
            .select('id')
            .single();

          if (!updateError && updated) {
            return;
          }
        }

        const { data: inserted } = await supabase
          .from('agent_runs')
          .insert(payload)
          .select('id')
          .single();

        if (inserted?.id) {
          await supabase
            .from('resurrection_cohorts')
            .update({ agent_run_id: inserted.id })
            .eq('id', resurrectionCohortId);
        }
      });

      return {
        status: 'completed',
        entityCount: filterResult.totalBefore,
        filteredCount: 0,
        findingsCreated: 0,
        skippedCounts: filterResult.skippedCounts,
      };
    }

    // -------------------------------------------------------------------------
    // Step 6: Create agent run record
    // -------------------------------------------------------------------------
    const agentRun = await step.run('create-agent-run', async () => {
      const payload = {
        workspace_id: workspaceId,
        agent_configuration_id: agentConfigurationId,
        resurrection_cohort_id: resurrectionCohortId,
        cohort_name: cohortName,
        run_type: 'manual',
        status: 'running' as RunStatus,
        started_at: new Date(startTime).toISOString(),
        records_total: filterResult.passingIds.length,
        records_processed: 0,
        findings_created: 0,
        inngest_run_id: event.id,
        triggered_by_user_id: triggeredByUserId,
      };

      let data: any = null;
      let error: any = null;

      if (agentRunId) {
        const updateResult = await supabase
          .from('agent_runs')
          .update(payload)
          .eq('id', agentRunId)
          .select()
          .single();
        data = updateResult.data;
        error = updateResult.error;
      }

      if (!data || error) {
        const insertResult = await supabase.from('agent_runs').insert(payload).select().single();
        data = insertResult.data;
        error = insertResult.error;
      }

      if (error || !data) {
        throw new Error(`Failed to create agent run: ${error?.message}`);
      }

      // Link cohort to agent run
      await supabase
        .from('resurrection_cohorts')
        .update({ agent_run_id: data.id })
        .eq('id', resurrectionCohortId);

      return data;
    });

    // -------------------------------------------------------------------------
    // Step 7: Create resurrection outcome snapshot
    // -------------------------------------------------------------------------
    await step.run('create-outcome-snapshot', async () => {
      await upsertOutcomeSnapshotOrThrow({
        supabase,
        workspaceId,
        resurrectionCohortId,
        agentRunId: agentRun.id,
        agentType: cohort.agent_type,
        cohortName,
        analyzedCount: 0,
        opportunities: 0,
        status: 'running',
        progressPercent: 0,
      });
    });

    console.log('[resurrection-orchestrator] Run drop-off summary', {
      resurrectionCohortId,
      agentRunId: agentRun.id,
      entityCount: filterResult.totalBefore,
      fastFilterPassCount: filterResult.passingIds.length,
      fastFilterDropOff: filterResult.totalBefore - filterResult.passingIds.length,
      fastFilterSkipped: filterResult.skippedCounts,
      semanticDropOff: null,
    });

    // -------------------------------------------------------------------------
    // Step 8: Chunk and emit processing events
    // -------------------------------------------------------------------------
    const chunks = chunkArray(filterResult.passingIds, RESURRECTION_CHUNK_SIZE);
    const totalChunks = chunks.length;

    console.log(`[resurrection-orchestrator] Emitting ${totalChunks} chunk events`);

    // Emit chunk events durably using step.sendEvent() — on retry, already-sent
    // batches are replayed from memoized results instead of re-emitting.
    const SEND_EVENT_BATCH_SIZE = 100;
    const eventName = isPhoenix ? 'phoenix/chunk-process' : 'ember/chunk-process';

    for (let i = 0; i < chunks.length; i += SEND_EVENT_BATCH_SIZE) {
      const eventBatch = chunks.slice(i, i + SEND_EVENT_BATCH_SIZE);
      const sendBatchIdx = Math.floor(i / SEND_EVENT_BATCH_SIZE);

      const events = eventBatch.map((entityChunk, batchOffset) => {
        const chunkIndex = i + batchOffset;

        const eventData = isPhoenix
          ? ({
              workspaceId,
              agentConfigurationId,
              agentRunId: agentRun.id,
              resurrectionCohortId,
              ruleSetConfig: normalizedRuleSetConfig,
              dealIds: entityChunk,
              chunkIndex,
              totalChunks,
            } as PhoenixChunkProcessEventData)
          : ({
              workspaceId,
              agentConfigurationId,
              agentRunId: agentRun.id,
              resurrectionCohortId,
              ruleSetConfig: normalizedRuleSetConfig,
              leadIds: entityChunk,
              chunkIndex,
              totalChunks,
            } as EmberChunkProcessEventData);

        return { name: eventName, data: eventData };
      });

      await step.sendEvent(`emit-chunk-batch-${sendBatchIdx}`, events);
    }

    return buildChunkDispatchLifecycleResult({
      agentRunId: agentRun.id,
      entityCount: filterResult.totalBefore,
      filteredCount: filterResult.passingIds.length,
      chunksEmitted: totalChunks,
      skippedCounts: filterResult.skippedCounts,
    });
  }
);

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Split array into chunks of specified size
 * @internal Exported for unit testing
 */
export function chunkArray<T>(array: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
}

async function upsertOutcomeSnapshotOrThrow(params: {
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>;
  workspaceId: string;
  resurrectionCohortId: string;
  agentRunId: string | null;
  agentType: string;
  cohortName: string;
  analyzedCount: number;
  opportunities: number;
  status: 'running' | 'completed' | 'failed';
  progressPercent: number;
}): Promise<void> {
  const {
    supabase,
    workspaceId,
    resurrectionCohortId,
    agentRunId,
    agentType,
    cohortName,
    analyzedCount,
    opportunities,
    status,
    progressPercent,
  } = params;

  const runDate = new Date();
  const runMonth = new Date(runDate.getFullYear(), runDate.getMonth(), 1)
    .toISOString()
    .split('T')[0];
  const nowIso = new Date().toISOString();

  const snapshotPayload = {
    workspace_id: workspaceId,
    resurrection_cohort_id: resurrectionCohortId,
    agent_run_id: agentRunId,
    agent_type: agentType,
    cohort_name: cohortName,
    run_date: runDate.toISOString(),
    run_month: runMonth,
    analyzed_count: analyzedCount,
    opportunities,
    status,
    progress_percent: progressPercent,
    last_computed_at: nowIso,
    updated_at: nowIso,
  };

  const updateExisting = await supabase
    .from('resurrection_outcome_snapshots')
    .update(snapshotPayload)
    .eq('workspace_id', workspaceId)
    .eq('resurrection_cohort_id', resurrectionCohortId)
    .eq('run_month', runMonth)
    .select('id');

  if (updateExisting.error) {
    console.error('[resurrection-orchestrator] Failed to update outcome snapshot by cohort/month', {
      workspaceId,
      resurrectionCohortId,
      agentRunId,
      runMonth,
      error: updateExisting.error,
    });
    throw new Error(`Failed to persist outcome snapshot: ${updateExisting.error.message}`);
  }

  if ((updateExisting.data || []).length > 0) {
    return;
  }

  const insertSnapshot = await supabase
    .from('resurrection_outcome_snapshots')
    .insert(snapshotPayload)
    .select('id')
    .single();

  if (!insertSnapshot.error) {
    return;
  }

  // Handle race where another worker inserts after our update check.
  if ((insertSnapshot.error as { code?: string }).code === '23505') {
    const retryUpdate = await supabase
      .from('resurrection_outcome_snapshots')
      .update(snapshotPayload)
      .eq('workspace_id', workspaceId)
      .eq('resurrection_cohort_id', resurrectionCohortId)
      .eq('run_month', runMonth);

    if (!retryUpdate.error) {
      return;
    }

    console.error('[resurrection-orchestrator] Snapshot race-retry update failed', {
      workspaceId,
      resurrectionCohortId,
      agentRunId,
      runMonth,
      error: retryUpdate.error,
    });
    throw new Error(`Failed to persist outcome snapshot: ${retryUpdate.error.message}`);
  }

  console.error('[resurrection-orchestrator] Failed to insert outcome snapshot', {
    workspaceId,
    resurrectionCohortId,
    agentRunId,
    runMonth,
    error: insertSnapshot.error,
  });
  throw new Error(`Failed to persist outcome snapshot: ${insertSnapshot.error.message}`);
}

async function markAgentRunFailed(params: {
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>;
  workspaceId: string;
  agentRunId?: string;
}): Promise<{
  agentRunId: string | null;
  resurrectionCohortId: string | null;
  runStartedAt: string | null;
}> {
  const { supabase, workspaceId, agentRunId } = params;
  if (!agentRunId) {
    return {
      agentRunId: null,
      resurrectionCohortId: null,
      runStartedAt: null,
    };
  }

  const { data: runData, error: runError } = await supabase
    .from('agent_runs')
    .select('id, status, started_at, created_at, resurrection_cohort_id')
    .eq('workspace_id', workspaceId)
    .eq('id', agentRunId)
    .maybeSingle();

  if (runError || !runData) {
    console.error('[resurrection-orchestrator] Unable to load run during failure handling', {
      workspaceId,
      agentRunId,
      error: runError,
    });
    return {
      agentRunId,
      resurrectionCohortId: null,
      runStartedAt: null,
    };
  }

  if (runData.status !== 'completed' && runData.status !== 'failed') {
    const anchor = runData.started_at || runData.created_at || new Date().toISOString();
    const durationMs = Math.max(0, Date.now() - new Date(anchor).getTime());
    const { error: updateError } = await supabase
      .from('agent_runs')
      .update({
        status: 'failed',
        completed_at: new Date().toISOString(),
        duration_ms: durationMs,
      })
      .eq('id', runData.id);

    if (updateError) {
      console.error('[resurrection-orchestrator] Failed to set agent run status to failed', {
        workspaceId,
        agentRunId: runData.id,
        error: updateError,
      });
    }
  }

  return {
    agentRunId: runData.id,
    resurrectionCohortId: runData.resurrection_cohort_id || null,
    runStartedAt: runData.started_at || runData.created_at || null,
  };
}

async function markResurrectionSnapshotFailed(params: {
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>;
  workspaceId: string;
  resurrectionCohortId: string | null;
  agentRunId: string | null;
  runStartedAt: string | null;
}): Promise<void> {
  const { supabase, workspaceId, resurrectionCohortId, agentRunId, runStartedAt } = params;
  if (!resurrectionCohortId) {
    return;
  }

  const anchorDate = runStartedAt ? new Date(runStartedAt) : new Date();
  const runMonth = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1)
    .toISOString()
    .split('T')[0];
  const nowIso = new Date().toISOString();

  const updatePayload = {
    status: 'failed',
    progress_percent: 100,
    last_computed_at: nowIso,
    updated_at: nowIso,
  };

  if (agentRunId) {
    const updateByRun = await supabase
      .from('resurrection_outcome_snapshots')
      .update(updatePayload)
      .eq('agent_run_id', agentRunId)
      .select('id');

    if (updateByRun.error) {
      console.error('[resurrection-orchestrator] Failed to mark snapshot failed by run id', {
        workspaceId,
        resurrectionCohortId,
        agentRunId,
        error: updateByRun.error,
      });
    } else if ((updateByRun.data || []).length > 0) {
      return;
    }
  }

  const updateByCohortMonth = await supabase
    .from('resurrection_outcome_snapshots')
    .update({
      ...updatePayload,
      ...(agentRunId ? { agent_run_id: agentRunId } : {}),
    })
    .eq('workspace_id', workspaceId)
    .eq('resurrection_cohort_id', resurrectionCohortId)
    .eq('run_month', runMonth)
    .select('id');

  if (updateByCohortMonth.error) {
    console.error('[resurrection-orchestrator] Failed to mark snapshot failed by cohort/month', {
      workspaceId,
      resurrectionCohortId,
      agentRunId,
      runMonth,
      error: updateByCohortMonth.error,
    });
    return;
  }

  if ((updateByCohortMonth.data || []).length > 0) {
    return;
  }

  const { data: cohortData, error: cohortError } = await supabase
    .from('resurrection_cohorts')
    .select('agent_type, cohort_name')
    .eq('id', resurrectionCohortId)
    .maybeSingle();

  if (cohortError || !cohortData) {
    console.error('[resurrection-orchestrator] Failed to load cohort for failed snapshot insert', {
      workspaceId,
      resurrectionCohortId,
      agentRunId,
      error: cohortError,
    });
    return;
  }

  const insertResult = await supabase.from('resurrection_outcome_snapshots').insert({
    workspace_id: workspaceId,
    resurrection_cohort_id: resurrectionCohortId,
    agent_run_id: agentRunId,
    agent_type: cohortData.agent_type,
    cohort_name: cohortData.cohort_name || 'Unknown Cohort',
    run_date: anchorDate.toISOString(),
    run_month: runMonth,
    analyzed_count: 0,
    opportunities: 0,
    status: 'failed',
    progress_percent: 100,
    last_computed_at: nowIso,
    updated_at: nowIso,
  });

  if (insertResult.error) {
    console.error('[resurrection-orchestrator] Failed to insert failed snapshot fallback', {
      workspaceId,
      resurrectionCohortId,
      agentRunId,
      runMonth,
      error: insertResult.error,
    });
  }
}

/** @internal Exported for unit testing */
export function normalizeSegmentKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** @internal Exported for unit testing */
export function buildSegmentCandidates(
  segment: string | null | undefined,
  filterCriteria: unknown
): string[] {
  const criteriaRecord =
    typeof filterCriteria === 'object' && filterCriteria !== null
      ? (filterCriteria as Record<string, unknown>)
      : {};

  const candidates = new Set<string>();
  const sourceValues = [
    segment,
    criteriaRecord.segment,
    criteriaRecord.segment_id,
    criteriaRecord.segmentId,
  ];

  for (const value of sourceValues) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    candidates.add(trimmed);
    candidates.add(normalizeSegmentKey(trimmed));
  }

  return Array.from(candidates);
}

/** @internal Exported for unit testing */
export function normalizeCohortSelections(cohort: { cohort_selections?: any[] | null }): any[] {
  if (!Array.isArray(cohort.cohort_selections)) {
    return [];
  }
  return cohort.cohort_selections.filter((s) => s && typeof s === 'object');
}

async function loadEntityIdsForSelections(params: {
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>;
  workspaceId: string;
  entityType: 'deal' | 'lead';
  selections: any[];
  snapshotsById: Record<string, any>;
}): Promise<string[]> {
  const { supabase, workspaceId, entityType, selections, snapshotsById } = params;
  const idSet = new Set<string>();

  for (const selection of selections) {
    const snapshot = selection.snapshot_id ? snapshotsById[selection.snapshot_id] : null;
    const segments = snapshot?.segment_metadata?.segments || [];
    const percentiles = snapshot?.value_percentiles || null;
    const yAxis = selection.y_axis || 'stages';
    const xAxis = selection.x_axis || 'created_date';
    const periodStart = selection.period_start;
    const periodEnd = selection.period_end;

    if (entityType === 'deal') {
      // Paginated to handle >1,000 deals per selection
      const deals = await fetchAllRows<{
        id: string;
        stage: string | null;
        amount: number | null;
        created_at: string;
        last_activity_at: string | null;
        pipeline: string | null;
      }>((from, to) => {
        let q = supabase
          .from('deals')
          .select('id, stage, amount, created_at, last_activity_at, pipeline')
          .eq('workspace_id', workspaceId);

        if (selection.pipeline_id && selection.pipeline_id !== 'all') {
          q = q.eq('pipeline', selection.pipeline_id);
        }

        if (periodStart && periodEnd) {
          const dateField = xAxis === 'created_date' ? 'created_at' : 'last_activity_at';
          q = q.gte(dateField, periodStart).lte(dateField, periodEnd);
        }

        return q.range(from, to);
      });

      for (const deal of deals) {
        const segmentValue = yAxis === 'values' ? deal.amount : deal.stage;
        let segmentId = String(segmentValue ?? '');

        if (segments.length > 0) {
          const mapped = mapValueToSegment(segmentValue, segments, yAxis, percentiles || undefined);
          segmentId = mapped.id;
        }

        if (segmentId === selection.segment_id) {
          idSet.add(deal.id);
        }
      }
    } else {
      // Paginated to handle >1,000 leads per selection
      const leads = await fetchAllRows<{
        id: string;
        status: string | null;
        employee_count: string | null;
        created_at: string;
        last_activity_at: string | null;
      }>((from, to) => {
        let q = supabase
          .from('leads')
          .select('id, status, employee_count, created_at, last_activity_at')
          .eq('workspace_id', workspaceId);

        if (periodStart && periodEnd) {
          const dateField = xAxis === 'created_date' ? 'created_at' : 'last_activity_at';
          q = q.gte(dateField, periodStart).lte(dateField, periodEnd);
        }

        return q.range(from, to);
      });

      for (const lead of leads) {
        const segmentValue = yAxis === 'employee_count' ? lead.employee_count : lead.status;
        let segmentId = String(segmentValue ?? '');

        if (segments.length > 0) {
          const mapped = mapValueToSegment(segmentValue, segments, yAxis);
          segmentId = mapped.id;
        }

        if (segmentId === selection.segment_id) {
          idSet.add(lead.id);
        }
      }
    }
  }

  return Array.from(idSet);
}
