import { inngest } from '../../inngest.js';
import { createWorkspaceScopedClient } from '../../supabase/client.js';
import { normalizeRuleSetConfig } from '../../agents/resurrection/normalize-rule-set.js';
import { normalizeOperator } from '../../shared/operators/index.js';
import {
  ABSOLUTE_DATE_OPERATORS as SHARED_ABSOLUTE_DATE_OPERATORS,
  DATE_OPERATORS as SHARED_DATE_OPERATORS,
} from '../../../../shared/operators/contract.js';
import { sendErrorAlert } from '../../utils/email.js';
import type {
  ScopeCustomFilterPayload,
  ScopeDateFilterPayload,
  SettingsAgentsUpdatePayload,
} from '../../contracts/settings-agents.js';
import type { Database, Json } from '../../types/database.js';

export interface ScopeDateFilter {
  property: string;
  duration_days?: number;
  operator?: string;
  value?: string;
  value_end?: string;
}

type FinishSetupPayload = SettingsAgentsUpdatePayload;
type ScopeDateFilterInput = ScopeDateFilterPayload;
type ScopeCustomFilterInput = ScopeCustomFilterPayload;
type ActiveAgentRuleInsert = Database['public']['Tables']['active_agent_rules']['Insert'];

type PersistedRuleCondition = {
  property: string;
  operator?: string;
  value?: number | boolean;
  unit?: string;
  scope?: string;
  selected_types?: string[];
  check_future_task?: boolean;
  overdue_task_value?: number;
  overdue_task_unit?: string;
  window_basis?: string;
  window_value?: number;
  window_unit?: string;
};

const SUPPORTED_DATE_OPERATORS = new Set(SHARED_DATE_OPERATORS);

const ABSOLUTE_DATE_OPERATORS = new Set(SHARED_ABSOLUTE_DATE_OPERATORS);

interface ScopeCustomFilter {
  field: string;
  operator: string;
  value: unknown;
}

function normalizeDuration(value: unknown, fallback = 30): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const normalized = Math.floor(parsed);
  return normalized > 0 ? normalized : fallback;
}

function ensureIsoDate(value: string, context: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`[save-agent-rules] Invalid ${context}: empty date value`);
  }
  if (Number.isNaN(Date.parse(trimmed))) {
    throw new Error(`[save-agent-rules] Invalid ${context}: "${trimmed}" is not a valid date`);
  }
  return trimmed;
}

function normalizeScopeDateFilter(
  filter: ScopeDateFilterInput,
  index: number,
  context: string
): ScopeDateFilter {
  const property = String(filter?.property || '').trim();
  if (!property) {
    throw new Error(
      `[save-agent-rules] Invalid ${context} date filter at index ${index}: missing property`
    );
  }

  const operator = String(filter?.operator || 'last_n_days')
    .trim()
    .toLowerCase();
  if (!SUPPORTED_DATE_OPERATORS.has(operator)) {
    throw new Error(
      `[save-agent-rules] Invalid ${context} date filter at index ${index}: unsupported operator "${filter?.operator ?? ''}"`
    );
  }

  if (ABSOLUTE_DATE_OPERATORS.has(operator)) {
    if (operator === 'is_between') {
      if (!filter.value || !filter.value_end) {
        throw new Error(
          `[save-agent-rules] Invalid ${context} date filter at index ${index}: is_between requires value and value_end`
        );
      }
      return {
        property,
        operator,
        value: ensureIsoDate(filter.value, `${context} date filter value`),
        value_end: ensureIsoDate(filter.value_end, `${context} date filter value_end`),
      };
    }

    if (!filter.value) {
      throw new Error(
        `[save-agent-rules] Invalid ${context} date filter at index ${index}: ${operator} requires value`
      );
    }

    return {
      property,
      operator,
      value: ensureIsoDate(filter.value, `${context} date filter value`),
    };
  }

  if (operator === 'last_n_days') {
    return {
      property,
      operator,
      duration_days: normalizeDuration(filter.duration_days, 30),
    };
  }

  return {
    property,
    operator,
    duration_days: normalizeDuration(filter.duration_days, 0),
  };
}

export function normalizeScopeDateFilters(
  filters: ScopeDateFilterInput[] | undefined,
  fallback: ScopeDateFilter,
  context: string
): ScopeDateFilter[] {
  if (!filters || filters.length === 0) {
    return [normalizeScopeDateFilter(fallback, 0, `${context} (default)`)];
  }
  return filters.map((filter, index) => normalizeScopeDateFilter(filter, index, context));
}

function normalizeScopeCustomFilter(
  filter: ScopeCustomFilterInput,
  index: number,
  context: string
): ScopeCustomFilter {
  const field = String(filter?.field || '').trim();
  if (!field) {
    throw new Error(
      `[save-agent-rules] Invalid ${context} custom filter at index ${index}: missing field`
    );
  }

  const operator = String(filter?.operator || '').trim();
  if (!operator) {
    throw new Error(
      `[save-agent-rules] Invalid ${context} custom filter at index ${index}: missing operator`
    );
  }

  return {
    field,
    operator,
    value: filter.value,
  };
}

