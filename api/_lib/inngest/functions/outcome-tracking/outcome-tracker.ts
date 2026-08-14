/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Outcome Tracker
 *
 * Triggered after nightly sync completes for a workspace.
 * Recomputes outcome snapshots for:
 * 1. Active monitoring (Atlas/Iris) - past 6 months
 * 2. Resurrection runs (Phoenix/Ember) - completed cohorts in past 6 months
 *
 * Uses entity-centric dedup: counts unique deals/leads, not findings.
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { detectActiveMonitoringOutcomes, detectResurrectionOutcomes } from './detect-outcome.js';
import { toCanonicalCrmOptions } from '../../../shared/crm-options.js';
import { initSentry } from '../../../sentry.js';
import * as Sentry from '@sentry/node';

// =============================================================================
// OUTCOME TRACKER FUNCTION
// =============================================================================

export const outcomeTracker = inngest.createFunction(
  {
    id: 'outcome-tracker',
    concurrency: {
      limit: 3,
      key: 'event.data.workspaceId',
    },
    retries: 2,
    onFailure: async ({ event, error }) => {
      initSentry();
      const workspaceId = event.data.event.data.workspaceId;
      Sentry.captureException(error, {
        tags: {
          inngest_function: 'outcome-tracker',
          workspace_id: workspaceId,
        },
        extra: {
          event_name: event.data.event.name,
        },
      });
      await Sentry.flush(2000);
    },
  },
  { event: 'outcome/track-requested' },
  async ({ event, step }) => {
    const { workspaceId } = event.data;

    const supabase = await createWorkspaceScopedClient(workspaceId);

    // -------------------------------------------------------------------------
    // Step 1a: Compute Active Monitoring snapshots for Atlas (active_deal_guardian)
    // Separated per agent type to keep each step within timeout limits.
    // -------------------------------------------------------------------------
    const atlasMonitoringResult = await step.run('compute-active-monitoring-atlas', async () => {
      return computeActiveMonitoringForAgent(supabase, workspaceId, 'active_deal_guardian');
    });

    // -------------------------------------------------------------------------
    // Step 1b: Compute Active Monitoring snapshots for Iris (active_lead_monitor)
    // -------------------------------------------------------------------------
    const irisMonitoringResult = await step.run('compute-active-monitoring-iris', async () => {
      return computeActiveMonitoringForAgent(supabase, workspaceId, 'active_lead_monitor');
    });

    const activeMonitoringResult = {
      monthsUpdated: atlasMonitoringResult.monthsUpdated + irisMonitoringResult.monthsUpdated,
    };

    // -------------------------------------------------------------------------
    // Step 2: Compute Resurrection snapshots (completed cohorts, past 6 months)
    // -------------------------------------------------------------------------
    const resurrectionResult = await step.run('compute-resurrection', async () => {
      const sixMonthsAgo = new Date();
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

      // Get all resurrection cohorts with completed runs in the past 6 months
      const { data: cohorts } = await supabase
        .from('resurrection_cohorts')
        .select('id, agent_type, cohort_name, agent_run_id, created_at')
        .eq('workspace_id', workspaceId)
        .gte('created_at', sixMonthsAgo.toISOString());

      if (!cohorts || cohorts.length === 0) return { cohortsUpdated: 0 };

      let cohortsUpdated = 0;

      for (const cohort of cohorts) {
        if (!cohort.agent_run_id) continue;

        // Check if the run is completed
        const { data: run } = await supabase
          .from('agent_runs')
          .select('id, status, started_at')
          .eq('id', cohort.agent_run_id)
          .single();

        if (!run || run.status !== 'completed') continue;

        const outcomes = await detectResurrectionOutcomes(
          workspaceId,
          cohort.id,
          cohort.agent_type as 'deal_resurrection' | 'lead_resurrection'
        );

        const runDate = run.started_at || cohort.created_at;
        const runMonth = runDate
          ? new Date(new Date(runDate).getFullYear(), new Date(runDate).getMonth(), 1)
              .toISOString()
              .split('T')[0]
          : new Date(new Date().getFullYear(), new Date().getMonth(), 1)
              .toISOString()
              .split('T')[0];

        const persisted = await upsertResurrectionOutcomeSnapshot(supabase, {
          workspaceId,
          resurrectionCohortId: cohort.id,
          agentRunId: cohort.agent_run_id,
          agentType: cohort.agent_type,
          cohortName: cohort.cohort_name,
          runDate,
          runMonth,
          analyzedCount: outcomes.analyzed_count,
          opportunities: outcomes.opportunities,
          notified: outcomes.notified,
          dismissed: outcomes.dismissed,
          engaged: outcomes.engaged,
          reopened: outcomes.reopened,
          won: outcomes.won,
          noActivity: outcomes.no_activity,
          totalValueAnalyzed: outcomes.total_value_analyzed,
          totalValueWon: outcomes.total_value_won,
        });

        if (persisted) {
          cohortsUpdated++;
        }
      }

      return { cohortsUpdated };
    });

    return {
      workspaceId,
      activeMonitoring: activeMonitoringResult,
      resurrection: resurrectionResult,
    };
  }
);

