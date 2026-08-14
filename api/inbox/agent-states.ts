/* eslint-disable @typescript-eslint/no-explicit-any */
import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { formatDistanceToNow } from 'date-fns';
import { fetchAllRows } from '../_lib/inngest/functions/initial-sync/utils.js';
import { batchedRpc } from '../_lib/supabase/batched-rpc.js';

/**
 * AgentState structure returned by this endpoint
 */
interface AgentState {
  agentId: string;
  hasConfig: boolean;
  status: 'LIVE' | 'Manual' | 'Disabled';
  runState: 'idle' | 'pending' | 'running' | 'failed';
  lastRun: string;
  lastRunAt: string | null;
  metrics: {
    totalFindings: number;
    atRiskCount: number;
    stalledCount: number;
    resurfaceCount: number;
    totalValue: number;
    currency: string;
  };
  topInsight: {
    text: string;
    priority: 'high' | 'medium' | 'low';
  };
}

// Agent type to ID mapping
const AGENT_TYPE_TO_ID: Record<string, string> = {
  active_deal_guardian: 'deal-guardian',
  active_lead_monitor: 'lead-monitor',
  deal_resurrection: 'deal-resurrection',
  lead_resurrection: 'lead-resurrection',
};

const _AGENT_ID_TO_TYPE: Record<string, string> = {
  'deal-guardian': 'active_deal_guardian',
  'lead-monitor': 'active_lead_monitor',
  'deal-resurrection': 'deal_resurrection',
  'lead-resurrection': 'lead_resurrection',
};

// Manual (resurrection) vs LIVE agents
const MANUAL_AGENTS = ['deal_resurrection', 'lead_resurrection'];

