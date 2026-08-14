/* eslint-disable @typescript-eslint/no-explicit-any */
import { createRlsClient } from '../supabase/client.js';
import { toCanonicalCrmOptions } from '../shared/crm-options.js';
import { getWorkspaceFieldMappings, resolveField } from '../shared/workspace-field-mappings.js';
import {
  type FindingsFilterPayload,
  type FilteredFindingsResponse,
  type TransformedFinding,
  type FindingOutcome,
  type FilterGroup,
  type FilterCondition,
  type CustomFieldsMap,
  ALLOWED_FILTER_FIELDS,
  OUTCOME_SORT_PRIORITY,
  VALID_OUTCOMES,
  MAX_ENTITY_IDS_PER_FILTER,
  isFilterCondition,
  parseCustomFieldKey,
} from './filter-types.js';

// ─── Types ──────────────────────────────────────────────────────────

interface QueryContext {
  supabase: ReturnType<typeof createRlsClient>;
  workspaceId: string;
  agentConfigIds: string[];
  configPipelineMap: Map<string, string | null>;
  teamData: TeamData;
}

interface TeamData {
  allTeams: Array<{ crm_id: string; name: string }>;
  teamMap: Map<string, string>; // crm_id → name
  teamsForResponse: Array<{ id: string; name: string }>;
}

interface EntityIdConstraints {
  dealIds: string[] | null; // null = no constraint, [] = no matches
  leadIds: string[] | null;
}

// ─── Security: LIKE pattern escaping ─────────────────────────────────
//
// Escapes Postgres LIKE metacharacters (%, _, \) in user-supplied values
// before interpolating into ILIKE patterns. Without this, a user sending
// value: "%" would match every row. (Review fix #1)

function escapeLikePattern(val: string): string {
  return val.replace(/[%_\\]/g, '\\$&');
}

// ─── Main Entry Point ───────────────────────────────────────────────

export async function queryFindingsFiltered(
  params: FindingsFilterPayload & {
    authToken: string;
    workspaceId: string;
    customFieldsMap?: CustomFieldsMap;
  }
): Promise<FilteredFindingsResponse> {
  const {
    authToken,
    workspaceId,
    agentType,
    month,
    cohortId,
    quickFilters = {},
    advancedFilters,
    sort,
    page,
    pageSize,
    customFieldsMap,
  } = params;

  const supabase = createRlsClient(authToken);

  // ── Step 1: Resolve agent config IDs ──────────────────────────
  const { configIds, configPipelineMap } = await resolveAgentConfigIds(
    supabase,
    workspaceId,
    agentType,
    quickFilters.pipelines
  );

  // ── Step 2: Fetch filter metadata (teams + pipelines) once ────
  //
  // Fetched early so all code paths (including early returns) can
  // include it in the response. Reused by enrichAndTransform to
  // avoid a duplicate teams query. (Review fix #10, #11)
  const teamData = await fetchTeamData(supabase, workspaceId);
  const pipelines = await fetchPipelineData(supabase, workspaceId, agentType, configPipelineMap);

  const filterMeta = { teams: teamData.teamsForResponse, pipelines };

  if (configIds.length === 0) {
    return { findings: [], totalCount: 0, page, pageSize, totalPages: 0, ...filterMeta };
  }

  const ctx: QueryContext = {
    supabase,
    workspaceId,
    agentConfigIds: configIds,
    configPipelineMap,
    teamData,
  };

  // ── Step 3: Resolve entity IDs matching advanced filters ──────
  const entityIdConstraints = await resolveEntityIdsByFilters(
    ctx,
    advancedFilters,
    customFieldsMap
  );

  // If a deal/lead filter was applied but matched zero entities, return empty
  if (entityIdConstraints.dealIds !== null && entityIdConstraints.dealIds.length === 0) {
    return { findings: [], totalCount: 0, page, pageSize, totalPages: 0, ...filterMeta };
  }
  if (entityIdConstraints.leadIds !== null && entityIdConstraints.leadIds.length === 0) {
    return { findings: [], totalCount: 0, page, pageSize, totalPages: 0, ...filterMeta };
  }

  // ── Step 4: Build the base findings filter applicator ─────────
  const applyFilters = buildFilterApplicator({
    workspaceId,
    configIds,
    quickFilters,
    month,
    cohortId,
    entityIdConstraints,
    advancedFilters,
  });

  // ── Step 5: Choose pagination strategy ────────────────────────
  //
  // outcome_priority sort requires a computed value that doesn't exist
  // in SQL. We fall back to fetch-all-then-paginate for this case only.
  // Phase 5's SQL RPC will add a CASE WHEN expression in ORDER BY.

  const sortField = sort?.field || 'created_at';

  if (sortField === 'outcome_priority') {
    return outcomePriorityFallback(ctx, applyFilters, quickFilters, page, pageSize, filterMeta);
  }

  // ── SQL pagination path (all other sort fields) ───────────────

  // Count total
  let countQuery = supabase.from('findings').select('id', { count: 'exact', head: true });
  countQuery = applyFilters(countQuery);
  const { count: totalCount, error: countError } = await countQuery;

  if (countError) {
    console.error('[findings/query-filtered] Count query failed:', countError);
    throw new Error('Failed to count findings');
  }

  const total = totalCount || 0;
  const totalPages = Math.ceil(total / pageSize);

  if (total === 0) {
    return { findings: [], totalCount: 0, page, pageSize, totalPages: 0, ...filterMeta };
  }

  // Fetch current page
  const offset = (page - 1) * pageSize;
  const sortDir = sort?.direction || 'desc';

  let dataQuery = supabase.from('findings').select(FINDINGS_SELECT_COLUMNS);
  dataQuery = applyFilters(dataQuery);
  dataQuery = dataQuery.order(sortField, { ascending: sortDir === 'asc' });
  dataQuery = dataQuery.range(offset, offset + pageSize - 1);

  const { data: findings, error: dataError } = await dataQuery;

  if (dataError) {
    console.error('[findings/query-filtered] Data query failed:', dataError);
    throw new Error('Failed to fetch findings');
  }

  // ── Step 6: Enrich + transform + team filter ──────────────────
  let enriched = await enrichAndTransform(ctx, findings || []);
  enriched = applyTeamQuickFilter(enriched, quickFilters.teams);

  return {
    findings: enriched,
    totalCount: total,
    page,
    pageSize,
    totalPages,
    ...filterMeta,
  };
}

