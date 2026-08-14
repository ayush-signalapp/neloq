import { inngest } from '../../inngest.js';
import { createWorkspaceScopedClient } from '../../supabase/client.js';
import { getCRMClient } from '../../crm/index.js';
import type { CanonicalFilterGroup, FilterOperator } from '../../crm/index.js';
import { buildActiveDealFilters, buildActiveLeadFilters } from '../../hubspot/filters.js';
import { sendErrorAlert } from '../../utils/email.js';
import { toCanonicalCrmOptions } from '../../shared/crm-options.js';
import type { Json } from '../../types/database.js';

type HubSpotFilterEntry = {
  propertyName: string;
  operator: string;
  value?: string;
  values?: string[];
};

type HubSpotFilterGroup = {
  filters: HubSpotFilterEntry[];
};

export function toScopeFieldList(filters: unknown, key: 'property' | 'field'): string[] {
  if (!Array.isArray(filters)) return [];
  return filters
    .map((filter) => {
      if (!filter || typeof filter !== 'object') return '';
      const value = (filter as Record<string, unknown>)[key];
      return typeof value === 'string' ? value.trim() : '';
    })
    .filter((value) => value.length > 0);
}

export function validateScopeFieldsAgainstAllowlist(
  scopePayload: unknown,
  allowlist: Set<string>,
  context: 'lead' | 'deal'
): void {
  const payload =
    scopePayload && typeof scopePayload === 'object'
      ? (scopePayload as Record<string, unknown>)
      : {};

  const dateFields = toScopeFieldList(payload.date_filters, 'property');
  const customFields = toScopeFieldList(payload.custom_filters, 'field');
  const invalidFields = Array.from(
    new Set([...dateFields, ...customFields].filter((field) => !allowlist.has(field)))
  );

  if (invalidFields.length > 0) {
    throw new Error(
      `[calculate-counts] Invalid ${context} scope fields: ${invalidFields.join(', ')}`
    );
  }
}

const HUBSPOT_TO_CANONICAL_OPERATOR: Record<string, FilterOperator> = {
  EQ: 'eq',
  NEQ: 'neq',
  GT: 'gt',
  GTE: 'gte',
  LT: 'lt',
  LTE: 'lte',
  IN: 'in',
  NOT_IN: 'not_in',
  CONTAINS_TOKEN: 'contains',
  NOT_CONTAINS_TOKEN: 'not_contains',
  STARTS_WITH: 'starts_with',
  HAS_PROPERTY: 'is_known',
  NOT_HAS_PROPERTY: 'is_unknown',
};

function toCanonicalFilterGroups(hubspotGroups: unknown): CanonicalFilterGroup[] {
  if (!Array.isArray(hubspotGroups)) return [];

  return hubspotGroups.map((group) => {
    const filters = Array.isArray((group as HubSpotFilterGroup).filters)
      ? (group as HubSpotFilterGroup).filters
      : [];

    return {
      operator: 'AND' as const,
      filters: filters.flatMap((filter) => {
        const mappedOperator =
          HUBSPOT_TO_CANONICAL_OPERATOR[String(filter.operator || '').toUpperCase()];
        if (!mappedOperator || !filter.propertyName) return [];

        let value: unknown = filter.value;
        if (mappedOperator === 'in' || mappedOperator === 'not_in') {
          value = Array.isArray(filter.values) ? filter.values : [];
        } else if (mappedOperator === 'is_known' || mappedOperator === 'is_unknown') {
          value = true;
        }

        return [
          {
            field: filter.propertyName,
            operator: mappedOperator,
            value,
          },
        ];
      }),
    };
  });
}

