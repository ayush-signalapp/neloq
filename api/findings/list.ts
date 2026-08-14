import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { queryFindings, parseFilterList } from '../_lib/findings/query.js';

/**
 * GET /api/findings/list
 *
 * Returns paginated findings with various filter options.
 *
 * Query params:
 * - agent_type: 'active_deal_guardian' | 'active_lead_monitor' | 'deal_resurrection' | 'lead_resurrection'
 * - month?: '2026-01-01' (for active monitoring drill-down)
 * - cohort_id?: uuid (for resurrection drill-down)
 * - signal?: 'at_risk' | 'stalled' | 'resurface' (comma-separated)
 * - teams?: team ids (comma-separated)
 * - pipeline?: pipeline ids (comma-separated, deal guardian only)
 * - outcome?: outcome values (comma-separated: still_flagged,no_activity,engaged,progressed,won,reopened,dismissed)
 * - page?: number (default 1)
 * - page_size?: number (default 25, max 100)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const agentType = req.query.agent_type as string;
    const month = req.query.month as string | undefined;
    const cohortId = req.query.cohort_id as string | undefined;
    const signalParam = req.query.signal as string | undefined;
    const teamFilters = parseFilterList(req.query.teams || req.query.team);
    const pipelineFilters = parseFilterList(req.query.pipeline || req.query.pipelines);
    const outcomeFilters = parseFilterList(req.query.outcome);

    // Pagination params
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(req.query.page_size as string) || 25, 1), 100);

    const signals = signalParam ? signalParam.split(',') : undefined;

    // Fetch all matching findings (sorted by outcome priority, then value)
    const result = await queryFindings({
      authToken: auth.authToken,
      workspaceId,
      agentType,
      month,
      cohortId,
      signals,
      teamFilters,
      pipelineFilters,
      outcomeFilters,
    });

    // Paginate
    const totalCount = result.findings.length;
    const totalPages = Math.ceil(totalCount / pageSize);
    const startIndex = (page - 1) * pageSize;
    const paginatedFindings = result.findings.slice(startIndex, startIndex + pageSize);

    return res.status(200).json({
      findings: paginatedFindings,
      totalCount,
      page,
      pageSize,
      totalPages,
      teams: result.teams,
      pipelines: result.pipelines,
    });
  } catch (err) {
    console.error('[Findings List] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
