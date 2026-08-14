import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';
import type { Database } from '../_lib/types/database.js';
import { sendEmail } from '../_lib/email/resend.js';
import {
  generateSignupInviteHtml,
  generateSignupInviteSubject,
} from '../_lib/email/templates/signup-invite.js';

// 30 unambiguous alphanumeric characters (no 0/O, 1/I/L)
const INVITE_CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const INVITE_CODE_LENGTH = 6;

function generateInviteCode(): string {
  let code = '';
  const array = new Uint8Array(INVITE_CODE_LENGTH);
  crypto.getRandomValues(array);
  for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
    code += INVITE_CHARSET[array[i] % INVITE_CHARSET.length];
  }
  return code;
}

/**
 * POST /api/admin/create-invite
 * Creates a signup invite and emails it to the recipient
 *
 * Auth required: must be super_admin
 * Body: { email: string, expiresInDays?: number, activeAgentLimit?: number, resurrectionLimit?: number }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);
  const supabase = createServiceRoleClient();

  try {
    // Verify the requesting user is a super_admin
    const { data: requester, error: requesterError } = await supabase
      .from('users')
      .select('id, role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (requesterError || !requester) {
      return res.status(403).json({ error: 'User not found' });
    }

    if (requester.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only super admins can create signup invites' });
    }

    const { email, expiresInDays, activeAgentLimit, resurrectionLimit } = req.body;

    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'Email is required' });
    }

    const normalizedEmail = email.toLowerCase().trim();

    // Check for existing unused invite for this email
    const { data: existingInvite } = await supabase
      .from('signup_invites')
      .select('id, invite_code, expires_at')
      .eq('email', normalizedEmail)
      .is('used_at', null)
      .gt('expires_at', new Date().toISOString())
      .single();

    if (existingInvite) {
      // Update usage limits if new values were provided
      if (activeAgentLimit !== undefined || resurrectionLimit !== undefined) {
        const updates: Record<string, number> = {};
        if (activeAgentLimit !== undefined) updates.active_agent_limit = activeAgentLimit;
        if (resurrectionLimit !== undefined) updates.resurrection_limit = resurrectionLimit;

        await supabase.from('signup_invites').update(updates).eq('id', existingInvite.id);
      }

      // Re-send the invite email for the existing code
      const resendHtml = generateSignupInviteHtml({
        recipientEmail: normalizedEmail,
        inviteCode: existingInvite.invite_code,
        expiresAt: new Date(existingInvite.expires_at),
      });

      const resendResult = await sendEmail({
        to: normalizedEmail,
        subject: generateSignupInviteSubject(),
        html: resendHtml,
      });

      if (!resendResult.success) {
        console.error('[create-invite] Resend email failed:', resendResult.error);
      }

      return res.status(200).json({
        success: true,
        inviteCode: existingInvite.invite_code,
        expiresAt: existingInvite.expires_at,
        emailSent: resendResult.success,
        isExisting: true,
      });
    }

    // Generate invite code
    const inviteCode = generateInviteCode();

    // Calculate expiration
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + (expiresInDays || 30));

    // Insert invite (with usage limits — defaults are applied by DB if not provided)
    const inviteRow: Database['public']['Tables']['signup_invites']['Insert'] = {
      email: normalizedEmail,
      invite_code: inviteCode,
      created_by: requester.id,
      expires_at: expiresAt.toISOString(),
    };
    if (activeAgentLimit !== undefined) inviteRow.active_agent_limit = activeAgentLimit;
    if (resurrectionLimit !== undefined) inviteRow.resurrection_limit = resurrectionLimit;

    const { error: insertError } = await supabase.from('signup_invites').insert(inviteRow);

    if (insertError) {
      console.error('[create-invite] Insert error:', insertError);
      return res.status(500).json({ error: 'Failed to create invite' });
    }

    // Send invite email
    const emailHtml = generateSignupInviteHtml({
      recipientEmail: normalizedEmail,
      inviteCode,
      expiresAt,
    });

    const emailResult = await sendEmail({
      to: normalizedEmail,
      subject: generateSignupInviteSubject(),
      html: emailHtml,
    });

    if (!emailResult.success) {
      console.error('[create-invite] Email failed:', emailResult.error);
      return res.status(200).json({
        success: true,
        inviteCode,
        emailSent: false,
        emailError: emailResult.error,
        expiresAt: expiresAt.toISOString(),
      });
    }

    return res.status(200).json({
      success: true,
      inviteCode,
      emailSent: true,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (error) {
    console.error('[create-invite] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
