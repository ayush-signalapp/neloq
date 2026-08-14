/* eslint-disable @typescript-eslint/no-explicit-any */
import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { parseFilterList } from '../_lib/findings/query.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { toCanonicalCrmOptions } from '../_lib/shared/crm-options.js';
import { fetchAllRows } from '../_lib/inngest/functions/initial-sync/utils.js';
import { batchedRpc } from '../_lib/supabase/batched-rpc.js';

// Agent ID to type mapping
const AGENT_ID_TO_TYPE: Record<string, string> = {
  'deal-guardian': 'active_deal_guardian',
  'lead-monitor': 'active_lead_monitor',
  'deal-resurrection': 'deal_resurrection',
  'lead-resurrection': 'lead_resurrection',
};

/**
 * GET /api/inbox/findings
 *
 * Returns top findings for a specific agent, with optional team filtering.
 * Used by the AgentSummaryPanel to show the high-value items table.
 *
 * Query params:
 * - agent_id: 'deal-guardian' | 'lead-monitor' | 'deal-resurrection' | 'lead-resurrection'
 * - limit: number (default 5)
 * - team: string (optional, comma-separated team IDs; include 'unassigned' for no-team)
 * - pipeline: string (optional, comma-separated pipeline IDs; deal guardian only)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const agentId = req.query.agent_id as string;
    const limit = Math.min(parseInt(req.query.limit as string) || 5, 50);
    const teamFilters = parseFilterList(req.query.team || req.query.teams);
    const pipelineFilters = parseFilterList(req.query.pipeline || req.query.pipelines);

    if (!agentId || !AGENT_ID_TO_TYPE[agentId]) {
      return res.status(400).json({ error: 'Invalid or missing agent_id' });
    }

    const agentType = AGENT_ID_TO_TYPE[agentId];
    const supabase = createRlsClient(auth.authToken);

    // Current month range (YYYY-MM-01)
    const now = new Date();
    const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const currentMonthStartStr = currentMonthStart.toISOString().slice(0, 10);
    const nextMonthStartStr = nextMonthStart.toISOString().slice(0, 10);

    // Get agent configurations (deal guardian can have multiple)
    const { data: configs, error: configError } = (await supabase
      .from('agent_configurations')
      .select('id, pipeline_id')
      .eq('workspace_id', workspaceId)
      .eq('agent_type', agentType)) as { data: any[] | null; error: any };

    if (configError) {
      console.error('[Inbox Findings] Failed to fetch agent configurations:', configError);
      return res.status(500).json({ error: 'Failed to fetch agent configurations' });
    }

    if (!configs || configs.length === 0) {
      const { data: allTeams } = await supabase
        .from('teams')
        .select('crm_id, name')
        .eq('workspace_id', workspaceId)
        .order('name');

      const teams = (allTeams || []).map((t: any) => ({ id: t.crm_id, name: t.name }));
      const emptyMetrics = {
        atRiskCount: 0,
        stalledCount: 0,
        resurfaceCount: 0,
        atRiskValue: 0,
        stalledValue: 0,
        resurfaceValue: 0,
      };

      return res.status(200).json({
        findings: [],
        overallMetrics: emptyMetrics,
        filteredMetrics: emptyMetrics,
        teams,
        pipelines: [],
      });
    }

    const configIds = configs.map((c) => c.id);
    const configPipelineMap = new Map<string, string | null>();
    configs.forEach((c: any) => configPipelineMap.set(c.id, c.pipeline_id || null));

    // Fetch pipeline options (deal guardian only)
    let pipelines: Array<{ id: string; name: string }> = [];
    if (agentType === 'active_deal_guardian') {
      const { data: pipelineAttr } = await supabase
        .from('crm_attributes')
        .select('options')
        .eq('workspace_id', workspaceId)
        .eq('attribute_schema_key', 'pipeline')
        .eq('resource_type', 'deal')
        .single();

      const rawOptions = toCanonicalCrmOptions(pipelineAttr?.options);
      pipelines = rawOptions
        .map((opt) => ({
          id: String(opt.value ?? ''),
          name: opt.label || String(opt.value ?? ''),
        }))
        .filter((p) => p.id);

      const configuredPipelines = [
        ...new Set(configs.map((c) => c.pipeline_id).filter(Boolean)),
      ] as string[];
      if (configuredPipelines.length > 0) {
        pipelines = pipelines.filter((p) => configuredPipelines.includes(p.id));
        configuredPipelines.forEach((id) => {
          if (!pipelines.find((p) => p.id === id)) {
            pipelines.push({ id, name: id });
          }
        });
      }
    }

    // Get active findings (paginated to avoid PostgREST 1000-row cap)
    let findingsList: any[];
    try {
      findingsList = await fetchAllRows<any>(
        (from, to) =>
          supabase
            .from('findings')
            .select(
              `
              id,
              agent_configuration_id,
              deal_id,
              lead_id,
              entity_type,
              current_signal,
              current_signal_category,
              ai_summary,
              created_at
            `
            )
            .eq('workspace_id', workspaceId)
            .in('agent_configuration_id', configIds)
            .eq('status', 'active')
            .neq('current_signal', 'not_flagged')
            .gte('flagged_month_start', currentMonthStartStr)
            .lt('flagged_month_start', nextMonthStartStr)
            .order('created_at', { ascending: false })
            .range(from, to) as any
      );
    } catch (err) {
      console.error('[Inbox Findings] Query failed:', err);
      return res.status(500).json({ error: 'Failed to fetch findings' });
    }

    // Get deal and lead details (batched to avoid max_rows truncation)
    const dealIds = [...new Set(findingsList.filter((f) => f.deal_id).map((f) => f.deal_id))];
    const leadIds = [...new Set(findingsList.filter((f) => f.lead_id).map((f) => f.lead_id))];

    const [dealsResult, leadsResult] = await Promise.all([
      dealIds.length > 0
        ? batchedRpc<any>(
            supabase,
            'get_deals_by_ids',
            { p_workspace_id: workspaceId },
            'p_ids',
            dealIds
          )
        : { data: [] as any[], errors: [] },
      leadIds.length > 0
        ? batchedRpc<any>(
            supabase,
            'get_leads_by_ids',
            { p_workspace_id: workspaceId },
            'p_ids',
            leadIds
          )
        : { data: [] as any[], errors: [] },
    ]);

    if (dealsResult.errors.length > 0) {
      console.error('[Inbox Findings] Failed to fetch deals:', dealsResult.errors);
    }
    if (leadsResult.errors.length > 0) {
      console.error('[Inbox Findings] Failed to fetch leads:', leadsResult.errors);
    }

    const dealMap = new Map(dealsResult.data.map((d: any) => [d.id, d]));
    const leadMap = new Map(leadsResult.data.map((l: any) => [l.id, l]));

    // Get owner info including team
    const ownerIds = new Set<string>();
    (dealsResult.data || []).forEach((d: any) => d.owner_id && ownerIds.add(d.owner_id));
    (leadsResult.data || []).forEach((l: any) => l.owner_id && ownerIds.add(l.owner_id));

    const ownerMap = new Map<string, { name: string; initials: string; teamId: string | null }>();
    if (ownerIds.size > 0) {
      const ownerIdArray = Array.from(ownerIds) as string[];
      const { data: owners, error: ownersError } = await supabase.rpc('get_users_by_crm_ids', {
        p_workspace_id: workspaceId,
        p_crm_ids: ownerIdArray,
      });

      if (ownersError) {
        console.error('[Inbox Findings] Failed to fetch owners:', ownersError);
      }

      (owners || []).forEach((o: any) => {
        const name = o.full_name || 'Unknown';
        const initials = name
          .split(' ')
          .map((n: string) => n[0])
          .join('')
          .slice(0, 2)
          .toUpperCase();
        ownerMap.set(o.crm_id, { name, initials, teamId: o.primary_team_id || null });
      });
    }

    // Fetch all teams for dropdown (id + name)
    const { data: allTeams } = await supabase
      .from('teams')
      .select('crm_id, name')
      .eq('workspace_id', workspaceId)
      .order('name');

    const teamMap = new Map<string, string>();
    (allTeams || []).forEach((t: any) => {
      if (t.crm_id) teamMap.set(t.crm_id, t.name || 'Unknown');
    });

    // Transform findings and apply team filter
    const transformedFindings = findingsList.map((f: any) => {
      const deal = f.deal_id ? dealMap.get(f.deal_id) : null;
      const lead = f.lead_id ? leadMap.get(f.lead_id) : null;

      const entityName = deal
        ? deal.deal_name
        : lead
          ? `${lead.first_name || ''} ${lead.last_name || ''}`.trim() || 'Unknown Lead'
          : 'Unknown';

      const companyName = lead?.company_name || '';
      const value = deal?.amount || 0;
      const ownerId = deal?.owner_id || lead?.owner_id;
      const owner = ownerId ? ownerMap.get(ownerId) : null;
      const currentSignal = f.current_signal || 'at_risk';
      const signalCategory = f.current_signal_category || 'Unknown';
      const teamId = owner?.teamId || null;
      const teamName = teamId ? teamMap.get(teamId) || 'Unknown' : 'Unassigned';
      const pipelineId = configPipelineMap.get(f.agent_configuration_id) || null;
      return {
        id: f.id,
        entityType: f.entity_type,
        entityName,
        companyName,
        value,
        currency: 'INR',
        signal: formatSignal(currentSignal),
        signalCategory,
        explanation: f.ai_summary || '',
        aiDescription: generateAIDescription(currentSignal, signalCategory, entityName),
        ownerName: owner?.name || 'Unknown',
        ownerInitials: owner?.initials || 'UN',
        teamId,
        teamName,
        currentSignal,
        pipelineId,
        flaggedAt: f.created_at,
        dealId: f.deal_id,
        leadId: f.lead_id,
      };
    });

    const allFindings = transformedFindings;
    let filteredFindings = transformedFindings;

    // Apply team filter if provided (by team ID)
    if (teamFilters.length > 0) {
      const includesUnassigned = teamFilters.includes('unassigned');
      filteredFindings = filteredFindings.filter(
        (f) => (f.teamId && teamFilters.includes(f.teamId)) || (!f.teamId && includesUnassigned)
      );
    }

    // Apply pipeline filter (deal guardian only)
    if (agentType === 'active_deal_guardian' && pipelineFilters.length > 0) {
      filteredFindings = filteredFindings.filter(
        (f) => f.pipelineId && pipelineFilters.includes(f.pipelineId)
      );
    }

    const computeMetrics = (list: typeof transformedFindings) => {
      const atRiskFindings = list.filter((f) => f.currentSignal === 'at_risk');
      const stalledFindings = list.filter((f) => f.currentSignal === 'stalled');
      const resurfaceFindings = list.filter(
        (f) => f.currentSignal === 'resurface' || f.currentSignal === 'opportunity'
      );

      return {
        atRiskCount: atRiskFindings.length,
        stalledCount: stalledFindings.length,
        resurfaceCount: resurfaceFindings.length,
        atRiskValue: atRiskFindings.reduce((sum, f) => sum + f.value, 0),
        stalledValue: stalledFindings.reduce((sum, f) => sum + f.value, 0),
        resurfaceValue: resurfaceFindings.reduce((sum, f) => sum + f.value, 0),
      };
    };

    const overallMetrics = computeMetrics(allFindings);
    const filteredMetrics = computeMetrics(filteredFindings);

    // Sort (leads by recency, deals by value) and limit
    if (agentType === 'active_lead_monitor') {
      filteredFindings.sort(
        (a, b) => new Date(b.flaggedAt).getTime() - new Date(a.flaggedAt).getTime()
      );
    } else {
      filteredFindings.sort((a, b) => b.value - a.value);
    }
    const limitedFindings = filteredFindings.slice(0, limit);

    // Build teams list for dropdown (id + name)
    const teams = (allTeams || []).map((t: any) => ({ id: t.crm_id, name: t.name }));
    const hasUnassigned = allFindings.some((f) => !f.teamId);
    const teamsWithUnassigned = hasUnassigned
      ? [...teams, { id: 'unassigned', name: 'Unassigned' }]
      : teams;

    return res.status(200).json({
      findings: limitedFindings,
      overallMetrics,
      filteredMetrics,
      teams: teamsWithUnassigned,
      pipelines,
    });
  } catch (err) {
    console.error('[Inbox Findings] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

/**
 * Format signal type for display
 * @internal Exported for unit testing
 */
