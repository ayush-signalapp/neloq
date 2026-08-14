import { Resend } from 'resend';
import dotenv from 'dotenv';
import path from 'path';
import { getTimeoutMs, withTimeout } from '../utils/timeout.js';
import { initSentry, Sentry } from '../sentry.js';

// Load environment variables
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

const resend = new Resend(process.env.RESEND_API_KEY);
const RESEND_REQUEST_TIMEOUT_MS = getTimeoutMs(process.env.RESEND_REQUEST_TIMEOUT_MS, 20000);

export interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
  from?: string;
  idempotencyKey?: string;
}

export interface SendEmailResult {
  success: boolean;
  id?: string;
  error?: string;
}

/**
 * Send a single email via Resend
 */
export async function sendEmail(params: SendEmailParams): Promise<SendEmailResult> {
  try {
    const result = await withTimeout(
      resend.emails.send(
        {
          from: params.from || 'Neloq <hey@neloq.com>',
          to: params.to,
          subject: params.subject,
          html: params.html,
        },
        params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined
      ),
      RESEND_REQUEST_TIMEOUT_MS,
      'Resend email send'
    );

    if (result.error) {
      initSentry();
      Sentry.captureMessage(`Resend API error: ${result.error.message}`, {
        level: 'warning',
        tags: { service: 'resend' },
        extra: { to: params.to, subject: params.subject, errorName: (result.error as any).name },
      });
      return { success: false, error: result.error.message };
    }

    return { success: true, id: result.data?.id };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unknown error';
    initSentry();
    Sentry.captureException(err, {
      tags: { service: 'resend' },
      extra: { to: params.to, subject: params.subject },
    });
    console.error('[Resend] Email send failed:', error);
    return { success: false, error };
  }
}

/**
 * Send multiple emails in parallel
 * Returns array of results in same order as input
 */
export async function sendBulkEmails(emails: SendEmailParams[]): Promise<SendEmailResult[]> {
  const results = await Promise.allSettled(emails.map((email) => sendEmail(email)));

  return results.map((result) => {
    if (result.status === 'fulfilled') {
      return result.value;
    }
    return { success: false, error: result.reason?.message || 'Unknown error' };
  });
}
