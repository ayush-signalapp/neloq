/**
 * Atlas Agent - Single Deal Analysis Function
 *
 * Processes a single deal analysis as part of the fan-out pattern.
 * This function is invoked by atlas/initial-sync via step.sendEvent.
 *
 * Features:
 * - Detailed timing instrumentation for performance analysis
 * - Isolated execution per deal (avoids timeout issues)
 * - Automatic progress tracking via RPC
 * - Token usage tracking per deal
 */

import { inngest } from '../../../../inngest.js';
import { initSentry, Sentry } from '../../../../sentry.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';
import { analyzeDeal } from '../../../../agents/atlas/index.js';
import type { DealAnalysisTimings } from '../../../../agents/atlas/analyzer.js';
import {
  getAllProvidersTokenUsage,
  resetAllProvidersTokenUsage,
} from '../../../../agents/atlas/llm/index.js';
import {
  tryClaimRunEntity,
  markRunEntityProcessed,
  markRunEntityFailed,
} from '../run-entity-idempotency.js';

// =============================================================================
// TYPES
// =============================================================================

interface AnalyzeDealEventData {
  workspaceId: string;
  agentConfigurationId: string;
  agentRunId: string;
  dealId: string;
  dealIndex: number;
  totalDeals: number;
}

// =============================================================================
// FUNCTION
// =============================================================================

