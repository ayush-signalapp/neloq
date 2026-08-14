import { z } from 'zod';
import {
  FILTER_OPERATORS,
  ALLOWED_FILTER_FIELDS,
  OPERATORS_BY_TYPE,
  VALID_AGENT_TYPES,
  VALID_SORT_FIELDS,
  isFilterCondition,
  parseCustomFieldKey,
  type FilterCondition,
  type FilterGroup,
  type FilterFieldType,
  type CustomFieldsMap,
} from './filter-types.js';

// ─── Zod Schemas ─────────────────────────────────────────────────────

const FilterConditionSchema = z.object({
  field: z.string().min(1),
  operator: z.enum(FILTER_OPERATORS),
  value: z.unknown(),
});

// Phase 1: AND-only conjunction.
// Phase 4 will change z.literal('and') to z.enum(['and', 'or']).
const FilterGroupSchema = z.object({
  conjunction: z.literal('and'),
  conditions: z
    .array(
      z.union([
        FilterConditionSchema,
        z.lazy(() =>
          z.object({
            conjunction: z.literal('and'),
            conditions: z.array(FilterConditionSchema), // depth-2: only conditions, no further nesting
          })
        ),
      ])
    )
    .min(1)
    .max(20), // safety: max 20 conditions per group
});

const QuickFiltersSchema = z
  .object({
    signals: z.array(z.string()).optional(),
    teams: z.array(z.string()).optional(),
    pipelines: z.array(z.string()).optional(),
    outcomes: z.array(z.string()).optional(),
  })
  .strict();

const SortSchema = z
  .object({
    field: z.enum(VALID_SORT_FIELDS),
    direction: z.enum(['asc', 'desc']),
  })
  .strict();

export const FindingsFilterPayloadSchema = z
  .object({
    agentType: z.enum(VALID_AGENT_TYPES),
    month: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'month must be YYYY-MM-DD format')
      .nullable()
      .optional(),
    cohortId: z.string().uuid().nullable().optional(),
    quickFilters: QuickFiltersSchema.optional(),
    advancedFilters: FilterGroupSchema.optional(),
    sort: SortSchema.optional(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(25),
  })
  .strict();

export type ValidatedPayload = z.infer<typeof FindingsFilterPayloadSchema>;

// ─── Field Whitelist Validation ──────────────────────────────────────
//
// Walks the FilterGroup tree and validates:
// 1. Every field name exists in ALLOWED_FILTER_FIELDS
// 2. The operator is valid for that field's type
// 3. The value shape matches the operator (e.g. 'in' needs an array)
//
// Returns null if valid, or an error string describing the first violation.

export function validateFilterFields(
  group: FilterGroup | undefined,
  customFieldsMap?: CustomFieldsMap
): string | null {
  if (!group) return null;
  return walkGroup(group, 0, customFieldsMap);
}

function walkGroup(
  group: FilterGroup,
  depth: number,
  customFieldsMap?: CustomFieldsMap
): string | null {
  if (depth > 2) {
    return 'Filter nesting exceeds maximum depth of 2';
  }

  for (const item of group.conditions) {
    if (isFilterCondition(item)) {
      const error = validateCondition(item, customFieldsMap);
      if (error) return error;
    } else {
      const error = walkGroup(item, depth + 1, customFieldsMap);
      if (error) return error;
    }
  }

  return null;
}

function validateCondition(
  condition: FilterCondition,
  customFieldsMap?: CustomFieldsMap
): string | null {
  const mapping = ALLOWED_FILTER_FIELDS[condition.field];

  let fieldType: FilterFieldType;

  if (mapping) {
    fieldType = mapping.type;
  } else {
    // Check custom field namespace (custom.deal.* / custom.lead.*)
    const parsed = parseCustomFieldKey(condition.field);
    if (!parsed) {
      return `Unknown filter field: '${condition.field}'`;
    }
    const customMeta = customFieldsMap?.get(condition.field);
    if (!customMeta) {
      return `Custom field '${condition.field}' is not available for filtering in this workspace`;
    }
    fieldType = customMeta.filterType;
  }

  const validOperators = OPERATORS_BY_TYPE[fieldType];
  if (!validOperators.includes(condition.operator)) {
    return `Operator '${condition.operator}' is not valid for field '${condition.field}' (type: ${fieldType}). Valid: ${validOperators.join(', ')}`;
  }

  // Validate value shape for specific operators
  const op = condition.operator;
  const val = condition.value;

  if (op === 'in' || op === 'not_in') {
    if (!Array.isArray(val) || val.length === 0) {
      return `Operator '${op}' requires a non-empty array value for field '${condition.field}'`;
    }
  }

  if (op === 'between') {
    if (!Array.isArray(val) || val.length !== 2) {
      return `Operator 'between' requires a [min, max] array for field '${condition.field}'`;
    }
    if (val[0] == null || val[1] == null) {
      return `Operator 'between' requires non-null min and max values for field '${condition.field}'`;
    }
  }

  if (op === 'is_empty' || op === 'is_not_empty') {
    // These operators don't need a value — ignore whatever is passed
    return null;
  }

  if (op !== 'in' && op !== 'not_in' && op !== 'between') {
    if (val === undefined || val === null) {
      return `Operator '${op}' requires a value for field '${condition.field}'`;
    }
  }

  return null;
}
