import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import type { FeedbackType } from '../../types/agents';

/**
 * POST /api/findings/feedback
 *
 * Submit feedback on a finding. Updates the decision trace and creates a feedback log entry.
 *
 * Request Body:
 * - finding_id: string (required)
 * - feedback_type: 'finding_helpful' | 'finding_not_helpful' | 'false_positive' | etc.
 * - feedback_data?: object (optional additional data)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const authUserId = auth.user.id;

    const { finding_id, feedback_type, feedback_data } = req.body;

    // Validate required fields
    if (!finding_id) {
      return res.status(400).json({ error: 'finding_id is required' });
    }

    if (!feedback_type) {
      return res.status(400).json({ error: 'feedback_type is required' });
    }

    // Create Supabase client
    const supabase = createRlsClient(auth.authToken);

    // Look up the app user ID from auth user ID
    // auth.user.id is the Supabase Auth UUID; feedback_log.user_id references users(id)
    const { data: appUser } = await supabase
      .from('users')
      .select('id')
      .eq('auth_user_id', authUserId)
      .eq('workspace_id', workspaceId)
      .single();

    const appUserId = appUser?.id || null;

    // Verify finding exists and belongs to workspace
    const { data: finding, error: findingError } = await supabase
      .from('findings')
      .select('id, workspace_id, status')
      .eq('id', finding_id)
      .eq('workspace_id', workspaceId)
      .single();

    if (findingError || !finding) {
      return res.status(404).json({ error: 'Finding not found' });
    }

    // Get the decision trace for this finding (if exists)
    const { data: decisionTrace } = await supabase
      .from('decision_traces')
      .select('id')
      .eq('finding_id', finding_id)
      .single();

    // Create feedback log entry
    const { data: feedbackLog, error: feedbackError } = await supabase
      .from('feedback_log')
      .insert({
        workspace_id: workspaceId,
        finding_id,
        decision_trace_id: decisionTrace?.id || null,
        feedback_type,
        feedback_data: feedback_data || null,
        context_snapshot: {
          finding_status: finding.status,
          timestamp: new Date().toISOString(),
        },
        user_id: appUserId,
      })
      .select()
      .single();

    if (feedbackError) {
      console.error('Error creating feedback log:', feedbackError);
      return res.status(500).json({
        error: 'Database error',
        message: 'Failed to create feedback log',
      });
    }

    // Map feedback type to user_feedback value for decision trace
    let userFeedbackValue: number | null = null;
    if (feedback_type === 'finding_helpful') {
      userFeedbackValue = 1; // Accept
    } else if (feedback_type === 'finding_not_helpful' || feedback_type === 'false_positive') {
      userFeedbackValue = -1; // Reject
    }

    // Update decision trace with feedback (if exists)
    if (decisionTrace && userFeedbackValue !== null) {
      await supabase
        .from('decision_traces')
        .update({
          user_feedback: userFeedbackValue,
          user_edits: feedback_data || null,
          feedback_at: new Date().toISOString(),
        })
        .eq('id', decisionTrace.id);
    }

    // Update finding status for explicit feedback
    if (feedback_type === 'false_positive') {
      await supabase
        .from('findings')
        .update({ status: 'dismissed' })
        .eq('id', finding_id)
        .eq('workspace_id', workspaceId);
    }

    return res.status(200).json({
      success: true,
      feedback_id: feedbackLog.id,
      message: 'Feedback recorded successfully',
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