// =============================================================================
// MONTHLY SNAPSHOT FINALIZE (Cron: 1st of each month)
// =============================================================================

export const monthlySnapshotFinalize = inngest.createFunction(
  {
    id: 'monthly-snapshot-finalize',
    retries: 2,
  },
  { cron: '0 0 1 * *' }, // 1st of each month at midnight UTC
  async ({ step }) => {
    const supabase = await createWorkspaceScopedClient('system');

    await step.run('finalize-snapshots', async () => {
      // Mark all current months as not current
      const { error } = await supabase
        .from('monthly_outcome_snapshots')
        .update({
          is_current_month: false,
          updated_at: new Date().toISOString(),
        })
        .eq('is_current_month', true);

      if (error) {
        console.error('[Monthly Finalize] Failed to finalize snapshots:', error);
      }
    });

    return { finalized: true };
  }
);

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Compute active monitoring outcomes for a single agent type.
 * Extracted from the main step to allow per-agent-type step splitting,
 * keeping each step within Vercel's timeout limits.
 */
async function computeActiveMonitoringForAgent(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  workspaceId: string,
  agentType: 'active_deal_guardian' | 'active_lead_monitor'
): Promise<{ monthsUpdated: number }> {
  const months = getRecentMonths(6);
  let updated = 0;

  // Fetch all configs with pipeline_id for this agent type
  const { data: configs } = await supabase
    .from('agent_configurations')
    .select('id, pipeline_id')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', agentType);

  if (!configs || configs.length === 0) return { monthsUpdated: 0 };

  const allConfigIds = (configs as any[]).map((c) => c.id);

  // Group config IDs by pipeline_id (NULL for Iris, per-pipeline for Atlas)
  const pipelineConfigMap = new Map<string | null, string[]>();
  for (const c of configs as any[]) {
    const pid: string | null = c.pipeline_id || null;
    if (!pipelineConfigMap.has(pid)) pipelineConfigMap.set(pid, []);
    pipelineConfigMap.get(pid)!.push(c.id);
  }

  // Fetch pipeline display names (Atlas only)
  const pipelineNames = new Map<string, string>();
  if (agentType === 'active_deal_guardian') {
    const { data: pipelineAttr } = await supabase
      .from('crm_attributes')
      .select('options')
      .eq('workspace_id', workspaceId)
      .eq('attribute_schema_key', 'pipeline')
      .eq('resource_type', 'deal')
      .single();

    const rawOptions = toCanonicalCrmOptions(pipelineAttr?.options);
    for (const opt of rawOptions) {
      const id = String(opt.value || '');
      const name = opt.label || id;
      if (id) pipelineNames.set(id, name);
    }
  }

  for (const { monthStart, monthYear, isCurrent } of months) {
    // 1. Compute aggregate (all pipelines)
    const aggregateOutcomes = await detectActiveMonitoringOutcomes(
      workspaceId,
      agentType,
      monthStart,
      allConfigIds
    );

    // Skip months with no data (but always persist the current month)
    if (!isCurrent && aggregateOutcomes.flagged === 0 && aggregateOutcomes.monitored === 0)
      continue;

    // Upsert aggregate row (pipeline_id = NULL)
    const aggregatePersisted = await upsertMonthlySnapshot(supabase, {
      workspaceId,
      agentType,
      monthYear,
      monthStart,
      pipelineId: null,
      pipelineName: null,
      outcomes: aggregateOutcomes,
      isCurrent,
    });
    if (aggregatePersisted) updated++;

    // 2. For Atlas: compute per-pipeline breakdowns
    if (agentType === 'active_deal_guardian') {
      for (const [pipelineId, configIds] of pipelineConfigMap) {
        if (!pipelineId) continue; // Skip null (aggregate already handled above)

        const pipelineOutcomes = await detectActiveMonitoringOutcomes(
          workspaceId,
          agentType,
          monthStart,
          configIds
        );

        // Skip pipelines with no data for this month (but always persist the current month)
        if (!isCurrent && pipelineOutcomes.flagged === 0 && pipelineOutcomes.monitored === 0)
          continue;

        const persisted = await upsertMonthlySnapshot(supabase, {
          workspaceId,
          agentType,
          monthYear,
          monthStart,
          pipelineId,
          pipelineName: pipelineNames.get(pipelineId) || pipelineId,
          outcomes: pipelineOutcomes,
          isCurrent,
        });
        if (persisted) updated++;
      }
    }
  }

  return { monthsUpdated: updated };
}

