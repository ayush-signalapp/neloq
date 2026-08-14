/* eslint-disable no-console */
/**
 * Iris Agent - Daily Sync Function
 *
 * Triggered by nightly data sync to analyze leads with new activities.
 * - Processes leads with NEW unanalyzed activities
 * - Only analyzes activities that haven't been analyzed yet (analyzed_at IS NULL)
 * - Uses ONE lead per Inngest step to avoid Vercel timeout
 *
 * Previously: Cron-based (0 6 * * *)
 * Now: Event-triggered (iris/daily-analysis) from nightly data sync
 */

import { inngest } from '../../../../inngest.js';
import { Sentry } from '../../../../sentry.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';
import { analyzeLead } from '../../../../agents/iris/index.js';
import {
  getAllProvidersTokenUsage,
  resetAllProvidersTokenUsage,
} from '../../../../agents/iris/llm/index.js';
import { generateAndStoreLLMInsight, hasInsightChanged } from '../../../../insights/index.js';
import type { SignalsToWatch } from '../../../../agents/iris/types.js';
import type { Json, LLMTokenUsage } from '../../../../../../types/db-primitives.js';
import { fetchAllRows, chunk } from '../../initial-sync/utils.js';

// =============================================================================
// FUNCTION
// =============================================================================

export const irisDailySync = inngest.createFunction(
  {
    id: 'iris-daily-sync',
    concurrency: {
      limit: 3,
      key: 'event.data.workspaceId', // Limit per workspace
    },
    retries: 3,
    onFailure: async ({ event, error }) => {
      // Save failed status with any accumulated token usage
      const { workspaceId, agentConfigurationId } = event.data.event.data;
      const supabase = await createWorkspaceScopedClient(workspaceId);

      // Get token usage from all providers (may have partial usage before failure)
      const llmTokenUsage: LLMTokenUsage = getAllProvidersTokenUsage();

      // Find the agent run (if it was created)
      const { data: agentRun } = await supabase
        .from('agent_runs')
        .select('id, started_at')
        .eq('workspace_id', workspaceId)
        .eq('agent_configuration_id', agentConfigurationId)
        .eq('run_type', 'daily_sync')
        .eq('status', 'running')
        .order('started_at', { ascending: false })
        .limit(1)
        .single();

      if (agentRun) {
        const duration = Date.now() - new Date(agentRun.started_at!).getTime();

        await supabase
          .from('agent_runs')
          .update({
            status: 'failed',
            completed_at: new Date().toISOString(),
            duration_ms: duration,
            llm_token_usage: (Object.keys(llmTokenUsage).length > 0 ? llmTokenUsage : null) as Json,
          })
          .eq('id', agentRun.id);
      }

      // Reset token usage for all providers
      resetAllProvidersTokenUsage();

      console.error(`[Iris Daily Sync] Failed for workspace ${workspaceId}:`, error.message);
    },
  },
  { event: 'iris/daily-analysis' }, // Changed from cron to event trigger
  async ({ event, step }) => {
    const { workspaceId, agentConfigurationId } = event.data;

    console.log(`[Iris Daily Sync] Starting for workspace ${workspaceId}`);

    const supabase = await createWorkspaceScopedClient(workspaceId);

    // -------------------------------------------------------------------------
    // Step 1: Get agent configuration
    // -------------------------------------------------------------------------
    const agentConfig = await step.run('get-agent-config', async () => {
      const { data, error } = await supabase
        .from('agent_configurations')
        .select('*')
        .eq('id', agentConfigurationId)
        .single();

      if (error || !data) {
        throw new Error(`Agent configuration not found: ${agentConfigurationId}`);
      }

      return data;
    });

    const signalsToWatch = agentConfig.signals_to_watch as unknown as SignalsToWatch | null;
    const competitors = signalsToWatch?.competitors || [];
    const customKeywords = signalsToWatch?.custom_keywords || [];

    console.log(`[Iris Daily Sync] Competitors to watch: ${competitors.join(', ') || 'none'}`);
    console.log(`[Iris Daily Sync] Custom keywords: ${customKeywords.join(', ') || 'none'}`);

    // -------------------------------------------------------------------------
    // Step 2: Get last sync timestamp
    // -------------------------------------------------------------------------
    const lastSyncAt = await step.run('get-last-sync', async () => {
      const { data: lastRun } = await supabase
        .from('agent_runs')
        .select('completed_at')
        .eq('workspace_id', workspaceId)
        .eq('agent_configuration_id', agentConfigurationId)
        .eq('status', 'completed')
        .order('completed_at', { ascending: false })
        .limit(1)
        .single();

      return lastRun?.completed_at || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    });

    console.log(`[Iris Daily Sync] Last Iris run: ${lastSyncAt}`);

    // -------------------------------------------------------------------------
    // Step 3: Find leads with unanalyzed activities
    // -------------------------------------------------------------------------
    const leadsToProcess = await step.run('find-leads-to-process', async () => {
      // Find leads with unanalyzed activities
      // This is the primary driver - we only analyze leads that have new data
      // Uses fetchAllRows to paginate past PostgREST's 1,000-row default limit
      const leadsWithNewActivities = await fetchAllRows<{ lead_id: string }>((from, to) =>
        supabase
          .from('activities')
          .select('lead_id')
          .eq('workspace_id', workspaceId)
          .is('analyzed_at', null)
          .not('activity_notes', 'is', null)
          .not('lead_id', 'is', null)
          .range(from, to)
      );

      // Deduplicate and filter to active leads only
      const uniqueLeadIds = [
        ...new Set(leadsWithNewActivities.map((a) => a.lead_id).filter(Boolean)),
      ];

      if (uniqueLeadIds.length === 0) {
        return [];
      }

      // Verify these are active leads (in Iris scope, not deal-associated-only)
      // Chunked .in() to avoid PostgREST URL overflow at 200+ UUIDs
      const IN_CHUNK_SIZE = 200;
      const leadIdChunks = chunk(uniqueLeadIds, IN_CHUNK_SIZE);
      const allActiveLeads: { id: string }[] = [];

      for (const idChunk of leadIdChunks) {
        const { data, error } = await supabase
          .from('leads')
          .select('id')
          .eq('workspace_id', workspaceId)
          .eq('is_active_lead', true)
          .in('id', idChunk);

        if (error) {
          throw new Error(`Failed to fetch active leads chunk: ${error.message}`);
        }

        allActiveLeads.push(...(data || []));
      }

      return allActiveLeads.map((l) => l.id);
    });

    if (leadsToProcess.length === 0) {
      console.log(`[Iris Daily Sync] No leads with unanalyzed activities`);

      // Tier 3: Zero new activities — check if external changes made insight stale
      await step.run('check-insight-staleness', async () => {
        try {
          const changed = await hasInsightChanged(supabase, workspaceId, agentConfigurationId);
          if (changed) {
            await generateAndStoreLLMInsight(
              supabase,
              workspaceId,
              agentConfigurationId,
              'active_lead_monitor'
            );
          }
        } catch (err) {
          console.error(
            `[Iris Daily Sync] Staleness check failed (non-blocking):`,
            (err as Error).message
          );
        }
      });

      return {
        workspaceId,
        leadsProcessed: 0,
        findingsCreated: 0,
        status: 'completed',
      };
    }

    console.log(
      `[Iris Daily Sync] Found ${leadsToProcess.length} leads with unanalyzed activities`
    );

    // -------------------------------------------------------------------------
    // Step 4: Create agent run record
    // -------------------------------------------------------------------------
    const agentRun = await step.run('create-agent-run', async () => {
      const { data, error } = await supabase
        .from('agent_runs')
        .insert({
          workspace_id: workspaceId,
          agent_configuration_id: agentConfigurationId,
          run_type: 'daily_sync',
          status: 'running',
          started_at: new Date().toISOString(),
          records_total: leadsToProcess.length,
          inngest_run_id: event.id,
        })
        .select()
        .single();

      if (error || !data) {
        throw new Error(`Failed to create agent run: ${error?.message}`);
      }

      return data;
    });

    // -------------------------------------------------------------------------
    // Step 5: Process each lead individually (one step per lead)
    // This avoids Vercel function timeout by ensuring each step completes quickly
    // Token usage is captured per-step and accumulated since serverless resets state
    // -------------------------------------------------------------------------
    let totalActivitiesAnalyzed = 0;
    let totalFindingsCreated = 0;

    // Accumulate token usage across steps (serverless resets provider state between steps)
    const accumulatedTokenUsage: LLMTokenUsage = {};

    for (let i = 0; i < leadsToProcess.length; i++) {
      const leadId = leadsToProcess[i];

      const result = await step.run(`analyze-lead-${leadId.substring(0, 8)}`, async () => {
        const startTime = Date.now();
        console.log(
          `[Iris Daily Sync] Processing lead ${i + 1}/${leadsToProcess.length} (${leadId})`
        );

        // Reset token usage before this step to get accurate per-step count
        resetAllProvidersTokenUsage();

        try {
          const analysisResult = await analyzeLead({
            workspaceId,
            agentConfigurationId,
            agentRunId: agentRun.id,
            leadId,
            analyzeAllActivities: false, // Only NEW unanalyzed activities
          });

          // Capture token usage for this step
          const stepTokenUsage = getAllProvidersTokenUsage();

          const duration = Date.now() - startTime;
          console.log(
            `[Iris Daily Sync] Lead ${leadId} completed in ${duration}ms: ${analysisResult.activitiesAnalyzed} activities, ${analysisResult.findingsCreated} findings`
          );

          // Update agent run progress
          await supabase.rpc('increment_agent_run_progress', {
            p_run_id: agentRun.id,
            p_records: 1,
            p_findings: analysisResult.findingsCreated,
          });

          return {
            success: true,
            activitiesAnalyzed: analysisResult.activitiesAnalyzed,
            findingsCreated: analysisResult.findingsCreated,
            tokenUsage: stepTokenUsage,
          };
        } catch (error) {
          const duration = Date.now() - startTime;
          console.error(
            `[Iris Daily Sync] Failed to analyze lead ${leadId} after ${duration}ms:`,
            error
          );

          // Capture any partial token usage even on error
          const stepTokenUsage = getAllProvidersTokenUsage();

          // Still update progress (mark as processed but with 0 findings)
          await supabase.rpc('increment_agent_run_progress', {
            p_run_id: agentRun.id,
            p_records: 1,
            p_findings: 0,
          });

          return {
            success: false,
            activitiesAnalyzed: 0,
            findingsCreated: 0,
            tokenUsage: stepTokenUsage,
          };
        }
      });

      totalActivitiesAnalyzed += result.activitiesAnalyzed;
      totalFindingsCreated += result.findingsCreated;

      // Accumulate token usage from this step
      if (result.tokenUsage) {
        for (const [provider, usage] of Object.entries(result.tokenUsage)) {
          if (!accumulatedTokenUsage[provider]) {
            accumulatedTokenUsage[provider] = { input_tokens: 0, output_tokens: 0 };
          }
          accumulatedTokenUsage[provider].input_tokens += usage.input_tokens || 0;
          accumulatedTokenUsage[provider].output_tokens += usage.output_tokens || 0;
        }
      }
    }

    // -------------------------------------------------------------------------
    // Step 6: Complete agent run with accumulated token usage
    // -------------------------------------------------------------------------
    const finalTokenUsage = accumulatedTokenUsage;

    await step.run('complete-run', async () => {
      const duration = Date.now() - new Date(agentRun.started_at!).getTime();

      await supabase
        .from('agent_runs')
        .update({
          status: 'completed',
          completed_at: new Date().toISOString(),
          duration_ms: duration,
          llm_token_usage: (Object.keys(finalTokenUsage).length > 0
            ? finalTokenUsage
            : null) as Json,
        })
        .eq('id', agentRun.id);

      // Report accumulated token usage to Sentry performance dashboard
      if (Sentry.getActiveSpan()) {
        let totalInput = 0,
          totalOutput = 0;
        for (const usage of Object.values(finalTokenUsage)) {
          totalInput += usage.input_tokens;
          totalOutput += usage.output_tokens;
        }
        if (totalInput > 0 || totalOutput > 0) {
          Sentry.setMeasurement('llm.input_tokens', totalInput, 'none');
          Sentry.setMeasurement('llm.output_tokens', totalOutput, 'none');
        }
      }

      // Reset token usage for all providers for next run
      resetAllProvidersTokenUsage();
    });

    console.log(
      `[Iris Daily Sync] Completed: ${leadsToProcess.length} leads, ${totalActivitiesAnalyzed} activities, ${totalFindingsCreated} findings`
    );

    // -------------------------------------------------------------------------
    // Step 7: Emit completion event to trigger Atlas daily sync
    // This MUST fire before insight generation — slow LLM calls should not
    // delay the Atlas trigger. Atlas daily sync depends on this event.
    // -------------------------------------------------------------------------
    await step.sendEvent('trigger-atlas-daily-sync', {
      name: 'iris/daily-sync-complete',
      data: {
        workspaceId,
        agentConfigurationId,
        leadsProcessed: leadsToProcess.length,
        activitiesAnalyzed: totalActivitiesAnalyzed,
        findingsCreated: totalFindingsCreated,
      },
    });

    console.log(`[Iris Daily Sync] Emitted completion event for Atlas to start`);

    // -------------------------------------------------------------------------
    // Step 8: Generate agent insight for Inbox tab (three-tier regeneration)
    // Placed AFTER Atlas trigger so LLM latency doesn't delay Atlas daily sync.
    // -------------------------------------------------------------------------
    await step.run('generate-insight', async () => {
      try {
        if (totalFindingsCreated > 0) {
          // Tier 1: New findings — always regenerate with LLM
          await generateAndStoreLLMInsight(
            supabase,
            workspaceId,
            agentConfigurationId,
            'active_lead_monitor'
          );
        } else {
          // Tier 2: Activities processed, no new findings — check staleness
          const changed = await hasInsightChanged(supabase, workspaceId, agentConfigurationId);
          if (changed) {
            await generateAndStoreLLMInsight(
              supabase,
              workspaceId,
              agentConfigurationId,
              'active_lead_monitor'
            );
          }
          // else: keep existing insight
        }
      } catch (err) {
        console.error(
          `[Iris Daily Sync] Insight generation failed (non-blocking):`,
          (err as Error).message
        );
      }
    });

    return {
      workspaceId,
      leadsProcessed: leadsToProcess.length,
      activitiesAnalyzed: totalActivitiesAnalyzed,
      findingsCreated: totalFindingsCreated,
      status: 'completed',
      agentRunId: agentRun.id,
    };
  }
);
