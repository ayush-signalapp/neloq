import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

type TimeRange = '3' | '6' | '12' | 'all';

function parseTimeRange(raw: unknown): TimeRange | null {
  if (typeof raw !== 'string') return null;
  if (raw === '3' || raw === '6' || raw === '12' || raw === 'all') return raw;
  return null;
}

function getTimeRangeStartIso(monthCount: number): string {
  const now = new Date();
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (monthCount - 1), 1, 0, 0, 0, 0)
  );
  return start.toISOString();
}

/**
 * GET /api/outcomes/resurrection?agent_type=deal_resurrection&time_range=12
 *
 * Returns resurrection outcome snapshots with cohort info.
 *
 * Query params:
 * - agent_type: 'deal_resurrection' | 'lead_resurrection' (required)
 * - time_range: '3' | '6' | '12' | 'all' (optional)
 * - limit: number (optional, max 200)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const agentType = req.query.agent_type as string;
    const rawTimeRange = req.query.time_range;
    const timeRange = parseTimeRange(rawTimeRange);

    if (rawTimeRange && !timeRange) {
      return res.status(400).json({ error: 'Invalid time_range. Must be 3, 6, 12, or all.' });
    }

    const parsedLimit = parseInt(req.query.limit as string, 10);
    const hasExplicitLimit = Number.isFinite(parsedLimit) && parsedLimit > 0;

    if (!agentType || !['deal_resurrection', 'lead_resurrection'].includes(agentType)) {
      return res
        .status(400)
        .json({ error: 'Invalid agent_type. Must be deal_resurrection or lead_resurrection.' });
    }

    const supabase = createRlsClient(auth.authToken);

    // Type assertion needed because Supabase types may not include this table yet
    let query = (supabase as any)
      .from('resurrection_outcome_snapshots')
      .select('*')
      .eq('workspace_id', workspaceId)
      .eq('agent_type', agentType)
      .order('run_date', { ascending: false });

    if (timeRange && timeRange !== 'all') {
      query = query.gte('run_date', getTimeRangeStartIso(parseInt(timeRange, 10)));
    }

    if (hasExplicitLimit) {
      query = query.limit(Math.min(parsedLimit, 200));
    } else if (!timeRange) {
      // Backward-compatible default for older callers.
      query = query.limit(20);
    }

    const { data, error } = await query;

    if (error) {
      console.error('[Outcomes Resurrection] Query failed:', error);
      return res.status(500).json({ error: 'Failed to fetch resurrection outcomes' });
    }

    return res.status(200).json({
      runs: ((data || []) as any[]).map((row) => ({
        id: row.id,
        cohortId: row.resurrection_cohort_id,
        agentRunId: row.agent_run_id,
        cohortName: row.cohort_name,
        runDate: row.run_date,
        // Discovery metrics
        analyzedCount: row.analyzed_count,
        opportunities: row.opportunities,
        dismissed: row.dismissed,
        // Outcome metrics
        notified: row.notified,
        engaged: row.engaged,
        reopened: row.reopened,
        won: row.won,
        noActivity: row.no_activity || 0,
        // Revenue
        totalValueAnalyzed: row.total_value_analyzed,
        totalValueWon: row.total_value_won,
        // Status
        status: row.status,
        progressPercent: row.progress_percent,
        lastComputedAt: row.last_computed_at,
      })),
    });
  } catch (err) {
    console.error('[Outcomes Resurrection] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
