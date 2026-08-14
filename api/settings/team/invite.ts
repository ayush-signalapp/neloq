import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../../_lib/api-handler.js';
import { createRlsClient } from '../../_lib/supabase/client.js';
import { sendEmail } from '../../_lib/email/resend.js';
import { getAppBaseUrl } from '../../_lib/shared/app-url.js';
import { generateInviteToken, hashInviteToken } from '../../_lib/utils/invite-token.js';
import {
  generateWorkspaceInviteHtml,
  generateInviteSubject,
} from '../../_lib/email/templates/workspace-invite.js';

// Get the app URL for invite links
const APP_URL = getAppBaseUrl();

/**
 * POST /api/settings/team/invite
 * Sends email invitation to a shadow user
 *
 * Body: { user_id: string }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const { user_id } = req.body;

    if (!user_id || typeof user_id !== 'string') {
      return res.status(400).json({ error: 'user_id is required' });
    }

    const supabase = createRlsClient(auth.authToken);

    // Verify the requesting user belongs to this workspace
    const { data: requester, error: requesterError } = await supabase
      .from('users')
      .select('id, full_name, role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (requesterError || !requester) {
      return res.status(403).json({ error: 'User not found in workspace' });
    }

    if (requester.role !== 'admin' && requester.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only admins can invite team members' });
    }

    // Fetch the user to invite
    const { data: invitee, error: inviteeError } = await supabase
      .from('users')
      .select('id, email, full_name, status')
      .eq('id', user_id)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (inviteeError || !invitee) {
      return res.status(404).json({ error: 'User not found in workspace' });
    }

    if (invitee.status !== 'shadow') {
      return res.status(400).json({
        error: 'Only shadow users can be invited. This user may already be invited or active.',
      });
    }

    // Check for existing pending invite
    const { data: existingInvite } = await supabase
      .from('workspace_invites')
      .select('id, expires_at')
      .eq('workspace_id', auth.workspaceId)
      .eq('user_id', user_id)
      .is('accepted_at', null)
      .gt('expires_at', new Date().toISOString())
      .single();

    if (existingInvite) {
      return res.status(400).json({
        error: 'An invitation is already pending for this user',
        expires_at: existingInvite.expires_at,
      });
    }

    // Get workspace name
    const { data: workspace, error: workspaceError } = await supabase
      .from('workspaces')
      .select('name')
      .eq('id', auth.workspaceId)
      .single();

    if (workspaceError || !workspace) {
      return res.status(500).json({ error: 'Failed to fetch workspace info' });
    }

    // Generate invite token
    const inviteToken = generateInviteToken();
    const inviteTokenHash = hashInviteToken(inviteToken);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7); // 7 days expiration

    // Create the invite record
    const { error: insertError } = await supabase.from('workspace_invites').insert({
      workspace_id: auth.workspaceId,
      user_id: user_id,
      // Store only a hash at rest; the raw token is only in the emailed link.
      invite_token_hash: inviteTokenHash,
      invited_by: requester.id,
      expires_at: expiresAt.toISOString(),
    } as any);

    if (insertError) {
      console.error('[team/invite] Error creating invite:', insertError);
      return res.status(500).json({ error: 'Failed to create invitation' });
    }

    // Update user status to 'invited'
    const { error: updateError } = await supabase
      .from('users')
      .update({ status: 'invited' })
      .eq('id', user_id)
      .eq('workspace_id', auth.workspaceId);

    if (updateError) {
      console.error('[team/invite] Error updating user status:', updateError);
      // Don't fail - the invite is created, just status didn't update
    }

    // Generate invite URL
    const inviteUrl = `${APP_URL}/auth/accept-invite?token=${inviteToken}`;

    // Send the invitation email
    const emailHtml = generateWorkspaceInviteHtml({
      recipientName: invitee.full_name || '',
      recipientEmail: invitee.email,
      workspaceName: workspace.name,
      inviterName: requester.full_name || 'A team member',
      inviteUrl,
      expiresAt,
    });

    const emailResult = await sendEmail({
      to: invitee.email,
      subject: generateInviteSubject(workspace.name),
      html: emailHtml,
    });

    if (!emailResult.success) {
      console.error('[team/invite] Failed to send email:', emailResult.error);
      // Don't fail the request - invite is created, email just failed
      return res.status(200).json({
        success: true,
        email_sent: false,
        email_error: emailResult.error,
        message: 'Invitation created but email failed to send',
      });
    }

    return res.status(200).json({
      success: true,
      email_sent: true,
      message: `Invitation sent to ${invitee.email}`,
      expires_at: expiresAt.toISOString(),
    });
  } catch (error) {
    console.error('[team/invite] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
