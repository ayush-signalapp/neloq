import { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../_lib/api-handler.js';
import { enforcePublicRateLimit } from '../_lib/rate-limit.js';

/**
 * POST /api/auth/check-email
 * Deprecated: do not reveal whether an email exists (user enumeration).
 *
 * Body: { email: string }
 * Returns: { exists: boolean }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const { email } = req.body;

  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Email is required' });
  }

  // Abuse control: constant response but avoid being used for high-volume probes.
  if (
    enforcePublicRateLimit(req, res, {
      action: 'auth/check-email',
      max: 60,
      windowMs: 10 * 60 * 1000,
      identifiers: [{ type: 'email', value: email }],
      response: { mode: 'success', status: 200, body: { exists: true } },
    })
  ) {
    return;
  }

  // Always return a constant response to avoid user enumeration.
  // Login should display a generic invalid-credentials message.
  return res.status(200).json({ exists: true });
}

export default withApiHandler({ method: 'POST' }, handler);
