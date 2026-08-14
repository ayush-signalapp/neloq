import { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../_lib/api-handler.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';
import { getAppBaseUrl } from '../_lib/shared/app-url.js';
import { sendEmail } from '../_lib/email/resend.js';
import { enforcePublicRateLimit } from '../_lib/rate-limit.js';
import {
  generatePasswordResetHtml,
  generatePasswordResetSubject,
} from '../_lib/email/templates/password-reset.js';

const APP_URL = getAppBaseUrl();

/**
 * POST /api/auth/forgot-password
 * Generates a password reset link via Supabase admin API and sends it
 * using our custom Neloq-branded email template via Resend.
 *
 * No auth required.
 * Body: { email: string }
 * Returns: { success: true } (always — don't reveal whether email exists)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const { email } = req.body;

  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Email is required' });
  }

  // Abuse control: avoid email flooding. Return success even when limited.
  if (
    enforcePublicRateLimit(req, res, {
      action: 'auth/forgot-password',
      max: 5,
      windowMs: 60 * 60 * 1000,
      identifiers: [{ type: 'email', value: email }],
      response: { mode: 'success', status: 200, body: { success: true } },
    })
  ) {
    return;
  }

  const supabase = createServiceRoleClient();

  try {
    const normalizedEmail = email.toLowerCase().trim();

    // Generate a recovery token via the admin API.
    // We extract the hashed_token and build our own link (bypassing Supabase's
    // server-side redirect, which doesn't work well with PKCE flow).
    const { data, error: linkError } = await supabase.auth.admin.generateLink({
      type: 'recovery',
      email: normalizedEmail,
    });

    if (linkError) {
      console.error('[forgot-password] Generate link error:', linkError);
      // Don't reveal whether the email exists — always return success
      return res.status(200).json({ success: true });
    }

    if (!data?.properties?.hashed_token) {
      console.error('[forgot-password] No hashed_token in response');
      return res.status(200).json({ success: true });
    }

    // Build a reset URL that points directly to our app with the token hash.
    // The frontend will use verifyOtp() to exchange it, avoiding the Supabase
    // server-side redirect which conflicts with PKCE flow and AuthContext.
    const resetUrl = `${APP_URL}/auth/reset-password?token_hash=${data.properties.hashed_token}&type=recovery`;

    const emailHtml = generatePasswordResetHtml({ resetUrl });

    const emailResult = await sendEmail({
      to: normalizedEmail,
      subject: generatePasswordResetSubject(),
      html: emailHtml,
    });

    if (!emailResult.success) {
      console.error('[forgot-password] Email send failed:', emailResult.error);
    }

    // Always return success — don't reveal whether email exists
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('[forgot-password] Error:', error);
    // Still return success to avoid email enumeration
    return res.status(200).json({ success: true });
  }
}

export default withApiHandler({ method: 'POST' }, handler);
