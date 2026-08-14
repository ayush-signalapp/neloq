/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Atlas Agent - Initial Sync Function (Fan-out Architecture)
 *
 * Triggered after onboarding to analyze ALL active deals.
 * Uses fan-out pattern with step.sendEvent to process deals in parallel.
 *
 * Architecture (3-phase split to avoid step replay timeout):
 * Phase 1 (this function): Fetch deals → fan-out → poll → complete run
 * Phase 2 (atlas-initial-sync-finalize): Outcome tracker invocation
 * Phase 3 (atlas-initial-sync-post-process): Cohort snapshot + notify + insight
 *
 * Scalability:
 * - Paginated fetch (.range()) handles unlimited deal counts
 * - Chunked sendEvent stays within Inngest per-call limits
 * - Adaptive poll intervals (30s→1m→2m→5m) reduce step count by ~73%
 * - Durable sleep+poll loop survives Vercel's function timeout
 * - Phase split eliminates replay overhead after long poll loops
 * - Parallel processing (configurable concurrency)
 * - Individual deal failures don't block other deals
 *
 * Note: Code before any step.run/step.sleep (preamble) re-executes on every
 * Inngest resume. The supabase client and orchestrationStart are recreated
 * each time — timings are approximate for the orchestration phase only.
 */

import { inngest } from '../../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';
import type { DealSignalsToWatch } from '../../../../agents/atlas/types.js';

// =============================================================================
// ADAPTIVE POLL INTERVAL
// =============================================================================

/**
 * Returns a progressively longer sleep duration based on poll index.
 * Reduces total step count by ~73% compared to a fixed 30s interval,
 * which directly lowers Inngest replay overhead on each resume.
 *
 * Schedule:
 *   Polls 0-9   → 30s  (first 5 min: responsive during fast completions)
 *   Polls 10-29 → 1m   (next 20 min: most workspaces finish here)
 *   Polls 30-59 → 2m   (next 60 min: large workspaces)
 *   Polls 60+   → 5m   (steady state: very large workspaces)
 */
function getPollInterval(pollIndex: number): string {
  if (pollIndex < 10) return '30s';
  if (pollIndex < 30) return '1m';
  if (pollIndex < 60) return '2m';
  return '5m';
}

// =============================================================================
// TYPES
// =============================================================================

interface InitialSyncTimings {
  get_config_ms: number;
  get_deals_ms: number;
  create_run_ms: number;
  emit_events_ms: number;
  total_orchestration_ms: number;
}

// =============================================================================
// FUNCTION
// =============================================================================