/**
 * GET /api/inbox/agent-states
 *
 * Returns the state of all 4 agents for the Inbox tab.
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const supabase = createRlsClient(auth.authToken);

    // Workspace currency (fallback to INR) and sync status
    const { data: workspace } = await supabase
      .from('workspaces')
      .select('currency')
      .eq('id', workspaceId)
      .single();

    const workspaceCurrency = workspace?.currency || 'INR';

    // Check initial sync status to determine if first-run welcome should be shown
    const { data: wsSettings } = await supabase
      .from('workspace_settings')
      .select('initial_sync_status')
      .eq('workspace_id', workspaceId)
      .single();

    const initialSyncCompleted = wsSettings?.initial_sync_status === 'completed';

    // Get all agent configurations for this workspace
    const { data: configs, error: configError } = (await supabase
      .from('agent_configurations')
      .select(
        `
        id,
        agent_type,
        configuration,
        top_insight_text,
        top_insight_priority,
        last_insight_computed_at
      `
      )
      .eq('workspace_id', workspaceId)) as { data: any[] | null; error: any };

    if (configError) {
      console.error('[Agent States] Failed to fetch configs:', configError);
      return res.status(500).json({ error: 'Failed to fetch agent configurations' });
    }

    // Build a map of agent type to configs (deal guardian can have multiple)
    const configMap = new Map<string, any[]>();
    for (const config of configs || []) {
      const existing = configMap.get(config.agent_type) || [];
      existing.push(config);
      configMap.set(config.agent_type, existing);
    }

    // Get last run for each agent
    const { data: lastRuns, error: runError } = await supabase
      .from('agent_runs')
      .select('agent_configuration_id, completed_at')
      .eq('workspace_id', workspaceId)
      .eq('status', 'completed')
      .order('completed_at', { ascending: false });

    if (runError) {
      console.error('[Agent States] Failed to fetch runs:', runError);
    }

    // Build a map of config ID to last run
    const lastRunMap = new Map<string, string>();
    for (const run of lastRuns || []) {
      if (!lastRunMap.has(run.agent_configuration_id)) {
        lastRunMap.set(run.agent_configuration_id, run.completed_at);
      }
    }

    // Get latest run status for each configuration (including pending/running/failed)
    const { data: latestRuns, error: latestRunError } = (await supabase
      .from('agent_runs')
      .select('agent_configuration_id, status, created_at')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })) as { data: any[] | null; error: any };

    if (latestRunError) {
      console.error('[Agent States] Failed to fetch latest run states:', latestRunError);
    }

    const latestRunStateMap = new Map<string, { status: string; created_at: string }>();
    for (const run of latestRuns || []) {
      if (!latestRunStateMap.has(run.agent_configuration_id)) {
        latestRunStateMap.set(run.agent_configuration_id, {
          status: run.status,
          created_at: run.created_at,
        });
      }
    }

    // Current month range for filtering findings
    const now = new Date();
    const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const currentMonthStartStr = currentMonthStart.toISOString().slice(0, 10);
    const nextMonthStartStr = nextMonthStart.toISOString().slice(0, 10);

    // Preload findings per agent and collect deal IDs for value aggregation
    const findingsByAgentType = new Map<string, any[]>();
    const allDealIds: string[] = [];

    for (const agentType of Object.keys(AGENT_TYPE_TO_ID)) {
      const configList = configMap.get(agentType) || [];
      if (configList.length === 0) continue;

      const configIds = configList.map((c) => c.id);

      // Use fetchAllRows to paginate past PostgREST max_rows (1,000).
      // Workspaces can have 3,000+ active findings per agent per month.
      let findings: any[] = [];
      let findingsError: any = null;
      try {
        findings = await fetchAllRows<any>(
          (from, to) =>
            supabase
              .from('findings')
              .select('id, current_signal, deal_id, lead_id')
              .eq('workspace_id', workspaceId)
              .in('agent_configuration_id', configIds)
              .eq('status', 'active')
              .neq('current_signal', 'not_flagged')
              .gte('flagged_month_start', currentMonthStartStr)
              .lt('flagged_month_start', nextMonthStartStr)
              .range(from, to) as any
        );
      } catch (err) {
        findingsError = err;
      }

      if (findingsError) {
        console.error(`[Agent States] Failed to fetch findings for ${agentType}:`, findingsError);
      }

      const findingsList = findings;
      findingsByAgentType.set(agentType, findingsList);
      findingsList.forEach((f) => f.deal_id && allDealIds.push(f.deal_id));
    }

    // Fetch deal values via batched RPC to avoid URL overflow + max_rows truncation
    const dealValueMap = new Map<string, number>();
    const uniqueDealIds = [...new Set(allDealIds)];
    if (uniqueDealIds.length > 0) {
      const { data: deals, errors } = await batchedRpc<{ id: string; amount: number }>(
        supabase,
        'get_deals_by_ids',
        { p_workspace_id: workspaceId },
        'p_ids',
        uniqueDealIds
      );

      if (errors.length > 0) {
        console.error('[Agent States] Deal value fetch errors:', errors);
      }

      deals.forEach((d) => {
        dealValueMap.set(d.id, d.amount || 0);
      });
    }

    // Build agent states
    const agentStates: Record<string, AgentState> = {};

    for (const agentType of Object.keys(AGENT_TYPE_TO_ID)) {
      const agentId = AGENT_TYPE_TO_ID[agentType];
      const configList = configMap.get(agentType) || [];

      if (configList.length === 0) {
        agentStates[agentId] = createDefaultState(agentId, agentType, workspaceCurrency);
        continue;
      }

      const findingsList = findingsByAgentType.get(agentType) || [];

      // Categorize findings by signal type
      const atRiskFindings = findingsList.filter(
        (f) => (f.current_signal || 'at_risk') === 'at_risk'
      );
      const stalledFindings = findingsList.filter(
        (f) => (f.current_signal || 'at_risk') === 'stalled'
      );
      const opportunityFindings = findingsList.filter(
        (f) => (f.current_signal || 'at_risk') === 'resurface' || f.current_signal === 'opportunity'
      );

      // For active monitoring (Atlas/Iris): flagged = at_risk + stalled
      // For resurrection (Phoenix/Ember): flagged = opportunities
      const isResurrectionAgent =
        agentType === 'deal_resurrection' || agentType === 'lead_resurrection';
      const flaggedFindings = isResurrectionAgent
        ? opportunityFindings
        : [...atRiskFindings, ...stalledFindings];

      const atRiskCount = atRiskFindings.length;
      const stalledCount = stalledFindings.length;
      const resurfaceCount = opportunityFindings.length;

      // Sum value for the relevant findings based on agent type
      let totalValue = 0;
      if (agentType === 'active_deal_guardian') {
        // Atlas: only at_risk + stalled deals
        flaggedFindings.forEach((f: any) => {
          if (f.deal_id) {
            totalValue += dealValueMap.get(f.deal_id) || 0;
          }
        });
      } else if (agentType === 'deal_resurrection') {
        // Phoenix: only opportunity deals
        flaggedFindings.forEach((f: any) => {
          if (f.deal_id) {
            totalValue += dealValueMap.get(f.deal_id) || 0;
          }
        });
      }

      let lastRunAt: string | null = null;
      for (const cfg of configList) {
        const runAt = lastRunMap.get(cfg.id);
        if (runAt && (!lastRunAt || new Date(runAt).getTime() > new Date(lastRunAt).getTime())) {
          lastRunAt = runAt;
        }
      }
      let lastRun = 'Never run';
      if (lastRunAt) {
        lastRun = formatDistanceToNow(new Date(lastRunAt), { addSuffix: true });
      }

      const { text: topInsightText, priority: topInsightPriority } = assembleInsights(
        configList,
        agentType,
        findingsList.length
      );
      const runState = resolveRunState(configList, latestRunStateMap);

      // Determine agent status: Disabled if is_active is explicitly false for active agents
      const isManualAgent = MANUAL_AGENTS.includes(agentType);
      let agentStatus: 'LIVE' | 'Manual' | 'Disabled';
      if (isManualAgent) {
        agentStatus = 'Manual';
      } else {
        // For active agents (Atlas/Iris), check if any config has is_active === false
        const isDisabled = configList.every((cfg: any) => cfg.configuration?.is_active === false);
        agentStatus = isDisabled ? 'Disabled' : 'LIVE';
      }

      agentStates[agentId] = {
        agentId,
        hasConfig: true,
        status: agentStatus,
        runState,
        lastRun,
        lastRunAt,
        metrics: {
          totalFindings: flaggedFindings.length,
          atRiskCount,
          stalledCount,
          resurfaceCount,
          totalValue,
          currency: workspaceCurrency,
        },
        topInsight: {
          text: topInsightText,
          priority: topInsightPriority,
        },
      };
    }

    return res.status(200).json({ agents: agentStates, initialSyncCompleted });
  } catch (err) {
    console.error('[Agent States] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

/**
 * Create a default agent state when no config exists
 */
