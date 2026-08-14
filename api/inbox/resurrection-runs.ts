/* eslint-disable @typescript-eslint/no-explicit-any */
import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { formatDistanceToNow } from 'date-fns';

// Agent ID to type mapping
const AGENT_ID_TO_TYPE: Record<string, string> = {
  'deal-resurrection': 'deal_resurrection',
  'lead-resurrection': 'lead_resurrection',
};

/**
 * ResurrectionRun structure returned by this endpoint
 */
interface ResurrectionRun {
  id: string;
  timestamp: string;
  timestampFormatted: string;
  segmentName: string;
  displayName?: string;
  cohortName: string;
  ruleSetName: string;
  status: 'completed' | 'running' | 'failed';
  progressPercent: number;
  opportunitiesFound: number;
  totalValue: number;
  currency: string;
  aiSummaryBullets: string[];
}

/**
 * GET /api/inbox/resurrection-runs
 *
 * Returns previous resurrection runs for Phoenix/Ember agents.
 * Used by the AgentSummaryPanel to show the previous runs feed.
 *
 * Query params:
 * - agent_id: 'deal-resurrection' | 'lead-resurrection'
 * - limit: number (default 10)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const agentId = req.query.agent_id as string;
    const limit = Math.min(parseInt(req.query.limit as string) || 10, 50);

    if (!agentId || !AGENT_ID_TO_TYPE[agentId]) {
      return res.status(400).json({ error: 'Invalid or missing agent_id' });
    }

    const agentType = AGENT_ID_TO_TYPE[agentId];
    const supabase = createRlsClient(auth.authToken);

    const { data: workspace } = await supabase
      .from('workspaces')
      .select('currency')
      .eq('id', workspaceId)
      .single();

    const workspaceCurrency = workspace?.currency || 'INR';

    // Get resurrection cohorts with their outcome snapshots
    const { data: cohorts, error: cohortsError } = (await supabase
      .from('resurrection_cohorts')
      .select(
        `
        id,
        cohort_name,
        segment,
        period,
        filter_criteria,
        rule_set_ids,
        created_at,
        agent_run_id
      `
      )
      .eq('workspace_id', workspaceId)
      .eq('agent_type', agentType)
      .order('created_at', { ascending: false })
      .limit(limit)) as { data: any[] | null; error: any };

    if (cohortsError) {
      console.error('[Resurrection Runs] Failed to fetch cohorts:', cohortsError);
      return res.status(500).json({ error: 'Failed to fetch resurrection runs' });
    }

    if (!cohorts || cohorts.length === 0) {
      return res.status(200).json({ runs: [] });
    }

    // Get cohort IDs for querying outcome snapshots
    const cohortIds = cohorts.map((c) => c.id);
    const ruleSetIds = cohorts
      .flatMap((c) => (Array.isArray(c.rule_set_ids) ? c.rule_set_ids : []))
      .filter(Boolean);

    const ruleSetNameMap = new Map<string, string>();
    if (ruleSetIds.length > 0) {
      const { data: ruleSets } = (await supabase
        .from('resurrection_rule_sets')
        .select('id, name')
        .eq('workspace_id', workspaceId)
        .in('id', ruleSetIds)) as { data: any[] | null; error: any };

      for (const rs of ruleSets || []) {
        ruleSetNameMap.set(rs.id, rs.name);
      }
    }

    // Get outcome snapshots for these cohorts
    const { data: snapshots, error: snapshotsError } = (await supabase
      .from('resurrection_outcome_snapshots')
      .select(
        `
        resurrection_cohort_id,
        status,
        progress_percent,
        opportunities,
        ai_summary_bullets,
        created_at
      `
      )
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .in('resurrection_cohort_id', cohortIds)) as { data: any[] | null; error: any };

    if (snapshotsError) {
      console.error('[Resurrection Runs] Failed to fetch snapshots:', snapshotsError);
    }

    // Build a map of cohort ID to snapshot
    const snapshotMap = new Map<string, any>();
    for (const snapshot of snapshots || []) {
      if (snapshotMap.has(snapshot.resurrection_cohort_id)) {
        continue;
      }
      snapshotMap.set(snapshot.resurrection_cohort_id, snapshot);
    }

    // Get agent run status for cohorts without snapshots
    const agentRunIds = cohorts.filter((c) => c.agent_run_id).map((c) => c.agent_run_id);
    const runStatusMap = new Map<string, { status: string }>();

    if (agentRunIds.length > 0) {
      const { data: runs } = (await supabase
        .from('agent_runs')
        .select('id, status')
        .eq('workspace_id', workspaceId)
        .in('id', agentRunIds)) as { data: any[] | null; error: any };

      for (const run of runs || []) {
        runStatusMap.set(run.id, {
          status: run.status,
        });
      }
    }

    // Get findings count per cohort for opportunity counts
    const { data: findingsCounts, error: _findingsError } = (await supabase
      .from('findings')
      .select('resurrection_cohort_id')
      .eq('workspace_id', workspaceId)
      .in('resurrection_cohort_id', cohortIds)
      .eq('status', 'active')
      .neq('current_signal', 'not_flagged')) as { data: any[] | null; error: any };

    // Count findings per cohort
    const findingsCountMap = new Map<string, number>();
    for (const f of findingsCounts || []) {
      const count = findingsCountMap.get(f.resurrection_cohort_id) || 0;
      findingsCountMap.set(f.resurrection_cohort_id, count + 1);
    }

    // Get total value per cohort (for deal resurrection only)
    const valueMap = new Map<string, number>();
    if (agentType === 'deal_resurrection') {
      const { data: findingsWithDeals } = (await supabase
        .from('findings')
        .select('resurrection_cohort_id, deal_id')
        .eq('workspace_id', workspaceId)
        .in('resurrection_cohort_id', cohortIds)
        .eq('status', 'active')
        .neq('current_signal', 'not_flagged')
        .not('deal_id', 'is', null)) as { data: any[] | null; error: any };

      if (findingsWithDeals && findingsWithDeals.length > 0) {
        const dealIds = [...new Set(findingsWithDeals.map((f) => f.deal_id))];
        const { data: deals } = await supabase
          .from('deals')
          .select('id, amount')
          .eq('workspace_id', workspaceId)
          .in('id', dealIds);

        const dealValueMap = new Map<string, number>();
        for (const deal of deals || []) {
          dealValueMap.set(deal.id, deal.amount || 0);
        }

        // Aggregate value per cohort
        for (const f of findingsWithDeals) {
          const currentValue = valueMap.get(f.resurrection_cohort_id) || 0;
          const dealValue = dealValueMap.get(f.deal_id) || 0;
          valueMap.set(f.resurrection_cohort_id, currentValue + dealValue);
        }
      }
    }

    // Transform cohorts to resurrection runs
    const runs: ResurrectionRun[] = cohorts.map((cohort) => {
      const snapshot = snapshotMap.get(cohort.id);
      const agentRun = cohort.agent_run_id ? runStatusMap.get(cohort.agent_run_id) : null;

      // Determine status
      let status: 'completed' | 'running' | 'failed' = 'completed';
      let progressPercent = 100;

      if (snapshot) {
        status = snapshot.status as 'completed' | 'running' | 'failed';
        progressPercent = snapshot.progress_percent || (status === 'completed' ? 100 : 0);
      } else if (agentRun) {
        status = mapAgentRunStatusToUi(agentRun.status);
        progressPercent = status === 'completed' ? 100 : 0;
      }

      // If run has already failed, override stale snapshot state (e.g., snapshot still marked running)
      if (agentRun?.status === 'failed') {
        status = 'failed';
        progressPercent = 100;
      }

      // Get opportunities count
      const opportunitiesFound = snapshot?.opportunities || findingsCountMap.get(cohort.id) || 0;

      // Get total value
      const totalValue = valueMap.get(cohort.id) || 0;

      // Get AI summary bullets
      let aiSummaryBullets = snapshot?.ai_summary_bullets || [];
      if (typeof aiSummaryBullets === 'string') {
        try {
          aiSummaryBullets = JSON.parse(aiSummaryBullets);
        } catch {
          aiSummaryBullets = [];
        }
      }

      // Generate default bullets if none exist
      if (!aiSummaryBullets || aiSummaryBullets.length === 0) {
        aiSummaryBullets = generateDefaultBullets(
          agentType,
          opportunitiesFound,
          totalValue,
          cohort.segment
        );
      }

      // Extract rule set name from filter criteria
      const filterCriteria = cohort.filter_criteria || {};
      const firstRuleSetId = Array.isArray(cohort.rule_set_ids) ? cohort.rule_set_ids[0] : null;
      const ruleSetName =
        (firstRuleSetId && ruleSetNameMap.get(firstRuleSetId)) ||
        filterCriteria.rule_set_name ||
        filterCriteria.filter_name ||
        'Custom Filters';
      const displayName = cohort.cohort_name || `${cohort.segment} | ${cohort.period}`;

      return {
        id: cohort.id,
        timestamp: cohort.created_at,
        timestampFormatted: formatDistanceToNow(new Date(cohort.created_at), { addSuffix: true }),
        segmentName: cohort.segment || 'Unknown Segment',
        displayName,
        cohortName: cohort.cohort_name || `${cohort.segment} | ${cohort.period}`,
        ruleSetName,
        status,
        progressPercent,
        opportunitiesFound,
        totalValue,
        currency: workspaceCurrency,
        aiSummaryBullets,
      };
    });

    return res.status(200).json({ runs });
  } catch (err) {
    console.error('[Resurrection Runs] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

/**
 * Generate default AI summary bullets when none exist
 * @internal Exported for unit testing
 */
export function generateDefaultBullets(
  agentType: string,
  opportunitiesFound: number,
  totalValue: number,
  segment: string
): string[] {
  const bullets: string[] = [];
  const isDeal = agentType === 'deal_resurrection';

  if (opportunitiesFound === 0) {
    return ['No opportunities found in this cohort'];
  }

  if (isDeal && totalValue > 0) {
    const valueInLakhs = (totalValue / 100000).toFixed(1);
    bullets.push(
      `${opportunitiesFound} deals worth ₹${valueInLakhs}L identified for re-engagement`
    );
  } else if (isDeal) {
    bullets.push(`${opportunitiesFound} closed deals identified for potential re-engagement`);
  } else {
    bullets.push(`${opportunitiesFound} cold leads showing renewed interest`);
  }

  if (segment) {
    bullets.push(`Analyzed ${segment.toLowerCase()} segment for revival signals`);
  }

  return bullets;
}

/** @internal Exported for unit testing */
export function mapAgentRunStatusToUi(status?: string): 'completed' | 'running' | 'failed' {
  if (status === 'pending' || status === 'running') {
    return 'running';
  }
  if (status === 'failed') {
    return 'failed';
  }
  return 'completed';
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
