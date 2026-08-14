/**
 * Ember Chunk Processor
 *
 * Processes chunks of leads for resurrection analysis.
 * For each lead, this processor:
 * 1. Loads the lead with all activities
 * 2. Evaluates semantic exclusions via LLM
 * 3. Evaluates semantic filters via LLM
 * 4. Creates findings for resurrection candidates
 *
 * Uses the LLM provider pattern from Iris/Atlas agents.
 */

import { inngest } from '../../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';
import {
  evaluateRuleSet,
  generateResurrectionExplanation,
  deriveSignalCategories,
  createEntitySnapshot,
  hasEnoughActivityData,
  evaluateActivityFastFilters,
  type ResurrectionRuleSetConfig,
  type LeadForEvaluation,
  type ActivityForEvaluation,
} from '../../../../agents/resurrection/index.js';
import { ResurrectionLLMAdapter } from '../../../../agents/resurrection/llm-adapter.js';
import type { EmberChunkProcessEventData } from '../../../../agents/resurrection/types.js';
import type { ConfidenceTier } from '../../../../../../types/agents';
import type { Database } from '../../../../types/database.js';
import { shouldFinalizeRunAfterChunk } from '../lifecycle.js';
import {
  fetchAllRows,
  transformEngagement,
  chunk as chunkArray,
} from '../../initial-sync/utils.js';
import { ENGAGEMENT_PROPERTIES, ENGAGEMENT_TYPES } from '../../initial-sync/types.js';
import { getHubSpotCompatClient } from '../../../../crm/hubspot/compat-client.js';
import { recomputeTimestampsForEntities } from '../../../../crm/hubspot/fetch-cohort-activities.js';

type ActivityRow = Database['public']['Tables']['activities']['Row'];

// =============================================================================
// CHUNK PROCESSOR FUNCTION
// =============================================================================

