/* eslint-disable @typescript-eslint/no-explicit-any */
import { createRlsClient } from '../supabase/client.js';
import { toCanonicalCrmOptions } from '../shared/crm-options.js';
import { getWorkspaceFieldMappings, resolveField } from '../shared/workspace-field-mappings.js';

// ─── Types ──────────────────────────────────────────────────────────

export interface FindingsQueryParams {
  authToken: string;
  workspaceId: string;
  agentType: string;
  month?: string | null;
  cohortId?: string | null;
  signals?: string[];
  teamFilters?: string[];
  pipelineFilters?: string[];
  outcomeFilters?: string[];
}

export interface TransformedFinding {
  id: string;
  entityType: string;
  entityName: string;
  companyName: string;
  value: number;
  signal: string;
  signalCategory: string;
  confidenceScore: number;
  explanation: string;
  status: string;
  createdAt: string;
  ownerName: string;
  ownerInitials: string;
  teamId: string | null;
  teamName: string;
  pipelineId: string | null;
  dealId?: string;
  leadId?: string;
  crmRecordUrl?: string | null;
  outcome: string;
  ownerNotifiedAt: string | null;
}

export interface FindingsQueryResult {
  /** Full filtered + sorted list of findings */
  findings: TransformedFinding[];
  teams: Array<{ id: string; name: string }>;
  pipelines: Array<{ id: string; name: string }>;
}

// ─── Sorting ────────────────────────────────────────────────────────

const OUTCOME_SORT_PRIORITY: Record<string, number> = {
  still_flagged: 0,
  no_activity: 1,
  engaged: 2,
  progressed: 3,
  won: 4,
  reopened: 4,
  dismissed: 5,
};

// ─── Helpers ────────────────────────────────────────────────────────

export function parseFilterList(raw?: string | string[]): string[] {
  if (!raw) return [];
  const normalized = Array.isArray(raw) ? raw.join(',') : raw;
  const trimmed = normalized.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map(extractFilterId)
          .filter(Boolean)
          .filter((v) => !isAllFilterValue(v));
      }
    } catch {
      // Fall through to CSV parsing
    }
  }

  return trimmed
    .split(',')
    .map((value) => decodeURIComponent(value).trim())
    .filter(Boolean)
    .filter((v) => !isAllFilterValue(v));
}

function extractFilterId(item: any): string {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string' || typeof item === 'number') return String(item);
  return String(
    item.id ??
      item.value ??
      item.crm_id ??
      item.pipeline_id ??
      item.team_id ??
      item.name ??
      item.label ??
      ''
  );
}

function isAllFilterValue(value: string): boolean {
  const normalized = value.toLowerCase();
  return (
    normalized === 'all' ||
    normalized === 'all teams' ||
    normalized === 'all pipelines' ||
    normalized === 'all segments' ||
    normalized === 'all outcomes'
  );
}

const VALID_OUTCOMES = new Set([
  'still_flagged',
  'no_activity',
  'engaged',
  'progressed',
  'won',
  'reopened',
  'dismissed',
]);

// ─── Main Query ─────────────────────────────────────────────────────

/**
 * Fetches, transforms, filters, and sorts all findings matching the given params.
 * Returns the full list (not paginated) — callers can slice for pagination.
 */