// ─── Constants ───────────────────────────────────────────────────────

const FINDINGS_SELECT_COLUMNS = `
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
`;

// ─── Step 1: Resolve Agent Config IDs ────────────────────────────────

async function resolveAgentConfigIds(
  supabase: ReturnType<typeof createRlsClient>,
  workspaceId: string,
  agentType: string,
  pipelineFilters?: string[]
): Promise<{
  configIds: string[];
  configPipelineMap: Map<string, string | null>;
}> {
  const configPipelineMap = new Map<string, string | null>();

  const { data: configs } = await supabase
    .from('agent_configurations')
    .select('id, pipeline_id')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', agentType);

  if (!configs || configs.length === 0) {
    return { configIds: [], configPipelineMap };
  }

  configs.forEach((c: any) => configPipelineMap.set(c.id, c.pipeline_id || null));

  let configIds = configs.map((c: any) => c.id);

  // For deal guardian, filter configs by pipeline if pipeline quick filter is active
  if (agentType === 'active_deal_guardian' && pipelineFilters && pipelineFilters.length > 0) {
    configIds = configs
      .filter((c: any) => c.pipeline_id && pipelineFilters.includes(c.pipeline_id))
      .map((c: any) => c.id);
  }

  return { configIds, configPipelineMap };
}

// ─── Step 2: Fetch Shared Metadata ───────────────────────────────────
//
// Teams and pipelines are fetched once and reused across enrichment
// and response building. Avoids duplicate queries (review fix #10).

async function fetchTeamData(
  supabase: ReturnType<typeof createRlsClient>,
  workspaceId: string
): Promise<TeamData> {
  const { data: allTeams } = await supabase
    .from('teams')
    .select('crm_id, name')
    .eq('workspace_id', workspaceId)
    .order('name');

  const teamsList = (allTeams || []).filter((t: any) => t.crm_id);
  const teamMap = new Map<string, string>();
  teamsList.forEach((t: any) => teamMap.set(t.crm_id, t.name || 'Unknown'));

  const teamsForResponse = [
    ...teamsList.map((t: any) => ({ id: t.crm_id, name: t.name })),
    { id: 'unassigned', name: 'Unassigned' },
  ];

  return { allTeams: teamsList, teamMap, teamsForResponse };
}