export const emberChunkProcessor = inngest.createFunction(
  {
    id: 'ember-chunk-processor',
    concurrency: [
      { limit: 5, key: 'event.data.workspaceId' },
      { limit: 50, scope: 'account', key: '"ember-chunk-processor"' },
    ],
    retries: 2,
    onFailure: async ({ event, error }) => {
      const eventData = event.data as Record<string, unknown>;
      const nestedEvent = eventData?.event as Record<string, unknown> | undefined;
      const failureData = (nestedEvent?.data as Record<string, unknown>) || eventData;
      const workspaceId = failureData?.workspaceId as string | undefined;
      const agentRunId = failureData?.agentRunId as string | undefined;
      const resurrectionCohortId = failureData?.resurrectionCohortId as string | undefined;

      if (!workspaceId || !agentRunId) {
        console.error('[ember-chunk] onFailure missing workspaceId or agentRunId');
        return;
      }

      const supabase = await createWorkspaceScopedClient(workspaceId);
      await markRunAndSnapshotFailed(supabase, agentRunId, resurrectionCohortId || null);

      // Emit failure event for email notification
      await inngest.send({
        name: 'resurrection/run-failed',
        data: {
          workspaceId,
          agentRunId,
          resurrectionCohortId: resurrectionCohortId || undefined,
          agentType: 'lead_resurrection',
        },
      });

      console.error(
        `[ember-chunk] Failed for workspace ${workspaceId}, run ${agentRunId}:`,
        error.message
      );
    },
  },
  { event: 'ember/chunk-process' },
  async ({ event, step }) => {
    const {
      workspaceId,
      agentConfigurationId,
      agentRunId,
      resurrectionCohortId,
      ruleSetConfig,
      leadIds,
      chunkIndex,
      totalChunks,
    } = event.data as EmberChunkProcessEventData;

    console.info(
      `[ember-chunk] Processing chunk ${chunkIndex + 1}/${totalChunks} with ${leadIds.length} leads`
    );

    const supabase = await createWorkspaceScopedClient(workspaceId);

    // -------------------------------------------------------------------------
    // Step 0: Idempotency guard (skip if chunk already processed)
    // -------------------------------------------------------------------------
    const alreadyProcessed = await step.run('check-chunk-idempotency', async () => {
      const { error } = await supabase.from('resurrection_run_chunks').insert({
        agent_run_id: agentRunId,
        chunk_index: chunkIndex,
        total_chunks: totalChunks,
        processed_at: null,
      });

      if (error) {
        if ('code' in error && error.code === '23505') {
          return true;
        }
        console.error('[ember-chunk] Failed to record chunk:', error);
      }

      return false;
    });

    if (alreadyProcessed) {
      console.info(`[ember-chunk] Skipping chunk ${chunkIndex + 1} (already processed)`);
      return { chunkIndex, skipped: true };
    }

    // -------------------------------------------------------------------------
    // Step 1: Fetch activities from HubSpot for this chunk's leads
    // (Two-Phase Architecture: activities are fetched per-chunk, not centrally)
    // -------------------------------------------------------------------------
    await step.run('fetch-chunk-activities', async () => {
      const hubspot = await getHubSpotCompatClient(workspaceId);
      const chunkSupabase = await createWorkspaceScopedClient(workspaceId);

      // Resolve lead CRM IDs
      const { data: leads } = await chunkSupabase
        .from('leads')
        .select('id, crm_id')
        .eq('workspace_id', workspaceId)
        .in('id', leadIds);

      if (!leads?.length) return { activitiesFetched: 0 };

      const leadCrmIds = leads.map((l) => l.crm_id).filter(Boolean) as string[];
      const leadCrmMap = new Map(leads.filter((l) => l.crm_id).map((l) => [l.crm_id!, l.id]));

      // Load activity type info for activity_type_id mapping
      const { data: activityTypes } = await chunkSupabase
        .from('activity_types')
        .select('id, activity_schema_key, is_human')
        .eq('workspace_id', workspaceId);

      const activityTypeInfo = new Map(
        (activityTypes || []).map((at) => [
          at.activity_schema_key,
          { id: at.id, is_human: at.is_human },
        ])
      );

      // Fetch activities for all 6 engagement types
      let totalActivities = 0;

      for (const engType of ENGAGEMENT_TYPES) {
        try {
          // Batch association: contacts → engagements (1 HubSpot call for ≤50 leads)
          const leadAssocs = await hubspot.batchGetEntityEngagementAssociations(
            'contacts',
            engType,
            leadCrmIds
          );

          // Collect unique engagement IDs with source tracking
          const engagementSourceMap = new Map<
            string,
            { dealId: string | null; leadId: string | null }
          >();

          for (const result of leadAssocs.results || []) {
            const leadId = leadCrmMap.get(result.from.id);
            for (const to of result.to || []) {
              engagementSourceMap.set(to.toObjectId, {
                dealId: null,
                leadId: leadId || null,
              });
            }
          }

          // Batch read engagement details + transform + COALESCE upsert
          const engagementIds = Array.from(engagementSourceMap.keys());
          const engBatches = chunkArray(engagementIds, 100);

          for (const engBatch of engBatches) {
            const readResult = await hubspot.batchReadEngagements(
              engType,
              engBatch,
              ENGAGEMENT_PROPERTIES[engType]
            );

            const activities = (readResult.results || [])
              .map((eng: any) => {
                const source = engagementSourceMap.get(eng.id as string);
                const activity = transformEngagement(
                  eng,
                  engType,
                  workspaceId,
                  source?.leadId || null,
                  source?.dealId || null
                );
                // Apply activity_type_id
                const typeInfo = activityTypeInfo.get(activity.activity_schema_key || '');
                if (typeInfo) {
                  activity.activity_type_id = typeInfo.id;
                }
                return activity;
              })
              .filter((a: any) => a.lead_id || a.deal_id);

            if (activities.length > 0) {
              await chunkSupabase.rpc('upsert_activities_with_coalesce', {
                p_activities: activities as unknown as string,
              });
              totalActivities += activities.length;
            }
          }
        } catch (error) {
          console.error(
            `[ember-chunk] Error fetching ${engType} activities for chunk ${chunkIndex}:`,
            error
          );
        }
      }

      // Recompute timestamps for this chunk's leads
      await recomputeTimestampsForEntities({
        workspaceId,
        entityType: 'lead',
        entityIds: leadIds,
      });

      console.log(
        `[ember-chunk] Fetched ${totalActivities} activities for chunk ${chunkIndex + 1}/${totalChunks}`
      );

      return { activitiesFetched: totalActivities };
    });

    // -------------------------------------------------------------------------
    // Step 2: Load leads with activities
    // -------------------------------------------------------------------------
    const leadsWithDataRaw = await step.run('load-leads', async () => {
      // Load leads
      const { data: leads, error: leadError } = await supabase
        .from('leads')
        .select('*')
        .eq('workspace_id', workspaceId)
        .in('id', leadIds);

      if (leadError || !leads) {
        throw new Error(`Failed to load leads: ${leadError?.message}`);
      }

      // Load activities for all leads (paginated to avoid PostgREST 1,000-row truncation)
      let activities: ActivityRow[] = [];
      try {
        activities = await fetchAllRows<ActivityRow>((from, to) =>
          supabase
            .from('activities')
            .select('*')
            .eq('workspace_id', workspaceId)
            .in('lead_id', leadIds)
            .range(from, to)
        );
      } catch (error: any) {
        console.error(`Failed to load activities: ${error.message}`);
      }

      // Group activities by lead
      const activitiesByLead = new Map<string, ActivityRow[]>();
      for (const activity of activities) {
        const leadId = activity.lead_id;
        if (!activitiesByLead.has(leadId)) {
          activitiesByLead.set(leadId, []);
        }
        activitiesByLead.get(leadId)!.push(activity);
      }

      // Combine into LeadForEvaluation format
      return leads.map((lead) => {
        const leadActivities = activitiesByLead.get(lead.id) || [];
        const leadLabel = lead.full_name || lead.email || 'Lead';

        return {
          id: lead.id,
          full_name: lead.full_name,
          email: lead.email,
          company_name: lead.company_name,
          status: lead.status,
          source: lead.source,
          created_at: lead.created_at,
          owner_id: lead.owner_id,
          last_activity_at: lead.last_activity_at,
          last_human_activity_at: lead.last_human_activity_at,
          stage_changed_at: lead.stage_changed_at,
          employee_count: lead.employee_count,
          activities: leadActivities.map((activity) =>
            transformToActivityForEvaluation(activity, {
              sourceEntityType: 'lead',
              sourceEntityId: lead.id,
              sourceEntityLabel: leadLabel,
            })
          ),
        } as LeadForEvaluation;
      });
    });

    // Cast the result to get proper typing (step.run wraps in Jsonify)
    const leadsWithDataAll = leadsWithDataRaw as LeadForEvaluation[];

    // -------------------------------------------------------------------------
    // Step 2b: Apply activity-based fast filters
    // (Attribute filters already applied by orchestrator; this covers activity
    //  count thresholds and data sufficiency)
    // -------------------------------------------------------------------------
    const leadsWithData = leadsWithDataAll.filter((lead) => {
      const result = evaluateActivityFastFilters(lead, ruleSetConfig);
      if (!result.passes) {
        console.info(
          `[ember-chunk] Lead ${lead.id} filtered by activity fast filter: ${result.reason}`
        );
      }
      return result.passes;
    });

    if (leadsWithData.length < leadsWithDataAll.length) {
      console.info(
        `[ember-chunk] Activity fast filters: ${leadsWithData.length}/${leadsWithDataAll.length} leads passed`
      );
    }

    // -------------------------------------------------------------------------
    // Step 3: Process each lead through rule evaluation
    // -------------------------------------------------------------------------
    const results = await step.run('evaluate-leads', async () => {
      let findingsCreated = 0;
      let recordsProcessed = 0;
      let skippedInsufficient = 0;
      let skippedExclusion = 0;
      let skippedSemantic = 0;

      // Create LLM adapter
      const llmProvider = new ResurrectionLLMAdapter(workspaceId);

      for (const lead of leadsWithData) {
        recordsProcessed++;

        // Double-check activity data sufficiency
        if (!hasEnoughActivityData(lead)) {
          skippedInsufficient++;
          console.info(`[ember-chunk] Skipping lead ${lead.id}: insufficient activity data`);
          await createNotFlaggedResurrectionFinding(
            supabase,
            workspaceId,
            agentConfigurationId,
            agentRunId,
            resurrectionCohortId,
            lead.id,
            'lead',
            null
          );
          continue;
        }

        try {
          // Evaluate full rule set (including LLM semantic filters)
          const evaluation = await evaluateRuleSet(lead, ruleSetConfig, 'lead', {
            llmProvider,
            includeDetailedReasoning: true,
          });

          if (!evaluation.passes) {
            if (evaluation.skippedReason === 'exclusion') {
              skippedExclusion++;
            } else {
              skippedSemantic++;
            }
            await createNotFlaggedResurrectionFinding(
              supabase,
              workspaceId,
              agentConfigurationId,
              agentRunId,
              resurrectionCohortId,
              lead.id,
              'lead',
              evaluation
            );
            continue;
          }

          // Create finding for resurrection candidate
          const finding = await createResurrectionFinding(
            supabase,
            workspaceId,
            agentConfigurationId,
            agentRunId,
            resurrectionCohortId,
            lead,
            evaluation,
            ruleSetConfig
          );

          if (finding) {
            findingsCreated++;
          }
        } catch (error) {
          console.error(`[ember-chunk] Error evaluating lead ${lead.id}:`, error);
          // Continue processing other leads
        }
      }

      // Update agent run progress
      const { error: progressRpcError } = await supabase.rpc('increment_agent_run_progress', {
        p_run_id: agentRunId,
        p_records: recordsProcessed,
        p_findings: findingsCreated,
        p_token_usage: {},
      });
      if (progressRpcError) {
        console.error(
          '[ember-chunk] increment_agent_run_progress RPC failed, falling back to direct update',
          {
            agentRunId,
            error: progressRpcError,
          }
        );
        await incrementAgentRunProgressFallback(
          supabase,
          agentRunId,
          recordsProcessed,
          findingsCreated
        );
      }

      // Update outcome snapshot counters atomically
      const { error: snapshotRpcError } = await supabase.rpc(
        'increment_resurrection_snapshot_counters',
        {
          p_agent_run_id: agentRunId,
          p_analyzed: recordsProcessed,
          p_opportunities: findingsCreated,
        }
      );
      if (snapshotRpcError) {
        console.error(
          '[ember-chunk] increment_resurrection_snapshot_counters RPC failed, falling back to direct update',
          {
            agentRunId,
            resurrectionCohortId,
            error: snapshotRpcError,
          }
        );
        await incrementOutcomeSnapshotFallback(
          supabase,
          agentRunId,
          resurrectionCohortId,
          recordsProcessed,
          findingsCreated
        );
      }

      return {
        findingsCreated,
        recordsProcessed,
        skippedInsufficient,
        skippedExclusion,
        skippedSemantic,
      };
    });

    await step.run('mark-chunk-complete', async () => {
      const { error } = await supabase
        .from('resurrection_run_chunks')
        .update({ processed_at: new Date().toISOString() })
        .eq('agent_run_id', agentRunId)
        .eq('chunk_index', chunkIndex)
        .is('processed_at', null);

      if (error) {
        throw new Error(`Failed to mark chunk complete: ${error.message}`);
      }
    });

    // -------------------------------------------------------------------------
    // Step 3: Check if all chunks are complete and finalize
    // -------------------------------------------------------------------------
    const { count: processedCount } = await supabase
      .from('resurrection_run_chunks')
      .select('id', { count: 'exact', head: true })
      .eq('agent_run_id', agentRunId)
      .not('processed_at', 'is', null);

    if (shouldFinalizeRunAfterChunk({ processedCount, totalChunks })) {
      await step.run('finalize-run', async () => {
        // Mark agent run as completed
        const { data: runData } = await supabase
          .from('agent_runs')
          .select(
            'started_at, records_total, records_processed, findings_created, status, cohort_name, triggered_by_user_id'
          )
          .eq('id', agentRunId)
          .single();

        if (runData) {
          if (runData.status === 'failed') {
            console.info('[ember-chunk] Skipping finalize because run is already failed', {
              agentRunId,
              resurrectionCohortId,
            });
            return;
          }

          const duration = Date.now() - new Date(runData.started_at).getTime();

          await supabase
            .from('agent_runs')
            .update({
              status: 'completed',
              completed_at: new Date().toISOString(),
              duration_ms: duration,
            })
            .eq('id', agentRunId);
        }

        await finalizeOutcomeSnapshotWithFallback(
          supabase,
          agentRunId,
          resurrectionCohortId,
          runData?.records_processed || 0,
          runData?.findings_created || 0
        );

        if (runData) {
          const recordsTotal = runData.records_total || 0;
          const recordsProcessed = runData.records_processed || 0;
          const findingsCreated = runData.findings_created || 0;
          console.info('[ember-chunk] Finalized run drop-off summary', {
            agentRunId,
            resurrectionCohortId,
            recordsTotal,
            recordsProcessed,
            findingsCreated,
            fastFilterDropOff: recordsTotal - recordsProcessed,
            semanticDropOff: recordsProcessed - findingsCreated,
          });

          // Emit completion event for email notification
          await inngest.send({
            name: 'resurrection/run-completed',
            data: {
              workspaceId,
              agentRunId,
              resurrectionCohortId,
              cohortName: runData.cohort_name || '',
              agentType: 'lead_resurrection',
              triggeredByUserId: runData.triggered_by_user_id || '',
              findingsCreated,
            },
          });
        }
      });
    }

    console.info(`[ember-chunk] Chunk ${chunkIndex + 1} complete:`, results);

    return {
      chunkIndex,
      ...results,
    };
  }
);

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Transform database activity to ActivityForEvaluation
 */
