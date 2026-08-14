import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

/**
 * GET /api/findings
 *
 * Fetch findings for a workspace with optional filters.
 *
 * Query Parameters:
 * - status: 'active' | 'dismissed' | 'resolved' | 'archived' (default: 'active')
 * - confidence_tier: 'high' | 'medium' | 'low'
 * - signal_category: string (e.g., 'at_risk', 'stalled', etc.) - uses current_signal_category column
 * - entity_type: 'deal' | 'lead'
 * - limit: number (default: 50, max: 100)
 * - offset: number (default: 0)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;

    // Parse query parameters
    const {
      status = 'active',
      confidence_tier,
      signal_category,
      entity_type,
      limit = '50',
      offset = '0',
      month,
    } = req.query;

    const limitNum = Math.min(parseInt(limit as string, 10) || 50, 100);
    const offsetNum = parseInt(offset as string, 10) || 0;

    // Create Supabase client
    const supabase = createRlsClient(auth.authToken);

    // Build query
    let query = supabase
      .from('findings')
      .select(
        `
        *,
        deals:deal_id (
          id,
          deal_name,
          amount,
          stage,
          pipeline,
          owner_id
        ),
        leads:lead_id (
          id,
          full_name,
          company_name,
          status,
          owner_id
        ),
        agent_configurations:agent_configuration_id (
          id,
          agent_type
        )
      `,
        { count: 'exact' }
      )
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .range(offsetNum, offsetNum + limitNum - 1);

    // Optional month filter (YYYY-MM-01)
    if (month) {
      const monthStart = new Date(month as string);
      if (!Number.isNaN(monthStart.getTime())) {
        const nextMonthStart = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1);
        const monthStartStr = monthStart.toISOString().slice(0, 10);
        const nextMonthStr = nextMonthStart.toISOString().slice(0, 10);
        query = query
          .gte('flagged_month_start', monthStartStr)
          .lt('flagged_month_start', nextMonthStr);
      }
    }

    // Apply filters
    if (status) {
      query = query.eq('status', status as string);
    }

    if (confidence_tier) {
      query = query.eq('confidence_tier', confidence_tier as string);
    }

    if (signal_category) {
      query = query.eq('current_signal_category', signal_category as string);
    }

    if (entity_type) {
      query = query.eq('entity_type', entity_type as string);
    }

    const { data: findings, error, count } = await query;

    if (error) {
      console.error('Error fetching findings:', error);
      return res.status(500).json({
        error: 'Database error',
        message: 'Failed to fetch findings',
      });
    }

    // Calculate summary stats
    let statsQuery = supabase
      .from('findings')
      .select('status, confidence_tier, current_signal_category')
      .eq('workspace_id', workspaceId);

    if (month) {
      const monthStart = new Date(month as string);
      if (!Number.isNaN(monthStart.getTime())) {
        const nextMonthStart = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1);
        const monthStartStr = monthStart.toISOString().slice(0, 10);
        const nextMonthStr = nextMonthStart.toISOString().slice(0, 10);
        statsQuery = statsQuery
          .gte('flagged_month_start', monthStartStr)
          .lt('flagged_month_start', nextMonthStr);
      }
    }

    const { data: stats } = await statsQuery;

    // Group by current_signal_category
    const categoryCount: Record<string, number> = {};
    (stats || []).forEach((f: any) => {
      if (f.current_signal_category) {
        categoryCount[f.current_signal_category] =
          (categoryCount[f.current_signal_category] || 0) + 1;
      }
    });

    const summary = {
      total: count || 0,
      by_status: {
        active: stats?.filter((f) => f.status === 'active').length || 0,
        dismissed: stats?.filter((f) => f.status === 'dismissed').length || 0,
        resolved: stats?.filter((f) => f.status === 'resolved').length || 0,
      },
      by_confidence: {
        high: stats?.filter((f) => f.confidence_tier === 'high').length || 0,
        medium: stats?.filter((f) => f.confidence_tier === 'medium').length || 0,
        low: stats?.filter((f) => f.confidence_tier === 'low').length || 0,
      },
      by_signal_category: categoryCount,
    };

    return res.status(200).json({
      findings: findings || [],
      summary,
      pagination: {
        total: count || 0,
        limit: limitNum,
        offset: offsetNum,
        has_more: (count || 0) > offsetNum + limitNum,
      },
    });
  } catch (error) {
    console.error('Unexpected error:', error);
    return res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred',
    });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
