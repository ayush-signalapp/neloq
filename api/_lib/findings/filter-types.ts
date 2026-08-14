// ============================================================================
// Findings Filter Types
//
// Shared data contract for attribute-based filtering of findings.
// Used by: POST /api/findings/query endpoint, future MCP tools, internal agents.
// ============================================================================

// ─── Primitives ──────────────────────────────────────────────────────

export const FILTER_OPERATORS = [
  'eq',
  'neq',
  'in',
  'not_in',
  'gt',
  'gte',
  'lt',
  'lte',
  'between',
  'contains',
  'not_contains',
  'is_empty',
  'is_not_empty',
] as const;

export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export const FILTER_FIELD_TYPES = ['enum', 'text', 'number', 'date', 'boolean'] as const;
export type FilterFieldType = (typeof FILTER_FIELD_TYPES)[number];

// ─── Filter Tree ─────────────────────────────────────────────────────

export interface FilterCondition {
  field: string; // e.g. 'deal.stage', 'lead.status', 'finding.confidence_tier'
  operator: FilterOperator;
  value: unknown; // string | number | string[] | [min, max]
}

/**
 * FilterGroup — Phase 1 supports AND-only conjunction.
 * OR support is deferred to Phase 4 (requires Supabase .or() builder
 * and cross-entity OR semantics).
 */
export interface FilterGroup {
  conjunction: 'and'; // Phase 1: AND only. Phase 4 adds 'or'.
  conditions: (FilterCondition | FilterGroup)[];
}

/** Type guard: distinguish FilterCondition from FilterGroup */
export function isFilterCondition(item: FilterCondition | FilterGroup): item is FilterCondition {
  return 'field' in item && 'operator' in item;
}

// ─── Quick Filters ───────────────────────────────────────────────────

export interface QuickFilters {
  signals?: string[];
  teams?: string[];
  pipelines?: string[];
  outcomes?: string[];
}

// ─── Finding Outcome (canonical source: useFindingsList.ts) ──────────

export type FindingOutcome =
  | 'won'
  | 'progressed'
  | 'engaged'
  | 'dismissed'
  | 'no_activity'
  | 'still_flagged'
  | 'reopened';

// ─── API Payload ─────────────────────────────────────────────────────

export interface FindingsFilterPayload {
  agentType: string;
  month?: string | null;
  cohortId?: string | null;
  quickFilters?: QuickFilters;
  advancedFilters?: FilterGroup;
  sort?: {
    field: string;
    direction: 'asc' | 'desc';
  };
  page: number;
  pageSize: number;
}

// ─── API Response ────────────────────────────────────────────────────

