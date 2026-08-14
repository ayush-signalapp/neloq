import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../../_lib/api-handler.js';
import { createRlsClient } from '../../_lib/supabase/client.js';

interface TeamMember {
  id: string;
  email: string;
  full_name: string | null;
  role: string | null;
  status: string | null;
  avatar_url: string | null;
  crm_id: string | null;
  last_active_at: string | null;
  pending_invite?: boolean;
}

/**
 * GET /api/settings/team
 * Returns all team members for the workspace
 * - members: Auth users + invited users (status: 'active' | 'invited')
 * - crm_users: Shadow users available for invite (status: 'shadow')
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const supabase = createRlsClient(auth.authToken);

    // Fetch all users in this workspace
    const { data: users, error: usersError } = await supabase
      .from('users')
      .select(
        'id, email, full_name, role, status, avatar_url, crm_id, last_active_at, auth_user_id'
      )
      .eq('workspace_id', auth.workspaceId)
      .order('full_name', { ascending: true, nullsFirst: false });

    if (usersError) {
      console.error('[settings/team] Error fetching users:', usersError);
      return res.status(500).json({ error: 'Failed to fetch team members' });
    }

    // Fetch pending invites to check which shadow users have been invited
    const { data: pendingInvites, error: invitesError } = await supabase
      .from('workspace_invites')
      .select('user_id')
      .eq('workspace_id', auth.workspaceId)
      .is('accepted_at', null)
      .gt('expires_at', new Date().toISOString());

    if (invitesError) {
      console.error('[settings/team] Error fetching invites:', invitesError);
      // Don't fail - just won't show pending status
    }

    const pendingUserIds = new Set(pendingInvites?.map((inv) => inv.user_id) || []);

    // Separate users into members and CRM users
    const members: TeamMember[] = [];
    const crmUsers: TeamMember[] = [];

    for (const user of users || []) {
      const member: TeamMember = {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        status: user.status,
        avatar_url: user.avatar_url,
        crm_id: user.crm_id,
        last_active_at: user.last_active_at,
      };

      // Members: auth users (have auth_user_id) OR invited users
      if (user.auth_user_id || user.status === 'invited') {
        member.pending_invite = user.status === 'invited';
        members.push(member);
      }
      // Shadow users without pending invites go to CRM users list
      else if (user.status === 'shadow') {
        // If they have a pending invite, show them in members instead
        if (pendingUserIds.has(user.id)) {
          member.status = 'invited';
          member.pending_invite = true;
          members.push(member);
        } else {
          crmUsers.push(member);
        }
      }
      // Disabled users are not shown
    }

    return res.status(200).json({
      members,
      crm_users: crmUsers,
    });
  } catch (error) {
    console.error('[settings/team] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
