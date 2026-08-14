/**
 * Iris Agent - Single Lead Analysis Function
 *
 * Processes a single lead analysis as part of the fan-out pattern.
 * This function is invoked by iris/initial-sync via step.sendEvent.
 *
 * Features:
 * - Detailed timing instrumentation for performance analysis
 * - Isolated execution per lead (avoids timeout issues)
 * - Automatic progress tracking via RPC
 * - Token usage tracking per lead
 */

import { inngest } from '../../../../inngest.js';
import { initSentry, Sentry } from '../../../../sentry.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';
import { analyzeLead } from '../../../../agents/iris/index.js';
import type { LeadAnalysisTimings } from '../../../../agents/iris/analyzer.js';
import {
  getAllProvidersTokenUsage,
  resetAllProvidersTokenUsage,
} from '../../../../agents/iris/llm/index.js';
import {
  tryClaimRunEntity,
  markRunEntityProcessed,
  markRunEntityFailed,
} from '../run-entity-idempotency.js';

// =============================================================================
// TYPES
// =============================================================================

interface AnalyzeLeadEventData {
  workspaceId: string;
  agentConfigurationId: string;
  agentRunId: string;
  leadId: string;
  leadIndex: number;
  totalLeads: number;
}

// =============================================================================
// FUNCTION
// =============================================================================

export const irisAnalyzeLead = inngest.createFunction(
  {
    id: 'iris-analyze-lead',
    concurrency: [
      { limit: 70, key: 'event.data.workspaceId' },
      { limit: 70, scope: 'account', key: '"iris-analyze-lead"' },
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
      const leadId = failureData?.leadId as string | undefined;

      if (!workspaceId) {
        console.error('[Iris Analyze Lead] onFailure: missing workspaceId');
        return;
      }

      // Mark entity as failed (safety net — step-level catch may have already done this)
      if (agentRunId && leadId) {
        try {
          const supabase = await createWorkspaceScopedClient(workspaceId);
          await markRunEntityFailed({
            supabase,
            agentRunId,
            entityType: 'lead',
            entityId: leadId,
            errorMessage: error.message,
          });
        } catch (e) {
          console.error('[Iris Analyze Lead] onFailure: failed to mark entity:', e);
        }
      }

      console.error(`[Iris Analyze Lead] Failed for lead ${leadId}:`, error.message);

      Sentry.captureException(error, {
        tags: { inngest_function: 'iris-analyze-lead' },
        extra: { workspaceId, agentRunId, leadId },
      });
      await Sentry.flush(2000);
    },
  },
  { event: 'iris/analyze-lead' },
  async ({ event, step }) => {
    const { workspaceId, agentConfigurationId, agentRunId, leadId, leadIndex, totalLeads } =
      event.data as AnalyzeLeadEventData;

    const supabase = await createWorkspaceScopedClient(workspaceId);

    const claim = await step.run('claim-run-entity', async () => {
      return tryClaimRunEntity({
        supabase,
        agentRunId,
        entityType: 'lead',
        entityId: leadId,
      });
    });

    if (claim.state !== 'claimed') {
      console.info(`[Iris Analyze Lead] Skipping lead ${leadId}: ${claim.state}`);
      return {
        success: true,
        leadId,
        activitiesAnalyzed: 0,
        findingsCreated: 0,
        sentimentUpdated: false,
        tokenUsage: {},
        timings: undefined as LeadAnalysisTimings | undefined,
        skipped: true,
        skipReason: claim.state,
      };
    }

    try {
      const result = await step.run('analyze', async () => {
        const stepStart = Date.now();
        console.info(
          `[Iris Analyze Lead] Processing lead ${leadIndex + 1}/${totalLeads} (${leadId})`
        );

        // Reset token usage before this analysis
        resetAllProvidersTokenUsage();

        try {
          // Run the lead analysis (includes granular timing instrumentation)
          const analysisResult = await analyzeLead({
            workspaceId,
            agentConfigurationId,
            agentRunId,
            leadId,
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
          console.info(`[Iris Analyze Lead] Lead ${leadId} completed:`, {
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
                    (analyzerTimings.fetch_lead_signals_ms || 0),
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
            leadId,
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
            `[Iris Analyze Lead] Failed to analyze lead ${leadId} after ${totalMs}ms:`,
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
            console.error(`[Iris Analyze Lead] Failed to update progress:`, rpcError);
          }

          return {
            success: false,
            leadId,
            activitiesAnalyzed: 0,
            findingsCreated: 0,
            sentimentUpdated: false,
            tokenUsage,
            timings: undefined as LeadAnalysisTimings | undefined,
            error: errorMessage,
          };
        }
      });

      await step.run('mark-run-entity-processed', async () => {
        await markRunEntityProcessed({
          supabase,
          agentRunId,
          entityType: 'lead',
          entityId: leadId,
        });
      });

      return result;
    } catch (error: unknown) {
      await step.run('mark-run-entity-failed', async () => {
        await markRunEntityFailed({
          supabase,
          agentRunId,
          entityType: 'lead',
          entityId: leadId,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      });

      throw error;
    }
  }
);
