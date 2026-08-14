import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

/**
 * GET /api/cohort-snapshots/status
 *
 * Get the status of cohort snapshot generation for a workspace.
 *
 * Query Parameters:
 * - job_id?: string (optional - get specific job, otherwise gets latest)
 *
 * Response:
 * {
 *   job_id: string,
 *   status: string,
 *   progress: { completed: number, total: number },
 *   trigger: string,
 *   started_at: string,
 *   completed_at: string | null,
 *   last_error: string | null
 * }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const jobId = Array.isArray(req.query.job_id) ? req.query.job_id[0] : req.query.job_id;

    // Create Supabase client
    const supabase = createRlsClient(auth.authToken);

    // Build query
    let query = supabase
      .from('cohort_snapshot_jobs')
      .select(
        'id, status, total_permutations, completed_permutations, trigger, started_at, completed_at, last_error, created_at'
      )
      .eq('workspace_id', workspaceId);

    if (jobId) {
      query = query.eq('id', jobId);
    } else {
      query = query.order('created_at', { ascending: false }).limit(1);
    }

    const { data, error } = await query.single();

    if (error) {
      // No job found
      if (error.code === 'PGRST116') {
        return res.status(200).json({
          job_id: null,
          status: 'not_started',
          message: 'No snapshot generation jobs found for this workspace',
        });
      }

      console.error('Error fetching job status:', error);
      return res.status(500).json({ error: 'Failed to fetch job status' });
    }

    return res.status(200).json({
      job_id: data.id,
      status: data.status,
      progress: {
        completed: data.completed_permutations,
        total: data.total_permutations,
        percentage:
          data.total_permutations > 0
            ? Math.round((data.completed_permutations / data.total_permutations) * 100)
            : 0,
      },
      trigger: data.trigger,
      started_at: data.started_at,
      completed_at: data.completed_at,
      last_error: data.last_error,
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