export const atlasAnalyzeDeal = inngest.createFunction(
  {
    id: 'atlas-analyze-deal',
    concurrency: [
      { limit: 70, key: 'event.data.workspaceId' },
      { limit: 70, scope: 'account', key: '"atlas-analyze-deal"' },
    ],
    throttle: {
      limit: 5,
      period: '10s',
      key: 'event.data.workspaceId',
    },
    retries: 2,
    onFailure: async ({ event, error }) => {
      initSentry();

      const raw = event.data as Record<string, unknown>;
      const nested = raw?.event as Record<string, unknown> | undefined;
      const failureData = (nested?.data as Record<string, unknown>) || raw;
      const workspaceId = failureData?.workspaceId as string | undefined;
      const agentRunId = failureData?.agentRunId as string | undefined;
      const dealId = failureData?.dealId as string | undefined;

      if (!workspaceId) {
        console.error('[Atlas Analyze Deal] onFailure: missing workspaceId');
        return;
      }

      // Mark entity as failed (safety net — step-level catch may have already done this)
      if (agentRunId && dealId) {
        try {
          const supabase = await createWorkspaceScopedClient(workspaceId);
          await markRunEntityFailed({
            supabase,
            agentRunId,
            entityType: 'deal',
            entityId: dealId,
            errorMessage: error.message,
          });
        } catch (e) {
          console.error('[Atlas Analyze Deal] onFailure: failed to mark entity:', e);
        }
      }

      console.error(`[Atlas Analyze Deal] Failed for deal ${dealId}:`, error.message);

      Sentry.captureException(error, {
        tags: { inngest_function: 'atlas-analyze-deal' },
        extra: { workspaceId, agentRunId, dealId },
      });
      await Sentry.flush(2000);
    },
  },
  { event: 'atlas/analyze-deal' },
  async ({ event, step }) => {
    const { workspaceId, agentConfigurationId, agentRunId, dealId, dealIndex, totalDeals } =
      event.data as AnalyzeDealEventData;

    const supabase = await createWorkspaceScopedClient(workspaceId);

    const claim = await step.run('claim-run-entity', async () => {
      return tryClaimRunEntity({
        supabase,
        agentRunId,
        entityType: 'deal',
        entityId: dealId,
      });
    });

    if (claim.state !== 'claimed') {
      console.info(`[Atlas Analyze Deal] Skipping deal ${dealId}: ${claim.state}`);
      return {
        success: true,
        dealId,
        activitiesAnalyzed: 0,
        findingsCreated: 0,
        sentimentUpdated: false,
        tokenUsage: {},
        timings: undefined as DealAnalysisTimings | undefined,
        skipped: true,
        skipReason: claim.state,
      };
    }

    try {
      const result = await step.run('analyze', async () => {
        const stepStart = Date.now();
        console.info(
          `[Atlas Analyze Deal] Processing deal ${dealIndex + 1}/${totalDeals} (${dealId})`
        );

        // Reset token usage before this analysis
        resetAllProvidersTokenUsage();

        try {
          // Run the deal analysis (includes granular timing instrumentation)
          const analysisResult = await analyzeDeal({
            workspaceId,
            agentConfigurationId,
            agentRunId,
            dealId,
            analyzeAllActivities: true, // Initial sync: analyze ALL activities
          });

          // Capture token usage
          const tokenUsage = getAllProvidersTokenUsage();

          // Report token usage to Sentry performance dashboard
          if (Sentry.getActiveSpan()) {
            let totalInput = 0,
              totalOutput = 0;
            for (const usage of Object.values(tokenUsage)) {
              totalInput += usage.input_tokens;
              totalOutput += usage.output_tokens;
            }
            if (totalInput > 0 || totalOutput > 0) {
              Sentry.setMeasurement('llm.input_tokens', totalInput, 'none');
              Sentry.setMeasurement('llm.output_tokens', totalOutput, 'none');
            }
          }

          // Update agent run progress (including token usage aggregation)
          const progressStart = Date.now();
          await supabase.rpc('increment_agent_run_progress', {
            p_run_id: agentRunId,
            p_records: 1,
            p_findings: analysisResult.findingsCreated,
            p_token_usage: Object.keys(tokenUsage).length > 0 ? tokenUsage : null,
          });
          const progressUpdateMs = Date.now() - progressStart;

          const totalMs = Date.now() - stepStart;

          // Log comprehensive timing breakdown
          const analyzerTimings = analysisResult.timings;
          console.info(`[Atlas Analyze Deal] Deal ${dealId} completed:`, {
            activitiesAnalyzed: analysisResult.activitiesAnalyzed,
            findingsCreated: analysisResult.findingsCreated,
            total_step_ms: totalMs,
            progress_update_ms: progressUpdateMs,
            // Granular analyzer timings
            analyzer_timings: analyzerTimings
              ? {
                  total_ms: analyzerTimings.total_ms,
                  llm_api_call_ms: analyzerTimings.llm_api_call_ms,
                  llm_percentage:
                    analyzerTimings.total_ms > 0
                      ? `${Math.round((analyzerTimings.llm_api_call_ms / analyzerTimings.total_ms) * 100)}%`
                      : 'N/A',
                  db_reads_ms:
                    (analyzerTimings.fetch_config_ms || 0) +
                    (analyzerTimings.fetch_deal_signals_ms || 0) +
                    (analyzerTimings.fetch_lead_activities_ms || 0),
                  db_writes_ms:
                    (analyzerTimings.update_activities_ms || 0) +
                    (analyzerTimings.create_trace_ms || 0) +
                    (analyzerTimings.upsert_finding_ms || 0),
                  evaluate_rules_ms: analyzerTimings.evaluate_rules_ms,
                }
              : 'not available',
          });

          return {
            success: true,
            dealId,
            activitiesAnalyzed: analysisResult.activitiesAnalyzed,
            findingsCreated: analysisResult.findingsCreated,
            sentimentUpdated: analysisResult.newSentimentLabel !== undefined,
            tokenUsage,
            timings: analyzerTimings,
          };
        } catch (error: unknown) {
          const totalMs = Date.now() - stepStart;
          const errorMessage = error instanceof Error ? error.message : String(error);

          console.error(
            `[Atlas Analyze Deal] Failed to analyze deal ${dealId} after ${totalMs}ms:`,
            errorMessage
          );

          // Capture any partial token usage
          const tokenUsage = getAllProvidersTokenUsage();

          // Report partial token usage to Sentry performance dashboard
          if (Sentry.getActiveSpan()) {
            let totalInput = 0,
              totalOutput = 0;
            for (const usage of Object.values(tokenUsage)) {
              totalInput += usage.input_tokens;
              totalOutput += usage.output_tokens;
            }
            if (totalInput > 0 || totalOutput > 0) {
              Sentry.setMeasurement('llm.input_tokens', totalInput, 'none');
              Sentry.setMeasurement('llm.output_tokens', totalOutput, 'none');
            }
          }

          // Still update progress (mark as processed but with 0 findings, include partial token usage)
          try {
            await supabase.rpc('increment_agent_run_progress', {
              p_run_id: agentRunId,
              p_records: 1,
              p_findings: 0,
              p_token_usage: Object.keys(tokenUsage).length > 0 ? tokenUsage : null,
            });
          } catch (rpcError) {
            console.error(`[Atlas Analyze Deal] Failed to update progress:`, rpcError);
          }

          return {
            success: false,
            dealId,
            activitiesAnalyzed: 0,
            findingsCreated: 0,
            sentimentUpdated: false,
            tokenUsage,
            timings: undefined as DealAnalysisTimings | undefined,
            error: errorMessage,
          };
        }
      });

      await step.run('mark-run-entity-processed', async () => {
        await markRunEntityProcessed({
          supabase,
          agentRunId,
          entityType: 'deal',
          entityId: dealId,
        });
      });

      return result;
    } catch (error: unknown) {
      await step.run('mark-run-entity-failed', async () => {
        await markRunEntityFailed({
          supabase,
          agentRunId,
          entityType: 'deal',
          entityId: dealId,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      });

      throw error;
    }
  }
);
