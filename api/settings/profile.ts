import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

/**
 * PUT /api/settings/profile
 * Updates user profile (full_name only for now)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  if (req.method === 'GET') {
    return handleGetProfile(req, res, auth);
  }

  try {
    const { full_name } = req.body;

    if (typeof full_name !== 'string') {
      return res.status(400).json({ error: 'full_name is required and must be a string' });
    }

    if (full_name.trim().length === 0) {
      return res.status(400).json({ error: 'full_name cannot be empty' });
    }

    if (full_name.length > 255) {
      return res.status(400).json({ error: 'full_name must be 255 characters or less' });
    }

    const supabase = createRlsClient(auth.authToken);

    // Update user's full_name
    const { data: updatedUser, error: updateError } = await supabase
      .from('users')
      .update({ full_name: full_name.trim() })
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', auth.workspaceId)
      .select('id, email, full_name, role, avatar_url')
      .single();

    if (updateError) {
      console.error('[settings/profile] Error updating user:', updateError);
      return res.status(500).json({ error: 'Failed to update profile' });
    }

    if (!updatedUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.status(200).json({
      success: true,
      user: updatedUser,
    });
  } catch (error) {
    console.error('[settings/profile] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

async function handleGetProfile(
  req: VercelRequest,
  res: VercelResponse,
  auth: { workspaceId: string; user: { id: string; email: string }; authToken: string }
) {
  try {
    const supabase = createRlsClient(auth.authToken);

    const { data: user, error } = await supabase
      .from('users')
      .select('id, email, full_name, role, avatar_url')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (error || !user) {
      console.error('[settings/profile] Error fetching user:', error);
      return res.status(404).json({ error: 'User not found' });
    }

    return res.status(200).json({ user });
  } catch (error) {
    console.error('[settings/profile] GET Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ methods: ['GET', 'PUT'], auth: 'required' }, handler);
