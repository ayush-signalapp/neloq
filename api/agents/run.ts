/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { inngest } from '../_lib/inngest.js';
import { advanceRecommendation } from '../_lib/cohort-snapshot/recommendations.js';
import type { RunType } from '../../types/agents';

/**
 * POST /api/agents/run
 *
 * Trigger an agent run.
 *
 * Request Body:
 * - agent_configuration_id: string (required) - The agent configuration to run
 * - entity_ids?: string[] (optional) - Specific entity IDs to process
 *
 * Resurrection-specific fields (Phoenix/Ember):
 * - cohort?: { segment, period, count, totalValue, avgValue, pipeline? }
 * - rule_set_ids?: string[]
 * - run_name?: string
 * - cohort_snapshot_ids?: string[]
 * - cohort_selections?: Array<{
 *     snapshot_id: string;
 *     entity_type: 'deal' | 'lead';
 *     y_axis: string;
 *     x_axis: string;
 *     group_by: string;
 *     date_range: string;
 *     pipeline_id: string | null;
 *     segment_id: string;
 *     segment_label: string;
 *     period_label: string;
 *     period_start: string;
 *     period_end: string;
 *     snapshot_date: string | null;
 *   }>
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const authUserId = auth.user.id;

    const {
      agent_configuration_id,
      cohort,
      rule_set_ids,
      run_name,
      cohort_snapshot_ids,
      cohort_selections,
    } = req.body;

    // Validate required fields
    if (!agent_configuration_id) {
      return res.status(400).json({ error: 'agent_configuration_id is required' });
    }

    // Create Supabase client
    const supabase = createRlsClient(auth.authToken);

    // Require admin for manual runs (expensive + can write internal run records).
    const { data: requester, error: requesterError } = await supabase
      .from('users')
      .select('id, email, role')
      .eq('auth_user_id', authUserId)
      .eq('workspace_id', workspaceId)
      .single();

    if (requesterError || !requester) {
      return res.status(404).json({ error: 'User not found in workspace' });
    }

    if (requester.role !== 'admin' && requester.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only admins can trigger manual agent runs' });
    }

    // Verify agent configuration exists and belongs to workspace
    const { data: agentConfig, error: configError } = await supabase
      .from('agent_configurations')
      .select('id, agent_type, workspace_id')
      .eq('id', agent_configuration_id)
      .eq('workspace_id', workspaceId)
      .single();

    if (configError || !agentConfig) {
      return res.status(404).json({ error: 'Agent configuration not found' });
    }

    const appUser = requester;

    // For resurrection runs, create a cohort record
    let resurrectionCohortId: string | undefined;
    let cohortName: string | undefined;
    let agentRunId: string | undefined;

    const isResurrection =
      agentConfig.agent_type === 'deal_resurrection' ||
      agentConfig.agent_type === 'lead_resurrection';

    if (isResurrection && cohort) {
      cohortName = run_name || `${cohort.segment} - ${cohort.period}`;

      const derivedSelection = buildCohortSelection(cohort, agentConfig.agent_type);
      const snapshotIds =
        Array.isArray(cohort_snapshot_ids) && cohort_snapshot_ids.length > 0
          ? cohort_snapshot_ids
          : derivedSelection?.snapshot_id
            ? [derivedSelection.snapshot_id]
            : [];
      const selections =
        Array.isArray(cohort_selections) && cohort_selections.length > 0
          ? cohort_selections
          : derivedSelection
            ? [derivedSelection]
            : [];

      const { data: cohortRecord, error: cohortError } = await supabase
        .from('resurrection_cohorts')
        .insert({
          workspace_id: workspaceId,
          agent_type: agentConfig.agent_type,
          cohort_name: cohortName,
          segment: cohort.segment,
          period: cohort.period,
          filter_criteria: {
            segment: cohort.segment,
            segment_id: cohort.segmentId || null,
            period: cohort.period,
            pipeline: cohort.pipeline || null,
            pipeline_id: cohort.pipelineId || null,
          },
          initial_count: cohort.count || 0,
          initial_total_value: cohort.totalValue || 0,
          rule_set_ids: rule_set_ids || [],
          cohort_snapshot_ids: snapshotIds,
          cohort_selections: selections,
        })
        .select('id')
        .single();

      if (cohortError || !cohortRecord) {
        console.error('Failed to create resurrection cohort:', cohortError);
        return res.status(500).json({ error: 'Failed to create resurrection cohort' });
      }

      resurrectionCohortId = cohortRecord.id;

      const { data: runRecord, error: runError } = await supabase
        .from('agent_runs')
        .insert({
          workspace_id: workspaceId,
          agent_configuration_id: agent_configuration_id,
          resurrection_cohort_id: resurrectionCohortId,
          cohort_name: cohortName,
          run_type: 'manual' as RunType,
          status: 'pending',
          triggered_by_user_id: appUser.id,
        })
        .select('id')
        .single();

      if (runError || !runRecord) {
        console.error('Failed to create agent run:', runError);
        return res.status(500).json({ error: 'Failed to create agent run' });
      }

      agentRunId = runRecord.id;

      await supabase
        .from('resurrection_cohorts')
        .update({ agent_run_id: agentRunId })
        .eq('id', resurrectionCohortId)
        .eq('workspace_id', workspaceId);
    }

    // Send event to trigger agent run
    // For resurrection agents, use the specialized resurrection orchestrator.
    // For active monitoring agents, trigger the current daily-analysis pipelines directly.
    let result;

    if (isResurrection && resurrectionCohortId) {
      // Advance the recommendation queue so next time user sees a different recommendation
      const agentTypeForRec = agentConfig.agent_type === 'deal_resurrection' ? 'phoenix' : 'ember';
      try {
        await advanceRecommendation(supabase, workspaceId, agentTypeForRec);
        console.log(
          `Advanced ${agentTypeForRec} recommendation queue for workspace ${workspaceId}`
        );
      } catch (advanceError) {
        // Non-fatal - log but continue with the run
        console.warn('Failed to advance recommendation:', advanceError);
      }

      // Emit resurrection-specific event for Phoenix/Ember agents
      result = await inngest.send({
        name: 'resurrection/run-requested',
        data: {
          workspaceId,
          agentConfigurationId: agent_configuration_id,
          runType: 'manual' as RunType,
          resurrectionCohortId,
          cohortName: cohortName || '',
          triggeredByUserId: appUser.id,
          agentRunId: agentRunId || '',
        },
      });
    } else if (agentConfig.agent_type === 'active_lead_monitor') {
      result = await inngest.send({
        name: 'iris/daily-analysis',
        data: {
          workspaceId,
          agentConfigurationId: agent_configuration_id,
        },
      });
    } else if (agentConfig.agent_type === 'active_deal_guardian') {
      result = await inngest.send({
        name: 'atlas/daily-analysis',
        data: {
          workspaceId,
          agentConfigurationId: agent_configuration_id,
        },
      });
    } else {
      return res.status(400).json({
        error: 'Unsupported agent type for manual run',
        message: `Manual runs are not supported for agent type: ${agentConfig.agent_type}`,
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Agent run triggered successfully',
      event_id: result.ids[0],
      agent_type: agentConfig.agent_type,
      resurrection_cohort_id: resurrectionCohortId,
      agent_run_id: agentRunId,
    });
  } catch (error) {
    console.error('Unexpected error:', error);
    return res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred',
    });
  }
}

// =============================================================================
// HELPERS
// =============================================================================

/** @internal Exported for unit testing */
export const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** @internal Exported for unit testing */
export function buildPeriodBuckets(
  groupBy: string,
  dateRange: string,
  anchorDate: Date
): Array<{ label: string; start: Date; end: Date }> {
  const count = parseInt(dateRange, 10);
  const buckets: Array<{ label: string; start: Date; end: Date }> = [];
  const anchorYear = anchorDate.getFullYear();
  const anchorMonth = anchorDate.getMonth();

  if (groupBy === 'months') {
    for (let i = count - 1; i >= 0; i--) {
      const date = new Date(anchorYear, anchorMonth - i, 1);
      const start = new Date(date.getFullYear(), date.getMonth(), 1);
      const end = new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
      buckets.push({
        label: MONTH_NAMES[date.getMonth()],
        start,
        end,
      });
    }
    return buckets;
  }

  if (groupBy === 'quarters') {
    const currentQuarter = Math.floor(anchorMonth / 3) + 1;
    for (let i = count - 1; i >= 0; i--) {
      const quarterOffset = currentQuarter - i - 1;
      const yearOffset = Math.floor(quarterOffset / 4);
      const quarter = (((quarterOffset % 4) + 4) % 4) + 1;
      const year = anchorYear + yearOffset;
      const startMonth = (quarter - 1) * 3;
      const start = new Date(year, startMonth, 1);
      const end = new Date(year, startMonth + 3, 0, 23, 59, 59, 999);
      buckets.push({
        label: `Q${quarter} ${year}`,
        start,
        end,
      });
    }
    return buckets;
  }

  // years
  for (let i = count - 1; i >= 0; i--) {
    const year = anchorYear - i;
    const start = new Date(year, 0, 1);
    const end = new Date(year, 11, 31, 23, 59, 59, 999);
    buckets.push({
      label: `${year}`,
      start,
      end,
    });
  }

  return buckets;
}