export function formatSignal(signalType: string): string {
  switch (signalType) {
    case 'at_risk':
      return 'At Risk';
    case 'stalled':
      return 'Stalled';
    case 'resurface':
      return 'Resurface';
    case 'opportunity':
      return 'Opportunity';
    default:
      return signalType;
  }
}

/**
 * Generate a short AI description for the table row
 * @internal Exported for unit testing
 */
export function generateAIDescription(
  signalType: string,
  category: string,
  _entityName: string
): string {
  const categoryLower = (category || '').toLowerCase();

  if (signalType === 'at_risk') {
    if (categoryLower.includes('competitor')) {
      return 'Competitor activity detected, immediate attention needed';
    }
    if (categoryLower.includes('pricing')) {
      return 'Pricing concerns raised, proposal revision may be needed';
    }
    if (categoryLower.includes('champion')) {
      return 'Champion engagement dropping, re-engagement recommended';
    }
    return 'Risk signals detected, review recommended';
  }

  if (signalType === 'stalled') {
    if (categoryLower.includes('ghost')) {
      return 'No response received, follow-up urgently needed';
    }
    if (categoryLower.includes('velocity')) {
      return 'Deal velocity slowed significantly, check for blockers';
    }
    return 'Progress has stalled, action needed to move forward';
  }

  if (signalType === 'resurface') {
    if (categoryLower.includes('budget')) {
      return 'Budget cycle signals detected, good time to re-engage';
    }
    if (categoryLower.includes('hiring')) {
      return 'Company hiring indicates growth, opportunity to reconnect';
    }
    return 'Renewed interest signals detected, consider outreach';
  }

  return 'Review recommended';
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
