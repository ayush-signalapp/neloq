import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../../_lib/api-handler.js';
import { createRlsClient } from '../../_lib/supabase/client.js';
import { normalizeRuleSetConfig } from '../../_lib/agents/resurrection/normalize-rule-set.js';

interface SaveChangesPayload {
  agent_type: 'phoenix' | 'ember';
  updates: Array<{
    id: string;
    name: string;
    is_modified?: boolean;
    config: any;
  }>;
  inserts: Array<{
    client_id: string;
    name: string;
    is_preset: boolean;
    preset_id?: string | null;
    enabled?: boolean;
    is_modified?: boolean;
    config: any;
  }>;
  selected_client_id: string;
}

async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const payload = req.body as SaveChangesPayload;

    if (
      !payload?.agent_type ||
      (payload.agent_type !== 'phoenix' && payload.agent_type !== 'ember')
    ) {
      return res.status(400).json({ error: 'Invalid agent_type' });
    }

    const supabase = createRlsClient(auth.authToken);

    const { data: requester, error: requesterError } = await supabase
      .from('users')
      .select('role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (requesterError || !requester) {
      return res.status(403).json({ error: 'User not found in workspace' });
    }

    if (requester.role !== 'admin' && requester.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only admins can modify rule sets' });
    }

    const { data: integration } = await supabase
      .from('integrations')
      .select('provider')
      .eq('workspace_id', auth.workspaceId)
      .eq('is_active', true)
      .in('provider', ['hubspot', 'pipedrive', 'salesforce'])
      .or('category.eq.crm,category.is.null')
      .single();
    const crmProvider = integration?.provider ?? null;
    const entityType = payload.agent_type === 'phoenix' ? 'deal' : 'lead';

    // Resolve agent configuration for this workspace
    const agentType = payload.agent_type === 'phoenix' ? 'deal_resurrection' : 'lead_resurrection';
    const { data: agentConfig, error: configError } = await supabase
      .from('agent_configurations')
      .select('id')
      .eq('workspace_id', auth.workspaceId)
      .eq('agent_type', agentType)
      .single();

    if (configError || !agentConfig) {
      return res.status(404).json({ error: 'Agent configuration not found' });
    }

    for (const update of payload.updates || []) {
      if (!update.id) continue;
      const { error: updateError } = await supabase
        .from('resurrection_rule_sets')
        .update({
          name: update.name,
          is_modified: update.is_modified ?? false,
          config: normalizeRuleSetConfig(update.config, { provider: crmProvider, entityType }),
        })
        .eq('id', update.id)
        .eq('agent_configuration_id', agentConfig.id);

      if (updateError) {
        console.error('[rule-sets/save-changes] Failed to update rule set:', updateError);
        return res.status(500).json({ error: 'Failed to update rule set' });
      }
    }

    const insertedMappings: Array<{ client_id: string; id: string }> = [];
    for (const insert of payload.inserts || []) {
      if (!insert.client_id) continue;
      const { data: inserted, error: insertError } = await supabase
        .from('resurrection_rule_sets')
        .insert({
          workspace_id: auth.workspaceId,
          agent_configuration_id: agentConfig.id,
          name: insert.name,
          is_preset: insert.is_preset,
          preset_id: insert.preset_id ?? null,
          enabled: insert.enabled !== false,
          is_modified: insert.is_modified ?? false,
          config: normalizeRuleSetConfig(insert.config, { provider: crmProvider, entityType }),
        })
        .select('id')
        .single();

      if (insertError || !inserted) {
        console.error('[rule-sets/save-changes] Failed to insert rule set:', insertError);
        return res.status(500).json({ error: 'Failed to insert rule set' });
      }
      insertedMappings.push({ client_id: insert.client_id, id: inserted.id });
    }

    let selectedRuleSetId: string | null = null;
    const selectedClientId = payload.selected_client_id;
    const insertedMatch = insertedMappings.find((m) => m.client_id === selectedClientId);
    if (insertedMatch) {
      selectedRuleSetId = insertedMatch.id;
    } else if (selectedClientId) {
      selectedRuleSetId = selectedClientId;
    }

    return res.status(200).json({
      success: true,
      inserted_mappings: insertedMappings,
      selected_rule_set_id: selectedRuleSetId,
    });
  } catch (error) {
    console.error('[rule-sets/save-changes] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