/** @internal Exported for unit testing */
export function getRecentMonths(count: number): Array<{
  monthStart: string;
  monthYear: string;
  isCurrent: boolean;
}> {
  const now = new Date();
  const months: Array<{ monthStart: string; monthYear: string; isCurrent: boolean }> = [];

  for (let i = 0; i < count; i++) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const year = date.getFullYear();
    const month = date.getMonth(); // 0-indexed

    const monthNames = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ];

    months.push({
      monthStart: `${year}-${String(month + 1).padStart(2, '0')}-01`,
      monthYear: `${monthNames[month]} ${year}`,
      isCurrent: i === 0,
    });
  }

  return months;
}

async function upsertMonthlySnapshot(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  params: {
    workspaceId: string;
    agentType: string;
    monthYear: string;
    monthStart: string;
    pipelineId: string | null;
    pipelineName: string | null;
    outcomes: Awaited<ReturnType<typeof detectActiveMonitoringOutcomes>>;
    isCurrent: boolean;
  }
): Promise<boolean> {
  // Cannot use .upsert() with COALESCE expression index — use update-then-insert pattern
  // (same approach as upsertResurrectionOutcomeSnapshot below)
  const payload = {
    workspace_id: params.workspaceId,
    agent_type: params.agentType,
    month_year: params.monthYear,
    month_start: params.monthStart,
    pipeline_id: params.pipelineId,
    pipeline_name: params.pipelineName,
    monitored: params.outcomes.monitored,
    flagged: params.outcomes.flagged,
    notified: params.outcomes.notified,
    dismissed: params.outcomes.dismissed,
    progressed: params.outcomes.progressed,
    engaged: params.outcomes.engaged,
    won: params.outcomes.won,
    still_flagged: params.outcomes.still_flagged,
    no_activity: params.outcomes.no_activity,
    total_value_flagged: params.outcomes.total_value_flagged,
    total_value_won: params.outcomes.total_value_won,
    is_current_month: params.isCurrent,
    last_computed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  // Try update first — match on composite key including pipeline_id
  let updateQuery = (supabase as any)
    .from('monthly_outcome_snapshots')
    .update(payload)
    .eq('workspace_id', params.workspaceId)
    .eq('agent_type', params.agentType)
    .eq('month_start', params.monthStart);

  if (params.pipelineId) {
    updateQuery = updateQuery.eq('pipeline_id', params.pipelineId);
  } else {
    updateQuery = updateQuery.is('pipeline_id', null);
  }

  const updateResult = await updateQuery.select('id');

  if (updateResult.error) {
    console.error('[Outcome Tracker] Failed to update monthly snapshot:', updateResult.error);
    return false;
  }

  if ((updateResult.data || []).length > 0) return true;

  // No existing row — insert
  const insertResult = await (supabase as any).from('monthly_outcome_snapshots').insert(payload);

  if (!insertResult.error) return true;

  // Handle race condition (duplicate key)
  if ((insertResult.error as { code?: string }).code === '23505') {
    let retryQuery = (supabase as any)
      .from('monthly_outcome_snapshots')
      .update(payload)
      .eq('workspace_id', params.workspaceId)
      .eq('agent_type', params.agentType)
      .eq('month_start', params.monthStart);

    if (params.pipelineId) {
      retryQuery = retryQuery.eq('pipeline_id', params.pipelineId);
    } else {
      retryQuery = retryQuery.is('pipeline_id', null);
    }

    const retryResult = await retryQuery;
    if (!retryResult.error) return true;

    console.error(
      '[Outcome Tracker] Failed retry-update after race on monthly snapshot:',
      retryResult.error
    );
    return false;
  }

  console.error('[Outcome Tracker] Failed to insert monthly snapshot:', insertResult.error);
  return false;
}

async function upsertResurrectionOutcomeSnapshot(
  supabase: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  params: {
    workspaceId: string;
    resurrectionCohortId: string;
    agentRunId: string;
    agentType: string;
    cohortName: string;
    runDate: string;
    runMonth: string;
    analyzedCount: number;
    opportunities: number;
    notified: number;
    dismissed: number;
    engaged: number;
    reopened: number;
    won: number;
    noActivity: number;
    totalValueAnalyzed: number;
    totalValueWon: number;
  }
): Promise<boolean> {
  const payload = {
    workspace_id: params.workspaceId,
    resurrection_cohort_id: params.resurrectionCohortId,
    agent_run_id: params.agentRunId,
    agent_type: params.agentType,
    cohort_name: params.cohortName,
    run_date: params.runDate,
    run_month: params.runMonth,
    analyzed_count: params.analyzedCount,
    opportunities: params.opportunities,
    notified: params.notified,
    dismissed: params.dismissed,
    engaged: params.engaged,
    reopened: params.reopened,
    won: params.won,
    no_activity: params.noActivity,
    total_value_analyzed: params.totalValueAnalyzed,
    total_value_won: params.totalValueWon,
    status: 'completed',
    progress_percent: 100,
    last_computed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const updateExisting = await supabase
    .from('resurrection_outcome_snapshots')
    .update(payload)
    .eq('workspace_id', params.workspaceId)
    .eq('resurrection_cohort_id', params.resurrectionCohortId)
    .eq('run_month', params.runMonth)
    .select('id');

  if (updateExisting.error) {
    console.error('[Outcome Tracker] Failed to update resurrection snapshot by cohort/month:', {
      ...params,
      error: updateExisting.error,
    });
    return false;
  }

  if ((updateExisting.data || []).length > 0) {
    return true;
  }

  const inserted = await supabase.from('resurrection_outcome_snapshots').insert(payload);

  if (!inserted.error) {
    return true;
  }

  if ((inserted.error as { code?: string }).code === '23505') {
    const retryUpdate = await supabase
      .from('resurrection_outcome_snapshots')
      .update(payload)
      .eq('workspace_id', params.workspaceId)
      .eq('resurrection_cohort_id', params.resurrectionCohortId)
      .eq('run_month', params.runMonth);

    if (!retryUpdate.error) {
      return true;
    }

    console.error('[Outcome Tracker] Failed retry-update after race on resurrection snapshot:', {
      ...params,
      error: retryUpdate.error,
    });
    return false;
  }

  console.error('[Outcome Tracker] Failed to insert resurrection snapshot:', {
    ...params,
    error: inserted.error,
  });
  return false;
}