export interface FilteredFindingsResponse {
  findings: TransformedFinding[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  teams: Array<{ id: string; name: string }>;
  pipelines: Array<{ id: string; name: string }>;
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
  outcome: FindingOutcome;
  ownerNotifiedAt: string | null;
  customProperties?: Record<string, unknown> | null;
}

// ─── Field Whitelist ─────────────────────────────────────────────────
//
// Every filterable field maps to:
//   entity  — which table to query (determines the JOIN)
//   column  — the actual DB column name
//   type    — controls which operators are valid
//
// Security: only fields in this map are allowed in advancedFilters.
// If a field is not here, the request is rejected with 400.

export interface FieldMapping {
  entity: 'finding' | 'deal' | 'lead' | 'owner';
  column: string;
  type: FilterFieldType;
}

export const ALLOWED_FILTER_FIELDS: Record<string, FieldMapping> = {
  // ── Finding-level fields ──────────────────
  'finding.confidence_tier': { entity: 'finding', column: 'confidence_tier', type: 'enum' },
  'finding.current_signal': { entity: 'finding', column: 'current_signal', type: 'enum' },
  'finding.current_signal_category': {
    entity: 'finding',
    column: 'current_signal_category',
    type: 'enum',
  },
  'finding.first_flagged_at': { entity: 'finding', column: 'first_flagged_at', type: 'date' },
  'finding.status': { entity: 'finding', column: 'status', type: 'enum' },
  'finding.outcome': { entity: 'finding', column: 'outcome', type: 'enum' },

  // ── Deal fields ───────────────────────────
  'deal.deal_name': { entity: 'deal', column: 'deal_name', type: 'text' },
  'deal.stage': { entity: 'deal', column: 'stage', type: 'enum' },
  'deal.amount': { entity: 'deal', column: 'amount', type: 'number' },
  'deal.close_date': { entity: 'deal', column: 'close_date', type: 'date' },
  'deal.pipeline': { entity: 'deal', column: 'pipeline', type: 'enum' },

  // ── Lead/Contact fields ───────────────────
  // Note: lead.full_name intentionally excluded (review fix #6) — use
  // first_name / last_name separately. full_name special-casing caused
  // inconsistent operator behavior across contains vs not_contains.
  'lead.first_name': { entity: 'lead', column: 'first_name', type: 'text' },
  'lead.last_name': { entity: 'lead', column: 'last_name', type: 'text' },
  'lead.email': { entity: 'lead', column: 'email', type: 'text' },
  'lead.phone': { entity: 'lead', column: 'phone', type: 'text' },
  'lead.company_name': { entity: 'lead', column: 'company_name', type: 'text' },
  'lead.status': { entity: 'lead', column: 'status', type: 'enum' },
  'lead.lifecyclestage': { entity: 'lead', column: 'lifecyclestage', type: 'enum' },
  'lead.source': { entity: 'lead', column: 'source', type: 'enum' },
  'lead.employee_count': { entity: 'lead', column: 'employee_count', type: 'enum' },

  // ── Owner fields ──────────────────────────
  'owner.full_name': { entity: 'owner', column: 'full_name', type: 'enum' },
};

// Operators valid per field type
export const OPERATORS_BY_TYPE: Record<FilterFieldType, readonly FilterOperator[]> = {
  enum: ['eq', 'neq', 'in', 'not_in', 'is_empty', 'is_not_empty'],
  text: ['eq', 'neq', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
  number: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'is_empty', 'is_not_empty'],
  date: ['eq', 'gt', 'lt', 'gte', 'lte', 'between', 'is_empty', 'is_not_empty'],
  boolean: ['eq', 'neq'],
};

// ─── Valid values ────────────────────────────────────────────────────

export const VALID_AGENT_TYPES = [
  'active_deal_guardian',
  'active_lead_monitor',
  'deal_resurrection',
  'lead_resurrection',
] as const;

export const VALID_SIGNALS = [
  'at_risk',
  'stalled',
  'resurface',
  'opportunity',
  'not_flagged',
] as const;

export const VALID_OUTCOMES = [
  'still_flagged',
  'no_activity',
  'engaged',
  'progressed',
  'won',
  'reopened',
  'dismissed',
] as const;

export const VALID_SORT_FIELDS = [
  'created_at',
  'value_at_stake',
  'confidence_score',
  'outcome_priority',
] as const;

export type ValidSortField = (typeof VALID_SORT_FIELDS)[number];

export const OUTCOME_SORT_PRIORITY: Record<string, number> = {
  still_flagged: 0,
  no_activity: 1,
  engaged: 2,
  progressed: 3,
  won: 4,
  reopened: 4,
  dismissed: 5,
};

// ─── Custom Attribute Filter Helpers ─────────────────────────────────
//
// Custom attributes use the namespace 'custom.deal.<key>' / 'custom.lead.<key>'
// to distinguish them from native column fields. Validation is dynamic
// (loaded from crm_attributes per workspace) rather than static.

/** Parse a 'custom.deal.my_field' or 'custom.lead.my_field' key */
export function parseCustomFieldKey(
  field: string
): { entityType: 'deal' | 'lead'; propertyKey: string } | null {
  const match = field.match(/^custom\.(deal|lead)\.(.+)$/);
  if (!match) return null;
  return { entityType: match[1] as 'deal' | 'lead', propertyKey: match[2] };
}

/** Map crm_attributes.data_type → FilterFieldType */
export const CRM_TO_FILTER_TYPE: Record<string, FilterFieldType> = {
  string: 'text',
  number: 'number',
  date: 'date',
  datetime: 'date',
  enumeration: 'enum',
  boolean: 'boolean',
};

/** Metadata for a workspace's custom filterable field */
export type CustomFieldMeta = {
  dataType: string; // crm_attributes.data_type
  filterType: FilterFieldType;
};

export type CustomFieldsMap = Map<string, CustomFieldMeta>;

// ─── Entity ID resolution limits ─────────────────────────────────────
//
// When advanced filters resolve matching deal/lead IDs via subquery,
// cap the number of IDs to prevent .in() URL overflow (same issue the
// entity lookup RPCs were created to solve).
// Phase 5's SQL RPC will solve this structurally via server-side JOINs.

export const MAX_ENTITY_IDS_PER_FILTER = 5000;
