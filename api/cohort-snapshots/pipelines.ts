import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { getPipelines } from '../_lib/cohort-snapshot/segments.js';

/**
 * GET /api/cohort-snapshots/pipelines
 *
 * Fetch pipelines for cohort snapshot filtering (Phoenix only).
 *
 * Response:
 * {
 *   pipelines: Array<{ id: string; label: string }>
 * }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;

    // Create Supabase client
    const supabase = createRlsClient(auth.authToken);

    const pipelines = await getPipelines(supabase, workspaceId);

    return res.status(200).json({
      pipelines: pipelines.map((pipeline) => ({
        id: pipeline.id,
        label: pipeline.label,
      })),
    });
  } catch (error) {
    console.error('Unexpected error fetching pipelines:', error);
    return res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred',
    });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