function createDefaultState(agentId: string, agentType: string, currency: string): AgentState {
  return {
    agentId,
    hasConfig: false,
    status: MANUAL_AGENTS.includes(agentType) ? 'Manual' : 'LIVE',
    runState: 'idle',
    lastRun: 'Never run',
    lastRunAt: null,
    metrics: {
      totalFindings: 0,
      atRiskCount: 0,
      stalledCount: 0,
      resurfaceCount: 0,
      totalValue: 0,
      currency,
    },
    topInsight: {
      text: getDefaultInsight(agentType, 0),
      priority: 'low',
    },
  };
}

/**
 * Get default insight text when none is stored
 * @internal Exported for unit testing
 */
export function getDefaultInsight(agentType: string, findingsCount: number): string {
  if (findingsCount === 0) {
    switch (agentType) {
      case 'active_deal_guardian':
        return 'No active deal findings - pipeline looks healthy';
      case 'active_lead_monitor':
        return 'No active lead findings - engagement looks healthy';
      case 'deal_resurrection':
        return 'No resurrection opportunities detected yet - run analysis on closed deals';
      case 'lead_resurrection':
        return 'No resurrection opportunities detected yet - run analysis on cold leads';
      default:
        return 'No insights available';
    }
  }
  return `${findingsCount} active finding${findingsCount > 1 ? 's' : ''} to review`;
}

