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

vi.mock('../_lib/email/resend.js', () => ({
  sendEmail: vi.fn(),
}));

vi.mock('../_lib/email/templates/access-request-notification.js', () => ({
  generateAccessRequestNotificationHtml: vi.fn(() => '<html>request</html>'),
  generateAccessRequestSubject: vi.fn((name: string) => `New access request from ${name}`),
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
import handler from './request-access.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeChain(result: { data?: any; error?: any } = {}) {
  const chain: Record<string, any> = {};
  chain.data = result.data ?? null;
  chain.error = result.error ?? null;

  const methods = ['select', 'eq', 'ilike', 'is', 'gt', 'neq', 'in'];
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain);
  chain.single = vi
    .fn()
    .mockReturnValue({ data: result.data ?? null, error: result.error ?? null });
  chain.insert = vi.fn().mockReturnValue({ data: null, error: result.error ?? null });
  chain.update = vi.fn().mockReturnValue(chain);
  chain.delete = vi.fn().mockReturnValue(chain);
  return chain;
}

function createSupabaseMock(queues: Record<string, Array<{ data?: any; error?: any }>>) {
  return {
    from: vi.fn((table: string) => {
      const q = queues[table];
      if (q && q.length > 0) return makeChain(q.shift()!);
      return makeChain();
    }),
  };
}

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

describe('POST /api/auth/request-access', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(enforcePublicRateLimit).mockReturnValue(false);
  });

  it('returns 400 when name is missing', async () => {
    const req = createReq({ email: 'test@example.com' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Name');
  });

  it('returns 400 when email is missing', async () => {
    const req = createReq({ name: 'Jane' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
  });

  it('returns success when rate limited (silent — anti-spam)', async () => {
    vi.mocked(enforcePublicRateLimit).mockReturnValue(true);

    const req = createReq({ name: 'Jane', email: 'test@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('inserts request and sends admin notification on success', async () => {
    const supabase = createSupabaseMock({
      access_requests: [{ data: null, error: null }],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: true });

    const req = createReq({
      name: '  Jane Doe  ',
      email: '  Test@Example.com  ',
      currentCrm: 'HubSpot',
      openToCall: true,
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);

    // Admin notification email should be sent to hey@neloq.com
    expect(sendEmail).toHaveBeenCalled();
    const emailCall = vi.mocked(sendEmail).mock.calls[0][0];
    expect(emailCall.to).toBe('hey@neloq.com');
  });

  it('returns 500 when insert fails', async () => {
    const supabase = createSupabaseMock({
      access_requests: [{ data: null, error: { message: 'DB error' } }],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ name: 'Jane', email: 'test@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(500);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('returns success even when email notification fails (non-blocking)', async () => {
    const supabase = createSupabaseMock({
      access_requests: [{ data: null, error: null }],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: false, error: 'SMTP timeout' });

    const req = createReq({ name: 'Jane', email: 'test@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    // Data saved successfully → still returns 200
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
  });
});