export const atlasInitialSync = inngest.createFunction(
  {
    id: 'atlas-initial-sync',
    concurrency: {
      limit: 1, // One initial sync per workspace at a time
      key: 'event.data.workspaceId',
    },
    retries: 3,
    onFailure: async ({ event, error }) => {
      const { workspaceId, agentConfigurationId } = event.data.event.data;
      const supabase = await createWorkspaceScopedClient(workspaceId);

      // Find the agent run (if it was created)
      const { data: agentRun } = await supabase
        .from('agent_runs')
        .select('id, started_at')
        .eq('workspace_id', workspaceId)
        .eq('agent_configuration_id', agentConfigurationId)
        .eq('run_type', 'initial_sync')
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
          })
          .eq('id', agentRun.id);
      }

      console.error(`[Atlas Initial Sync] Failed for workspace ${workspaceId}:`, error.message);
    },
  },
  { event: 'atlas/initial-sync' },
  async ({ event, step }) => {
    const { workspaceId, agentConfigurationId } = event.data;
    const timings: InitialSyncTimings = {
      get_config_ms: 0,
      get_deals_ms: 0,
      create_run_ms: 0,
      emit_events_ms: 0,
      total_orchestration_ms: 0,
    };

    const orchestrationStart = Date.now();
    const supabase = await createWorkspaceScopedClient(workspaceId);

    // -------------------------------------------------------------------------
    // Step 1: Get agent configuration
    // -------------------------------------------------------------------------
    const agentConfig = await step.run('get-agent-config', async () => {
      const stepStart = Date.now();
      const { data, error } = await supabase
        .from('agent_configurations')
        .select('*')
        .eq('id', agentConfigurationId)
        .single();

      timings.get_config_ms = Date.now() - stepStart;

      if (error || !data) {
        throw new Error(`Agent configuration not found: ${agentConfigurationId}`);
      }

      return data;
    });

    // Extract configuration
    const signalsToWatch = agentConfig.signals_to_watch as unknown as DealSignalsToWatch | null;
    const competitors = signalsToWatch?.competitors || [];
    const customKeywords = signalsToWatch?.custom_keywords || [];
    const pipelineId = agentConfig.pipeline_id;

    console.log(`[Atlas Initial Sync] Starting for workspace ${workspaceId}`);
    console.log(`[Atlas Initial Sync] Competitors to watch: ${competitors.join(', ') || 'none'}`);
    console.log(`[Atlas Initial Sync] Custom keywords: ${customKeywords.join(', ') || 'none'}`);
    console.log(`[Atlas Initial Sync] Pipeline: ${pipelineId || 'all (no pipeline filter)'}`);

    // -------------------------------------------------------------------------
    // Step 2: Get all active deals
    // -------------------------------------------------------------------------
    const deals = await step.run('get-active-deals', async () => {
      const stepStart = Date.now();

      // Paginate to avoid Supabase's default 1000-row limit (PostgREST).
      // Follows the .range() pattern from api/settings/usage.ts.
      const PAGE_SIZE = 1000;
      const allDeals: { id: string }[] = [];
      let from = 0;

      while (true) {
        let query = (supabase as any)
          .from('deals')
          .select('id')
          .eq('workspace_id', workspaceId)
          .eq('is_active_sync', true)
          .range(from, from + PAGE_SIZE - 1);

        // Filter by pipeline if specified
        if (pipelineId) {
          query = query.eq('pipeline', pipelineId);
        }

        const { data, error } = (await query) as { data: { id: string }[] | null; error: any };

        if (error) {
          throw new Error(`Failed to fetch deals (page at offset ${from}): ${error.message}`);
        }

        const page = data || [];
        allDeals.push(...page);

        if (page.length < PAGE_SIZE) break; // Last page
        from += PAGE_SIZE;
      }

      timings.get_deals_ms = Date.now() - stepStart;
      return allDeals;
    });

    if (deals.length === 0) {
      console.log(`[Atlas Initial Sync] No active deals found`);

      // Create a completed agent run so the UI shows a "last run" timestamp
      const emptyRun = await step.run('create-empty-run', async () => {
        const now = new Date().toISOString();
        const { data, error } = await supabase
          .from('agent_runs')
          .insert({
            workspace_id: workspaceId,
            agent_configuration_id: agentConfigurationId,
            run_type: 'initial_sync',
            status: 'completed',
            started_at: now,
            completed_at: now,
            duration_ms: 0,
            records_total: 0,
            records_processed: 0,
            findings_created: 0,
            inngest_run_id: event.id,
          })
          .select('id')
          .single();

        if (error) {
          console.error(`[Atlas Initial Sync] Failed to create empty run: ${error.message}`);
        }
        return data;
      });

      console.log(`[Atlas Initial Sync] Created completed run for 0 deals: ${emptyRun?.id}`);

      // Emit analysis-complete event — finalize + post-process handle the rest
      // (outcome-tracker, cohort-snapshot, completion notification, insight generation)
      await step.sendEvent('emit-analysis-complete-empty', {
        name: 'atlas/initial-sync-analysis-complete',
        data: {
          workspaceId,
          agentConfigurationId,
          processed: 0,
          findings: 0,
        },
      });

      console.log(
        `[Atlas Initial Sync] Emitted analysis-complete event for workspace ${workspaceId} (0 deals)`
      );

      return { processed: 0, findings: 0, status: 'completed', agentRunId: emptyRun?.id };
    }

    // Deduplicate deal IDs — pagination can return a deal at a page boundary
    // if concurrent upserts shift rows between pages.
    const dealIds = [...new Set(deals.map((d) => d.id))];
    if (dealIds.length !== deals.length) {
      console.warn(
        `[Atlas Initial Sync] Found ${deals.length - dealIds.length} duplicate deal IDs`
      );
    }

    console.log(
      `[Atlas Initial Sync] Found ${dealIds.length} active deals - using fan-out pattern`
    );

    // -------------------------------------------------------------------------
    // Step 3: Create agent run record
    // -------------------------------------------------------------------------
    const agentRun = await step.run('create-agent-run', async () => {
      const stepStart = Date.now();
      const { data, error } = await supabase
        .from('agent_runs')
        .insert({
          workspace_id: workspaceId,
          agent_configuration_id: agentConfigurationId,
          run_type: 'initial_sync',
          status: 'running',
          started_at: new Date().toISOString(),
          records_total: dealIds.length,
          inngest_run_id: event.id,
        })
        .select()
        .single();

      timings.create_run_ms = Date.now() - stepStart;

      if (error || !data) {
        throw new Error(`Failed to create agent run: ${error?.message}`);
      }

      return data;
    });

    // -------------------------------------------------------------------------
    // Step 4: Fan-out - emit events for each deal
    // Inngest will process these in parallel based on concurrency settings
    // -------------------------------------------------------------------------

    // Chunk events to stay within Inngest's per-call limit (~2000).
    // For ≤1000 deals the step name stays 'emit-deal-events' (no change for
    // small workspaces); for larger batches each chunk gets a unique suffix.
    const SEND_EVENT_CHUNK_SIZE = 1000;
    const allDealEvents = dealIds.map((dealId, index) => ({
      name: 'atlas/analyze-deal' as const,
      data: {
        workspaceId,
        agentConfigurationId,
        agentRunId: agentRun.id,
        dealId,
        dealIndex: index,
        totalDeals: dealIds.length,
      },
    }));

    for (let i = 0; i < allDealEvents.length; i += SEND_EVENT_CHUNK_SIZE) {
      const chunk = allDealEvents.slice(i, i + SEND_EVENT_CHUNK_SIZE);
      const chunkIndex = Math.floor(i / SEND_EVENT_CHUNK_SIZE);
      await step.sendEvent(
        allDealEvents.length <= SEND_EVENT_CHUNK_SIZE
          ? 'emit-deal-events'
          : `emit-deal-events-${chunkIndex}`,
        chunk
      );
    }

    timings.emit_events_ms =
      Date.now() -
      orchestrationStart -
      timings.get_config_ms -
      timings.get_deals_ms -
      timings.create_run_ms;
    timings.total_orchestration_ms = Date.now() - orchestrationStart;

    console.log(`[Atlas Initial Sync] Emitted ${dealIds.length} deal analysis events`);
    console.log(`[Atlas Initial Sync] Orchestration timings:`, timings);

    // -------------------------------------------------------------------------
    // Step 5: Wait for completion using durable sleep+poll
    // Each step.sleep() checkpoints the function — Inngest resumes it in a new
    // invocation after 30s, so no single invocation exceeds Vercel's 60s limit.
    // -------------------------------------------------------------------------
    // Adaptive intervals: 30s → 1m → 2m → 5m (see getPollInterval above)
    // 1500 polls with adaptive intervals covers 50+ hours
    const MAX_POLL_COUNT = 1500;

    let completionStatus: {
      records_processed: number;
      records_total: number;
      findings_created: number;
    } | null = null;

    for (let pollIndex = 0; pollIndex < MAX_POLL_COUNT; pollIndex++) {
      await step.sleep(`wait-${pollIndex}`, getPollInterval(pollIndex));

      const status = await step.run(`poll-${pollIndex}`, async () => {
        const { data } = await supabase
          .from('agent_runs')
          .select('records_processed, records_total, findings_created')
          .eq('id', agentRun.id)
          .single();
        return data;
      });

      if (status && (status.records_processed ?? 0) >= (status.records_total ?? 0)) {
        console.log(`[Atlas Initial Sync] All ${status.records_total} deals processed`);
        completionStatus = {
          records_processed: status.records_processed ?? 0,
          records_total: status.records_total ?? 0,
          findings_created: status.findings_created ?? 0,
        };
        break;
      }

      console.log(
        `[Atlas Initial Sync] Progress: ${status?.records_processed || 0}/${status?.records_total || 0} deals`
      );
    }

    if (!completionStatus) {
      throw new Error(
        `Timed out waiting for deal analysis to complete after ${(MAX_POLL_COUNT * 30) / 3600} hours`
      );
    }

    // -------------------------------------------------------------------------
    // Step 6: Complete agent run
    // -------------------------------------------------------------------------
    const finalResult = await step.run('complete-run', async () => {
      // Get final status
      const { data: finalStatus } = await supabase
        .from('agent_runs')
        .select('records_processed, findings_created, started_at')
        .eq('id', agentRun.id)
        .single();

      const duration =
        Date.now() - new Date(finalStatus?.started_at || agentRun.started_at!).getTime();

      await supabase
        .from('agent_runs')
        .update({
          status: 'completed',
          completed_at: new Date().toISOString(),
          duration_ms: duration,
        })
        .eq('id', agentRun.id);

      return {
        processed: finalStatus?.records_processed || 0,
        findings: finalStatus?.findings_created || 0,
        duration_ms: duration,
      };
    });

    console.log(`[Atlas Initial Sync] Completed:`, {
      deals: finalResult.processed,
      findings: finalResult.findings,
      duration_ms: finalResult.duration_ms,
      orchestration_timings: timings,
    });

    // -------------------------------------------------------------------------
    // Step 7: Emit event to trigger finalize phase (Phase 2)
    // This starts a FRESH function with zero replay overhead, handling:
    //   - Outcome tracker invocation
    //   - Cohort snapshot generation
    //   - Completion notification
    //   - LLM insight generation
    // -------------------------------------------------------------------------
    await step.sendEvent('emit-analysis-complete', {
      name: 'atlas/initial-sync-analysis-complete',
      data: {
        workspaceId,
        agentConfigurationId,
        processed: finalResult.processed,
        findings: finalResult.findings,
      },
    });

    console.log(
      `[Atlas Initial Sync] Emitted analysis-complete event for workspace ${workspaceId}`
    );

    return {
      processed: finalResult.processed,
      findings: finalResult.findings,
      status: 'completed',
      agentRunId: agentRun.id,
      timings,
    };
  }
);
