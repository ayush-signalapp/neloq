// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('../_lib/supabase/client.js', () => ({
  createServiceRoleClient: vi.fn(),
}));

vi.mock('../_lib/rate-limit.js', () => ({
  enforcePublicRateLimit: vi.fn(() => false),
}));

vi.mock('../_lib/shared/app-url.js', () => ({
  getAppBaseUrl: vi.fn(() => 'https://app.neloq.com'),
}));

vi.mock('../_lib/email/resend.js', () => ({
  sendEmail: vi.fn(),
}));

vi.mock('../_lib/email/templates/password-reset.js', () => ({
  generatePasswordResetHtml: vi.fn(() => '<html>reset</html>'),
  generatePasswordResetSubject: vi.fn(() => 'Reset your password'),
}));

vi.mock('../_lib/sentry.js', () => ({
  initSentry: vi.fn(),
  Sentry: {
    captureException: vi.fn(),
    captureMessage: vi.fn(),
    setUser: vi.fn(),
    setTag: vi.fn(),
    flush: vi.fn().mockResolvedValue(true),
  },
}));

import { createServiceRoleClient } from '../_lib/supabase/client.js';
import { enforcePublicRateLimit } from '../_lib/rate-limit.js';
import { sendEmail } from '../_lib/email/resend.js';
import handler from './forgot-password.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createFakeResponse() {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    setHeader(key: string, value: string) {
      this.headers[key] = value;
      return this;
    },
    end: vi.fn(),
  };
  return response as unknown as VercelResponse;
}

function createReq(body: any = {}): VercelRequest {
  return {
    method: 'POST',
    headers: { origin: 'https://app.neloq.com' },
    body,
    query: {},
  } as unknown as VercelRequest;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('POST /api/auth/forgot-password', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(enforcePublicRateLimit).mockReturnValue(false);
  });

  it('returns 400 when email is missing', async () => {
    const req = createReq({});
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Email');
  });

  it('returns success when rate limited (anti-enumeration)', async () => {
    vi.mocked(enforcePublicRateLimit).mockReturnValue(true);

    const req = createReq({ email: 'test@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    // No supabase call — rate limiter already responded with success
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('generates link and sends email on success', async () => {
    const supabase = {
      auth: {
        admin: {
          generateLink: vi.fn().mockResolvedValue({
            data: { properties: { hashed_token: 'abc123hash' } },
            error: null,
          }),
        },
      },
    };
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: true });

    const req = createReq({ email: 'Test@Example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect(sendEmail).toHaveBeenCalled();

    // Verify email was sent to normalized address
    const emailCall = vi.mocked(sendEmail).mock.calls[0][0];
    expect(emailCall.to).toBe('test@example.com');
  });

  it('returns success even when generateLink fails (anti-enumeration)', async () => {
    const supabase = {
      auth: {
        admin: {
          generateLink: vi.fn().mockResolvedValue({
            data: null,
            error: { message: 'User not found' },
          }),
        },
      },
    };
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'nonexistent@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    // Must still return success to prevent email enumeration
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('returns success when hashed_token is missing', async () => {
    const supabase = {
      auth: {
        admin: {
          generateLink: vi.fn().mockResolvedValue({
            data: { properties: {} }, // no hashed_token
            error: null,
          }),
        },
      },
    };
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'test@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('returns success even when email send fails', async () => {
    const supabase = {
      auth: {
        admin: {
          generateLink: vi.fn().mockResolvedValue({
            data: { properties: { hashed_token: 'abc123hash' } },
            error: null,
          }),
        },
      },
    };
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: false, error: 'SMTP timeout' });

    const req = createReq({ email: 'test@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    // Still returns success — email failure is silent
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
  });

  it('returns success even on unexpected errors (catch block)', async () => {
    const supabase = {
      auth: {
        admin: {
          generateLink: vi.fn().mockRejectedValue(new Error('Network error')),
        },
      },
    };
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'test@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    // Even unexpected errors return success
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
  });
});
