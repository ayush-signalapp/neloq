import { toCanonicalField } from '../../crm/providers/hubspot/field-mappings.js';

export type ResurrectionEntityType = 'deal' | 'lead';

const DEAL_DB_FIELDS = new Set([
  'deal_name',
  'amount',
  'pipeline',
  'stage',
  'owner_id',
  'close_date',
  'created_at',
]);

const LEAD_DB_FIELDS = new Set([
  'first_name',
  'last_name',
  'full_name',
  'email',
  'phone',
  'company_name',
  'employee_count',
  'owner_id',
  'status',
  'source',
  'created_at',
]);

const CANONICAL_TO_DB_DEAL: Record<string, string> = {
  name: 'deal_name',
  amount: 'amount',
  pipeline_id: 'pipeline',
  stage_id: 'stage',
  owner_id: 'owner_id',
  close_date: 'close_date',
  created_at: 'created_at',
};

const CANONICAL_TO_DB_LEAD: Record<string, string> = {
  first_name: 'first_name',
  last_name: 'last_name',
  full_name: 'full_name',
  email: 'email',
  phone: 'phone',
  company_name: 'company_name',
  employee_count: 'employee_count',
  owner_id: 'owner_id',
  status: 'status',
  source: 'source',
  created_at: 'created_at',
};

const LEGACY_FIELD_TO_DB_DEAL: Record<string, string> = {
  deal_value: 'amount',
};

const LEGACY_FIELD_TO_DB_LEAD: Record<string, string> = {};

function resolveDbFieldFromCanonical(
  canonicalField: string,
  entityType: ResurrectionEntityType
): string | undefined {
  if (entityType === 'deal') {
    return CANONICAL_TO_DB_DEAL[canonicalField];
  }
  return CANONICAL_TO_DB_LEAD[canonicalField];
}

function resolveDbFieldFromLegacy(
  field: string,
  entityType: ResurrectionEntityType
): string | undefined {
  if (entityType === 'deal') {
    return LEGACY_FIELD_TO_DB_DEAL[field];
  }
  return LEGACY_FIELD_TO_DB_LEAD[field];
}

/**
 * Resolve a CRM schema key or legacy field into the DB column used for evaluation.
 * Returns undefined when the field cannot be resolved (unsupported attribute).
 */
export function resolveAttributeFieldPath(
  field: string,
  provider: string | null | undefined,
  entityType: ResurrectionEntityType
): string | undefined {
  if (!field) return undefined;

  const normalized = field.trim();
  const dbFields = entityType === 'deal' ? DEAL_DB_FIELDS : LEAD_DB_FIELDS;

  if (dbFields.has(normalized)) {
    return normalized;
  }

  const legacyMatch = resolveDbFieldFromLegacy(normalized, entityType);
  if (legacyMatch) {
    return legacyMatch;
  }

  if (provider === 'hubspot') {
    const canonical = toCanonicalField(normalized, entityType === 'deal' ? 'deal' : 'contact');
    const dbField = resolveDbFieldFromCanonical(canonical, entityType);
    if (dbField) return dbField;
  }

  return undefined;
}