async function fetchPipelineData(
  supabase: ReturnType<typeof createRlsClient>,
  workspaceId: string,
  agentType: string,
  configPipelineMap: Map<string, string | null>
): Promise<Array<{ id: string; name: string }>> {
  if (agentType !== 'active_deal_guardian' && agentType !== 'deal_resurrection') {
    return [];
  }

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
  let pipelines = rawOptions
    .map((opt) => ({
      id: String(opt.value ?? ''),
      name: opt.label || String(opt.value ?? ''),
    }))
    .filter((p) => p.id);

  // Filter to only configured pipelines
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

  return pipelines;
}

// ─── Step 3: Resolve Entity IDs by Advanced Filters ──────────────────

async function resolveEntityIdsByFilters(
  ctx: QueryContext,
  advancedFilters: FilterGroup | undefined,
  customFieldsMap?: CustomFieldsMap
): Promise<EntityIdConstraints> {
  if (!advancedFilters) {
    return { dealIds: null, leadIds: null };
  }

  // Collect all conditions by entity
  const dealConditions: FilterCondition[] = [];
  const leadConditions: FilterCondition[] = [];
  const ownerConditions: FilterCondition[] = [];
  const dealCustomConditions: FilterCondition[] = [];
  const leadCustomConditions: FilterCondition[] = [];

  collectConditionsByEntity(
    advancedFilters,
    dealConditions,
    leadConditions,
    ownerConditions,
    dealCustomConditions,
    leadCustomConditions
  );

  const hasEntityFilters =
    dealConditions.length > 0 ||
    leadConditions.length > 0 ||
    ownerConditions.length > 0 ||
    dealCustomConditions.length > 0 ||
    leadCustomConditions.length > 0;

  // If no entity-level filters, nothing to resolve
  if (!hasEntityFilters) {
    return { dealIds: null, leadIds: null };
  }

  // If owner filters exist, resolve owner CRM IDs first, then use them
  // to constrain deals/leads by owner_id (supports __unassigned__ sentinel
  // for null-owner filtering)
  let ownerResult: OwnerResolutionResult | null = null;
  if (ownerConditions.length > 0) {
    ownerResult = await resolveOwnerCrmIds(ctx, ownerConditions);
    // Early return: no matching owners AND no null-handling needed → no findings match
    if (ownerResult.ids.length === 0 && ownerResult.nullHandling === 'none') {
      return { dealIds: [], leadIds: [] };
    }
  }

  // Resolve deal IDs (native columns)
  let dealIds: string[] | null = null;
  if (dealConditions.length > 0 || ownerResult !== null) {
    dealIds = await resolveMatchingEntityIds(ctx, 'deals', dealConditions, ownerResult);
  }

  // Resolve deal IDs from custom properties (JSONB)
  if (dealCustomConditions.length > 0 && customFieldsMap) {
    const customDealIds = await resolveCustomPropertyEntityIds(
      ctx,
      'deal',
      dealCustomConditions,
      customFieldsMap
    );
    dealIds = intersectIds(dealIds, customDealIds);
  }

  // Resolve lead IDs (native columns)
  let leadIds: string[] | null = null;
  if (leadConditions.length > 0 || ownerResult !== null) {
    leadIds = await resolveMatchingEntityIds(ctx, 'leads', leadConditions, ownerResult);
  }

  // Resolve lead IDs from custom properties (JSONB)
  if (leadCustomConditions.length > 0 && customFieldsMap) {
    const customLeadIds = await resolveCustomPropertyEntityIds(
      ctx,
      'lead',
      leadCustomConditions,
      customFieldsMap
    );
    leadIds = intersectIds(leadIds, customLeadIds);
  }

  return { dealIds, leadIds };
}

