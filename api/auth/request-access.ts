import { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../_lib/api-handler.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';
import { sendEmail } from '../_lib/email/resend.js';
import { enforcePublicRateLimit } from '../_lib/rate-limit.js';
import {
  generateAccessRequestNotificationHtml,
  generateAccessRequestSubject,
} from '../_lib/email/templates/access-request-notification.js';

const ADMIN_EMAIL = 'hey@neloq.com';

/**
 * POST /api/auth/request-access
 * Public endpoint for access request form submissions (no auth required)
 *
 * Body: { name: string, email: string, currentCrm?: string, openToCall?: boolean }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const { name, email, currentCrm, openToCall } = req.body;

  if (!name || !email) {
    return res.status(400).json({ error: 'Name and email are required' });
  }

  // Abuse control: lead-capture spam. Return success even when limited.
  if (
    enforcePublicRateLimit(req, res, {
      action: 'auth/request-access',
      max: 5,
      windowMs: 60 * 60 * 1000,
      identifiers: [{ type: 'email', value: String(email) }],
      response: { mode: 'success', status: 200, body: { success: true } },
    })
  ) {
    return;
  }

  const supabase = createServiceRoleClient();

  try {
    // Insert into access_requests table
    const { error: insertError } = await supabase.from('access_requests').insert({
      name: name.trim(),
      email: email.toLowerCase().trim(),
      current_crm: currentCrm || null,
      open_to_call: openToCall || false,
    });

    if (insertError) {
      console.error('[request-access] Insert error:', insertError);
      return res.status(500).json({ error: 'Failed to submit request' });
    }

    // Send notification email to admin
    const emailHtml = generateAccessRequestNotificationHtml({
      name: name.trim(),
      email: email.toLowerCase().trim(),
      currentCrm: currentCrm || null,
      openToCall: openToCall || false,
    });

    const emailResult = await sendEmail({
      to: ADMIN_EMAIL,
      subject: generateAccessRequestSubject(name.trim()),
      html: emailHtml,
    });

    if (!emailResult.success) {
      console.error('[request-access] Email notification failed:', emailResult.error);
      // Don't fail the request — the data is saved
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('[request-access] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST' }, handler);
