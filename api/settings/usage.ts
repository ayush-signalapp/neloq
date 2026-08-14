import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient, createServiceRoleClient } from '../_lib/supabase/client.js';
import { Database } from '../_lib/types/database.js';

const ACTIVE_AGENT_TYPES = ['active_lead_monitor', 'active_deal_guardian'] as const;
const RESURRECTION_AGENT_TYPES = ['deal_resurrection', 'lead_resurrection'] as const;
const PAGE_SIZE = 1000;

type SupabaseClient = ReturnType<typeof createRlsClient>;
type AgentConfigRow = Database['public']['Tables']['agent_configurations']['Row'];

function sumProcessedFromRows(rows: Array<{ records_processed: number | null }>): number {
  return rows.reduce((sum, row) => sum + (row.records_processed || 0), 0);
}

async function sumRecordsProcessedByConfigIds(
  supabase: SupabaseClient,
  workspaceId: string,
  configIds: string[],
  periodStartIso: string,
  periodEndExclusiveIso: string
): Promise<number> {
  if (configIds.length === 0) return 0;

  let from = 0;
  let total = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;

    const { data, error } = await supabase
      .from('agent_runs')
      .select('records_processed')
      .eq('workspace_id', workspaceId)
      .in('agent_configuration_id', configIds)
      .gte('created_at', periodStartIso)
      .lt('created_at', periodEndExclusiveIso)
      .gt('records_processed', 0)
      .range(from, to);

    if (error) {
      throw new Error(`Failed to fetch agent runs: ${error.message}`);
    }

    const rows = data || [];
    total += sumProcessedFromRows(rows);

    if (rows.length < PAGE_SIZE) {
      break;
    }

    from += PAGE_SIZE;
  }

  return total;
}

/**
 * GET /api/settings/usage
 * Returns usage data for current billing period
 *
 * Response:
 * - current_period: { start, end }
 * - active_agents: { used, limit, percentage }
 * - resurrection: { used, limit, percentage }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const supabase = createRlsClient(auth.authToken);
    const serviceSupabase = createServiceRoleClient();

    // Current billing period = current calendar month.
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const periodEndExclusive = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const periodStartIso = periodStart.toISOString();
    const periodEndExclusiveIso = periodEndExclusive.toISOString();

    // Fetch workspace limits.
    const { data: workspace, error: workspaceError } = await supabase
      .from('workspaces')
      .select('active_agent_limit, resurrection_limit')
      .eq('id', auth.workspaceId)
      .single();

    if (workspaceError) {
      console.error('[settings/usage] Error fetching workspace:', workspaceError);
      return res.status(500).json({ error: 'Failed to fetch workspace limits' });
    }

    // Defaults if not set.
    const activeAgentLimit = workspace?.active_agent_limit ?? 5000;
    const resurrectionLimit = workspace?.resurrection_limit ?? 2000;

    // Period date strings persisted to workspace_usage.
    const periodStartStr = periodStart.toISOString().split('T')[0];
    const periodEndStr = periodEnd.toISOString().split('T')[0];

    // Source of truth:
    // - Active usage: sum(records_processed) for Atlas + Iris runs in period.
    // - Resurrection usage: sum(records_processed) for Phoenix + Ember runs in period.
    // This counts reruns repeatedly (intended for resurrection).
    const { data: agentConfigs, error: configError } = await supabase
      .from('agent_configurations')
      .select('id, agent_type')
      .eq('workspace_id', auth.workspaceId);

    if (configError) {
      console.error('[settings/usage] Error fetching agent configurations:', configError);
      return res.status(500).json({ error: 'Failed to fetch agent configurations' });
    }

    const activeConfigIds = (agentConfigs || [])
      .filter((config: Pick<AgentConfigRow, 'id' | 'agent_type'>) =>
        ACTIVE_AGENT_TYPES.includes(config.agent_type as (typeof ACTIVE_AGENT_TYPES)[number])
      )
      .map((config: Pick<AgentConfigRow, 'id'>) => config.id);

    const resurrectionConfigIds = (agentConfigs || [])
      .filter((config: Pick<AgentConfigRow, 'id' | 'agent_type'>) =>
        RESURRECTION_AGENT_TYPES.includes(
          config.agent_type as (typeof RESURRECTION_AGENT_TYPES)[number]
        )
      )
      .map((config: Pick<AgentConfigRow, 'id'>) => config.id);

    const [activeUsed, resurrectionUsed] = await Promise.all([
      sumRecordsProcessedByConfigIds(
        supabase,
        auth.workspaceId,
        activeConfigIds,
        periodStartIso,
        periodEndExclusiveIso
      ),
      sumRecordsProcessedByConfigIds(
        supabase,
        auth.workspaceId,
        resurrectionConfigIds,
        periodStartIso,
        periodEndExclusiveIso
      ),
    ]);

    // Keep workspace_usage updated for analytics/visibility, but do not rely on stale cache for response.
    // workspace_usage is intended to be maintained by backend jobs/servers (not end-user clients).
    // Use service role to avoid relying on RLS INSERT/UPDATE policies for authenticated users.
    const { error: usageUpsertError } = await serviceSupabase.from('workspace_usage').upsert(
      {
        workspace_id: auth.workspaceId,
        period_start: periodStartStr,
        period_end: periodEndStr,
        active_agent_unique_records: activeUsed,
        resurrection_run_records: resurrectionUsed,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'workspace_id,period_start' }
    );

    if (usageUpsertError) {
      console.error('[settings/usage] Error upserting workspace usage:', usageUpsertError);
      // Do not fail the response if cache write fails.
    }

    const activePercentage =
      activeAgentLimit > 0 ? Math.round((activeUsed / activeAgentLimit) * 100) : 0;
    const resurrectionPercentage =
      resurrectionLimit > 0 ? Math.round((resurrectionUsed / resurrectionLimit) * 100) : 0;

    return res.status(200).json({
      current_period: {
        start: periodStartStr,
        end: periodEndStr,
      },
      active_agents: {
        used: activeUsed,
        limit: activeAgentLimit,
        percentage: activePercentage,
      },
      resurrection: {
        used: resurrectionUsed,
        limit: resurrectionLimit,
        percentage: resurrectionPercentage,
      },
    });
  } catch (error) {
    console.error('[settings/usage] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