function transformToActivityForEvaluation(
  activity: ActivityRow,
  source?: { sourceEntityType: 'lead'; sourceEntityId?: string; sourceEntityLabel?: string }
): ActivityForEvaluation {
  return {
    id: activity.id,
    activity_category: activity.activity_category,
    activity_notes: activity.activity_notes,
    activity_direction: activity.activity_direction,
    activity_timestamp: activity.activity_timestamp,
    metadata: activity.metadata as Record<string, unknown> | undefined,
    semantic_tags: activity.semantic_tags as string[] | undefined,
    analyzed_at: activity.analyzed_at,
    source_entity_type: source?.sourceEntityType,
    source_entity_id: source?.sourceEntityId,
    source_entity_label: source?.sourceEntityLabel,
  };
}

/**
 * Create resurrection finding in database
 */
async function createResurrectionFinding(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  workspaceId: string,
  agentConfigurationId: string,
  agentRunId: string,
  resurrectionCohortId: string,
  lead: LeadForEvaluation,
  evaluation: Awaited<ReturnType<typeof evaluateRuleSet>>,
  _ruleSetConfig: ResurrectionRuleSetConfig
): Promise<string | null> {
  // Generate explanation for AI summary
  const explanation = generateResurrectionExplanation(evaluation, 'lead');
  const entitySnapshot = createEntitySnapshot(lead, 'lead');

  // Determine confidence tier
  let confidenceTier: ConfidenceTier = 'low';
  if (evaluation.overallConfidence >= 0.75) {
    confidenceTier = 'high';
  } else if (evaluation.overallConfidence >= 0.5) {
    confidenceTier = 'medium';
  }

  const now = new Date();

  const { data, error } = await supabase
    .from('findings')
    .insert({
      workspace_id: workspaceId,
      lead_id: lead.id,
      entity_type: 'lead',
      agent_configuration_id: agentConfigurationId,
      agent_run_id: agentRunId,
      resurrection_cohort_id: resurrectionCohortId,
      finding_type: 'resurrection',
      current_signal: 'resurface',
      current_signal_category: deriveSignalCategories(evaluation, 'lead').join(', '),
      confidence_score: evaluation.overallConfidence,
      confidence_tier: confidenceTier,
      ai_summary: explanation,
      entity_snapshot_at_flag: entitySnapshot,
      supporting_data: evaluation.semanticResult
        ? {
            matched_filters: evaluation.semanticResult.matchedCategories,
          }
        : null,
      value_at_stake: null, // Leads don't have deal value
      status: 'active',
      flagged_month_start: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`,
      first_flagged_at: new Date().toISOString(),
      last_flagged_at: new Date().toISOString(),
    } as never)
    .select('id')
    .single();

  if (error) {
    console.error('[ember-chunk] Failed to create finding:', error);
    return null;
  }

  return data?.id || null;
}

/**
 * Create a not-flagged resurrection finding for records that didn't pass filters.
 * Lightweight: no entity snapshot, no supporting data.
 */
async function createNotFlaggedResurrectionFinding(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  workspaceId: string,
  agentConfigurationId: string,
  agentRunId: string,
  resurrectionCohortId: string,
  entityId: string,
  entityType: 'deal' | 'lead',
  evaluation: Awaited<ReturnType<typeof evaluateRuleSet>> | null
): Promise<void> {
  let summary = 'Record reviewed — did not meet resurrection criteria.';
  if (!evaluation) {
    summary = 'Insufficient activity data for analysis.';
  } else if (evaluation.skippedReason === 'exclusion') {
    summary = 'Record excluded by exclusion rules.';
  }

  const now = new Date();
  const insertData: Record<string, unknown> = {
    workspace_id: workspaceId,
    entity_type: entityType,
    agent_configuration_id: agentConfigurationId,
    agent_run_id: agentRunId,
    resurrection_cohort_id: resurrectionCohortId,
    finding_type: 'resurrection',
    current_signal: 'not_flagged',
    current_signal_category: 'Reviewed (Not Flagged)',
    ai_summary: summary,
    confidence_score: 1.0,
    confidence_tier: 'high',
    entity_snapshot_at_flag: null,
    supporting_data: null,
    status: 'active',
    outcome: 'pending',
    flagged_month_start: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`,
    first_flagged_at: now.toISOString(),
    last_flagged_at: now.toISOString(),
  };

  if (entityType === 'deal') insertData.deal_id = entityId;
  else insertData.lead_id = entityId;

  const { error } = await supabase.from('findings').insert(insertData as never);
  if (error) {
    console.error(
      `[ember-chunk] Failed to create not-flagged finding for ${entityType} ${entityId}:`,
      error
    );
  }
}

async function incrementAgentRunProgressFallback(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  agentRunId: string,
  recordsProcessed: number,
  findingsCreated: number
): Promise<void> {
  const { data: currentRun, error: readError } = await supabase
    .from('agent_runs')
    .select('records_processed, findings_created')
    .eq('id', agentRunId)
    .single();

  if (readError || !currentRun) {
    throw new Error(
      `Failed to read agent run for fallback update: ${readError?.message || 'Run not found'}`
    );
  }

  const { error: updateError } = await supabase
    .from('agent_runs')
    .update({
      records_processed: (currentRun.records_processed || 0) + recordsProcessed,
      findings_created: (currentRun.findings_created || 0) + findingsCreated,
    })
    .eq('id', agentRunId);

  if (updateError) {
    throw new Error(`Fallback agent run progress update failed: ${updateError.message}`);
  }
}

async function incrementOutcomeSnapshotFallback(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  agentRunId: string,
  resurrectionCohortId: string,
  analyzedIncrement: number,
  opportunitiesIncrement: number
): Promise<void> {
  const runContext = await loadRunContext(supabase, agentRunId, resurrectionCohortId);
  const period = getRunPeriod(runContext.startedAt);

  const { data: existingSnapshot, error: readSnapshotError } = await supabase
    .from('resurrection_outcome_snapshots')
    .select('id, analyzed_count, opportunities')
    .eq('workspace_id', runContext.workspaceId)
    .eq('resurrection_cohort_id', runContext.resurrectionCohortId)
    .eq('run_month', period.runMonth)
    .maybeSingle();

  if (readSnapshotError) {
    throw new Error(
      `Failed to read outcome snapshot for fallback update: ${readSnapshotError.message}`
    );
  }

  if (existingSnapshot) {
    const { error: updateError } = await supabase
      .from('resurrection_outcome_snapshots')
      .update({
        analyzed_count: (existingSnapshot.analyzed_count || 0) + analyzedIncrement,
        opportunities: (existingSnapshot.opportunities || 0) + opportunitiesIncrement,
        agent_run_id: agentRunId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existingSnapshot.id);

    if (updateError) {
      throw new Error(`Fallback outcome snapshot increment failed: ${updateError.message}`);
    }
    return;
  }

  const { data: cohortData, error: cohortError } = await supabase
    .from('resurrection_cohorts')
    .select('agent_type, cohort_name')
    .eq('id', runContext.resurrectionCohortId)
    .single();

  if (cohortError || !cohortData) {
    throw new Error(
      `Failed to load cohort for snapshot fallback insert: ${cohortError?.message || 'Cohort not found'}`
    );
  }

  const nowIso = new Date().toISOString();
  const { error: insertError } = await supabase.from('resurrection_outcome_snapshots').insert({
    workspace_id: runContext.workspaceId,
    resurrection_cohort_id: runContext.resurrectionCohortId,
    agent_run_id: agentRunId,
    agent_type: cohortData.agent_type,
    cohort_name: runContext.cohortName || cohortData.cohort_name || 'Unknown Cohort',
    run_date: period.runDate,
    run_month: period.runMonth,
    analyzed_count: analyzedIncrement,
    opportunities: opportunitiesIncrement,
    status: 'running',
    progress_percent: 0,
    last_computed_at: nowIso,
    updated_at: nowIso,
  });

  if (insertError) {
    throw new Error(`Fallback outcome snapshot insert failed: ${insertError.message}`);
  }
}

async function finalizeOutcomeSnapshotWithFallback(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  agentRunId: string,
  resurrectionCohortId: string,
  analyzedCount: number,
  opportunities: number
): Promise<void> {
  const nowIso = new Date().toISOString();
  const updatePayload = {
    status: 'completed',
    progress_percent: 100,
    analyzed_count: analyzedCount,
    opportunities,
    last_computed_at: nowIso,
    updated_at: nowIso,
  };

  const updateByRun = await supabase
    .from('resurrection_outcome_snapshots')
    .update(updatePayload)
    .eq('agent_run_id', agentRunId)
    .select('id');

  if (updateByRun.error) {
    throw new Error(`Failed to finalize snapshot by run id: ${updateByRun.error.message}`);
  }

  if ((updateByRun.data || []).length > 0) {
    return;
  }

  const runContext = await loadRunContext(supabase, agentRunId, resurrectionCohortId);
  const period = getRunPeriod(runContext.startedAt);

  const { data: existingSnapshot, error: readSnapshotError } = await supabase
    .from('resurrection_outcome_snapshots')
    .select('id')
    .eq('workspace_id', runContext.workspaceId)
    .eq('resurrection_cohort_id', runContext.resurrectionCohortId)
    .eq('run_month', period.runMonth)
    .maybeSingle();

  if (readSnapshotError) {
    throw new Error(`Failed to read snapshot for finalize fallback: ${readSnapshotError.message}`);
  }

  if (existingSnapshot) {
    const { error: updateError } = await supabase
      .from('resurrection_outcome_snapshots')
      .update({
        ...updatePayload,
        agent_run_id: agentRunId,
      })
      .eq('id', existingSnapshot.id);

    if (updateError) {
      throw new Error(`Failed to finalize existing snapshot fallback: ${updateError.message}`);
    }
    return;
  }

  const { data: cohortData, error: cohortError } = await supabase
    .from('resurrection_cohorts')
    .select('agent_type, cohort_name')
    .eq('id', runContext.resurrectionCohortId)
    .single();

  if (cohortError || !cohortData) {
    throw new Error(
      `Failed to load cohort for finalize fallback insert: ${cohortError?.message || 'Cohort not found'}`
    );
  }

  const { error: insertError } = await supabase.from('resurrection_outcome_snapshots').insert({
    workspace_id: runContext.workspaceId,
    resurrection_cohort_id: runContext.resurrectionCohortId,
    agent_run_id: agentRunId,
    agent_type: cohortData.agent_type,
    cohort_name: runContext.cohortName || cohortData.cohort_name || 'Unknown Cohort',
    run_date: period.runDate,
    run_month: period.runMonth,
    analyzed_count: analyzedCount,
    opportunities,
    status: 'completed',
    progress_percent: 100,
    last_computed_at: nowIso,
    updated_at: nowIso,
  });

  if (insertError) {
    throw new Error(`Finalize snapshot fallback insert failed: ${insertError.message}`);
  }
}

async function loadRunContext(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  agentRunId: string,
  fallbackCohortId: string
): Promise<{
  workspaceId: string;
  resurrectionCohortId: string;
  cohortName: string | null;
  startedAt: string | null;
}> {
  const { data: runData, error: runError } = await supabase
    .from('agent_runs')
    .select('workspace_id, resurrection_cohort_id, cohort_name, started_at')
    .eq('id', agentRunId)
    .single();

  if (runError || !runData) {
    throw new Error(`Failed to load run context: ${runError?.message || 'Run not found'}`);
  }

  return {
    workspaceId: runData.workspace_id,
    resurrectionCohortId: runData.resurrection_cohort_id || fallbackCohortId,
    cohortName: runData.cohort_name || null,
    startedAt: runData.started_at || null,
  };
}

function getRunPeriod(startedAt: string | null): { runDate: string; runMonth: string } {
  const anchor = startedAt ? new Date(startedAt) : new Date();
  const runMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1).toISOString().split('T')[0];
  return {
    runDate: anchor.toISOString(),
    runMonth,
  };
}

async function markRunAndSnapshotFailed(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  agentRunId: string,
  fallbackCohortId: string | null
): Promise<void> {
  const { data: runData, error: runError } = await supabase
    .from('agent_runs')
    .select(
      'id, workspace_id, status, started_at, created_at, resurrection_cohort_id, records_processed, findings_created'
    )
    .eq('id', agentRunId)
    .maybeSingle();

  if (runError || !runData) {
    console.error('[ember-chunk] Failed to load run for onFailure handling', {
      agentRunId,
      error: runError,
    });
    return;
  }

  const anchorIso = runData.started_at || runData.created_at || new Date().toISOString();
  const anchor = new Date(anchorIso);
  const durationMs = Math.max(0, Date.now() - anchor.getTime());

  if (runData.status !== 'completed' && runData.status !== 'failed') {
    const { error: updateRunError } = await supabase
      .from('agent_runs')
      .update({
        status: 'failed',
        completed_at: new Date().toISOString(),
        duration_ms: durationMs,
      })
      .eq('id', agentRunId);

    if (updateRunError) {
      console.error('[ember-chunk] Failed to mark run as failed during onFailure', {
        agentRunId,
        error: updateRunError,
      });
    }
  }

  const resurrectionCohortId = runData.resurrection_cohort_id || fallbackCohortId;
  if (!resurrectionCohortId) {
    return;
  }

  const runMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1).toISOString().split('T')[0];
  const nowIso = new Date().toISOString();
  const snapshotUpdate = {
    status: 'failed',
    progress_percent: 100,
    last_computed_at: nowIso,
    updated_at: nowIso,
  };

  const updateByRun = await supabase
    .from('resurrection_outcome_snapshots')
    .update(snapshotUpdate)
    .eq('agent_run_id', agentRunId)
    .select('id');

  if (updateByRun.error) {
    console.error('[ember-chunk] Failed to mark snapshot failed by run id', {
      agentRunId,
      resurrectionCohortId,
      error: updateByRun.error,
    });
  } else if ((updateByRun.data || []).length > 0) {
    return;
  }

  const updateByCohortMonth = await supabase
    .from('resurrection_outcome_snapshots')
    .update({
      ...snapshotUpdate,
      agent_run_id: agentRunId,
    })
    .eq('workspace_id', runData.workspace_id)
    .eq('resurrection_cohort_id', resurrectionCohortId)
    .eq('run_month', runMonth)
    .select('id');

  if (updateByCohortMonth.error) {
    console.error('[ember-chunk] Failed to mark snapshot failed by cohort/month', {
      agentRunId,
      resurrectionCohortId,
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
    console.error('[ember-chunk] Failed to load cohort for failed snapshot insert', {
      agentRunId,
      resurrectionCohortId,
      error: cohortError,
    });
    return;
  }

  const insertResult = await supabase.from('resurrection_outcome_snapshots').insert({
    workspace_id: runData.workspace_id,
    resurrection_cohort_id: resurrectionCohortId,
    agent_run_id: agentRunId,
    agent_type: cohortData.agent_type,
    cohort_name: cohortData.cohort_name || 'Unknown Cohort',
    run_date: anchor.toISOString(),
    run_month: runMonth,
    analyzed_count: runData.records_processed || 0,
    opportunities: runData.findings_created || 0,
    status: 'failed',
    progress_percent: 100,
    last_computed_at: nowIso,
    updated_at: nowIso,
  } as never);

  if (insertResult.error) {
    console.error('[ember-chunk] Failed to insert failed snapshot fallback', {
      agentRunId,
      resurrectionCohortId,
      runMonth,
      error: insertResult.error,
    });
  }
}
