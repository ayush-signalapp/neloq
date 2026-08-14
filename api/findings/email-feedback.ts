import { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../_lib/api-handler.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';
import crypto from 'crypto';

function getFeedbackSecret(): string {
  const secret = process.env.FEEDBACK_HMAC_SECRET;
  if (!secret || secret.trim() === '') {
    throw new Error('Missing FEEDBACK_HMAC_SECRET');
  }
  return secret;
}

function isSha256HexDigest(value: string): boolean {
  // sha256 hex digest is always 64 hex chars.
  return /^[0-9a-f]{64}$/i.test(value);
}

/**
 * Generates an HMAC token for email feedback links
 */
export function generateFeedbackToken(findingId: string, workspaceId: string): string {
  const payload = `${findingId}:${workspaceId}`;
  return crypto.createHmac('sha256', getFeedbackSecret()).update(payload).digest('hex');
}

export function verifyFeedbackToken(
  findingId: string,
  workspaceId: string,
  token: string
): boolean {
  if (!isSha256HexDigest(token)) return false;

  const expectedToken = generateFeedbackToken(findingId, workspaceId);
  if (token.length !== expectedToken.length) return false;

  // Safe now because both buffers are fixed-length.
  return crypto.timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(expectedToken, 'hex'));
}

/**
 * Builds a feedback URL for embedding in emails
 */
export function buildFeedbackUrl(findingId: string, workspaceId: string, baseUrl: string): string {
  const token = generateFeedbackToken(findingId, workspaceId);
  return `${baseUrl}/api/findings/email-feedback?finding_id=${findingId}&workspace_id=${workspaceId}&token=${token}`;
}

/**
 * GET /api/findings/email-feedback
 *
 * Unauthenticated endpoint for recording feedback from email links.
 * Secured via HMAC token. Returns a simple HTML page confirming the action.
 *
 * Query params:
 * - finding_id: string
 * - workspace_id: string
 * - token: string (HMAC signature)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const findingId = Array.isArray(req.query.finding_id)
    ? req.query.finding_id[0]
    : req.query.finding_id;
  const workspaceId = Array.isArray(req.query.workspace_id)
    ? req.query.workspace_id[0]
    : req.query.workspace_id;
  const token = Array.isArray(req.query.token) ? req.query.token[0] : req.query.token;

  if (
    !findingId ||
    !workspaceId ||
    !token ||
    typeof findingId !== 'string' ||
    typeof workspaceId !== 'string' ||
    typeof token !== 'string'
  ) {
    return res
      .status(400)
      .send(
        renderPage('Invalid link', 'This feedback link is missing required parameters.', false)
      );
  }

  // Fail closed if the server is misconfigured.
  try {
    getFeedbackSecret();
  } catch {
    return res
      .status(500)
      .send(renderPage('Unavailable', 'This feedback link cannot be processed right now.', false));
  }

  // Verify HMAC token
  const isValid = verifyFeedbackToken(findingId, workspaceId, token);

  if (!isValid) {
    return res
      .status(403)
      .send(renderPage('Invalid link', 'This feedback link has expired or is invalid.', false));
  }

  const supabase = createServiceRoleClient();

  // Check if feedback already exists for this finding from email
  const { data: existing } = await supabase
    .from('feedback_log')
    .select('id')
    .eq('finding_id', findingId)
    .eq('workspace_id', workspaceId)
    .eq('feedback_type', 'finding_not_helpful')
    .is('user_id', null)
    .limit(1);

  if (existing && existing.length > 0) {
    return res
      .status(200)
      .send(
        renderPage(
          'Already recorded',
          'Your feedback for this finding has already been recorded. Thank you!',
          true
        )
      );
  }

  // Verify finding exists
  const { data: finding, error: findingError } = await supabase
    .from('findings')
    .select('id, status')
    .eq('id', findingId)
    .eq('workspace_id', workspaceId)
    .single();

  if (findingError || !finding) {
    return res.status(404).send(renderPage('Not found', 'This finding could not be found.', false));
  }

  // Record feedback (user_id is null for email-based feedback)
  const { error: feedbackError } = await supabase.from('feedback_log').insert({
    workspace_id: workspaceId,
    finding_id: findingId,
    feedback_type: 'finding_not_helpful',
    feedback_data: { source: 'email' },
    context_snapshot: {
      finding_status: finding.status,
      timestamp: new Date().toISOString(),
    },
  });

  if (feedbackError) {
    console.error('[Email Feedback] Failed to record:', feedbackError);
    return res
      .status(500)
      .send(
        renderPage(
          'Something went wrong',
          "We couldn't record your feedback. Please try again later.",
          false
        )
      );
  }

  return res
    .status(200)
    .send(
      renderPage(
        'Feedback recorded',
        "Thank you! We've noted that this finding wasn't relevant. This helps us improve future results.",
        true
      )
    );
}

function renderPage(title: string, message: string, success: boolean): string {
  const icon = success
    ? '<div style="font-size:48px;margin-bottom:16px">&#10003;</div>'
    : '<div style="font-size:48px;margin-bottom:16px">&#9888;</div>';
  const color = success ? '#065F46' : '#991B1B';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} - Neloq</title>
</head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#F3F4F6;display:flex;justify-content:center;align-items:center;min-height:100vh">
  <div style="max-width:420px;background:#fff;border-radius:12px;padding:40px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,0.1)">
    <div style="color:${color}">${icon}</div>
    <h1 style="font-size:20px;color:#111827;margin:0 0 12px">${title}</h1>
    <p style="font-size:15px;color:#4B5563;line-height:1.6;margin:0 0 24px">${message}</p>
    <div style="font-size:18px;font-weight:700;color:#111827;letter-spacing:-0.5px">Neloq</div>
    <div style="font-size:12px;color:#9CA3AF;margin-top:4px">Revenue Intelligence</div>
  </div>
</body>
</html>`;
}

export default withApiHandler({ method: 'GET' }, handler);