/** Walks the filter tree and separates conditions by entity prefix */
function collectConditionsByEntity(
  group: FilterGroup,
  dealConditions: FilterCondition[],
  leadConditions: FilterCondition[],
  ownerConditions: FilterCondition[],
  dealCustomConditions: FilterCondition[],
  leadCustomConditions: FilterCondition[]
): void {
  for (const item of group.conditions) {
    if (isFilterCondition(item)) {
      // Check custom field namespace first (custom.deal.* / custom.lead.*)
      const customParsed = parseCustomFieldKey(item.field);
      if (customParsed) {
        if (customParsed.entityType === 'deal') dealCustomConditions.push(item);
        else leadCustomConditions.push(item);
        continue;
      }

      const mapping = ALLOWED_FILTER_FIELDS[item.field];
      if (!mapping) continue; // unknown field — already validated by Zod + whitelist

      switch (mapping.entity) {
        case 'deal':
          dealConditions.push(item);
          break;
        case 'lead':
          leadConditions.push(item);
          break;
        case 'owner':
          ownerConditions.push(item);
          break;
        // 'finding' conditions are handled separately in applyFindingLevelFilters
      }
    } else {
      // Nested group — recurse
      collectConditionsByEntity(
        item,
        dealConditions,
        leadConditions,
        ownerConditions,
        dealCustomConditions,
        leadCustomConditions
      );
    }
  }
}

/** Sentinel value for "no owner assigned" in filter conditions */
const UNASSIGNED_OWNER_SENTINEL = '__unassigned__';

/** Result from resolving owner filters */
interface OwnerResolutionResult {
  /** CRM IDs of matched owners (for .in() constraint) */
  ids: string[];
  /** How to handle null owner_id values */
  nullHandling: 'include' | 'exclude' | 'none';
}

/**
 * Resolve owner CRM IDs matching owner.* filters.
 *
 * Detects the __unassigned__ sentinel in condition values and determines
 * null-handling semantics based on the operator:
 *   in     + __unassigned__ → include null owner_id
 *   not_in + __unassigned__ → exclude null owner_id
 */
async function resolveOwnerCrmIds(
  ctx: QueryContext,
  conditions: FilterCondition[]
): Promise<OwnerResolutionResult> {
  let nullHandling: 'include' | 'exclude' | 'none' = 'none';
  const cleanedConditions: FilterCondition[] = [];

  for (const cond of conditions) {
    if (cond.operator === 'in' || cond.operator === 'not_in') {
      const values = Array.isArray(cond.value) ? (cond.value as string[]) : [];
      const hasSentinel = values.includes(UNASSIGNED_OWNER_SENTINEL);

      if (hasSentinel) {
        nullHandling = cond.operator === 'in' ? 'include' : 'exclude';
        const realValues = values.filter((v) => v !== UNASSIGNED_OWNER_SENTINEL);
        if (realValues.length > 0) {
          // Keep the condition with sentinel removed
          cleanedConditions.push({ ...cond, value: realValues });
        }
        // If no real values remain, skip the condition entirely —
        // the null handling alone is sufficient
      } else {
        cleanedConditions.push(cond);
      }
    } else {
      cleanedConditions.push(cond);
    }
  }

  // If only the sentinel was selected (no real name conditions),
  // skip the users table query — we only need the null handling
  if (cleanedConditions.length === 0) {
    return { ids: [], nullHandling };
  }

  let query = ctx.supabase
    .from('users')
    .select('crm_id')
    .eq('workspace_id', ctx.workspaceId)
    .not('crm_id', 'is', null);

  for (const cond of cleanedConditions) {
    const mapping = ALLOWED_FILTER_FIELDS[cond.field];
    if (!mapping) continue;
    query = applyOperatorToQuery(query, mapping.column, cond.operator, cond.value);
  }

  const { data, error } = await query;
  if (error) {
    console.error('[findings/query-filtered] Owner query failed:', error);
    return { ids: [], nullHandling };
  }

  const ids = (data || []).map((u: any) => u.crm_id).filter(Boolean) as string[];
  return { ids, nullHandling };
}

