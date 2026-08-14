import { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../_lib/api-handler.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';
import { enforcePublicRateLimit } from '../_lib/rate-limit.js';

/**
 * POST /api/auth/signup
 * Creates a new user with email auto-confirmed (invite validates ownership).
 * No auth required — validates invite code server-side before creating the user.
 *
 * Body: { email: string, password: string, inviteCode: string, fullName?: string }
 * Returns: { success: true, userId: string } or { error: string }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const { email, password, inviteCode, fullName } = req.body;

  if (!email || !password || !inviteCode) {
    return res.status(400).json({ error: 'Email, password, and invite code are required' });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }

  // Abuse control: prevent brute force and account spam.
  if (
    enforcePublicRateLimit(req, res, {
      action: 'auth/signup',
      max: 10,
      windowMs: 60 * 60 * 1000,
      identifiers: [
        { type: 'email', value: String(email) },
        { type: 'invite_code', value: String(inviteCode) },
      ],
      response: {
        mode: 'block',
        status: 429,
        body: { error: 'Too many signup attempts. Please try again later.' },
      },
    })
  ) {
    return;
  }

  const supabase = createServiceRoleClient();

  try {
    // 1. Validate the invite code server-side
    const normalizedEmail = email.toLowerCase().trim();
    const normalizedCode = inviteCode.toUpperCase().trim();

    const { data: invite, error: inviteError } = await supabase
      .from('signup_invites')
      .select('id, email, invite_code, expires_at, used_at')
      .eq('invite_code', normalizedCode)
      .single();

    if (inviteError || !invite) {
      return res.status(400).json({ error: 'Invalid invite code' });
    }

    if (invite.used_at) {
      return res.status(400).json({ error: 'This invite code has already been used' });
    }

    if (new Date(invite.expires_at) < new Date()) {
      return res.status(400).json({ error: 'This invite code has expired' });
    }

    if (invite.email.toLowerCase() !== normalizedEmail) {
      return res
        .status(400)
        .json({ error: 'This invite code is not associated with this email address' });
    }

    // 2. Create the user with email auto-confirmed (invite validates email ownership)
    const { data: authData, error: createError } = await supabase.auth.admin.createUser({
      email: normalizedEmail,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName?.trim() || undefined,
      },
    });

    if (createError) {
      console.error('[signup] Create user error:', createError);

      // Handle "user already registered" case
      if (
        createError.message?.includes('already been registered') ||
        createError.message?.includes('already exists')
      ) {
        return res
          .status(409)
          .json({ error: 'An account with this email already exists. Please sign in instead.' });
      }

      return res.status(400).json({ error: createError.message || 'Failed to create account' });
    }

    if (!authData?.user) {
      return res.status(500).json({ error: 'Failed to create user' });
    }

    console.log('[signup] User created successfully:', authData.user.id);

    return res.status(200).json({
      success: true,
      userId: authData.user.id,
    });
  } catch (error) {
    console.error('[signup] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST' }, handler);
