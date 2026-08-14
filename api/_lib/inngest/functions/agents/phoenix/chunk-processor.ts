/**
 * Phoenix Chunk Processor
 *
 * Processes chunks of deals for resurrection analysis.
 * For each deal, this processor:
 * 1. Loads the deal with contacts and all activities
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
  type DealForEvaluation,
  type ActivityForEvaluation,
} from '../../../../agents/resurrection/index.js';
import { ResurrectionLLMAdapter } from '../../../../agents/resurrection/llm-adapter.js';
import type { PhoenixChunkProcessEventData } from '../../../../agents/resurrection/types.js';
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

export const phoenixChunkProcessor = inngest.createFunction(
  {
    id: 'phoenix-chunk-processor',
    concurrency: [
      { limit: 5, key: 'event.data.workspaceId' },
      { limit: 50, scope: 'account', key: '"phoenix-chunk-processor"' },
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
        console.error('[phoenix-chunk] onFailure missing workspaceId or agentRunId');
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
          agentType: 'deal_resurrection',
        },
      });

      console.error(
        `[phoenix-chunk] Failed for workspace ${workspaceId}, run ${agentRunId}:`,
        error.message
      );
    },
  },
  { event: 'phoenix/chunk-process' },
  async ({ event, step }) => {
    const {
      workspaceId,
      agentConfigurationId,
      agentRunId,
      resurrectionCohortId,
      ruleSetConfig,
      dealIds,
      chunkIndex,
      totalChunks,
    } = event.data as PhoenixChunkProcessEventData;

    console.info(
      `[phoenix-chunk] Processing chunk ${chunkIndex + 1}/${totalChunks} with ${dealIds.length} deals`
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
        // 23505 = unique violation (chunk already processed)
        if ('code' in error && error.code === '23505') {
          return true;
        }
        console.error('[phoenix-chunk] Failed to record chunk:', error);
      }

      return false;
    });

    if (alreadyProcessed) {
      console.info(`[phoenix-chunk] Skipping chunk ${chunkIndex + 1} (already processed)`);
      return { chunkIndex, skipped: true };
    }

    // -------------------------------------------------------------------------
    // Step 1: Fetch activities from HubSpot for this chunk's entities
    // (Two-Phase Architecture: activities are fetched per-chunk, not centrally)
    // -------------------------------------------------------------------------
    await step.run('fetch-chunk-activities', async () => {
      const hubspot = await getHubSpotCompatClient(workspaceId);
      const chunkSupabase = await createWorkspaceScopedClient(workspaceId);

      // Resolve deal CRM IDs
      const { data: deals } = await chunkSupabase
        .from('deals')
        .select('id, crm_id, associated_contact_ids')
        .eq('workspace_id', workspaceId)
        .in('id', dealIds);

      if (!deals?.length) return { activitiesFetched: 0 };

      const dealCrmIds = deals.map((d) => d.crm_id).filter(Boolean) as string[];
      const dealCrmMap = new Map(deals.filter((d) => d.crm_id).map((d) => [d.crm_id!, d.id]));

      // Resolve contact CRM IDs (for Phoenix multi-threaded context)
      const contactCrmIds = new Set<string>();
      for (const deal of deals) {
        if (Array.isArray(deal.associated_contact_ids)) {
          for (const cid of deal.associated_contact_ids as Array<string | number>) {
            contactCrmIds.add(String(cid));
          }
        }
      }

      const contactCrmMap = new Map<string, string>();
      if (contactCrmIds.size > 0) {
        // Chunked .in() to avoid PostgREST URL overflow with many contact CRM IDs
        const IN_CHUNK_SIZE = 200;
        const crmIdArray = Array.from(contactCrmIds);
        for (const crmIdChunk of chunkArray(crmIdArray, IN_CHUNK_SIZE)) {
          const { data: contacts } = await chunkSupabase
            .from('leads')
            .select('id, crm_id')
            .eq('workspace_id', workspaceId)
            .in('crm_id', crmIdChunk);

          for (const c of contacts || []) {
            if (c.crm_id) contactCrmMap.set(c.crm_id, c.id);
          }
        }
      }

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
          // Batch association: deals → engagements (1 HubSpot call for ≤50 deals)
          const dealAssocs = await hubspot.batchGetEntityEngagementAssociations(
            'deals',
            engType,
            dealCrmIds
          );

          // Batch association: contacts → engagements (≤2 calls for ~150 contacts)
          const contactAssocResults: Array<{
            from: { id: string };
            to: Array<{ toObjectId: string }>;
          }> = [];
          if (contactCrmMap.size > 0) {
            const contactBatches = chunkArray(Array.from(contactCrmMap.keys()), 100);
            for (const batch of contactBatches) {
              const batchResult = await hubspot.batchGetEntityEngagementAssociations(
                'contacts',
                engType,
                batch
              );
              contactAssocResults.push(...(batchResult.results || []));
            }
          }

          // Collect unique engagement IDs with source tracking (deal_id / lead_id)
          const engagementSourceMap = new Map<
            string,
            { dealId: string | null; leadId: string | null }
          >();

          for (const result of dealAssocs.results || []) {
            const dealId = dealCrmMap.get(result.from.id);
            for (const to of result.to || []) {
              engagementSourceMap.set(to.toObjectId, {
                dealId: dealId || null,
                leadId: engagementSourceMap.get(to.toObjectId)?.leadId || null,
              });
            }
          }

          for (const result of contactAssocResults) {
            const leadId = contactCrmMap.get(result.from.id);
            for (const to of result.to || []) {
              const existing = engagementSourceMap.get(to.toObjectId);
              engagementSourceMap.set(to.toObjectId, {
                dealId: existing?.dealId || null,
                leadId: leadId || existing?.leadId || null,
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
            `[phoenix-chunk] Error fetching ${engType} activities for chunk ${chunkIndex}:`,
            error
          );
        }
      }

      // Recompute timestamps for this chunk's deals
      await recomputeTimestampsForEntities({
        workspaceId,
        entityType: 'deal',
        entityIds: dealIds,
      });

      console.log(
        `[phoenix-chunk] Fetched ${totalActivities} activities for chunk ${chunkIndex + 1}/${totalChunks}`
      );

      return { activitiesFetched: totalActivities };
    });

    // -------------------------------------------------------------------------
    // Step 2: Load deals with activities
    // -------------------------------------------------------------------------
    const dealsWithDataRaw = await step.run('load-deals', async () => {
      // Load deals
      const { data: deals, error: dealError } = await supabase
        .from('deals')
        .select('*')
        .eq('workspace_id', workspaceId)
        .in('id', dealIds);

      if (dealError || !deals) {
        throw new Error(`Failed to load deals: ${dealError?.message}`);
      }

      // Load activities for all deals (paginated to avoid PostgREST 1,000-row truncation)
      let activities: ActivityRow[] = [];
      try {
        activities = await fetchAllRows<ActivityRow>((from, to) =>
          supabase
            .from('activities')
            .select('*')
            .eq('workspace_id', workspaceId)
            .in('deal_id', dealIds)
            .range(from, to)
        );
      } catch (error: any) {
        console.error(`Failed to load activities: ${error.message}`);
      }

      // Load associated contacts' activities (for multi-threaded context)
      // associated_contact_ids are CRM IDs; map to internal lead UUIDs first
      const contactCrmIds = deals.flatMap((d) => {
        const ids = d.associated_contact_ids;
        if (Array.isArray(ids)) {
          return ids.filter(
            (id): id is string | number => typeof id === 'string' || typeof id === 'number'
          );
        }
        return [];
      });

      const contactIdMap = new Map<
        string,
        {
          id: string;
          full_name: string | null;
          email: string | null;
          last_activity_at?: string | null;
          last_human_activity_at?: string | null;
          status?: string | null;
        }
      >();
      if (contactCrmIds.length > 0) {
        const { data: contacts } = await supabase
          .from('leads')
          .select('id, crm_id, full_name, email, last_activity_at, last_human_activity_at, status')
          .eq('workspace_id', workspaceId)
          .in('crm_id', contactCrmIds.map(String));

        for (const c of contacts || []) {
          if (c.crm_id === null || c.crm_id === undefined) continue;
          contactIdMap.set(String(c.crm_id), {
            id: c.id,
            full_name: c.full_name,
            email: c.email,
            last_activity_at: c.last_activity_at,
            last_human_activity_at: c.last_human_activity_at,
            status: c.status,
          });
        }
      }

      const contactLeadIds = Array.from(contactIdMap.values()).map((c) => c.id);
      let contactActivities: ActivityRow[] = [];

      if (contactLeadIds.length > 0) {
        try {
          contactActivities = await fetchAllRows<ActivityRow>((from, to) =>
            supabase
              .from('activities')
              .select('*')
              .eq('workspace_id', workspaceId)
              .in('lead_id', contactLeadIds as string[])
              .range(from, to)
          );
        } catch (error: any) {
          console.error(`Failed to load contact activities: ${error.message}`);
        }
      }

      // Group activities by deal
      const activitiesByDeal = new Map<string, ActivityRow[]>();
      for (const activity of activities) {
        const dealId = activity.deal_id;
        if (!activitiesByDeal.has(dealId)) {
          activitiesByDeal.set(dealId, []);
        }
        activitiesByDeal.get(dealId)!.push(activity);
      }

      // Also include contact activities for each deal
      const contactActivitiesByDeal = new Map<string, ActivityRow[]>();
      const leadLabelMap = new Map<string, string>();
      for (const contact of contactIdMap.values()) {
        const label = contact.full_name || contact.email || 'Lead';
        leadLabelMap.set(contact.id, label);
      }

      for (const deal of deals) {
        const crmIds: Array<string | number> = Array.isArray(deal.associated_contact_ids)
          ? (deal.associated_contact_ids as (string | number)[])
          : [];
        const leadIds = crmIds
          .map((id) => contactIdMap.get(String(id))?.id)
          .filter((id): id is string => Boolean(id));
        const relatedActivities = contactActivities.filter(
          (a) => a.lead_id && leadIds.includes(a.lead_id)
        );
        contactActivitiesByDeal.set(deal.id, relatedActivities);
      }

      // Combine into DealForEvaluation format
      return deals.map((deal) => {
        const dealActivities = activitiesByDeal.get(deal.id) || [];
        const relatedContactActivities = contactActivitiesByDeal.get(deal.id) || [];

        // Merge and deduplicate activities by activity_schema_key.
        // A single HubSpot engagement can be associated with both a deal and a contact,
        // causing it to appear in both dealActivities (via deal_id query) and
        // relatedContactActivities (via lead_id query). Dedup by schema key to prevent
        // inflated activity counts in fast filters and duplicate context in LLM prompts.
        // Activities without a schema key (e.g. from non-HubSpot integrations) are kept as-is.
        const seenKeys = new Set<string>();
        const allActivities = [...dealActivities, ...relatedContactActivities].filter((a) => {
          const key = a.activity_schema_key;
          if (!key) return true; // keep null-key activities (can't dedup them)
          if (seenKeys.has(key)) return false;
          seenKeys.add(key);
          return true;
        });

        // Safely cast associated_contact_ids (CRM IDs)
        const associatedContactIds: string[] = Array.isArray(deal.associated_contact_ids)
          ? deal.associated_contact_ids.map((id: unknown) => String(id))
          : [];
        const associatedContacts = associatedContactIds
          .map((id) => contactIdMap.get(id))
          .filter(
            (
              c
            ): c is {
              id: string;
              full_name: string | null;
              email: string | null;
              last_activity_at?: string | null;
              last_human_activity_at?: string | null;
              status?: string | null;
            } => Boolean(c)
          );

        return {
          id: deal.id,
          deal_name: deal.deal_name || '',
          amount: deal.amount,
          pipeline: deal.pipeline,
          stage: deal.stage,
          close_date: deal.close_date,
          created_at: deal.created_at,
          owner_id: deal.owner_id,
          last_activity_at: deal.last_activity_at,
          last_human_activity_at: deal.last_human_activity_at,
          stage_changed_at: deal.stage_changed_at,
          associated_contact_ids: associatedContactIds,
          associated_contacts: associatedContacts,
          activities: allActivities.map((activity: ActivityRow) => {
            const isContactActivity = Boolean(activity.lead_id);
            if (isContactActivity) {
              const label = leadLabelMap.get(activity.lead_id!) || 'Lead';
              return transformToActivityForEvaluation(activity, {
                sourceEntityType: 'lead',
                sourceEntityId: activity.lead_id,
                sourceEntityLabel: label,
              });
            }
            return transformToActivityForEvaluation(activity, {
              sourceEntityType: 'deal',
              sourceEntityId: deal.id,
              sourceEntityLabel: deal.deal_name || 'Deal',
            });
          }),
        } as DealForEvaluation;
      });
    });

    // Cast the result to get proper typing (step.run wraps in Jsonify)
    const dealsWithDataAll = dealsWithDataRaw as DealForEvaluation[];

    // -------------------------------------------------------------------------
    // Step 2b: Apply activity-based fast filters
    // (Attribute filters already applied by orchestrator; this covers activity
    //  count thresholds and data sufficiency)
    // -------------------------------------------------------------------------
    const dealsWithData = dealsWithDataAll.filter((deal) => {
      const result = evaluateActivityFastFilters(deal, ruleSetConfig);
      if (!result.passes) {
        console.info(
          `[phoenix-chunk] Deal ${deal.id} filtered by activity fast filter: ${result.reason}`
        );
      }
      return result.passes;
    });

    if (dealsWithData.length < dealsWithDataAll.length) {
      console.info(
        `[phoenix-chunk] Activity fast filters: ${dealsWithData.length}/${dealsWithDataAll.length} deals passed`
      );
    }

    // -------------------------------------------------------------------------
    // Step 3: Process each deal through rule evaluation
    // -------------------------------------------------------------------------
    const results = await step.run('evaluate-deals', async () => {
      let findingsCreated = 0;
      let recordsProcessed = 0;
      let skippedInsufficient = 0;
      let skippedExclusion = 0;
      let skippedSemantic = 0;

      // Create LLM adapter
      const llmProvider = new ResurrectionLLMAdapter(workspaceId);

      for (const deal of dealsWithData) {
        recordsProcessed++;

        // Double-check activity data sufficiency
        if (!hasEnoughActivityData(deal)) {
          skippedInsufficient++;
          console.info(`[phoenix-chunk] Skipping deal ${deal.id}: insufficient activity data`);
          await createNotFlaggedResurrectionFinding(
            supabase,
            workspaceId,
            agentConfigurationId,
            agentRunId,
            resurrectionCohortId,
            deal.id,
            'deal',
            null
          );
          continue;
        }

        try {
          // Evaluate full rule set (including LLM semantic filters)
          const evaluation = await evaluateRuleSet(deal, ruleSetConfig, 'deal', {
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
              deal.id,
              'deal',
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
            deal,
            evaluation,
            ruleSetConfig
          );

          if (finding) {
            findingsCreated++;
          }
        } catch (error) {
          console.error(`[phoenix-chunk] Error evaluating deal ${deal.id}:`, error);
          // Continue processing other deals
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
          '[phoenix-chunk] increment_agent_run_progress RPC failed, falling back to direct update',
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
          '[phoenix-chunk] increment_resurrection_snapshot_counters RPC failed, falling back to direct update',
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
            console.info('[phoenix-chunk] Skipping finalize because run is already failed', {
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
          console.info('[phoenix-chunk] Finalized run drop-off summary', {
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
              agentType: 'deal_resurrection',
              triggeredByUserId: runData.triggered_by_user_id || '',
              findingsCreated,
            },
          });
        }
      });
    }

    console.info(`[phoenix-chunk] Chunk ${chunkIndex + 1} complete:`, results);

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
  source?: {
    sourceEntityType: 'deal' | 'lead';
    sourceEntityId?: string;
    sourceEntityLabel?: string;
  }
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
  deal: DealForEvaluation,
  evaluation: Awaited<ReturnType<typeof evaluateRuleSet>>,
  _ruleSetConfig: ResurrectionRuleSetConfig
): Promise<string | null> {
  // Generate explanation for AI summary
  const explanation = generateResurrectionExplanation(evaluation, 'deal');
  const entitySnapshot = createEntitySnapshot(deal, 'deal');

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
      deal_id: deal.id,
      entity_type: 'deal',
      agent_configuration_id: agentConfigurationId,
      agent_run_id: agentRunId,
      resurrection_cohort_id: resurrectionCohortId,
      finding_type: 'resurrection',
      current_signal: 'resurface',
      current_signal_category: deriveSignalCategories(evaluation, 'deal').join(', '),
      confidence_score: evaluation.overallConfidence,
      confidence_tier: confidenceTier,
      ai_summary: explanation,
      entity_snapshot_at_flag: entitySnapshot,
      supporting_data: evaluation.semanticResult
        ? {
            matched_filters: evaluation.semanticResult.matchedCategories,
          }
        : null,
      value_at_stake: deal.amount,
      status: 'active',
      flagged_month_start: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`,
      first_flagged_at: new Date().toISOString(),
      last_flagged_at: new Date().toISOString(),
    } as never)
    .select('id')
    .single();

  if (error) {
    console.error('[phoenix-chunk] Failed to create finding:', error);
    return null;
  }

  return data?.id || null;
}

/**
 * Create a lightweight not-flagged finding for records that didn't pass evaluation.
 * Provides audit trail so users can verify agent work on non-flagged records.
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
      `[phoenix-chunk] Failed to create not-flagged finding for ${entityType} ${entityId}:`,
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
    console.error('[phoenix-chunk] Failed to load run for onFailure handling', {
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
      console.error('[phoenix-chunk] Failed to mark run as failed during onFailure', {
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
    console.error('[phoenix-chunk] Failed to mark snapshot failed by run id', {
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
    console.error('[phoenix-chunk] Failed to mark snapshot failed by cohort/month', {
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
    console.error('[phoenix-chunk] Failed to load cohort for failed snapshot insert', {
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
    console.error('[phoenix-chunk] Failed to insert failed snapshot fallback', {
      agentRunId,
      resurrectionCohortId,
      runMonth,
      error: insertResult.error,
    });
  }
}