/** @internal Exported for unit testing */
export function getFullRangeBounds(
  groupBy: string,
  dateRange: string,
  anchorDate: Date
): { start: Date; end: Date } {
  const count = parseInt(dateRange, 10);
  const end = new Date(anchorDate);
  end.setHours(23, 59, 59, 999);

  const start = new Date(anchorDate);
  if (groupBy === 'months') {
    start.setMonth(start.getMonth() - count);
  } else if (groupBy === 'quarters') {
    start.setMonth(start.getMonth() - count * 3);
  } else {
    start.setFullYear(start.getFullYear() - count);
  }
  start.setHours(0, 0, 0, 0);

  return { start, end };
}

/** @internal Exported for unit testing */
export function buildCohortSelection(cohort: any, agentType: string) {
  const snapshotId = cohort?.snapshotId || cohort?.snapshot_id || null;
  const snapshotDateRaw = cohort?.snapshotDate || cohort?.snapshot_date || null;
  const snapshotConfig = cohort?.snapshotConfig || null;

  if (!snapshotConfig) {
    return null;
  }

  const anchorDate = snapshotDateRaw ? new Date(snapshotDateRaw) : new Date();
  const groupBy = snapshotConfig.groupBy;
  const dateRange = snapshotConfig.dateRange;
  const periodLabel = cohort?.period || 'All Periods';

  const fullRange = getFullRangeBounds(groupBy, dateRange, anchorDate);
  let periodBounds = fullRange;

  if (periodLabel !== 'All Periods') {
    const buckets = buildPeriodBuckets(groupBy, dateRange, anchorDate);
    const match = buckets.find((b) => b.label === periodLabel);
    if (match) {
      periodBounds = { start: match.start, end: match.end };
    }
  }

  const entityType = agentType === 'deal_resurrection' ? 'deal' : 'lead';
  const pipelineId =
    entityType === 'deal' ? cohort?.pipelineId || snapshotConfig.pipelineId || 'all' : null;

  return {
    snapshot_id: snapshotId,
    entity_type: entityType,
    y_axis: snapshotConfig.yAxis,
    x_axis: snapshotConfig.xAxis,
    group_by: snapshotConfig.groupBy,
    date_range: snapshotConfig.dateRange,
    pipeline_id: pipelineId,
    segment_id: cohort?.segmentId || cohort?.segment || '',
    segment_label: cohort?.segmentLabel || cohort?.segment || '',
    period_label: periodLabel,
    period_start: periodBounds.start.toISOString(),
    period_end: periodBounds.end.toISOString(),
    snapshot_date: snapshotDateRaw,
  };
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
