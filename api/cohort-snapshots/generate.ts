import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { inngest } from '../_lib/inngest.js';

/**
 * POST /api/cohort-snapshots/generate
 *
 * Trigger cohort snapshot generation for a workspace.
 *
 * Request Body: (none required)
 *
 * Response:
 * {
 *   success: boolean,
 *   job_id: string,
 *   message: string
 * }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;

    // Create Supabase client
    const supabase = createRlsClient(auth.authToken);

    const { data: requester, error: requesterError } = await supabase
      .from('users')
      .select('role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', workspaceId)
      .single();

    if (requesterError || !requester) {
      return res.status(403).json({ error: 'User not found in workspace' });
    }

    if (requester.role !== 'admin' && requester.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only admins can generate cohort snapshots' });
    }

    // Check if there's already a job in progress
    const { data: existingJob } = await supabase
      .from('cohort_snapshot_jobs')
      .select('id, status, completed_permutations, total_permutations')
      .eq('workspace_id', workspaceId)
      .eq('status', 'in_progress')
      .single();

    if (existingJob) {
      return res.status(200).json({
        success: true,
        job_id: existingJob.id,
        status: 'already_running',
        message: `Snapshot generation already in progress (${existingJob.completed_permutations}/${existingJob.total_permutations})`,
        progress: {
          completed: existingJob.completed_permutations,
          total: existingJob.total_permutations,
        },
      });
    }

    // Trigger snapshot generation
    const result = await inngest.send({
      name: 'crm/cohort-generate-snapshot',
      data: {
        workspaceId,
        trigger: 'manual',
      },
    });

    return res.status(200).json({
      success: true,
      event_id: result.ids[0],
      status: 'started',
      message: 'Cohort snapshot generation started',
    });
  } catch (error) {
    console.error('Unexpected error:', error);
    return res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred',
    });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
