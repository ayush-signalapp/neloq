import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

/**
 * GET /api/cohort-snapshots/recommendation
 *
 * Fetch the current AI recommendation for cohort selection.
 *
 * Query Parameters:
 * - agent_type: 'phoenix' | 'ember' (required)
 *
 * Response:
 * {
 *   cohort: CohortRecommendation | null,
 *   suggested_rule_sets: RuleSetSuggestion[],
 *   queue_position: number,
 *   queue_total: number
 * }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;

    // Parse query parameters
    const { agent_type } = req.query;

    // Validate required parameters
    if (!agent_type) {
      return res.status(400).json({
        error: 'Missing required parameter: agent_type',
      });
    }

    // Validate agent_type
    if (agent_type !== 'phoenix' && agent_type !== 'ember') {
      return res.status(400).json({ error: 'agent_type must be "phoenix" or "ember"' });
    }

    // Create Supabase client
    const supabase = createRlsClient(auth.authToken);

    // Fetch recommendation
    const { data, error } = await supabase
      .from('cohort_recommendations')
      .select('recommendation_queue, current_index, suggested_rule_sets, snapshot_date')
      .eq('workspace_id', workspaceId)
      .eq('agent_type', agent_type)
      .single();

    if (error) {
      // If no recommendation exists, return null
      if (error.code === 'PGRST116') {
        return res.status(200).json({
          cohort: null,
          suggested_rule_sets: [],
          queue_position: 0,
          queue_total: 0,
          snapshot_date: null,
          message: 'No recommendations available. Generate snapshots first.',
        });
      }

      console.error('Error fetching recommendation:', error);
      return res.status(500).json({ error: 'Failed to fetch recommendation' });
    }

    const queue = data.recommendation_queue as any[];
    const currentCohort = queue[data.current_index] || null;

    return res.status(200).json({
      cohort: currentCohort,
      suggested_rule_sets: data.suggested_rule_sets,
      queue_position: data.current_index + 1,
      queue_total: queue.length,
      snapshot_date: data.snapshot_date,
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