export async function queryFindings(params: FindingsQueryParams): Promise<FindingsQueryResult> {
  const {
    authToken,
    workspaceId,
    agentType,
    month,
    cohortId,
    signals,
    teamFilters = [],
    pipelineFilters = [],
    outcomeFilters = [],
  } = params;

  const supabase = createRlsClient(authToken);

  // Build query
  let query = supabase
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
      confidence_score,
      ai_summary,
      status,
      created_at,
      flagged_month_start,
      resurrection_cohort_id,
      outcome,
      owner_notified_at
    `
    )
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(1000); // safety cap

  // Exclude not-flagged findings by default — user must opt in via signal filter
  const signalList = signals || [];
  if (!signalList.includes('not_flagged')) {
    query = query.neq('current_signal', 'not_flagged');
  }

  // Filter by agent type via agent_configuration
  const configPipelineMap = new Map<string, string | null>();
  if (agentType) {
    const { data: configs } = await supabase
      .from('agent_configurations')
      .select('id, pipeline_id')
      .eq('workspace_id', workspaceId)
      .eq('agent_type', agentType);

    if (configs && configs.length > 0) {
      configs.forEach((c: any) => configPipelineMap.set(c.id, c.pipeline_id || null));
      let configIds = configs.map((c: any) => c.id);
      if (agentType === 'active_deal_guardian' && pipelineFilters.length > 0) {
        configIds = configs
          .filter((c: any) => c.pipeline_id && pipelineFilters.includes(c.pipeline_id))
          .map((c: any) => c.id);
      }
      if (configIds.length === 0) {
        return { findings: [], teams: [], pipelines: [] };
      }
      query = query.in('agent_configuration_id', configIds);
    }
  }

  // Filter by month (active monitoring drill-down)
  if (month) {
    const monthStart = new Date(month);
    if (!Number.isNaN(monthStart.getTime())) {
      const nextMonthStart = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1);
      const monthStartStr = monthStart.toISOString().slice(0, 10);
      const nextMonthStr = nextMonthStart.toISOString().slice(0, 10);
      query = query
        .gte('flagged_month_start', monthStartStr)
        .lt('flagged_month_start', nextMonthStr);
    }
  }

  // Filter by cohort (resurrection drill-down)
  if (cohortId) {
    query = query.eq('resurrection_cohort_id', cohortId);
  }

  // Filter by signal
  if (signalList.length > 0) {
    query = query.in('current_signal', signalList);
  }

  // Execute query
  const { data: findings, error } = (await query) as { data: any[] | null; error: any };

  if (error) {
    console.error('[Findings Query] Query failed:', error);
    throw new Error('Failed to fetch findings');
  }

  // ─── Fetch entity details ──────────────────────────────────────

  const dealIds = (findings || []).filter((f: any) => f.deal_id).map((f: any) => f.deal_id);
  const leadIds = (findings || []).filter((f: any) => f.lead_id).map((f: any) => f.lead_id);

  const [dealsResult, leadsResult] = await Promise.all([
    dealIds.length > 0
      ? supabase.rpc('get_deals_by_ids', {
          p_workspace_id: workspaceId,
          p_ids: dealIds,
        })
      : { data: [] as any[], error: null },
    leadIds.length > 0
      ? supabase.rpc('get_leads_by_ids', {
          p_workspace_id: workspaceId,
          p_ids: leadIds,
        })
      : { data: [] as any[], error: null },
  ]);

  if (dealsResult.error) {
    console.error('[Findings Query] Failed to fetch deals:', dealsResult.error);
  }
  if (leadsResult.error) {
    console.error('[Findings Query] Failed to fetch leads:', leadsResult.error);
  }

  const dealMap = new Map((dealsResult.data || []).map((d: any) => [d.id, d]));
  const leadMap = new Map((leadsResult.data || []).map((l: any) => [l.id, l]));

  // ─── Fetch owner info ─────────────────────────────────────────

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
      console.error('[Findings Query] Failed to fetch owners:', ownersError);
    }

    (owners || []).forEach((o) => {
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

  // ─── Fetch teams ──────────────────────────────────────────────

  const { data: allTeams } = await supabase
    .from('teams')
    .select('crm_id, name')
    .eq('workspace_id', workspaceId)
    .order('name');

  const teamMap = new Map<string, string>();
  (allTeams || []).forEach((t: any) => {
    if (t.crm_id) teamMap.set(t.crm_id, t.name || 'Unknown');
  });

  // ─── Transform findings ───────────────────────────────────────

  const transformedFindings: TransformedFinding[] = (findings || []).map((f: any) => {
    const deal = f.deal_id ? dealMap.get(f.deal_id) : null;
    const lead = f.lead_id ? leadMap.get(f.lead_id) : null;

    const entityName = deal
      ? deal.deal_name
      : lead
        ? `${lead.first_name || ''} ${lead.last_name || ''}`.trim() || lead.email
        : 'Unknown';

    const companyName = lead?.company_name || '';
    const value = deal?.amount || 0;
    const ownerId = deal?.owner_id || lead?.owner_id;
    const owner = ownerId ? ownerMap.get(ownerId) : null;
    const teamId = owner?.teamId || null;
    const teamName = teamId ? teamMap.get(teamId) || 'Unknown' : 'Unassigned';
    const pipelineId = configPipelineMap.get(f.agent_configuration_id) || null;
    const crmRecordUrl = deal?.crm_record_url || lead?.crm_record_url || null;

    return {
      id: f.id,
      entityType: f.entity_type,
      entityName,
      companyName,
      value,
      signal: f.current_signal,
      signalCategory: f.current_signal_category,
      confidenceScore: f.confidence_score,
      explanation: f.ai_summary,
      status: f.status,
      createdAt: f.created_at,
      ownerName: owner?.name || 'Unknown',
      ownerInitials: owner?.initials || 'UN',
      teamId,
      teamName,
      pipelineId,
      dealId: f.deal_id,
      leadId: f.lead_id,
      crmRecordUrl,
      outcome: f.outcome || 'still_flagged',
      ownerNotifiedAt: f.owner_notified_at || null,
    };
  });

  // ─── Post-transform filtering ─────────────────────────────────

  let filteredFindings = transformedFindings;
  if (teamFilters.length > 0) {
    const includesUnassigned = teamFilters.includes('unassigned');
    filteredFindings = filteredFindings.filter(
      (f) => (f.teamId && teamFilters.includes(f.teamId)) || (!f.teamId && includesUnassigned)
    );
  }

  // Pipeline filtering safety net
  if (agentType === 'active_deal_guardian' && pipelineFilters.length > 0) {
    filteredFindings = filteredFindings.filter(
      (f) => f.pipelineId && pipelineFilters.includes(f.pipelineId)
    );
  }

  // Outcome filtering
  const validOutcomes = outcomeFilters.filter((o) => VALID_OUTCOMES.has(o));
  if (validOutcomes.length > 0) {
    filteredFindings = filteredFindings.filter((f) => validOutcomes.includes(f.outcome));
  }

  // ─── Sort by outcome priority, then value desc ────────────────

  filteredFindings.sort((a, b) => {
    const priorityA = OUTCOME_SORT_PRIORITY[a.outcome] ?? 99;
    const priorityB = OUTCOME_SORT_PRIORITY[b.outcome] ?? 99;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return (b.value || 0) - (a.value || 0);
  });

  // ─── Build teams + pipelines for filter dropdowns ─────────────

  const teams = (allTeams || []).map((t: any) => ({ id: t.crm_id, name: t.name }));
  const hasUnassigned = transformedFindings.some((f) => !f.teamId);
  const teamsWithUnassigned = hasUnassigned
    ? [...teams, { id: 'unassigned', name: 'Unassigned' }]
    : teams;

  let pipelines: Array<{ id: string; name: string }> = [];
  if (agentType === 'active_deal_guardian') {
    // Resolve the actual CRM property key from workspace field mappings
    const dealMappings = await getWorkspaceFieldMappings(workspaceId, 'deal');
    const pipelineProperty = resolveField(dealMappings, 'deal_pipeline') || 'pipeline';

    const { data: pipelineAttr } = await supabase
      .from('crm_attributes')
      .select('options')
      .eq('workspace_id', workspaceId)
      .eq('attribute_schema_key', pipelineProperty)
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
      ...new Set(Array.from(configPipelineMap.values()).filter(Boolean)),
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

  return {
    findings: filteredFindings,
    teams: teamsWithUnassigned,
    pipelines,
  };
}
