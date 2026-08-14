import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient, createServiceRoleClient } from '../_lib/supabase/client.js';
import { inngest } from '../_lib/inngest.js';
import { normalizeRuleSetConfig } from '../_lib/agents/resurrection/normalize-rule-set.js';
import {
  SettingsAgentsTogglePayloadSchema,
  SettingsAgentsUpdatePayloadSchema,
  type SettingsAgentsTogglePayload,
} from '../_lib/contracts/settings-agents.js';

/**
 * GET /api/settings/agents
 * Returns agent configurations and rules
 *
 * PUT /api/settings/agents
 * Updates agent configurations (delegates to Inngest)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  if (req.method === 'GET') {
    return handleGetAgents(req, res, auth);
  } else if (req.method === 'PUT') {
    return handleUpdateAgents(req, res, auth);
  } else {
    return res.status(405).json({ error: 'Method not allowed' });
  }
}

export default withApiHandler({ methods: ['GET', 'PUT'], auth: 'required' }, handler);

/**
 * GET handler - fetch agent configurations and rules
 */
async function handleGetAgents(
  req: VercelRequest,
  res: VercelResponse,
  auth: { workspaceId: string; user: { id: string; email: string }; authToken: string }
) {
  try {
    const supabase = createRlsClient(auth.authToken);

    // Fetch agent configurations
    const { data: configurations, error: configError } = await supabase
      .from('agent_configurations')
      .select('id, agent_type, pipeline_id, configuration, signals_to_watch, updated_at')
      .eq('workspace_id', auth.workspaceId)
      .order('created_at', { ascending: true });

    if (configError) {
      console.error('[settings/agents] Error fetching configurations:', configError);
      return res.status(500).json({ error: 'Failed to fetch agent configurations' });
    }

    // Fetch active agent rules
    const { data: activeRules, error: rulesError } = await supabase
      .from('active_agent_rules')
      .select('*')
      .eq('workspace_id', auth.workspaceId)
      .order('created_at', { ascending: true });

    if (rulesError) {
      console.error('[settings/agents] Error fetching active rules:', rulesError);
      return res.status(500).json({ error: 'Failed to fetch active agent rules' });
    }

    // Fetch resurrection rule sets
    const { data: resurrectionRules, error: resRulesError } = await supabase
      .from('resurrection_rule_sets')
      .select(
        'id, agent_configuration_id, name, enabled, is_preset, preset_id, is_modified, config, created_at, updated_at'
      )
      .eq('workspace_id', auth.workspaceId)
      .order('created_at', { ascending: true });

    if (resRulesError) {
      console.error('[settings/agents] Error fetching resurrection rules:', resRulesError);
      return res.status(500).json({ error: 'Failed to fetch resurrection rules' });
    }

    // Organize data by agent type for easier frontend consumption
    const leadMonitorConfig = configurations?.find((c) => c.agent_type === 'active_lead_monitor');
    const dealGuardianConfigs =
      configurations?.filter((c) => c.agent_type === 'active_deal_guardian') || [];
    const phoenixConfig = configurations?.find((c) => c.agent_type === 'deal_resurrection');
    const emberConfig = configurations?.find((c) => c.agent_type === 'lead_resurrection');

    // Get rules for each config
    const leadMonitorRules = activeRules?.filter((r) => r.agent_id === leadMonitorConfig?.id) || [];
    const dealGuardianRules = new Map<
      string,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      any[]
    >();
    for (const config of dealGuardianConfigs) {
      const rules = activeRules?.filter((r) => r.agent_id === config.id) || [];
      dealGuardianRules.set(config.id, rules);
    }

    const normalizedResurrectionRules =
      resurrectionRules?.map((rule) => ({
        ...rule,
        config: normalizeRuleSetConfig(rule.config),
      })) || [];

    const phoenixRuleSets = normalizedResurrectionRules.filter(
      (r) => r.agent_configuration_id === phoenixConfig?.id
    );
    const emberRuleSets = normalizedResurrectionRules.filter(
      (r) => r.agent_configuration_id === emberConfig?.id
    );

    return res.status(200).json({
      configurations: configurations || [],
      active_rules: activeRules || [],
      resurrection_rules: normalizedResurrectionRules,
      // Organized view
      organized: {
        lead_monitor: leadMonitorConfig
          ? {
              config: leadMonitorConfig,
              rules: leadMonitorRules,
              is_enabled:
                (leadMonitorConfig.configuration as { is_active?: boolean } | null)?.is_active ??
                false,
            }
          : null,
        deal_guardians: dealGuardianConfigs.map((config) => ({
          config,
          rules: dealGuardianRules.get(config.id) || [],
          is_enabled: (config.configuration as { is_active?: boolean } | null)?.is_active ?? false,
        })),
        phoenix: phoenixConfig
          ? {
              config: phoenixConfig,
              rule_sets: phoenixRuleSets,
            }
          : null,
        ember: emberConfig
          ? {
              config: emberConfig,
              rule_sets: emberRuleSets,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('[settings/agents] GET Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

/**
 * PUT handler - update agent configurations via Inngest
 */
async function handleUpdateAgents(
  req: VercelRequest,
  res: VercelResponse,
  auth: { workspaceId: string; user: { id: string; email: string }; authToken: string }
) {
  try {
    const supabase = createRlsClient(auth.authToken);

    // Verify user belongs to this workspace
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (userError || !user) {
      return res.status(403).json({ error: 'User not found in workspace' });
    }

    const fullPayloadResult = SettingsAgentsUpdatePayloadSchema.safeParse(req.body);
    if (!fullPayloadResult.success) {
      const quickToggleResult = SettingsAgentsTogglePayloadSchema.safeParse(req.body);
      if (!quickToggleResult.success) {
        return res.status(400).json({
          error: 'Invalid request payload',
          details: fullPayloadResult.error.errors,
        });
      }

      await applyQuickAgentToggle(auth.workspaceId, quickToggleResult.data, supabase);
      return res.status(200).json({
        success: true,
        message: 'Agent state updated',
        mode: 'direct',
      });
    }

    const payload = fullPayloadResult.data;

    // Send to Inngest for processing (reuse existing function)
    const { ids } = await inngest.send({
      name: 'crm/save-agent-rules',
      data: {
        workspaceId: auth.workspaceId,
        payload,
      },
    });

    return res.status(202).json({
      success: true,
      message: 'Agent configuration update queued',
      event_id: ids[0],
      mode: 'queued',
    });
  } catch (error) {
    console.error('[settings/agents] PUT Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

async function applyQuickAgentToggle(
  workspaceId: string,
  payload: SettingsAgentsTogglePayload,
  supabase: ReturnType<typeof createRlsClient>
) {
  const updates: Array<{
    agentType: 'active_lead_monitor' | 'active_deal_guardian';
    isActive: boolean;
  }> = [];

  if (payload.agents.lead_monitor_enabled !== undefined) {
    updates.push({
      agentType: 'active_lead_monitor',
      isActive: payload.agents.lead_monitor_enabled,
    });
  }
  if (payload.agents.deal_guardian_enabled !== undefined) {
    updates.push({
      agentType: 'active_deal_guardian',
      isActive: payload.agents.deal_guardian_enabled,
    });
  }

  // Track which agents transition from OFF → ON (for re-sync dispatch)
  const agentsJustEnabled: Array<{
    agentType: 'active_lead_monitor' | 'active_deal_guardian';
    configIds: string[];
  }> = [];

  for (const update of updates) {
    const { data: configs, error: fetchError } = await supabase
      .from('agent_configurations')
      .select('id, configuration')
      .eq('workspace_id', workspaceId)
      .eq('agent_type', update.agentType);

    if (fetchError) {
      throw fetchError;
    }

    // Capture previous state before updating
    const wasActive = (configs || []).some(
      (c) => (c.configuration as Record<string, unknown> | null)?.is_active
    );

    const updateResults = await Promise.all(
      (configs || []).map((config) => {
        const currentConfiguration =
          config.configuration && typeof config.configuration === 'object'
            ? (config.configuration as Record<string, unknown>)
            : {};

        return supabase
          .from('agent_configurations')
          .update({
            configuration: {
              ...currentConfiguration,
              is_active: update.isActive,
            },
          })
          .eq('id', config.id);
      })
    );

    for (const result of updateResults) {
      if (result.error) {
        throw result.error;
      }
    }

    // Track OFF → ON transitions
    if (update.isActive && !wasActive) {
      agentsJustEnabled.push({
        agentType: update.agentType,
        configIds: (configs || []).map((c) => c.id),
      });
    }
  }

  // Dispatch per-agent re-sync for agents that just transitioned OFF → ON (post-onboarding only)
  if (agentsJustEnabled.length > 0) {
    const serviceClient = createServiceRoleClient();
    const { data: wsSettings } = await serviceClient
      .from('workspace_settings')
      .select('onboarding_step, initial_sync_status')
      .eq('workspace_id', workspaceId)
      .single();

    const isPostOnboarding =
      (wsSettings as Record<string, unknown>)?.onboarding_step === 'completed' &&
      (wsSettings as Record<string, unknown>)?.initial_sync_status === 'completed';

    if (isPostOnboarding) {
      const resyncEvents: Array<{ name: string; data: Record<string, unknown> }> = [];

      for (const agent of agentsJustEnabled) {
        const eventName =
          agent.agentType === 'active_lead_monitor' ? 'iris/initial-sync' : 'atlas/initial-sync';

        for (const configId of agent.configIds) {
          resyncEvents.push({
            name: eventName,
            data: { workspaceId, agentConfigurationId: configId },
          });
        }
      }

      if (resyncEvents.length > 0) {
        await inngest.send(resyncEvents);
      }
    }
  }
}
