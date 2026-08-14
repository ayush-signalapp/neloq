import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

type IntegrationStatus = 'connected' | 'token_expired' | 'disconnected';

function getProviderDisplayName(provider: string | null | undefined): string {
  if (!provider) return 'CRM';
  const normalized = provider.trim().toLowerCase();
  if (normalized === 'hubspot') return 'HubSpot CRM';
  if (normalized === 'salesforce') return 'Salesforce CRM';
  return `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)} CRM`;
}

/**
 * GET /api/settings/integrations
 * Returns CRM integration metadata for Settings -> Integrations tab.
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const supabase = createRlsClient(auth.authToken);

    const [integrationsResult, workspaceSettingsResult, crmSyncStateResult] = await Promise.all([
      supabase
        .from('integrations')
        .select('provider, category, remote_id, is_active, expires_at, updated_at')
        .eq('workspace_id', auth.workspaceId)
        .order('updated_at', { ascending: false })
        .limit(20),
      supabase
        .from('workspace_settings')
        .select('last_nightly_sync_at')
        .eq('workspace_id', auth.workspaceId)
        .single(),
      supabase
        .from('crm_sync_state')
        .select('entity_type, pipeline_id, last_synced_at')
        .eq('workspace_id', auth.workspaceId)
        .order('last_synced_at', { ascending: false }),
    ]);

    if (integrationsResult.error) {
      console.error(
        '[settings/integrations] Error fetching integrations:',
        integrationsResult.error
      );
      return res.status(500).json({ error: 'Failed to fetch integrations' });
    }

    if (workspaceSettingsResult.error && workspaceSettingsResult.error.code !== 'PGRST116') {
      console.error(
        '[settings/integrations] Error fetching workspace settings:',
        workspaceSettingsResult.error
      );
      return res.status(500).json({ error: 'Failed to fetch workspace settings' });
    }

    if (crmSyncStateResult.error) {
      console.error(
        '[settings/integrations] Error fetching CRM sync state:',
        crmSyncStateResult.error
      );
      return res.status(500).json({ error: 'Failed to fetch CRM sync state' });
    }

    const integrations = integrationsResult.data || [];
    const integration =
      integrations.find((item) => item.category === 'crm' && item.is_active) ||
      integrations.find((item) => item.provider === 'hubspot' && item.is_active) ||
      integrations.find((item) => item.is_active) ||
      integrations.find((item) => item.category === 'crm') ||
      integrations.find((item) => item.provider === 'hubspot') ||
      integrations[0] ||
      null;

    if (!integration) {
      return res.status(200).json({ integration: null });
    }

    const nowMs = Date.now();
    const expiresAtMs = integration.expires_at ? new Date(integration.expires_at).getTime() : null;
    const isTokenExpired =
      typeof expiresAtMs === 'number' && !Number.isNaN(expiresAtMs) && expiresAtMs <= nowMs;
    const status: IntegrationStatus = integration.is_active
      ? isTokenExpired
        ? 'token_expired'
        : 'connected'
      : 'disconnected';

    const workspaceLastSyncedAt = workspaceSettingsResult.data?.last_nightly_sync_at || null;

    const crmSyncRows = crmSyncStateResult.data || [];
    const entitySyncMap = new Map<string, string>();
    for (const row of crmSyncRows) {
      if (!row.last_synced_at) continue;
      const current = entitySyncMap.get(row.entity_type);
      if (!current || new Date(row.last_synced_at).getTime() > new Date(current).getTime()) {
        entitySyncMap.set(row.entity_type, row.last_synced_at);
      }
    }

    const entitySync = Array.from(entitySyncMap.entries())
      .map(([entity_type, last_synced_at]) => ({ entity_type, last_synced_at }))
      .sort((a, b) => new Date(b.last_synced_at).getTime() - new Date(a.last_synced_at).getTime());

    const fallbackLastSyncedAt = crmSyncStateResult.data?.[0]?.last_synced_at || null;

    const lastSyncedAt = workspaceLastSyncedAt || fallbackLastSyncedAt;
    const lastSyncedMs = lastSyncedAt ? new Date(lastSyncedAt).getTime() : null;
    const isSyncStale =
      typeof lastSyncedMs === 'number'
        ? !Number.isNaN(lastSyncedMs) && nowMs - lastSyncedMs > 24 * 60 * 60 * 1000
        : false;

    return res.status(200).json({
      integration: {
        provider: integration.provider,
        display_name: getProviderDisplayName(integration.provider),
        portal_id: integration.remote_id,
        is_active: integration.is_active,
        status,
        connected_at: integration.updated_at,
        last_synced_at: lastSyncedAt,
        is_sync_stale: isSyncStale,
        entity_sync: entitySync,
        expires_at: integration.expires_at,
      },
    });
  } catch (error) {
    console.error('[settings/integrations] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