function normalizeScopeCustomFilters(
  filters: ScopeCustomFilterInput[] | undefined,
  context: string
): ScopeCustomFilter[] {
  if (!filters || filters.length === 0) {
    return [];
  }
  return filters.map((filter, index) => normalizeScopeCustomFilter(filter, index, context));
}

export function validateScopeFilterFields(
  dateFilters: ScopeDateFilter[],
  customFilters: ScopeCustomFilter[],
  allowlist: Set<string>,
  context: string
): void {
  const invalidDateFields = dateFilters
    .map((filter) => filter.property)
    .filter((field) => !allowlist.has(field));

  const invalidCustomFields = customFilters
    .map((filter) => filter.field)
    .filter((field) => !allowlist.has(field));

  const invalidFields = Array.from(new Set([...invalidDateFields, ...invalidCustomFields]));
  if (invalidFields.length > 0) {
    throw new Error(
      `[save-agent-rules] Invalid ${context} scope fields: ${invalidFields.join(', ')}`
    );
  }
}

/**
 * Normalize activity operators before storing user rules.
 *
 * Canonical DB contract (per migration 20260211140500):
 * - eq  (equal to)
 * - gte (greater than or equal)
 * - lt  (less than)
 *
 * Important: the frontend sends short-form operators (gte, lt, eq).
 * `normalizeOperator()` expands them to long-form (greater_than_or_equal, etc.)
 * which we then map back to the canonical DB values.
 */
export function normalizeActivityOperatorForStorage(operator: unknown): 'eq' | 'gte' | 'lt' {
  const normalized = normalizeOperator(String(operator ?? 'lt'));

  switch (normalized) {
    case 'equals':
    case 'is':
      return 'eq';
    case 'greater_than':
    case 'greater_than_or_equal':
      return 'gte';
    case 'less_than':
    case 'less_than_or_equal':
      return 'lt';
    default:
      return 'lt';
  }
}

function toNullableFiniteNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

function toNullableString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// ============================================================================
// MAIN INNGEST FUNCTION
// ============================================================================

