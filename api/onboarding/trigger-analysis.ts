import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
// Use local inngest client to avoid cross-directory import issues with Vercel dev
import { inngest } from '../_lib/inngest.js';
import { debugLog } from '../_lib/logging.js';

/**
 * Manually trigger the metadata fetch and count calculation workflow
 * Used for retry scenarios when user experiences timeout
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspace_id = auth.workspaceId;

    // Create Supabase client
    const supabase = createRlsClient(auth.authToken);

    const { data: requester, error: requesterError } = await supabase
      .from('users')
      .select('role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', workspace_id)
      .single();

    if (requesterError || !requester) {
      return res.status(403).json({ error: 'User not found in workspace' });
    }

    if (requester.role !== 'admin' && requester.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only admins can trigger the analysis workflow' });
    }

    // Verify active CRM integration exists
    const { data: integration, error: integrationError } = await supabase
      .from('integrations')
      .select('id, provider')
      .eq('workspace_id', workspace_id)
      .eq('is_active', true)
      // Backwards-compat: older rows may have NULL category for CRM integrations.
      .in('provider', ['hubspot', 'pipedrive', 'salesforce'])
      .or('category.eq.crm,category.is.null')
      .maybeSingle();

    if (integrationError) {
      console.error('Error checking integration:', integrationError);
      return res.status(500).json({
        error: 'Database error',
        message: 'Failed to check integration status',
      });
    }

    if (!integration) {
      return res.status(404).json({
        error: 'Integration not found',
        message:
          'No active CRM integration found for this workspace. Please connect your CRM first.',
      });
    }

    // Mark onboarding cache as loading immediately so the UI can react deterministically.
    // (The Inngest workflow will later set status=complete and populate counts/metadata.)
    const { error: cacheUpdateError } = await supabase
      .from('workspace_settings')
      .update({
        onboarding_cache: {
          status: 'loading',
          meta: {
            started_at: new Date().toISOString(),
            trigger: 'manual_retry',
          },
        },
      })
      .eq('workspace_id', workspace_id);

    if (cacheUpdateError) {
      // Don't block the retry if this fails; log for debugging.
      console.error('Failed to set onboarding_cache loading state:', cacheUpdateError);
    }

    // Trigger Inngest workflow (idempotent - safe to call multiple times)
    try {
      await inngest.send({
        name: 'crm/fetch-metadata',
        data: { workspaceId: workspace_id },
      });

      debugLog('[trigger-analysis] Analysis workflow triggered', { workspace_id });

      return res.status(200).json({
        success: true,
        message: 'Analysis workflow triggered successfully',
      });
    } catch (inngestError) {
      console.error('Inngest trigger error:', inngestError);
      return res.status(500).json({
        error: 'Workflow trigger failed',
        message: 'Failed to trigger analysis workflow. Please try again.',
      });
    }
  } catch (error) {
    console.error('Trigger analysis error:', error);

    return res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred',
    });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