export const calculateCounts = inngest.createFunction(
  { id: 'hubspot-calculate-counts', retries: 3, priority: { run: '600' } },
  { event: 'hubspot/calculate-counts' },
  async ({ event, step }) => {
    const { workspaceId, executionContext, updateType, scopePayload, pipelineId } = event.data;

    try {
      const crm = await getCRMClient(workspaceId);

      if (executionContext === 'onboarding_recalculation' && updateType && scopePayload) {
        await step.run('update-agent-configuration', async () => {
          const supabase = await createWorkspaceScopedClient(workspaceId);
          const { data: attributes, error: attrsError } = await supabase
            .from('crm_attributes')
            .select('attribute_schema_key, resource_type, is_filterable')
            .eq('workspace_id', workspaceId)
            .in('resource_type', ['contact', 'deal']);

          if (attrsError) {
            throw attrsError;
          }

          const leadAllowlist = new Set(
            (attributes || [])
              .filter(
                (attribute) =>
                  attribute.resource_type === 'contact' && attribute.is_filterable !== false
              )
              .map((attribute) => attribute.attribute_schema_key)
          );
          const dealAllowlist = new Set(
            (attributes || [])
              .filter(
                (attribute) =>
                  attribute.resource_type === 'deal' && attribute.is_filterable !== false
              )
              .map((attribute) => attribute.attribute_schema_key)
          );

          if (updateType === 'leads') {
            validateScopeFieldsAgainstAllowlist(scopePayload, leadAllowlist, 'lead');
            await supabase
              .from('agent_configurations')
              .update({ configuration: { scope: scopePayload } })
              .eq('workspace_id', workspaceId)
              .eq('agent_type', 'active_lead_monitor');
          } else if (updateType === 'deals' && pipelineId) {
            validateScopeFieldsAgainstAllowlist(scopePayload, dealAllowlist, 'deal');
            // Extract is_active flag from scopePayload (soft-disable feature)
            // Store is_active both in scope and at config level for easy filtering
            const isActive = scopePayload.is_active !== false; // Default to true if undefined
            const scopeWithActive = { ...scopePayload, is_active: isActive };
            await supabase
              .from('agent_configurations')
              .update({
                configuration: { scope: scopeWithActive, is_active: isActive },
              })
              .eq('workspace_id', workspaceId)
              .eq('agent_type', 'active_deal_guardian')
              .eq('pipeline_id', pipelineId);
          } else if (updateType === 'teams') {
            // Teams scope applies to ALL agents in the workspace
            // Use raw SQL to update JSONB in a single query instead of N+1 updates
            // This sets configuration.scope.teams for all configs in the workspace
            // @ts-expect-error - RPC function may not exist in types yet, fallback handles it
            const { error: updateError } = await supabase.rpc('update_team_scope_batch', {
              p_workspace_id: workspaceId,
              p_teams_scope: scopePayload,
            });

            // Fallback to individual updates if RPC doesn't exist
            if (updateError && updateError.code === '42883') {
              // function does not exist
              const { data: allConfigs, error: fetchError } = await supabase
                .from('agent_configurations')
                .select('id, configuration')
                .eq('workspace_id', workspaceId);

              if (fetchError) throw fetchError;

              // Batch updates using Promise.all for parallelism
              await Promise.all(
                (allConfigs || []).map((config) => {
                  const currentConfig = (config.configuration as Record<string, unknown>) || {};
                  const currentScope = (currentConfig.scope as Record<string, unknown>) || {};
                  const updatedScope = {
                    ...currentScope,
                    teams: scopePayload,
                  };

                  return supabase
                    .from('agent_configurations')
                    .update({ configuration: { ...currentConfig, scope: updatedScope } })
                    .eq('id', config.id);
                })
              );
            } else if (updateError) {
              throw updateError;
            }
          }
        });
      }

      const configs = await step.run('get-agent-configurations', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const { data, error } = await supabase
          .from('agent_configurations')
          .select('id, agent_type, configuration, pipeline_id')
          .eq('workspace_id', workspaceId);
        if (error) throw error;
        return data;
      });

      const leadsCount = await step.run('calculate-leads-count', async () => {
        const leadConfig = configs.find((c) => c.agent_type === 'active_lead_monitor');
        if (!leadConfig) return 0;
        const scope = (leadConfig.configuration as Record<string, unknown>).scope as Record<
          string,
          unknown
        >;
        const teams = scope.teams as Record<string, unknown> | undefined;
        const filters = buildActiveLeadFilters({
          active_statuses: scope.active_statuses as string[] | undefined,
          date_filters: scope.date_filters as Parameters<
            typeof buildActiveLeadFilters
          >[0]['date_filters'],
          custom_filters: scope.custom_filters as Parameters<
            typeof buildActiveLeadFilters
          >[0]['custom_filters'],
          team_ids: teams?.included_ids as string[] | undefined,
        });
        const result = await crm.searchContacts(toCanonicalFilterGroups(filters), ['id'], {
          limit: 1,
        });
        return result.total || 0;
      });

      const dealsCounts = await step.run('calculate-deals-counts', async () => {
        const dealConfigs = configs.filter((c) => c.agent_type === 'active_deal_guardian');
        let totalDeals = 0;
        for (const config of dealConfigs) {
          const configData = config.configuration as Record<string, unknown>;
          const scope = configData.scope as Record<string, unknown> | undefined;
          // Skip inactive pipelines (soft-disable feature)
          const isActive = configData.is_active !== false && scope?.is_active !== false;
          if (!isActive) {
            continue; // Don't count deals from deactivated pipelines
          }
          const scopeTeams = scope?.teams as Record<string, unknown> | undefined;
          const filters = buildActiveDealFilters({
            pipeline_id: config.pipeline_id || undefined,
            active_stages: scope?.active_stages as string[] | undefined,
            date_filters: scope?.date_filters as Parameters<
              typeof buildActiveDealFilters
            >[0]['date_filters'],
            custom_filters: scope?.custom_filters as Parameters<
              typeof buildActiveDealFilters
            >[0]['custom_filters'],
            team_ids: scopeTeams?.included_ids as string[] | undefined,
          });
          const result = await crm.searchDeals(toCanonicalFilterGroups(filters), ['id'], {
            limit: 1,
          });
          totalDeals += result.total || 0;
        }
        return totalDeals;
      });

      // Calculate TOTAL CRM counts (unfiltered) for display on Import Scope screen
      const totalCrmCounts = await step.run('calculate-total-crm-counts', async () => {
        // Get total leads in CRM (no filters)
        const leadsResult = await crm.searchContacts([], ['id'], { limit: 1 });
        const totalLeads = leadsResult.total || 0;

        // Get total deals in CRM (no filters)
        const dealsResult = await crm.searchDeals([], ['id'], { limit: 1 });
        const totalDeals = dealsResult.total || 0;

        return { totalLeads, totalDeals };
      });

      const attributes = await step.run('get-crm-attributes', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const { data, error } = await supabase
          .from('crm_attributes')
          .select(
            'id, attribute_schema_key, attribute_label, data_type, resource_type, options, is_filterable, supported_operators'
          )
          .eq('workspace_id', workspaceId)
          .eq('is_onboarding_visible', true);
        if (error) throw error;
        return data;
      });

      const teams = await step.run('get-teams', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const { data, error } = await supabase
          .from('teams')
          .select('crm_id, name')
          .eq('workspace_id', workspaceId);
        if (error) throw error;
        return data || [];
      });

      const onboardingCache = await step.run('build-onboarding-cache', async () => {
        const leadAttrs = attributes.filter((a) => a.resource_type === 'contact');
        const dealAttrs = attributes.filter((a) => a.resource_type === 'deal');
        const leadConfig = configs.find((c) => c.agent_type === 'active_lead_monitor');
        const dealConfigs = configs.filter((c) => c.agent_type === 'active_deal_guardian');
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const { data: pipelineAttr } = await supabase
          .from('crm_attributes')
          .select('options')
          .eq('workspace_id', workspaceId)
          .eq('attribute_schema_key', 'pipeline')
          .single();
        const pipelineOptions = toCanonicalCrmOptions(pipelineAttr?.options);
        return {
          status: 'complete',
          active_leads_count: leadsCount,
          active_deals_count: dealsCounts,
          // Add total CRM counts (unfiltered) for Import Scope display
          total_leads_count: totalCrmCounts.totalLeads,
          total_deals_count: totalCrmCounts.totalDeals,
          onboarding_cache: {
            attributes: { leads: leadAttrs, deals: dealAttrs },
            teams: teams.map((t) => ({ id: t.crm_id, name: t.name })),
            current_scope: {
              leads:
                ((leadConfig?.configuration as Record<string, unknown>)?.scope as Record<
                  string,
                  unknown
                >) || {},
              deals: {
                pipelines: dealConfigs.map((dc) => {
                  const opt = pipelineOptions.find((p) => p.value === dc.pipeline_id);
                  const configData = dc.configuration as Record<string, unknown>;
                  const scope = (configData.scope || {}) as Record<string, unknown>;
                  // Include is_active in onboarding_cache (default to true for backwards compatibility)
                  const isActive = configData.is_active !== false && scope.is_active !== false;
                  return {
                    pipeline_id: dc.pipeline_id,
                    label: opt?.label || dc.pipeline_id,
                    is_active: isActive,
                    ...scope,
                  };
                }),
              },
              teams: ((
                (leadConfig?.configuration as Record<string, unknown>)?.scope as Record<
                  string,
                  unknown
                >
              )?.teams as Record<string, unknown>) || {
                mode: 'all',
                included_ids: [],
              },
            },
          },
          meta: {
            generated_at: new Date().toISOString(),
            team_count: teams.length,
            config_items_processed: configs.length,
            version: executionContext === 'onboarding_recalculation' ? 'recalculation' : 'initial',
          },
        };
      });

      await step.run('update-onboarding-cache', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const { error } = await supabase
          .from('workspace_settings')
          .update({ onboarding_cache: onboardingCache as unknown as Json })
          .eq('workspace_id', workspaceId);
        if (error) throw error;
      });

      return { success: true, leadsCount, dealsCounts };
    } catch (error) {
      await sendErrorAlert(error as Error, { workspaceId, step: 'calculate-counts' });
      throw error;
    }
  }
);
