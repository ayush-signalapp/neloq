/**
 * Findings Filter Definitions
 *
 * Static registry mapping ALLOWED_FILTER_FIELDS keys (from Phase 1) to
 * UI-friendly definitions. Used by FindingsFilterBuilder for:
 * - Attribute picker (grouped dropdown)
 * - Operator picker (type-aware operator sets)
 * - Value input selection (enum vs text vs number vs date)
 *
 * Phase 2B changes:
 * - Simplified operator lists (enum: 4, number: 5, date: 6)
 * - Hardcoded signal categories per agent (Atlas: 10, Iris: 8)
 * - Removed finding.value_at_stake (redundant with deal.amount)
 * - Changed lead.source, lead.employee_count, owner.full_name to enum type
 * - getFieldDefinition now accepts optional agentType for disambiguation
 */

import type { FilterOperator, FilterFieldType } from '../../../api/_lib/findings/filter-types';
import type { CustomFilterField } from '@/hooks/queries/useCustomFilterFields';

// ─── Types ────────────────────────────────────────────────────────────

export interface FilterFieldDefinition {
  /** Matches keys in ALLOWED_FILTER_FIELDS, e.g. 'deal.stage' */
  key: string;
  /** Human-readable label shown in attribute picker */
  label: string;
  /** Entity group for the picker dropdown */
  group:
    | 'Finding'
    | 'Deal'
    | 'Lead / Contact'
    | 'Owner'
    | 'Deal Custom Fields'
    | 'Lead Custom Fields';
  /** Field type — determines which operators and value input to show */
  type: FilterFieldType;
  /** Which agent types this field applies to */
  agents: AgentType[];
  /** Static enum options. null = dynamic (loaded from crm_attributes). */
  options?: { label: string; value: string }[] | null;
  /** Placeholder text for the value input */
  placeholder?: string;
}

export type AgentType =
  | 'active_deal_guardian'
  | 'active_lead_monitor'
  | 'deal_resurrection'
  | 'lead_resurrection';

// ─── Agent Groups ─────────────────────────────────────────────────────

const DEAL_AGENTS: AgentType[] = ['active_deal_guardian', 'deal_resurrection'];
const LEAD_AGENTS: AgentType[] = ['active_lead_monitor', 'lead_resurrection'];
const ALL_AGENTS: AgentType[] = [...DEAL_AGENTS, ...LEAD_AGENTS];

// ─── Operator Labels ──────────────────────────────────────────────────

export const FILTER_OPERATOR_LABELS: Record<FilterOperator, string> = {
  eq: 'equals',
  neq: 'does not equal',
  in: 'is one of',
  not_in: 'is none of',
  gt: 'greater than',
  gte: 'on or after',
  lt: 'less than',
  lte: 'on or before',
  between: 'is between',
  contains: 'contains',
  not_contains: 'does not contain',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
};

// ─── Operators by Field Type ──────────────────────────────────────────
//
// Simplified operator sets per user feedback:
// - Enum: 4 operators (removed equals/does not equal — redundant with is one of)
// - Number: 5 operators (removed equals/does not equal/is at least/is at most)
// - Date: 6 operators (removed is after/is before — use on or after/on or before)
// - Text/Boolean: unchanged

export const OPERATORS_FOR_TYPE: Record<
  FilterFieldType,
  { value: FilterOperator; label: string }[]
