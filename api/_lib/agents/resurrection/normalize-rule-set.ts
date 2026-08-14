import { normalizeOperator } from '../../shared/operators/index.js';
import {
  resolveAttributeFieldPath,
  type ResurrectionEntityType,
} from './attribute-field-mapping.js';

function normalizeActivityField(value: any): string | undefined {
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toLowerCase();

  const mapping: Record<string, string> = {
    'all human touchpoints': 'all_human_touchpoints',
    all_human_touchpoints: 'all_human_touchpoints',
    email: 'emails',
    emails: 'emails',
    call: 'calls',
    calls: 'calls',
    meeting: 'meetings',
    meetings: 'meetings',
    note: 'notes',
    notes: 'notes',
    task: 'tasks',
    tasks: 'tasks',
    total: 'total',
  };

  return mapping[normalized] || value;
}

function normalizeTimeframe(value: any): string | undefined {
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toLowerCase();

  const mapping: Record<string, string> = {
    since_creation: 'overall',
    overall: 'overall',
    last_30_days: 'last_30_days',
    last_90_days: 'last_90_days',
    last_n_days: 'last_n_days',
  };

  return mapping[normalized] || value;
}

export function normalizeRuleSetConfig(
  config: any,
  options?: { provider?: string | null; entityType?: ResurrectionEntityType }
) {
  if (!config) return config;

  const normalizeRules = (rules?: any[]) =>
    (rules || []).map((rule) => {
      const fieldSchemaKey = rule.fieldSchemaKey || rule.field;
      const resolvedFieldPath =
        rule.fieldPath ||
        (options?.provider && options?.entityType
          ? resolveAttributeFieldPath(fieldSchemaKey, options.provider, options.entityType)
          : undefined);

      return {
        ...rule,
        operator: normalizeOperator(rule.operator),
        fieldSchemaKey,
        fieldPath: resolvedFieldPath,
      };
    });

  return {
    ...config,
    attributeFilters: {
      ...config.attributeFilters,
      rules: normalizeRules(config.attributeFilters?.rules),
      activityRules: (config.attributeFilters?.activityRules || []).map((rule: any) => ({
        ...rule,
        operator: normalizeOperator(rule.operator),
        activityField: normalizeActivityField(rule.activityField),
        timeframe: normalizeTimeframe(rule.timeframe),
      })),
    },
    exclusions: {
      ...config.exclusions,
      attributeRules: normalizeRules(config.exclusions?.attributeRules),
    },
  };
}