export const saveAgentRules = inngest.createFunction(
  {
    id: 'hubspot-save-agent-rules',
    retries: 3,
    priority: { run: '600' },
    concurrency: { limit: 1, key: 'event.data.workspaceId' },
  },
  { event: 'hubspot/save-agent-rules' },
  async ({ event, step }) => {
    const { workspaceId, payload } = event.data as {
      workspaceId: string;
      payload: FinishSetupPayload;
    };

    try {
      // ========== DEBUG LOGGING ==========
      console.info('[save-agent-rules] ========== STARTING ==========');
      console.info('[save-agent-rules] WorkspaceId:', workspaceId);
      console.info('[save-agent-rules] Payload agents enabled:', {
        deal_guardian: payload.agents?.deal_guardian_enabled,
        lead_monitor: payload.agents?.lead_monitor_enabled,
      });

      if (payload.agents?.deal_guardians) {
        console.info(
          '[save-agent-rules] Deal Guardians received:',
          payload.agents.deal_guardians.length
        );
        payload.agents.deal_guardians.forEach((g, i) => {
          console.info(`[save-agent-rules]   Guardian ${i + 1}:`, {
            pipeline_id: g.pipeline_id,
            active_stages: g.active_stages?.length,
            rules: g.rule_set?.length,
            signals: g.signals_to_watch?.length,
          });
        });
      }

      if (payload.agents?.lead_monitor) {
        console.info('[save-agent-rules] Lead Monitor received:', {
          active_statuses: payload.agents.lead_monitor.active_statuses?.length,
          rules: payload.agents.lead_monitor.rule_set?.length,
          signals: payload.agents.lead_monitor.signals_to_watch?.length,
        });
      }

      const crmProvider = await step.run('load-crm-provider', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const { data: integration } = await supabase
          .from('integrations')
          .select('provider')
          .eq('workspace_id', workspaceId)
          .eq('is_active', true)
          .in('provider', ['hubspot', 'pipedrive', 'salesforce'])
          .or('category.eq.crm,category.is.null')
          .single();

        return integration?.provider ?? null;
      });
      // ========== END DEBUG LOGGING ==========

      // ========================================================================
      // STEP 0: Capture previous agent states (before delete + recreate)
      // Needed to detect which agents were just turned ON post-onboarding.
      // ========================================================================
      const previousStates = await step.run('capture-previous-agent-states', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { data: wsSettings } = await supabase
          .from('workspace_settings')
          .select('onboarding_step, initial_sync_status')
          .eq('workspace_id', workspaceId)
          .single();

        const isPostOnboarding =
          (wsSettings as Record<string, unknown>)?.onboarding_step === 'completed' &&
          (wsSettings as Record<string, unknown>)?.initial_sync_status === 'completed';

        if (!isPostOnboarding) {
          return { isPostOnboarding: false, irisWasActive: false, atlasWasActive: false };
        }

        const { data: configs } = await supabase
          .from('agent_configurations')
          .select('agent_type, configuration')
          .eq('workspace_id', workspaceId);

        return {
          isPostOnboarding: true,
          irisWasActive: (configs || []).some(
            (c) =>
              c.agent_type === 'active_lead_monitor' &&
              (c.configuration as Record<string, unknown> | null)?.is_active
          ),
          atlasWasActive: (configs || []).some(
            (c) =>
              c.agent_type === 'active_deal_guardian' &&
              (c.configuration as Record<string, unknown> | null)?.is_active
          ),
        };
      });

      const scopeFieldAllowlist = await step.run('load-scope-field-allowlist', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const { data: attributes, error } = await supabase
          .from('crm_attributes')
          .select('attribute_schema_key, resource_type, is_filterable')
          .eq('workspace_id', workspaceId)
          .in('resource_type', ['contact', 'deal']);

        if (error) {
          throw error;
        }

        const contactFields: string[] = [];
        const dealFields: string[] = [];

        for (const attribute of attributes || []) {
          if (!attribute?.attribute_schema_key || attribute.is_filterable === false) {
            continue;
          }

          if (attribute.resource_type === 'contact') {
            contactFields.push(attribute.attribute_schema_key);
            continue;
          }

          if (attribute.resource_type === 'deal') {
            dealFields.push(attribute.attribute_schema_key);
          }
        }

        return {
          contactFields,
          dealFields,
        };
      });

      const contactScopeFieldSet = new Set(scopeFieldAllowlist.contactFields);
      const dealScopeFieldSet = new Set(scopeFieldAllowlist.dealFields);

      // ========================================================================
      // Build shared signal config map (keywords/rulebroadmatch are shared across all agents)
      // ========================================================================
      const sharedSignalConfig = new Map<
        string,
        { keywords?: string[]; rulebroadmatch?: boolean }
      >();

      // Collect signal configs from all agents (lead monitor and deal guardians)
      const allSignals = [
        ...(payload.agents?.lead_monitor?.signals_to_watch || []),
        ...(payload.agents?.deal_guardians?.flatMap((g) => g.signals_to_watch || []) || []),
      ];

      for (const signal of allSignals) {
        if (typeof signal === 'object' && signal.label) {
          const existing = sharedSignalConfig.get(signal.label);
          if (signal.keywords?.length > 0 || signal.rulebroadmatch !== undefined) {
            sharedSignalConfig.set(signal.label, {
              ...(existing || {}),
              ...(signal.keywords?.length > 0 && { keywords: signal.keywords }),
              ...(signal.rulebroadmatch !== undefined && { rulebroadmatch: signal.rulebroadmatch }),
            });
          }
        }
      }

      // Helper to format signals with shared config applied
      const formatSignalsWithSharedConfig = (
        signals: Array<string | { label?: string; keywords?: string[]; rulebroadmatch?: boolean }>
      ) => {
        return (signals || []).flatMap((signal) => {
          const label = typeof signal === 'string' ? signal : (signal.label || '').trim();
          if (!label) {
            return [];
          }
          const sharedConfig = sharedSignalConfig.get(label);

          if (sharedConfig) {
            return [
              {
                label,
                ...(sharedConfig.keywords && { keywords: sharedConfig.keywords }),
                ...(sharedConfig.rulebroadmatch !== undefined && {
                  rulebroadmatch: sharedConfig.rulebroadmatch,
                }),
              },
            ];
          }
          return [{ label }];
        });
      };

      // ========================================================================
      // STEP 1: Create Lead Monitor agent configuration
      // ========================================================================
      const leadMonitorConfigId = await step.run('create-lead-monitor-config', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const leadMonitor = payload.agents?.lead_monitor;
        const isEnabled = payload.agents.lead_monitor_enabled;

        if (!leadMonitor && !isEnabled) {
          return null;
        }

        // Build configuration - use date_filters from payload if available
        const dateFilters = normalizeScopeDateFilters(
          leadMonitor?.date_filters,
          { property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30 },
          'lead monitor'
        );
        const customFilters = normalizeScopeCustomFilters(
          leadMonitor?.custom_filters,
          'lead monitor'
        );
        validateScopeFilterFields(dateFilters, customFilters, contactScopeFieldSet, 'lead monitor');

        const configuration = {
          is_active: isEnabled,
          scope: {
            active_statuses: leadMonitor?.active_statuses || [],
            date_filters: dateFilters,
            custom_filters: customFilters,
            teams: payload.team_scope,
          },
        };

        // Format signals_to_watch with shared config applied
        const formattedSignals = formatSignalsWithSharedConfig(leadMonitor?.signals_to_watch || []);

        // Upsert: update existing config (preserves ID + FK references) or insert new
        const { data: existing } = await supabase
          .from('agent_configurations')
          .select('id')
          .eq('workspace_id', workspaceId)
          .eq('agent_type', 'active_lead_monitor')
          .limit(1)
          .single();

        if (existing) {
          const { error: updateError } = await supabase
            .from('agent_configurations')
            .update({
              configuration: configuration as unknown as Json,
              signals_to_watch: formattedSignals,
            })
            .eq('id', existing.id);

          if (updateError) {
            console.error('[save-agent-rules] Failed to update lead monitor config:', updateError);
            throw updateError;
          }

          return existing.id;
        }

        const { data: insertedConfig, error: insertError } = await supabase
          .from('agent_configurations')
          .insert({
            workspace_id: workspaceId,
            agent_type: 'active_lead_monitor',
            pipeline_id: 'N/A',
            configuration: configuration as unknown as Json,
            signals_to_watch: formattedSignals,
          })
          .select('id')
          .single();

        if (insertError) {
          console.error('[save-agent-rules] Failed to create lead monitor config:', insertError);
          throw insertError;
        }

        return insertedConfig?.id || null;
      });

      // ========================================================================
      // STEP 2: Create Deal Guardian configurations per pipeline
      // ========================================================================
      const dealGuardianConfigIds = await step.run('create-deal-guardian-configs', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const dealGuardians = payload.agents?.deal_guardians || [];
        const isEnabled = payload.agents.deal_guardian_enabled;

        if (dealGuardians.length === 0 && !isEnabled) {
          return [];
        }

        // Get existing Atlas configs keyed by pipeline_id
        const { data: existingConfigs } = await supabase
          .from('agent_configurations')
          .select('id, pipeline_id')
          .eq('workspace_id', workspaceId)
          .eq('agent_type', 'active_deal_guardian');

        const existingByPipeline = new Map(
          (existingConfigs || []).map((c) => [c.pipeline_id, c.id])
        );
        const newPipelineIds = new Set(dealGuardians.map((g) => g.pipeline_id));
        const configIds: string[] = [];

        for (const guardian of dealGuardians) {
          const dateFilters = normalizeScopeDateFilters(
            guardian.date_filters,
            { property: 'hs_lastmodifieddate', operator: 'last_n_days', duration_days: 30 },
            `deal guardian (${guardian.pipeline_id})`
          );
          const customFilters = normalizeScopeCustomFilters(
            guardian.custom_filters,
            `deal guardian (${guardian.pipeline_id})`
          );
          validateScopeFilterFields(
            dateFilters,
            customFilters,
            dealScopeFieldSet,
            `deal guardian (${guardian.pipeline_id})`
          );

          const configuration = {
            is_active: isEnabled,
            scope: {
              active_stages: guardian.active_stages,
              date_filters: dateFilters,
              custom_filters: customFilters,
              teams: payload.team_scope,
            },
          };

          const formattedSignals = formatSignalsWithSharedConfig(guardian.signals_to_watch || []);

          const existingId = existingByPipeline.get(guardian.pipeline_id);

          if (existingId) {
            // Update existing config — preserves ID + FK references (findings, runs)
            const { error: updateError } = await supabase
              .from('agent_configurations')
              .update({
                configuration: configuration as unknown as Json,
                signals_to_watch: formattedSignals,
              })
              .eq('id', existingId);

            if (updateError) {
              console.warn(
                `[save-agent-rules] Failed to update deal guardian config for pipeline ${guardian.pipeline_id}:`,
                updateError
              );
              continue;
            }
            configIds.push(existingId);
          } else {
            // Insert new pipeline config
            const { data: insertedConfig, error: insertError } = await supabase
              .from('agent_configurations')
              .insert({
                workspace_id: workspaceId,
                agent_type: 'active_deal_guardian',
                pipeline_id: guardian.pipeline_id,
                configuration: configuration as unknown as Json,
                signals_to_watch: formattedSignals,
              })
              .select('id')
              .single();

            if (insertError) {
              console.warn(
                `[save-agent-rules] Failed to create deal guardian config for pipeline ${guardian.pipeline_id}:`,
                insertError
              );
              continue;
            }

            if (insertedConfig?.id) {
              configIds.push(insertedConfig.id);
            }
          }
        }

        // Delete configs for pipelines the user removed (cascade deletes their findings/runs)
        const removedConfigIds = [...existingByPipeline.entries()]
          .filter(([pipelineId]) => !newPipelineIds.has(pipelineId))
          .map(([, configId]) => configId);

        if (removedConfigIds.length > 0) {
          await supabase.from('agent_configurations').delete().in('id', removedConfigIds);
          console.info(
            `[save-agent-rules] Deleted ${removedConfigIds.length} removed pipeline configs`
          );
        }

        return configIds;
      });

      // ========================================================================
      // STEP 2.5: Create Phoenix (Deal Resurrection) configuration
      // ========================================================================
      const phoenixConfigId = await step.run('create-phoenix-config', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const phoenix = payload.agents?.phoenix;

        // Persist resurrection state even when all presets are disabled.
        // If phoenix config is absent entirely, keep legacy behavior.
        if (!phoenix) {
          return null;
        }

        const hasEnabledPresets = phoenix.presets?.some((p) => p.enabled) || false;
        const hasEnabledCustomRules = phoenix.custom?.some((c) => c.enabled !== false) || false;

        const newConfig = {
          is_active: hasEnabledPresets || hasEnabledCustomRules,
          teams: payload.team_scope,
        };

        // Upsert: update existing config or insert new
        const { data: existing } = await supabase
          .from('agent_configurations')
          .select('id')
          .eq('workspace_id', workspaceId)
          .eq('agent_type', 'deal_resurrection')
          .limit(1)
          .single();

        if (existing) {
          const { error: updateError } = await supabase
            .from('agent_configurations')
            .update({ configuration: newConfig as unknown as Json })
            .eq('id', existing.id);

          if (updateError) {
            console.error('[save-agent-rules] Failed to update Phoenix config:', updateError);
            throw updateError;
          }

          return existing.id;
        }

        const { data: insertedConfig, error: insertError } = await supabase
          .from('agent_configurations')
          .insert({
            workspace_id: workspaceId,
            agent_type: 'deal_resurrection',
            pipeline_id: 'N/A',
            configuration: newConfig as unknown as Json,
          })
          .select('id')
          .single();

        if (insertError) {
          console.error('[save-agent-rules] Failed to create Phoenix config:', insertError);
          throw insertError;
        }

        return insertedConfig?.id || null;
      });

      // ========================================================================
      // STEP 2.6: Save Phoenix rule sets to resurrection_rule_sets
      // ========================================================================
      const phoenixRuleSetsInserted = await step.run('save-phoenix-rule-sets', async () => {
        if (!phoenixConfigId) return { inserted: 0 };

        const supabase = await createWorkspaceScopedClient(workspaceId);
        const phoenix = payload.agents?.phoenix;

        // Delete existing rule sets for this agent (clean slate)
        await supabase
          .from('resurrection_rule_sets')
          .delete()
          .eq('agent_configuration_id', phoenixConfigId);

        const ruleSetsToInsert: Database['public']['Tables']['resurrection_rule_sets']['Insert'][] =
          [];

        // Add all presets (enabled/disabled) to preserve user state in Settings.
        for (const preset of phoenix?.presets || []) {
          if (preset.config) {
            ruleSetsToInsert.push({
              workspace_id: workspaceId,
              agent_configuration_id: phoenixConfigId,
              name: String(preset.config?.name || preset.id || 'Preset'),
              is_preset: true,
              preset_id: preset.id,
              is_modified: preset.is_modified || false,
              enabled: preset.enabled !== false,
              config: normalizeRuleSetConfig(preset.config, {
                provider: crmProvider,
                entityType: 'deal',
              }),
            });
          }
        }

        // Add custom rules (including disabled ones to preserve user configuration)
        for (const custom of phoenix?.custom || []) {
          if (custom.config) {
            ruleSetsToInsert.push({
              workspace_id: workspaceId,
              agent_configuration_id: phoenixConfigId,
              name: String(custom.name || custom.config?.name || 'Custom Rule'),
              is_preset: false,
              preset_id: null,
              is_modified: false,
              enabled: custom.enabled !== false, // Default to true if not explicitly disabled
              config: normalizeRuleSetConfig(custom.config, {
                provider: crmProvider,
                entityType: 'deal',
              }),
            });
          }
        }

        if (ruleSetsToInsert.length > 0) {
          const { error: insertError } = await supabase
            .from('resurrection_rule_sets')
            .insert(ruleSetsToInsert);

          if (insertError) {
            console.error('[save-agent-rules] Failed to insert Phoenix rule sets:', insertError);
            throw insertError;
          }
        }

        return { inserted: ruleSetsToInsert.length };
      });

      // ========================================================================
      // STEP 2.7: Create Ember (Lead Resurrection) configuration
      // ========================================================================
      const emberConfigId = await step.run('create-ember-config', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const ember = payload.agents?.ember;

        // Persist resurrection state even when all presets are disabled.
        // If ember config is absent entirely, keep legacy behavior.
        if (!ember) {
          return null;
        }

        const hasEnabledPresets = ember.presets?.some((p) => p.enabled) || false;
        const hasEnabledCustomRules = ember.custom?.some((c) => c.enabled !== false) || false;

        const newConfig = {
          is_active: hasEnabledPresets || hasEnabledCustomRules,
          teams: payload.team_scope,
        };

        // Upsert: update existing config or insert new
        const { data: existing } = await supabase
          .from('agent_configurations')
          .select('id')
          .eq('workspace_id', workspaceId)
          .eq('agent_type', 'lead_resurrection')
          .limit(1)
          .single();

        if (existing) {
          const { error: updateError } = await supabase
            .from('agent_configurations')
            .update({ configuration: newConfig as unknown as Json })
            .eq('id', existing.id);

          if (updateError) {
            console.error('[save-agent-rules] Failed to update Ember config:', updateError);
            throw updateError;
          }

          return existing.id;
        }

        const { data: insertedConfig, error: insertError } = await supabase
          .from('agent_configurations')
          .insert({
            workspace_id: workspaceId,
            agent_type: 'lead_resurrection',
            pipeline_id: 'N/A',
            configuration: newConfig as unknown as Json,
          })
          .select('id')
          .single();

        if (insertError) {
          console.error('[save-agent-rules] Failed to create Ember config:', insertError);
          throw insertError;
        }

        return insertedConfig?.id || null;
      });

      // ========================================================================
      // STEP 2.8: Save Ember rule sets to resurrection_rule_sets
      // ========================================================================
      const emberRuleSetsInserted = await step.run('save-ember-rule-sets', async () => {
        if (!emberConfigId) return { inserted: 0 };

        const supabase = await createWorkspaceScopedClient(workspaceId);
        const ember = payload.agents?.ember;

        // Delete existing rule sets for this agent (clean slate)
        await supabase
          .from('resurrection_rule_sets')
          .delete()
          .eq('agent_configuration_id', emberConfigId);

        const ruleSetsToInsert: Database['public']['Tables']['resurrection_rule_sets']['Insert'][] =
          [];

        // Add all presets (enabled/disabled) to preserve user state in Settings.
        for (const preset of ember?.presets || []) {
          if (preset.config) {
            ruleSetsToInsert.push({
              workspace_id: workspaceId,
              agent_configuration_id: emberConfigId,
              name: String(preset.config?.name || preset.id || 'Preset'),
              is_preset: true,
              preset_id: preset.id,
              is_modified: preset.is_modified || false,
              enabled: preset.enabled !== false,
              config: normalizeRuleSetConfig(preset.config, {
                provider: crmProvider,
                entityType: 'lead',
              }),
            });
          }
        }

        // Add custom rules (including disabled ones to preserve user configuration)
        for (const custom of ember?.custom || []) {
          if (custom.config) {
            ruleSetsToInsert.push({
              workspace_id: workspaceId,
              agent_configuration_id: emberConfigId,
              name: String(custom.name || custom.config?.name || 'Custom Rule'),
              is_preset: false,
              preset_id: null,
              is_modified: false,
              enabled: custom.enabled !== false, // Default to true if not explicitly disabled
              config: normalizeRuleSetConfig(custom.config, {
                provider: crmProvider,
                entityType: 'lead',
              }),
            });
          }
        }

        if (ruleSetsToInsert.length > 0) {
          const { error: insertError } = await supabase
            .from('resurrection_rule_sets')
            .insert(ruleSetsToInsert);

          if (insertError) {
            console.error('[save-agent-rules] Failed to insert Ember rule sets:', insertError);
            throw insertError;
          }
        }

        return { inserted: ruleSetsToInsert.length };
      });

      // ========================================================================
      // STEP 3: Mark onboarding as complete in workspace_settings
      // ========================================================================
      await step.run('mark-onboarding-complete', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        // Update workspace_settings onboarding_cache to reflect completion
        const { data: existingSettings, error: fetchError } = await supabase
          .from('workspace_settings')
          .select('onboarding_cache')
          .eq('workspace_id', workspaceId)
          .single();

        if (fetchError) throw fetchError;

        const existingCache = (existingSettings?.onboarding_cache as Record<string, unknown>) || {};
        const updatedCache = {
          ...existingCache,
          status: 'onboarding_complete',
          completed_at: new Date().toISOString(),
        };

        const { error: updateError } = await supabase
          .from('workspace_settings')
          .update({ onboarding_cache: updatedCache })
          .eq('workspace_id', workspaceId);

        if (updateError) throw updateError;

        return { success: true };
      });

      // ========================================================================
      // STEP 4: Populate active_agent_rules table with individual rules
      // ========================================================================
      const rulesInserted = await step.run('populate-agent-rules', async () => {
        console.info('[save-agent-rules] STEP 4: populate-agent-rules starting...');
        console.info('[save-agent-rules]   leadMonitorConfigId:', leadMonitorConfigId);
        console.info('[save-agent-rules]   dealGuardianConfigIds:', dealGuardianConfigIds);

        const supabase = await createWorkspaceScopedClient(workspaceId);

        // Helper function to map bucket names to rule types
        const mapBucketToRuleType = (bucket: string): string => {
          const mapping: Record<string, string> = {
            'At Risk': 'at_risk',
            Stalled: 'stalled',
            'Needs Attention': 'at_risk',
          };
          return mapping[bucket] || 'at_risk';
        };

        // Delete existing rules for this workspace to avoid duplicates
        const { error: deleteError } = await supabase
          .from('active_agent_rules')
          .delete()
          .eq('workspace_id', workspaceId);

        if (deleteError) {
          console.warn('[save-agent-rules] Failed to delete existing rules:', deleteError);
        }

        const rulesToInsert: ActiveAgentRuleInsert[] = [];

        // Extract lead monitor rules (only if enabled)
        if (payload.agents.lead_monitor_enabled && payload.agents?.lead_monitor?.rule_set) {
          for (const rule of payload.agents.lead_monitor.rule_set) {
            const timeCondition = rule.conditions?.find(
              (c: PersistedRuleCondition) => c.property === 'time_in_status'
            );
            const activityCondition = rule.conditions?.find(
              (c: PersistedRuleCondition) => c.property === 'human_activity_count'
            );
            const taskCondition = rule.conditions?.find(
              (c: PersistedRuleCondition) =>
                c.property === 'future_task' ||
                c.property === 'overdue_task' ||
                c.property === 'has_future_task' ||
                c.property === 'overdue_task_days'
            );

            // Task condition handling - defaults based on condition type
            let checkFutureTask: boolean | null = null;
            let overdueValue: number | null = null;
            let overdueUnit: string | null = null;

            if (taskCondition) {
              if (
                taskCondition.property === 'has_future_task' ||
                taskCondition.property === 'future_task'
              ) {
                checkFutureTask = taskCondition.check_future_task !== false;
                // For future task check, overdue fields should be null
                overdueValue = null;
                overdueUnit = null;
              } else if (
                taskCondition.property === 'overdue_task_days' ||
                taskCondition.property === 'overdue_task'
              ) {
                checkFutureTask = false; // Overdue task means we're NOT checking for future task
                const parsedOverdue = Number(
                  taskCondition.overdue_task_value ?? taskCondition.value ?? 0
                );
                overdueValue =
                  Number.isFinite(parsedOverdue) && parsedOverdue > 0 ? parsedOverdue : null;
                overdueUnit = toNullableString(
                  taskCondition.overdue_task_unit ?? taskCondition.unit ?? 'days'
                );
              }
            }

            // Only include fields that have actual values from the payload
            // Don't default to hardcoded values - let the DB handle defaults if needed
            rulesToInsert.push({
              workspace_id: workspaceId,
              agent_id: leadMonitorConfigId,
              pipeline_id: null,
              target_status_or_stage: rule.status_id,
              rule_type: mapBucketToRuleType(rule.bucket),
              // Time condition - only set if condition exists
              time_in_stage_value: toNullableFiniteNumber(timeCondition?.value),
              time_in_stage_unit: toNullableString(timeCondition?.unit),
              // Activity condition - only set if condition exists
              activity_count: toNullableFiniteNumber(activityCondition?.value),
              activity_operator: activityCondition
                ? normalizeActivityOperatorForStorage(activityCondition.operator || 'lt')
                : null,
              activity_scope: toNullableString(activityCondition?.scope),
              activity_type_filters: activityCondition?.selected_types ?? null,
              activity_window_basis: toNullableString(activityCondition?.window_basis),
              activity_window_value: toNullableFiniteNumber(activityCondition?.window_value),
              activity_window_unit: toNullableString(activityCondition?.window_unit),
              // Task condition
              check_future_task: checkFutureTask,
              overdue_task_value: overdueValue,
              overdue_task_unit: overdueUnit,
            });
          }
        }

        // Extract deal guardian rules (only if enabled)
        if (payload.agents.deal_guardian_enabled) {
          // Get deal guardian config IDs by pipeline
          const { data: dealConfigs } = await supabase
            .from('agent_configurations')
            .select('id, pipeline_id')
            .eq('workspace_id', workspaceId)
            .eq('agent_type', 'active_deal_guardian');

          const pipelineToConfigId = new Map<string, string>();
          for (const config of dealConfigs || []) {
            pipelineToConfigId.set(config.pipeline_id, config.id);
          }

          for (const guardian of payload.agents?.deal_guardians || []) {
            const configId = pipelineToConfigId.get(guardian.pipeline_id);

            for (const rule of guardian.rule_set || []) {
              const timeCondition = rule.conditions?.find(
                (c: PersistedRuleCondition) => c.property === 'time_in_stage'
              );
              const activityCondition = rule.conditions?.find(
                (c: PersistedRuleCondition) => c.property === 'human_activity_count'
              );
              const taskCondition = rule.conditions?.find(
                (c: PersistedRuleCondition) =>
                  c.property === 'future_task' ||
                  c.property === 'overdue_task' ||
                  c.property === 'has_future_task' ||
                  c.property === 'overdue_task_days'
              );

              // Task condition handling - defaults based on condition type
              let checkFutureTask: boolean | null = null;
              let overdueValue: number | null = null;
              let overdueUnit: string | null = null;

              if (taskCondition) {
                if (
                  taskCondition.property === 'has_future_task' ||
                  taskCondition.property === 'future_task'
                ) {
                  checkFutureTask = taskCondition.check_future_task !== false;
                  // For future task check, overdue fields should be null
                  overdueValue = null;
                  overdueUnit = null;
                } else if (
                  taskCondition.property === 'overdue_task_days' ||
                  taskCondition.property === 'overdue_task'
                ) {
                  checkFutureTask = false; // Overdue task means we're NOT checking for future task
                  const parsedOverdue = Number(
                    taskCondition.overdue_task_value ?? taskCondition.value ?? 0
                  );
                  overdueValue =
                    Number.isFinite(parsedOverdue) && parsedOverdue > 0 ? parsedOverdue : null;
                  overdueUnit = toNullableString(
                    taskCondition.overdue_task_unit ?? taskCondition.unit ?? 'days'
                  );
                }
              }

              // Only include fields that have actual values from the payload
              // Don't default to hardcoded values - let the DB handle defaults if needed
              rulesToInsert.push({
                workspace_id: workspaceId,
                agent_id: configId || null,
                pipeline_id: guardian.pipeline_id,
                target_status_or_stage: rule.stage_id,
                rule_type: mapBucketToRuleType(rule.bucket),
                // Time condition - only set if condition exists
                time_in_stage_value: toNullableFiniteNumber(timeCondition?.value),
                time_in_stage_unit: toNullableString(timeCondition?.unit),
                // Activity condition - only set if condition exists
                activity_count: toNullableFiniteNumber(activityCondition?.value),
                activity_operator: activityCondition
                  ? normalizeActivityOperatorForStorage(activityCondition.operator || 'lt')
                  : null,
                activity_scope: toNullableString(activityCondition?.scope),
                activity_type_filters: activityCondition?.selected_types ?? null,
                activity_window_basis: toNullableString(activityCondition?.window_basis),
                activity_window_value: toNullableFiniteNumber(activityCondition?.window_value),
                activity_window_unit: toNullableString(activityCondition?.window_unit),
                // Task condition
                check_future_task: checkFutureTask,
                overdue_task_value: overdueValue,
                overdue_task_unit: overdueUnit,
              });
            }
          }
        }

        // ========== DEBUG LOGGING ==========
        console.info('[save-agent-rules]   Rules to insert:', rulesToInsert.length);
        if (rulesToInsert.length > 0) {
          console.info(
            '[save-agent-rules]   Sample rule:',
            JSON.stringify(rulesToInsert[0], null, 2)
          );
        }
        // ========== END DEBUG LOGGING ==========

        // Batch insert all rules
        if (rulesToInsert.length > 0) {
          const { data: insertedData, error: insertError } = await supabase
            .from('active_agent_rules')
            .insert(rulesToInsert)
            .select('id');

          if (insertError) {
            console.error('[save-agent-rules] Failed to insert rules:', insertError);
            console.error(
              '[save-agent-rules] First rule that failed:',
              JSON.stringify(rulesToInsert[0], null, 2)
            );
            throw insertError;
          }

          console.info(
            '[save-agent-rules]   Successfully inserted',
            insertedData?.length || 0,
            'rules'
          );
        } else {
          console.info('[save-agent-rules]   No rules to insert!');
        }

        return { rules_inserted: rulesToInsert.length };
      });

      // ========================================================================
      // STEP 5: Trigger sync (onboarding vs post-onboarding)
      // During onboarding: full initial sync (fetches CRM data + runs agents)
      // Post-onboarding: per-agent re-sync only when agent just turned ON
      // Scope/rule changes don't need re-sync — nightly sync picks them up.
      // ========================================================================
      const syncResult = await step.run('trigger-sync-if-needed', async () => {
        if (!previousStates.isPostOnboarding) {
          // First-time onboarding: trigger full initial sync (existing behavior)
          await inngest.send({
            name: 'crm/initial-sync-start',
            data: { workspaceId },
          });
          return { action: 'initial-sync-triggered' as const };
        }

        // Post-onboarding: only trigger per-agent re-sync for agents just turned ON
        const irisJustEnabled =
          !previousStates.irisWasActive && payload.agents.lead_monitor_enabled;
        const atlasJustEnabled =
          !previousStates.atlasWasActive && payload.agents.deal_guardian_enabled;

        if (!irisJustEnabled && !atlasJustEnabled) {
          return { action: 'no-sync-needed' as const };
        }

        const events: Array<{ name: string; data: Record<string, unknown> }> = [];

        if (irisJustEnabled && leadMonitorConfigId) {
          events.push({
            name: 'iris/initial-sync',
            data: { workspaceId, agentConfigurationId: leadMonitorConfigId },
          });
        }

        if (atlasJustEnabled && dealGuardianConfigIds.length > 0) {
          for (const configId of dealGuardianConfigIds) {
            events.push({
              name: 'atlas/initial-sync',
              data: { workspaceId, agentConfigurationId: configId },
            });
          }
        }

        if (events.length > 0) {
          await inngest.send(events);
        }

        return {
          action: 'agent-resync-triggered' as const,
          irisTriggered: irisJustEnabled,
          atlasTriggered: atlasJustEnabled,
        };
      });

      return {
        success: true,
        workspaceId,
        summary: {
          lead_monitor_configured: payload.agents.lead_monitor_enabled,
          deal_guardians_configured: payload.agents.deal_guardian_enabled
            ? payload.agents?.deal_guardians?.length || 0
            : 0,
          active_agent_rules_inserted: rulesInserted.rules_inserted,
          phoenix_configured: !!phoenixConfigId,
          phoenix_rule_sets_inserted: phoenixRuleSetsInserted.inserted,
          ember_configured: !!emberConfigId,
          ember_rule_sets_inserted: emberRuleSetsInserted.inserted,
          onboarding_status: 'completed',
          sync_action: syncResult.action,
        },
      };
    } catch (error) {
      await sendErrorAlert(error as Error, { workspaceId, step: 'save-agent-rules' });
      throw error;
    }
  }
);
