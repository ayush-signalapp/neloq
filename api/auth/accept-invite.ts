import { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../_lib/api-handler.js';
import { getAppBaseUrl } from '../_lib/shared/app-url.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';
import { enforcePublicRateLimit } from '../_lib/rate-limit.js';
import { hashInviteToken } from '../_lib/utils/invite-token.js';

const APP_URL = getAppBaseUrl();

/**
 * GET /api/auth/accept-invite?token=xxx
 * Handles invite link click
 *
 * Flow:
 * 1. Validate token exists and not expired
 * 2. Return invite details so frontend can proceed with signup/login
 *
 * POST /api/auth/accept-invite
 * Accepts an invite after user is authenticated
 * Body: { token: string }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const supabase = createServiceRoleClient();

  if (req.method === 'GET') {
    const token = Array.isArray(req.query.token) ? req.query.token[0] : req.query.token;
    if (token && typeof token === 'string') {
      // Abuse control: prevent invite token brute force.
      if (
        enforcePublicRateLimit(req, res, {
          action: 'auth/accept-invite:get',
          max: 60,
          windowMs: 10 * 60 * 1000,
          identifiers: [{ type: 'token', value: token }],
          response: {
            mode: 'block',
            status: 429,
            body: { error: 'Too many attempts. Please try again later.' },
          },
        })
      ) {
        return;
      }
    }
    return handleGetInvite(req, res, supabase);
  }

  const bodyToken = (req.body as any)?.token;
  if (bodyToken && typeof bodyToken === 'string') {
    if (
      enforcePublicRateLimit(req, res, {
        action: 'auth/accept-invite:post',
        max: 30,
        windowMs: 10 * 60 * 1000,
        identifiers: [{ type: 'token', value: bodyToken }],
        response: {
          mode: 'block',
          status: 429,
          body: { error: 'Too many attempts. Please try again later.' },
        },
      })
    ) {
      return;
    }
  }

  return handleAcceptInvite(req, res, supabase);
}

/**
 * GET handler - validates invite and returns details
 */
async function handleGetInvite(req: VercelRequest, res: VercelResponse, supabase: any) {
  const tokenRaw = Array.isArray(req.query.token) ? req.query.token[0] : req.query.token;
  const token = typeof tokenRaw === 'string' ? tokenRaw : '';

  if (!token) {
    return res.status(400).json({ error: 'Missing invite token' });
  }

  try {
    const tokenHash = hashInviteToken(token);

    // Fetch the invite
    const { data: invite, error: inviteError } = await supabase
      .from('workspace_invites')
      .select(
        `
        id,
        workspace_id,
        user_id,
        expires_at,
        accepted_at,
        workspaces:workspace_id (name),
        users:user_id (email, full_name)
      `
      )
      .eq('invite_token_hash', tokenHash)
      .single();

    if (inviteError || !invite) {
      return res.status(404).json({ error: 'Invalid or expired invite token' });
    }

    // Check if already accepted
    if (invite.accepted_at) {
      return res.status(400).json({
        error: 'This invitation has already been accepted',
        redirect: `${APP_URL}/login`,
      });
    }

    // Check if expired
    if (new Date(invite.expires_at) < new Date()) {
      return res.status(400).json({
        error: 'This invitation has expired. Please ask your admin to send a new one.',
      });
    }

    return res.status(200).json({
      valid: true,
      workspace_name: invite.workspaces?.name || 'Unknown Workspace',
      email: invite.users?.email,
      name: invite.users?.full_name,
    });
  } catch (error) {
    console.error('[accept-invite] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

/**
 * POST handler - accepts the invite for an authenticated user
 */
async function handleAcceptInvite(req: VercelRequest, res: VercelResponse, supabase: any) {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing authorization header' });
  }

  const authToken = authHeader.substring(7);
  const { token } = req.body;

  if (!token) {
    return res.status(400).json({ error: 'Missing invite token in request body' });
  }

  try {
    // Validate auth token
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(authToken);

    if (authError || !user) {
      return res.status(401).json({ error: 'Invalid authentication token' });
    }

    const tokenHash = hashInviteToken(token);

    // Fetch the invite
    const { data: invite, error: inviteError } = await supabase
      .from('workspace_invites')
      .select(
        `
        id,
        workspace_id,
        user_id,
        expires_at,
        accepted_at,
        users:user_id (id, email, status)
      `
      )
      .eq('invite_token_hash', tokenHash)
      .single();

    if (inviteError || !invite) {
      return res.status(404).json({ error: 'Invalid invite token' });
    }

    if (invite.accepted_at) {
      return res.status(400).json({ error: 'This invitation has already been accepted' });
    }

    if (new Date(invite.expires_at) < new Date()) {
      return res.status(400).json({ error: 'This invitation has expired' });
    }

    // Verify the email matches
    const inviteEmail = invite.users?.email?.toLowerCase();
    const authEmail = user.email?.toLowerCase();

    if (inviteEmail !== authEmail) {
      return res.status(403).json({
        error: 'This invitation was sent to a different email address',
        expected_email: inviteEmail,
      });
    }

    // Link the user record to the auth account
    const { error: linkError } = await supabase
      .from('users')
      .update({
        auth_user_id: user.id,
        status: 'active',
        role: 'admin', // All invited users become admins for now
      })
      .eq('id', invite.user_id);

    if (linkError) {
      console.error('[accept-invite] Error linking user:', linkError);
      return res.status(500).json({ error: 'Failed to accept invitation' });
    }

    // Mark invite as accepted
    await supabase
      .from('workspace_invites')
      .update({ accepted_at: new Date().toISOString() })
      .eq('id', invite.id);

    // Get workspace settings for onboarding step
    const { data: settings } = await supabase
      .from('workspace_settings')
      .select('onboarding_step')
      .eq('workspace_id', invite.workspace_id)
      .single();

    return res.status(200).json({
      success: true,
      workspace_id: invite.workspace_id,
      user_id: invite.user_id,
      onboarding_step: settings?.onboarding_step || 'completed',
      message: 'Welcome to the workspace!',
    });
  } catch (error) {
    console.error('[accept-invite] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ methods: ['GET', 'POST'] }, handler);
