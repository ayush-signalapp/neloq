import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

type TimeRange = '3' | '6' | '12' | 'all';

function parseTimeRange(raw: unknown): TimeRange | null {
  if (typeof raw !== 'string') return null;
  if (raw === '3' || raw === '6' || raw === '12' || raw === 'all') return raw;
  return null;
}

function getMonthRangeStart(monthCount: number): string {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (monthCount - 1), 1));
  return start.toISOString().slice(0, 10);
}

/**
 * GET /api/outcomes/active-monitoring?agent_type=active_deal_guardian&time_range=12&pipeline_id=123
 *
 * Returns pre-computed monthly outcome snapshots for active monitoring (Atlas/Iris).
 * Includes the "monitored" count (unique entities analyzed, not just flagged).
 *
 * Query params:
 * - agent_type: 'active_deal_guardian' | 'active_lead_monitor' (required)
 * - time_range: '3' | '6' | '12' | 'all' (optional)
 * - pipeline_id: string (optional, Atlas only — if omitted, returns "All Pipelines" aggregate)
 * - limit: number (optional, max 120)
 *
 * Response:
 * {
 *   outcomes: Array<{ ... }>,
 *   pipelines: Array<{ id: string; name: string }> (only for active_deal_guardian)
 * }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const agentType = req.query.agent_type as string;
    const rawTimeRange = req.query.time_range;
    const timeRange = parseTimeRange(rawTimeRange);
    const pipelineId = req.query.pipeline_id as string | undefined;

    if (rawTimeRange && !timeRange) {
      return res.status(400).json({ error: 'Invalid time_range. Must be 3, 6, 12, or all.' });
    }

    const parsedLimit = parseInt(req.query.limit as string, 10);
    const hasExplicitLimit = Number.isFinite(parsedLimit) && parsedLimit > 0;

    if (!agentType || !['active_deal_guardian', 'active_lead_monitor'].includes(agentType)) {
      return res.status(400).json({
        error: 'Invalid agent_type. Must be active_deal_guardian or active_lead_monitor.',
      });
    }

    const supabase = createRlsClient(auth.authToken);

    // Type assertion needed because Supabase types may not include this table yet
    let query = (supabase as any)
      .from('monthly_outcome_snapshots')
      .select('*')
      .eq('workspace_id', workspaceId)
      .eq('agent_type', agentType)
      .order('month_start', { ascending: false });

    // Pipeline filter: specific pipeline or aggregate (NULL)
    if (pipelineId) {
      query = query.eq('pipeline_id', pipelineId);
    } else {
      query = query.is('pipeline_id', null);
    }

    if (timeRange && timeRange !== 'all') {
      query = query.gte('month_start', getMonthRangeStart(parseInt(timeRange, 10)));
    }

    if (hasExplicitLimit) {
      query = query.limit(Math.min(parsedLimit, 120));
    } else if (timeRange !== 'all') {
      const fallbackLimit = timeRange ? parseInt(timeRange, 10) : 12;
      query = query.limit(fallbackLimit);
    }

    const { data, error } = await query;

    if (error) {
      console.error('[Outcomes Active Monitoring] Query failed:', error);
      return res.status(500).json({ error: 'Failed to fetch monthly outcomes' });
    }

    // Fetch available pipelines for the dropdown (Atlas only)
    let pipelines: Array<{ id: string; name: string }> = [];
    if (agentType === 'active_deal_guardian') {
      const { data: pipelineAttr } = await supabase
        .from('crm_attributes')
        .select('options')
        .eq('workspace_id', workspaceId)
        .eq('attribute_schema_key', 'pipeline')
        .eq('resource_type', 'deal')
        .single();

      const rawOptions = (pipelineAttr?.options as any[]) || [];
      pipelines = rawOptions
        .map((opt: any) => ({
          id: String(opt?.value ?? opt?.id ?? ''),
          name: opt?.attribute_label || opt?.label || opt?.name || String(opt?.value ?? ''),
        }))
        .filter((p) => p.id);

      // Filter to only pipelines that have agent_configurations
      const { data: configuredConfigs } = await supabase
        .from('agent_configurations')
        .select('pipeline_id')
        .eq('workspace_id', workspaceId)
        .eq('agent_type', agentType);

      const configuredPipelineIds = [
        ...new Set(((configuredConfigs as any[]) || []).map((c) => c.pipeline_id).filter(Boolean)),
      ] as string[];

      if (configuredPipelineIds.length > 0) {
        pipelines = pipelines.filter((p) => configuredPipelineIds.includes(p.id));
      }
    }

    return res.status(200).json({
      outcomes: ((data || []) as any[]).map((row) => ({
        id: row.id,
        monthYear: row.month_year,
        monthStart: row.month_start,
        isCurrentMonth: row.is_current_month,
        // Discovery metrics
        monitored: row.monitored || 0,
        flagged: row.flagged,
        dismissed: row.dismissed,
        // Outcome metrics (renamed for clarity)
        notified: row.notified,
        progressed: row.progressed,
        engaged: row.engaged || 0,
        won: row.won,
        noChange: row.no_activity, // renamed from no_activity
        pending: row.still_flagged, // renamed from still_flagged
        // Revenue
        totalValueFlagged: row.total_value_flagged,
        totalValueWon: row.total_value_won,
        lastComputedAt: row.last_computed_at,
        // Pipeline info
        pipelineId: row.pipeline_id || null,
        pipelineName: row.pipeline_name || null,
      })),
      pipelines,
    });
  } catch (err) {
    console.error('[Outcomes Active Monitoring] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