/** Resolve matching entity IDs (deals or leads) from advanced filters */
async function resolveMatchingEntityIds(
  ctx: QueryContext,
  tableName: 'deals' | 'leads',
  conditions: FilterCondition[],
  ownerResult: OwnerResolutionResult | null
): Promise<string[]> {
  // Explicit limit to override Supabase's default 1000-row cap.
  // Without this, workspaces with >1000 matching entities silently truncate.
  let query = ctx.supabase
    .from(tableName)
    .select('id')
    .eq('workspace_id', ctx.workspaceId)
    .limit(MAX_ENTITY_IDS_PER_FILTER + 1);

  // Apply entity-specific conditions
  for (const cond of conditions) {
    const mapping = ALLOWED_FILTER_FIELDS[cond.field];
    if (!mapping) continue;
    query = applyOperatorToQuery(query, mapping.column, cond.operator, cond.value);
  }

  // Apply owner constraint with null-handling support
  if (ownerResult !== null) {
    const { ids: ownerIds, nullHandling } = ownerResult;

    if (nullHandling === 'include') {
      // "Owner is one of: [names] + Unassigned" → include matched IDs OR null
      if (ownerIds.length > 0) {
        const escaped = ownerIds
          .map((v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
          .join(',');
        query = query.or(`owner_id.in.(${escaped}),owner_id.is.null`);
      } else {
        // Only "Unassigned" selected → only null owners
        query = query.is('owner_id', null);
      }
    } else if (nullHandling === 'exclude') {
      // "Owner is none of: [names] + Unassigned" → exclude matched IDs AND exclude null
      query = query.not('owner_id', 'is', null);
      if (ownerIds.length > 0) {
        const escaped = ownerIds
          .map((v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
          .join(',');
        query = query.not('owner_id', 'in', `(${escaped})`);
      }
    } else {
      // No sentinel — standard behavior: filter by matching owner IDs
      if (ownerIds.length > 0) {
        query = query.in('owner_id', ownerIds);
      }
    }
  }

  const { data, error } = await query;
  if (error) {
    console.error(`[findings/query-filtered] ${tableName} query failed:`, error);
    return [];
  }

  const ids = (data || []).map((row: any) => row.id);

  // Guard against .in() URL overflow (review fix #5).
  // Phase 5's SQL RPC will solve this structurally via server-side JOINs.
  if (ids.length > MAX_ENTITY_IDS_PER_FILTER) {
    throw new FilterTooBroadError(
      `Filter matched ${ids.length} ${tableName} — please add more specific conditions to narrow results (max ${MAX_ENTITY_IDS_PER_FILTER}).`
    );
  }

  return ids;
}

/**
 * Resolve entity IDs matching custom property filters via Postgres RPC.
 * Custom properties are stored in deals.custom_properties / leads.custom_properties JSONB.
 * The RPC handles type casting, NULL semantics, and parameterized queries.
 */
async function resolveCustomPropertyEntityIds(
  ctx: QueryContext,
  entityType: 'deal' | 'lead',
  conditions: FilterCondition[],
  customFieldsMap: CustomFieldsMap
): Promise<string[]> {
  const filters = conditions.map((c) => {
    const parsed = parseCustomFieldKey(c.field)!;
    const meta = customFieldsMap.get(c.field)!;

    // Validate numeric values before sending to RPC (prevents ::numeric cast errors in Postgres)
    if (meta.dataType === 'number' && !['is_empty', 'is_not_empty'].includes(c.operator)) {
      if (c.operator === 'between') {
        const [min, max] = c.value as [unknown, unknown];
        if (isNaN(Number(min)) || isNaN(Number(max))) {
          throw new FilterTooBroadError(`Invalid numeric range for field '${c.field}'`);
        }
      } else if (isNaN(Number(c.value))) {
        throw new FilterTooBroadError(`Invalid numeric value for field '${c.field}'`);
      }
    }

    return {
      key: parsed.propertyKey,
      operator: c.operator,
      value: c.value,
      data_type: meta.dataType,
    };
  });

  const { data, error } = await (ctx.supabase as any).rpc('filter_entities_by_custom_properties', {
    p_workspace_id: ctx.workspaceId,
    p_entity_type: entityType,
    p_filters: filters,
  });

  if (error) {
    console.error('[query-filtered] Custom property RPC error:', error);
    throw new Error(`Custom property filter failed: ${error.message}`);
  }

  const ids = ((data as any[]) || []).map((r: any) => r.entity_id);
  if (ids.length > MAX_ENTITY_IDS_PER_FILTER) {
    throw new FilterTooBroadError(
      `Custom property filter matched ${ids.length} ${entityType}s. Add more filters to narrow results.`
    );
  }
  return ids;
}

/** Intersect two entity ID arrays (null = no constraint) */
function intersectIds(existing: string[] | null, newIds: string[]): string[] | null {
  if (existing === null) return newIds.length > 0 ? newIds : [];
  if (newIds.length === 0) return [];
  const set = new Set(newIds);
  return existing.filter((id) => set.has(id));
}

/** Custom error for filters that match too many entities */
export class FilterTooBroadError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'FilterTooBroadError';
  }
}

// ─── Filter Applicator Builder ───────────────────────────────────────
//
// Returns a function that applies all finding-level filters to any
// Supabase query builder. Called once for count and once for data
// to ensure identical WHERE clauses.

interface FilterApplicatorParams {
  workspaceId: string;
  configIds: string[];
  quickFilters: FindingsFilterPayload['quickFilters'];
  month?: string | null;
  cohortId?: string | null;
  entityIdConstraints: EntityIdConstraints;
  advancedFilters?: FilterGroup;
}

function buildFilterApplicator(params: FilterApplicatorParams) {
  const {
    workspaceId,
    configIds,
    quickFilters = {},
    month,
    cohortId,
    entityIdConstraints,
    advancedFilters,
  } = params;

  return (query: any) => {
    query = query.eq('workspace_id', workspaceId);
    query = query.in('agent_configuration_id', configIds);

    // Quick filters: signals
    const signals = quickFilters.signals || [];
    if (signals.length > 0) {
      query = query.in('current_signal', signals);
    } else {
      query = query.neq('current_signal', 'not_flagged');
    }

    // Quick filters: outcomes (pushed to SQL — review fix #9 context:
    // teams still done in-memory because they require owner chain resolution)
    const outcomes = (quickFilters.outcomes || []).filter((o) => VALID_OUTCOMES.includes(o as any));
    if (outcomes.length > 0) {
      query = query.in('outcome', outcomes);
    }

    // Month filter
    if (month) {
      const monthStart = new Date(month);
      if (!Number.isNaN(monthStart.getTime())) {
        const nextMonth = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1);
        query = query
          .gte('flagged_month_start', monthStart.toISOString().slice(0, 10))
          .lt('flagged_month_start', nextMonth.toISOString().slice(0, 10));
      }
    }

    // Cohort filter
    if (cohortId) {
      query = query.eq('resurrection_cohort_id', cohortId);
    }

    // Entity ID constraints from advanced filters
    if (entityIdConstraints.dealIds !== null) {
      query = query.in('deal_id', entityIdConstraints.dealIds);
    }
    if (entityIdConstraints.leadIds !== null) {
      query = query.in('lead_id', entityIdConstraints.leadIds);
    }

    // Finding-level advanced filters (applied directly to findings columns)
    if (advancedFilters) {
      query = applyFindingLevelFilters(query, advancedFilters);
    }

    return query;
  };
}

// ─── Operator Application ────────────────────────────────────────────
//
// Maps our FilterOperator enum to Supabase PostgREST filter methods.
// This is the single place where operator → query translation happens.

function applyOperatorToQuery(query: any, column: string, operator: string, value: unknown): any {
  switch (operator) {
    case 'eq':
      return query.eq(column, value);
    case 'neq':
      return query.neq(column, value);
    case 'in':
      return query.in(column, value as any[]);
    case 'not_in': {
      // Properly quote each value to handle special characters (review fix #4)
      const escaped = (value as any[])
        .map((v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
        .join(',');
      return query.not(column, 'in', `(${escaped})`);
    }
    case 'gt':
      return query.gt(column, value);
    case 'gte':
      return query.gte(column, value);
    case 'lt':
      return query.lt(column, value);
    case 'lte':
      return query.lte(column, value);
    case 'between': {
      const [min, max] = value as [unknown, unknown];
      return query.gte(column, min).lte(column, max);
    }
    case 'contains':
      // Escape LIKE metacharacters to prevent pattern injection (review fix #1)
      return query.ilike(column, `%${escapeLikePattern(String(value))}%`);
    case 'not_contains':
      return query.not(column, 'ilike', `%${escapeLikePattern(String(value))}%`);
    case 'is_empty':
      return query.is(column, null);
    case 'is_not_empty':
      return query.not(column, 'is', null);
    default:
      return query;
  }
}

// ─── Finding-Level Advanced Filters ──────────────────────────────────
//
// Applies conditions where entity === 'finding' directly to the
// findings query. These don't need JOINs.
//
// Phase 1 note: All conditions are applied as AND regardless of
// group.conjunction because Phase 1 only accepts 'and' (review fix #7).
// Phase 4 will add .or() builder support for 'or' conjunctions.

function applyFindingLevelFilters(query: any, group: FilterGroup): any {
  for (const item of group.conditions) {
    if (isFilterCondition(item)) {
      const mapping = ALLOWED_FILTER_FIELDS[item.field];
      if (!mapping || mapping.entity !== 'finding') continue;
      query = applyOperatorToQuery(query, mapping.column, item.operator, item.value);
    } else {
      // Nested group — recurse for finding-level conditions
      query = applyFindingLevelFilters(query, item);
    }
  }
  return query;
}

// ─── Outcome Priority Sort Fallback ──────────────────────────────────
//
// outcome_priority is a computed sort that doesn't exist as a DB column.
// SQL can't ORDER BY a CASE expression via the Supabase JS client.
// We fall back to fetching all matching findings, sorting in memory,
// then slicing the requested page. This is the same approach the
// existing GET /api/findings/list endpoint uses. (Review fix #2)
//
// Known limitation: performance degrades for workspaces with 2,000+ findings.
// Phase 5's SQL RPC will solve this with a CASE WHEN expression in ORDER BY.

async function outcomePriorityFallback(
  ctx: QueryContext,
  applyFilters: (query: any) => any,
  quickFilters: FindingsFilterPayload['quickFilters'],
  page: number,
  pageSize: number,
  filterMeta: {
    teams: Array<{ id: string; name: string }>;
    pipelines: Array<{ id: string; name: string }>;
  }
): Promise<FilteredFindingsResponse> {
  // Fetch all matching findings (no .range(), no limit)
  let allQuery = ctx.supabase.from('findings').select(FINDINGS_SELECT_COLUMNS);
  allQuery = applyFilters(allQuery);
  allQuery = allQuery.order('created_at', { ascending: false });

  const { data: allFindings, error } = await allQuery;

  if (error) {
    console.error('[findings/query-filtered] Fallback query failed:', error);
    throw new Error('Failed to fetch findings');
  }

  // Enrich all (needed for team filter + outcome sort on `value`)
  let enriched = await enrichAndTransform(ctx, allFindings || []);

  // Apply team quick filter (review fix #9)
  enriched = applyTeamQuickFilter(enriched, quickFilters?.teams);

  // Sort by outcome priority, then value descending
  enriched.sort((a, b) => {
    const pa = OUTCOME_SORT_PRIORITY[a.outcome] ?? 99;
    const pb = OUTCOME_SORT_PRIORITY[b.outcome] ?? 99;
    if (pa !== pb) return pa - pb;
    return (b.value || 0) - (a.value || 0);
  });

  // Paginate
  const totalCount = enriched.length;
  const totalPages = Math.ceil(totalCount / pageSize);
  const startIndex = (page - 1) * pageSize;
  const paginated = enriched.slice(startIndex, startIndex + pageSize);

  return {
    findings: paginated,
    totalCount,
    page,
    pageSize,
    totalPages,
    ...filterMeta,
  };
}

// ─── Team Quick Filter (in-memory) ──────────────────────────────────
//
// Teams are resolved through the owner relationship chain:
// finding → entity → owner_id → user.primary_team_id
// This can't be pushed to SQL without a multi-table JOIN, so it's
// applied in-memory after enrichment (same as existing query.ts).
// (Review fix #9)

function applyTeamQuickFilter(
  findings: TransformedFinding[],
  teamFilters?: string[]
): TransformedFinding[] {
  if (!teamFilters || teamFilters.length === 0) return findings;

  const includesUnassigned = teamFilters.includes('unassigned');
  return findings.filter(
    (f) => (f.teamId && teamFilters.includes(f.teamId)) || (!f.teamId && includesUnassigned)
  );
}

// ─── Enrich & Transform ──────────────────────────────────────────────
//
// Identical to existing query.ts logic but operates on a single page
// (typically 25 rows) instead of up to 1,000. Reuses teamData from
// QueryContext to avoid duplicate DB fetch (review fix #10).

async function enrichAndTransform(
  ctx: QueryContext,
  findings: any[]
): Promise<TransformedFinding[]> {
  if (findings.length === 0) return [];

  const dealIds = findings.filter((f) => f.deal_id).map((f) => f.deal_id);
  const leadIds = findings.filter((f) => f.lead_id).map((f) => f.lead_id);

  // Fetch entity details via RPCs (POST-based, no URL overflow)
  const [dealsResult, leadsResult] = await Promise.all([
    dealIds.length > 0
      ? ctx.supabase.rpc('get_deals_by_ids', {
          p_workspace_id: ctx.workspaceId,
          p_ids: dealIds,
        })
      : { data: [] as any[], error: null },
    leadIds.length > 0
      ? ctx.supabase.rpc('get_leads_by_ids', {
          p_workspace_id: ctx.workspaceId,
          p_ids: leadIds,
        })
      : { data: [] as any[], error: null },
  ]);

  if (dealsResult.error) {
    console.error('[findings/query-filtered] Failed to fetch deals:', dealsResult.error);
  }
  if (leadsResult.error) {
    console.error('[findings/query-filtered] Failed to fetch leads:', leadsResult.error);
  }

  const dealMap = new Map((dealsResult.data || []).map((d: any) => [d.id, d]));
  const leadMap = new Map((leadsResult.data || []).map((l: any) => [l.id, l]));

  // Fetch owner info
  const ownerIds = new Set<string>();
  (dealsResult.data || []).forEach((d: any) => d.owner_id && ownerIds.add(d.owner_id));
  (leadsResult.data || []).forEach((l: any) => l.owner_id && ownerIds.add(l.owner_id));

  const ownerMap = new Map<string, { name: string; initials: string; teamId: string | null }>();
  if (ownerIds.size > 0) {
    const { data: owners, error: ownersError } = await ctx.supabase.rpc('get_users_by_crm_ids', {
      p_workspace_id: ctx.workspaceId,
      p_crm_ids: Array.from(ownerIds),
    });

    if (ownersError) {
      console.error('[findings/query-filtered] Failed to fetch owners:', ownersError);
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

  // Reuse teamMap from shared context (review fix #10)
  const { teamMap } = ctx.teamData;

  // Transform
  return findings.map((f: any) => {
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
    const pipelineId = ctx.configPipelineMap.get(f.agent_configuration_id) || null;
    const crmRecordUrl = deal?.crm_record_url || lead?.crm_record_url || null;

    // Inject native deal/lead fields into customProperties with 'native.'
    // prefix so they can be displayed as addable columns without changing
    // the TransformedFinding type. Only non-null values are injected so
    // the frontend renders "--" for missing data.
    const nativeProps: Record<string, unknown> = {};
    if (deal) {
      if (deal.stage != null) nativeProps['native.deal.stage'] = deal.stage;
      if (deal.pipeline != null) nativeProps['native.deal.pipeline'] = deal.pipeline;
      if (deal.close_date != null) nativeProps['native.deal.close_date'] = deal.close_date;
      if (deal.created_at != null) nativeProps['native.deal.created_at'] = deal.created_at;
      if (deal.stage_changed_at != null)
        nativeProps['native.deal.stage_changed_at'] = deal.stage_changed_at;
      if (deal.last_activity_at != null)
        nativeProps['native.deal.last_activity_at'] = deal.last_activity_at;
      if (deal.next_task_at != null) nativeProps['native.deal.next_task_at'] = deal.next_task_at;
      if (deal.close_date_push_count != null)
        nativeProps['native.deal.close_date_push_count'] = deal.close_date_push_count;
    }
    if (lead) {
      if (lead.email != null) nativeProps['native.lead.email'] = lead.email;
      if (lead.phone != null) nativeProps['native.lead.phone'] = lead.phone;
      if (lead.status != null) nativeProps['native.lead.status'] = lead.status;
      if (lead.lifecyclestage != null)
        nativeProps['native.lead.lifecyclestage'] = lead.lifecyclestage;
      if (lead.source != null) nativeProps['native.lead.source'] = lead.source;
      if (lead.company_name != null) nativeProps['native.lead.company_name'] = lead.company_name;
      if (lead.created_at != null) nativeProps['native.lead.created_at'] = lead.created_at;
      if (lead.assigned_at != null) nativeProps['native.lead.assigned_at'] = lead.assigned_at;
      if (lead.last_activity_at != null)
        nativeProps['native.lead.last_activity_at'] = lead.last_activity_at;
      if (lead.next_task_at != null) nativeProps['native.lead.next_task_at'] = lead.next_task_at;
    }

    const rawCustom = deal?.custom_properties || lead?.custom_properties || {};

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
      outcome: (f.outcome || 'still_flagged') as FindingOutcome,
      ownerNotifiedAt: f.owner_notified_at || null,
      customProperties: { ...nativeProps, ...rawCustom },
    };
  });
}