> = {
  enum: [
    { value: 'in', label: 'is one of' },
    { value: 'not_in', label: 'is none of' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  text: [
    { value: 'contains', label: 'contains' },
    { value: 'not_contains', label: 'does not contain' },
    { value: 'eq', label: 'equals' },
    { value: 'neq', label: 'does not equal' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  number: [
    { value: 'gt', label: 'greater than' },
    { value: 'lt', label: 'less than' },
    { value: 'between', label: 'is between' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  date: [
    { value: 'gte', label: 'on or after' },
    { value: 'lte', label: 'on or before' },
    { value: 'eq', label: 'is on' },
    { value: 'between', label: 'is between' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  boolean: [
    { value: 'eq', label: 'is true' },
    { value: 'neq', label: 'is false' },
  ],
};

// ─── Field Definitions ────────────────────────────────────────────────
//
// The `key` must match an entry in ALLOWED_FILTER_FIELDS
// (api/_lib/findings/filter-types.ts) — this is the security contract.
//
// Signal Category has two entries (same key, different agents/options)
// because Atlas and Iris use different fixed category sets.

/** Set of valid field keys — used for URL filter validation (review fix #9) */
export const VALID_FILTER_FIELD_KEYS = new Set([
  'finding.confidence_tier',
  'finding.current_signal_category',
  'finding.first_flagged_at',
  'deal.deal_name',
  'deal.stage',
  'deal.amount',
  'deal.close_date',
  'deal.pipeline',
  'lead.first_name',
  'lead.last_name',
  'lead.email',
  'lead.phone',
  'lead.company_name',
  'lead.status',
  'lead.lifecyclestage',
  'lead.source',
  'lead.employee_count',
  'owner.full_name',
]);

export const FILTER_FIELD_DEFINITIONS: FilterFieldDefinition[] = [
  // ── Finding fields ──────────────────────────
  {
    key: 'finding.confidence_tier',
    label: 'Confidence Tier',
    group: 'Finding',
    type: 'enum',
    agents: ALL_AGENTS,
    options: [
      { label: 'High', value: 'high' },
      { label: 'Medium', value: 'medium' },
      { label: 'Low', value: 'low' },
    ],
  },
  // Signal Category — Deal agents (Atlas categories)
  {
    key: 'finding.current_signal_category',
    label: 'Signal Category',
    group: 'Finding',
    type: 'enum',
    agents: DEAL_AGENTS,
    options: [
      { label: 'Timeline', value: 'Timeline' },
      { label: 'Champion Risk', value: 'Champion Risk' },
      { label: 'Competitor', value: 'Competitor' },
      { label: 'Budget', value: 'Budget' },
      { label: 'Ghosting', value: 'Ghosting' },
      { label: 'Decision Blocked', value: 'Decision Blocked' },
      { label: 'Urgency', value: 'Urgency' },
      { label: 'Expansion', value: 'Expansion' },
      { label: 'Momentum', value: 'Momentum' },
      { label: 'Ready to Close', value: 'Ready to Close' },
    ],
  },
  // Signal Category — Lead agents (Iris categories)
  {
    key: 'finding.current_signal_category',
    label: 'Signal Category',
    group: 'Finding',
    type: 'enum',
    agents: LEAD_AGENTS,
    options: [
      { label: 'Ghosting', value: 'Ghosting' },
      { label: 'Competitor', value: 'Competitor' },
      { label: 'Budget', value: 'Budget' },
      { label: 'Stalled', value: 'Stalled' },
      { label: 'Urgency', value: 'Urgency' },
      { label: 'Momentum', value: 'Momentum' },
      { label: 'Decision Maker', value: 'Decision Maker' },
      { label: 'Ready to Engage', value: 'Ready to Engage' },
    ],
  },
  {
    key: 'finding.first_flagged_at',
    label: 'Date Flagged',
    group: 'Finding',
    type: 'date',
    agents: ALL_AGENTS,
  },

  // ── Deal fields ─────────────────────────────
  {
    key: 'deal.deal_name',
    label: 'Deal Name',
    group: 'Deal',
    type: 'text',
    agents: DEAL_AGENTS,
    placeholder: 'Search deal name...',
  },
  {
    key: 'deal.stage',
    label: 'Deal Stage',
    group: 'Deal',
    type: 'enum',
    agents: DEAL_AGENTS,
    options: null, // Dynamic — loaded from crm_attributes via useCrmFilterOptions
  },
  {
    key: 'deal.amount',
    label: 'Deal Amount',
    group: 'Deal',
    type: 'number',
    agents: DEAL_AGENTS,
    placeholder: 'Amount',
  },
  {
    key: 'deal.close_date',
    label: 'Close Date',
    group: 'Deal',
    type: 'date',
    agents: DEAL_AGENTS,
  },
  {
    key: 'deal.pipeline',
    label: 'Pipeline',
    group: 'Deal',
    type: 'enum',
    agents: DEAL_AGENTS,
    options: null, // Dynamic — loaded from crm_attributes via useCrmFilterOptions
  },

  // ── Lead / Contact fields ───────────────────
  {
    key: 'lead.first_name',
    label: 'First Name',
    group: 'Lead / Contact',
    type: 'text',
    agents: LEAD_AGENTS,
    placeholder: 'Search first name...',
  },
  {
    key: 'lead.last_name',
    label: 'Last Name',
    group: 'Lead / Contact',
    type: 'text',
    agents: LEAD_AGENTS,
    placeholder: 'Search last name...',
  },
  {
    key: 'lead.email',
    label: 'Email',
    group: 'Lead / Contact',
    type: 'text',
    agents: LEAD_AGENTS,
    placeholder: 'Search email...',
  },
  {
    key: 'lead.phone',
    label: 'Phone',
    group: 'Lead / Contact',
    type: 'text',
    agents: LEAD_AGENTS,
    placeholder: 'Search phone...',
  },
  {
    key: 'lead.company_name',
    label: 'Company Name',
    group: 'Lead / Contact',
    type: 'text',
    agents: LEAD_AGENTS,
    placeholder: 'Search company...',
  },
  {
    key: 'lead.status',
    label: 'Lead Status',
    group: 'Lead / Contact',
    type: 'enum',
    agents: LEAD_AGENTS,
    options: null, // Dynamic — loaded from crm_attributes via useCrmFilterOptions
  },
  {
    key: 'lead.lifecyclestage',
    label: 'Lifecycle Stage',
    group: 'Lead / Contact',
    type: 'enum',
    agents: LEAD_AGENTS,
    options: null, // Dynamic — loaded from crm_attributes via useCrmFilterOptions
  },
  {
    key: 'lead.source',
    label: 'Lead Source',
    group: 'Lead / Contact',
    type: 'enum', // Changed from 'text' — options loaded dynamically
    agents: LEAD_AGENTS,
    options: null, // Dynamic — loaded from crm_attributes via useCrmFilterOptions
  },
  {
    key: 'lead.employee_count',
    label: 'Employee Count',
    group: 'Lead / Contact',
    type: 'enum', // Changed from 'text' — HubSpot stores as range buckets
    agents: LEAD_AGENTS,
    options: null, // Dynamic — loaded from crm_attributes via useCrmFilterOptions
  },

  // ── Owner fields ────────────────────────────
  {
    key: 'owner.full_name',
    label: 'Owner Name',
    group: 'Owner',
    type: 'enum', // Changed from 'text' — options populated from findings data
    agents: ALL_AGENTS,
    options: null, // Dynamic — populated from distinct owner names in findings
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────

/** Return field definitions applicable to the given agent type */
export function getFieldsForAgent(agentType: string): FilterFieldDefinition[] {
  return FILTER_FIELD_DEFINITIONS.filter((f) => f.agents.includes(agentType as AgentType));
}

/** Group field definitions by entity group (for grouped dropdown) */
export function getFieldsByGroup(agentType: string): Record<string, FilterFieldDefinition[]> {
  const fields = getFieldsForAgent(agentType);
  const groups: Record<string, FilterFieldDefinition[]> = {};
  for (const field of fields) {
    if (!groups[field.group]) groups[field.group] = [];
    groups[field.group].push(field);
  }
  return groups;
}

/**
 * Look up a field definition by key.
 * When agentType is provided, returns the agent-specific definition
 * (needed for signal_category which has different options per agent).
 */
export function getFieldDefinition(
  key: string,
  agentType?: string
): FilterFieldDefinition | undefined {
  if (agentType) {
    return FILTER_FIELD_DEFINITIONS.find(
      (f) => f.key === key && f.agents.includes(agentType as AgentType)
    );
  }
  return FILTER_FIELD_DEFINITIONS.find((f) => f.key === key);
}

/** Get the default operator for a field type (first in the list) */
export function getDefaultOperator(type: FilterFieldType): FilterOperator {
  return OPERATORS_FOR_TYPE[type][0].value;
}

/** Does this operator require a value input? (is_empty/is_not_empty don't) */
export function operatorNeedsValue(op: FilterOperator): boolean {
  return op !== 'is_empty' && op !== 'is_not_empty';
}

/** Does this operator expect an array value? (in/not_in) */
export function operatorNeedsArray(op: FilterOperator): boolean {
  return op === 'in' || op === 'not_in';
}

/** Does this operator expect a [min, max] tuple? (between) */
export function operatorNeedsRange(op: FilterOperator): boolean {
  return op === 'between';
}

// ─── Custom Field Helpers ────────────────────────────────────────────

/** Return field definitions for an agent, including workspace custom fields */
export function getFieldsForAgentWithCustom(
  agentType: string,
  customFields: CustomFilterField[]
): FilterFieldDefinition[] {
  const staticFields = getFieldsForAgent(agentType);
  const isDealAgent = (DEAL_AGENTS as readonly string[]).includes(agentType);
  const isLeadAgent = (LEAD_AGENTS as readonly string[]).includes(agentType);

  const dynamicFields: FilterFieldDefinition[] = customFields
    .filter(
      (f) => (isDealAgent && f.entity_type === 'deal') || (isLeadAgent && f.entity_type === 'lead')
    )
    .map((f) => ({
      key: f.key,
      label: f.label,
      group: f.group,
      type: f.type,
      agents: isDealAgent ? [...DEAL_AGENTS] : [...LEAD_AGENTS],
      options: f.options,
      placeholder: f.description || undefined,
    }));

  return [...staticFields, ...dynamicFields];
}

/** Group field definitions by entity group, including custom fields */
export function getFieldsByGroupWithCustom(
  agentType: string,
  customFields: CustomFilterField[]
): Record<string, FilterFieldDefinition[]> {
  const fields = getFieldsForAgentWithCustom(agentType, customFields);
  const groups: Record<string, FilterFieldDefinition[]> = {};
  for (const field of fields) {
    if (!groups[field.group]) groups[field.group] = [];
    groups[field.group].push(field);
  }
  return groups;
}
