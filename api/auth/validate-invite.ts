import { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../_lib/api-handler.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';
import { enforcePublicRateLimit } from '../_lib/rate-limit.js';

/**
 * POST /api/auth/validate-invite
 * Validates a signup invite code (no auth required)
 *
 * Body: { email: string, inviteCode: string }
 * Returns: { valid: true } or { valid: false, error: string }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const { email, inviteCode } = req.body;

  if (!email || !inviteCode) {
    return res.status(400).json({ valid: false, error: 'Email and invite code are required' });
  }

  // Abuse control: invite code brute forcing.
  if (
    enforcePublicRateLimit(req, res, {
      action: 'auth/validate-invite',
      max: 30,
      windowMs: 10 * 60 * 1000,
      identifiers: [
        { type: 'email', value: String(email) },
        { type: 'invite_code', value: String(inviteCode) },
      ],
      response: {
        mode: 'block',
        status: 429,
        body: { valid: false, error: 'Too many attempts. Please try again later.' },
      },
    })
  ) {
    return;
  }

  const supabase = createServiceRoleClient();

  try {
    const { data: invite, error: queryError } = await supabase
      .from('signup_invites')
      .select('id, email, invite_code, expires_at, used_at')
      .eq('invite_code', inviteCode.toUpperCase().trim())
      .single();

    if (queryError || !invite) {
      return res.status(200).json({ valid: false, error: 'Invalid invite code' });
    }

    // Check if already used
    if (invite.used_at) {
      return res
        .status(200)
        .json({ valid: false, error: 'This invite code has already been used' });
    }

    // Check if expired
    if (new Date(invite.expires_at) < new Date()) {
      return res.status(200).json({ valid: false, error: 'This invite code has expired' });
    }

    // Check email match (case-insensitive)
    if (invite.email.toLowerCase() !== email.toLowerCase().trim()) {
      return res.status(200).json({
        valid: false,
        error: 'This invite code is not associated with this email address',
      });
    }

    return res.status(200).json({ valid: true });
  } catch (error) {
    console.error('[validate-invite] Error:', error);
    return res.status(500).json({ valid: false, error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST' }, handler);