/**
 * Assemble insights from all agent configs, filtering out disabled ones.
 *
 * For single-config agents (Iris) or single-pipeline Atlas: returns the stored insight.
 * For multi-pipeline Atlas: concatenates per-pipeline insights with double-newline separator.
 * Each config's top_insight_text already includes its pipeline name header.
 *
 * Improvements over the old pickTopInsight:
 * - Filters out disabled configs (is_active: false)
 * - Uses recency tiebreak when priorities are equal
 * - Multi-pipeline concatenation for Atlas
 *
 * @internal Exported for unit testing
 */
export function assembleInsights(
  configs: any[],
  agentType: string,
  findingsCount: number
): { text: string; priority: 'high' | 'medium' | 'low' } {
  // 1. Filter out disabled configs
  const activeConfigs = configs.filter((c) => c.configuration?.is_active !== false);

  // 2. Filter to configs that have insight text
  const withInsights = activeConfigs.filter((c) => c.top_insight_text);

  if (withInsights.length === 0) {
    return { text: getDefaultInsight(agentType, findingsCount), priority: 'low' };
  }

  // 3. Sort by priority (high > medium > low), then by recency
  const priorityRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const sorted = [...withInsights].sort((a, b) => {
    const rankDiff =
      (priorityRank[String(b.top_insight_priority || 'low')] || 1) -
      (priorityRank[String(a.top_insight_priority || 'low')] || 1);
    if (rankDiff !== 0) return rankDiff;
    // Tiebreak by recency
    const aTime = a.last_insight_computed_at ? new Date(a.last_insight_computed_at).getTime() : 0;
    const bTime = b.last_insight_computed_at ? new Date(b.last_insight_computed_at).getTime() : 0;
    return bTime - aTime;
  });

  // 4. For single-config agents (Iris) or single-pipeline Atlas: return as-is
  if (sorted.length === 1) {
    return {
      text: sorted[0].top_insight_text,
      priority: (sorted[0].top_insight_priority as 'high' | 'medium' | 'low') || 'low',
    };
  }

  // 5. For multi-pipeline Atlas: concatenate with double-newline separator
  // Each config's top_insight_text already includes its pipeline name header.
  // Omit configs with default "no findings" text — they add noise when other pipelines have real insights.
  const DEFAULT_INSIGHT_PATTERNS = [
    'No active findings',
    'No active deal findings',
    'No insights available',
    'pipeline looks healthy',
  ];
  const meaningful = sorted.filter(
    (c) => !DEFAULT_INSIGHT_PATTERNS.some((p) => c.top_insight_text.includes(p))
  );
  const toRender = meaningful.length > 0 ? meaningful : sorted;
  const combinedText = toRender.map((c) => c.top_insight_text).join('\n\n');
  const highestPriority = (toRender[0].top_insight_priority as 'high' | 'medium' | 'low') || 'low';

  return { text: combinedText, priority: highestPriority };
}

/** @internal Exported for unit testing */
export function resolveRunState(
  configs: any[],
  latestRunStateMap: Map<string, { status: string; created_at: string }>
): 'idle' | 'pending' | 'running' | 'failed' {
  const states = configs
    .map((cfg) => latestRunStateMap.get(cfg.id))
    .filter((value): value is { status: string; created_at: string } => Boolean(value));

  if (states.some((s) => s.status === 'running')) {
    return 'running';
  }
  if (states.some((s) => s.status === 'pending')) {
    return 'pending';
  }

  const latestByCreatedAt = states.sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  )[0];

  if (latestByCreatedAt?.status === 'failed') {
    return 'failed';
  }

  return 'idle';
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
