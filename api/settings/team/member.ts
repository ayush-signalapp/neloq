import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../../_lib/api-handler.js';
import { createRlsClient } from '../../_lib/supabase/client.js';

/**
 * PUT /api/settings/team/member?userId=xxx
 * Updates member role
 *
 * DELETE /api/settings/team/member?userId=xxx
 * Removes a team member (soft delete - sets status to 'disabled')
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  const userId = req.query.userId as string;

  if (!userId) {
    return res.status(400).json({ error: 'userId query parameter is required' });
  }

  try {
    const supabase = createRlsClient(auth.authToken);

    // Verify the requesting user belongs to this workspace
    const { data: requester, error: requesterError } = await supabase
      .from('users')
      .select('id, role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (requesterError || !requester) {
      return res.status(403).json({ error: 'User not found in workspace' });
    }

    if (requester.role !== 'admin' && requester.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only admins can manage team members' });
    }

    // Fetch the target user
    const { data: targetUser, error: targetError } = await supabase
      .from('users')
      .select('id, email, full_name, role, status')
      .eq('id', userId)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (targetError || !targetUser) {
      return res.status(404).json({ error: 'User not found in workspace' });
    }

    if (req.method === 'PUT') {
      return handleUpdateMember(req, res, supabase, auth.workspaceId, requester.id, targetUser);
    } else if (req.method === 'DELETE') {
      return handleDeleteMember(req, res, supabase, auth.workspaceId, requester.id, targetUser);
    } else {
      return res.status(405).json({ error: 'Method not allowed' });
    }
  } catch (error) {
    console.error('[team/member] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ methods: ['PUT', 'DELETE'], auth: 'required' }, handler);

async function handleUpdateMember(
  req: VercelRequest,
  res: VercelResponse,
  supabase: any,
  workspaceId: string,
  requesterId: string,
  targetUser: any
) {
  const { role } = req.body;

  // Only elevated roles are supported for now.
  if (role !== 'admin' && role !== 'super_admin') {
    return res.status(400).json({
      error: 'Invalid role. Only "admin" or "super_admin" are supported currently.',
    });
  }

  // Update the user's role
  const { data: updatedUser, error: updateError } = await supabase
    .from('users')
    .update({ role })
    .eq('id', targetUser.id)
    .eq('workspace_id', workspaceId)
    .select('id, email, full_name, role, status, avatar_url')
    .single();

  if (updateError) {
    console.error('[team/member] Error updating user:', updateError);
    return res.status(500).json({ error: 'Failed to update member' });
  }

  return res.status(200).json({
    success: true,
    member: updatedUser,
  });
}

async function handleDeleteMember(
  req: VercelRequest,
  res: VercelResponse,
  supabase: any,
  workspaceId: string,
  requesterId: string,
  targetUser: any
) {
  // Cannot remove self
  if (targetUser.id === requesterId) {
    return res.status(400).json({ error: 'You cannot remove yourself from the workspace' });
  }

  // Count active super admins to prevent removing the last super admin.
  const { count: superAdminCount, error: countError } = await supabase
    .from('users')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .eq('role', 'super_admin')
    .eq('status', 'active');

  if (countError) {
    console.error('[team/member] Error counting super admins:', countError);
    return res.status(500).json({ error: 'Failed to verify workspace super admin count' });
  }

  // If target is the only active super admin, block removal.
  if (
    targetUser.role === 'super_admin' &&
    targetUser.status === 'active' &&
    (superAdminCount || 0) <= 1
  ) {
    return res.status(400).json({
      error: 'Cannot remove the last super admin from the workspace',
    });
  }

  // Soft delete - set status to 'disabled'
  const { error: updateError } = await supabase
    .from('users')
    .update({ status: 'disabled' })
    .eq('id', targetUser.id)
    .eq('workspace_id', workspaceId);

  if (updateError) {
    console.error('[team/member] Error disabling user:', updateError);
    return res.status(500).json({ error: 'Failed to remove member' });
  }

  // Also cancel any pending invites for this user
  await supabase
    .from('workspace_invites')
    .delete()
    .eq('workspace_id', workspaceId)
    .eq('user_id', targetUser.id)
    .is('accepted_at', null);

  return res.status(200).json({
    success: true,
    message: `${targetUser.email} has been removed from the workspace`,
  });
}
