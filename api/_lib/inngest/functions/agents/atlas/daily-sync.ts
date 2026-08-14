/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Atlas Agent - Daily Sync Function
 *
 * Triggered after nightly data sync to analyze deals with new activities.
 * - Processes deals that have unanalyzed activities
 * - Analyzes only NEW activities (incremental)
 * - Updates health scores
 * - Creates findings when warranted
 * - Uses ONE deal per Inngest step to avoid Vercel timeout
 */

import { inngest } from '../../../../inngest.js';
import { Sentry } from '../../../../sentry.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';
import { analyzeDeal } from '../../../../agents/atlas/index.js';
import {
  getAllProvidersTokenUsage,
  resetAllProvidersTokenUsage,
} from '../../../../agents/atlas/llm/index.js';
import { generateAndStoreLLMInsight, hasInsightChanged } from '../../../../insights/index.js';
import type { Json, LLMTokenUsage } from '../../../../../../types/db-primitives.js';
import { fetchAllRows, chunk } from '../../initial-sync/utils.js';

// =============================================================================
// FUNCTION
// =============================================================================

export const atlasDailySync = inngest.createFunction(
  {
    id: 'atlas-daily-sync',
    concurrency: {
      limit: 3, // Allow 3 concurrent workspaces
      key: 'event.data.workspaceId',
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

      console.error(`[Atlas Daily Sync] Failed for workspace ${workspaceId}:`, error.message);
    },
  },
  { event: 'atlas/daily-analysis' },
  async ({ event, step }) => {
    const { workspaceId, agentConfigurationId } = event.data;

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

    // Get pipeline_id from the agent configuration (each Atlas config is tied to one pipeline)
    const pipelineId = agentConfig.pipeline_id;

    console.log(`[Atlas Daily Sync] Starting for workspace ${workspaceId}`);
    console.log(`[Atlas Daily Sync] Pipeline: ${pipelineId || 'all (no pipeline filter)'}`);

    // -------------------------------------------------------------------------
    // Step 2: Find deals with unanalyzed activities
    // -------------------------------------------------------------------------
    const dealsWithNewActivities = await step.run('find-deals-with-new-activities', async () => {
      // First, find all deal IDs that have unanalyzed activities
      // Uses fetchAllRows to paginate past PostgREST's 1,000-row default limit
      const activitiesData = await fetchAllRows<{ deal_id: string }>((from, to) =>
        supabase
          .from('activities')
          .select('deal_id')
          .eq('workspace_id', workspaceId)
          .not('deal_id', 'is', null)
          .is('analyzed_at', null)
          .not('activity_notes', 'is', null)
          .range(from, to)
      );

      // Get unique deal IDs
      const dealIds = [...new Set(activitiesData.map((a) => a.deal_id).filter(Boolean))];

      if (dealIds.length === 0) {
        return [];
      }

      // Verify these deals are active and in scope
      // Chunked .in() to avoid PostgREST URL overflow at 200+ UUIDs
      // Note: is_active_sync added via migration - use any cast to break type chain
      const IN_CHUNK_SIZE = 200;
      const dealIdChunks = chunk(dealIds, IN_CHUNK_SIZE);
      const allActiveDeals: { id: string }[] = [];

      for (const idChunk of dealIdChunks) {
        let query = (supabase as any)
          .from('deals')
          .select('id')
          .eq('workspace_id', workspaceId)
          .eq('is_active_sync', true)
          .in('id', idChunk);

        if (pipelineId) {
          query = query.eq('pipeline', pipelineId);
        }

        const { data, error } = (await query) as {
          data: { id: string }[] | null;
          error: any;
        };

        if (error) {
          throw new Error(`Failed to fetch deals: ${error.message}`);
        }

        allActiveDeals.push(...(data || []));
      }

      return allActiveDeals;
    });

    if (dealsWithNewActivities.length === 0) {
      console.log(`[Atlas Daily Sync] No deals with new activities found`);

      // Tier 3: Zero new activities — check if external changes made insight stale
      await step.run('check-insight-staleness', async () => {
        try {
          const changed = await hasInsightChanged(supabase, workspaceId, agentConfigurationId);
          if (changed) {
            await generateAndStoreLLMInsight(
              supabase,
              workspaceId,
              agentConfigurationId,
              'active_deal_guardian'
            );
          }
        } catch (err) {
          console.error(`[Atlas Daily Sync] Staleness check failed:`, (err as Error).message);
          throw err;
        }
      });

      return { processed: 0, findings: 0, status: 'completed' };
    }

    console.log(
      `[Atlas Daily Sync] Found ${dealsWithNewActivities.length} deals with new activities`
    );

    // -------------------------------------------------------------------------
    // Step 3: Create agent run record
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
          records_total: dealsWithNewActivities.length,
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
    // Step 4: Process each deal individually (one step per deal)
    // This avoids Vercel function timeout by ensuring each step completes quickly
    // Token usage is captured per-step and accumulated since serverless resets state
    // -------------------------------------------------------------------------
    const dealIds = dealsWithNewActivities.map((d) => d.id);

    let totalActivitiesAnalyzed = 0;
    let totalFindingsCreated = 0;
    let totalSentimentShifts = 0;

    // Accumulate token usage across steps (serverless resets provider state between steps)
    const accumulatedTokenUsage: LLMTokenUsage = {};

    for (let i = 0; i < dealIds.length; i++) {
      const dealId = dealIds[i];

      const result = await step.run(`analyze-deal-${dealId.substring(0, 8)}`, async () => {
        const startTime = Date.now();
        console.log(`[Atlas Daily Sync] Processing deal ${i + 1}/${dealIds.length} (${dealId})`);

        // Reset token usage before this step to get accurate per-step count
        resetAllProvidersTokenUsage();

        try {
          const analysisResult = await analyzeDeal({
            workspaceId,
            agentConfigurationId,
            agentRunId: agentRun.id,
            dealId,
            analyzeAllActivities: false, // Daily sync: only analyze NEW activities
          });

          // Capture token usage for this step
          const stepTokenUsage = getAllProvidersTokenUsage();

          const duration = Date.now() - startTime;
          console.log(
            `[Atlas Daily Sync] Deal ${dealId} completed in ${duration}ms: ${analysisResult.activitiesAnalyzed} activities, ${analysisResult.findingsCreated} findings`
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
            sentimentShiftDetected: analysisResult.sentimentShiftDetected || false,
            tokenUsage: stepTokenUsage,
          };
        } catch (error) {
          const duration = Date.now() - startTime;
          console.error(
            `[Atlas Daily Sync] Failed to analyze deal ${dealId} after ${duration}ms:`,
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
            sentimentShiftDetected: false,
            tokenUsage: stepTokenUsage,
          };
        }
      });

      totalActivitiesAnalyzed += result.activitiesAnalyzed;
      totalFindingsCreated += result.findingsCreated;
      if (result.sentimentShiftDetected) totalSentimentShifts++;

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
    // Step 5: Complete agent run with accumulated token usage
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

    // -------------------------------------------------------------------------
    // Step 6: Generate agent insight for Inbox tab (three-tier regeneration)
    // -------------------------------------------------------------------------
    await step.run('generate-insight', async () => {
      try {
        if (totalFindingsCreated > 0) {
          // Tier 1: New findings — always regenerate with LLM
          await generateAndStoreLLMInsight(
            supabase,
            workspaceId,
            agentConfigurationId,
            'active_deal_guardian'
          );
        } else {
          // Tier 2: Activities processed, no new findings — check staleness
          const changed = await hasInsightChanged(supabase, workspaceId, agentConfigurationId);
          if (changed) {
            await generateAndStoreLLMInsight(
              supabase,
              workspaceId,
              agentConfigurationId,
              'active_deal_guardian'
            );
          }
          // else: keep existing insight
        }
      } catch (err) {
        console.error(
          `[Atlas Daily Sync] Insight generation failed (non-blocking):`,
          (err as Error).message
        );
      }
    });

    console.log(
      `[Atlas Daily Sync] Completed: ${dealsWithNewActivities.length} deals, ${totalActivitiesAnalyzed} activities, ${totalFindingsCreated} findings, ${totalSentimentShifts} sentiment shifts`
    );

    return {
      processed: dealsWithNewActivities.length,
      activitiesAnalyzed: totalActivitiesAnalyzed,
      findings: totalFindingsCreated,
      sentimentShifts: totalSentimentShifts,
      status: 'completed',
      agentRunId: agentRun.id,
    };
  }
);
