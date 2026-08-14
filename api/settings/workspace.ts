import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

/**
 * PUT /api/settings/workspace
 * Updates workspace settings (name only for now)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const { name } = req.body;

    if (typeof name !== 'string') {
      return res.status(400).json({ error: 'name is required and must be a string' });
    }

    if (name.trim().length === 0) {
      return res.status(400).json({ error: 'Workspace name cannot be empty' });
    }

    if (name.length > 255) {
      return res.status(400).json({ error: 'Workspace name must be 255 characters or less' });
    }

    const supabase = createRlsClient(auth.authToken);

    // Verify user belongs to this workspace
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (userError || !user) {
      return res.status(403).json({ error: 'User not found in workspace' });
    }

    // Update workspace name
    const { data: updatedWorkspace, error: updateError } = await supabase
      .from('workspaces')
      .update({ name: name.trim() })
      .eq('id', auth.workspaceId)
      .select('id, name, timezone, currency')
      .single();

    if (updateError) {
      console.error('[settings/workspace] Error updating workspace:', updateError);
      return res.status(500).json({ error: 'Failed to update workspace' });
    }

    if (!updatedWorkspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    return res.status(200).json({
      success: true,
      workspace: updatedWorkspace,
    });
  } catch (error) {
    console.error('[settings/workspace] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'PUT', auth: 'required' }, handler);
