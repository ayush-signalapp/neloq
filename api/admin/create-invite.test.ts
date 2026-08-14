// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('../_lib/auth/middleware.js', () => ({
  requireAuth: vi.fn(),
}));

vi.mock('../_lib/supabase/client.js', () => ({
  createServiceRoleClient: vi.fn(),
}));

vi.mock('../_lib/email/resend.js', () => ({
  sendEmail: vi.fn(),
}));

vi.mock('../_lib/email/templates/signup-invite.js', () => ({
  generateSignupInviteHtml: vi.fn(() => '<html>invite</html>'),
  generateSignupInviteSubject: vi.fn(() => 'Your Neloq Invite'),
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

import { requireAuth } from '../_lib/auth/middleware.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';
import { sendEmail } from '../_lib/email/resend.js';
import handler from './create-invite.js';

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
    headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
    body,
    query: {},
  } as unknown as VercelRequest;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

const AUTH = {
  authToken: 'test-token',
  workspaceId: 'ws-1',
  user: { id: 'auth-user-1', email: 'admin@example.com' },
};

describe('POST /api/admin/create-invite', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(AUTH);
  });

  it('returns 403 when user is not found', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'new@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(403);
  });

  it('returns 403 when user is not super_admin', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'req-1', role: 'admin' } }],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'new@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(403);
    expect((res as any).body.error).toContain('super admins');
  });

  it('returns 400 when email is missing', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'req-1', role: 'super_admin' } }],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({});
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Email');
  });

  it('re-uses existing valid invite and re-sends email', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'req-1', role: 'super_admin' } }],
      signup_invites: [
        {
          data: {
            id: 'inv-1',
            invite_code: 'EXIST1',
            expires_at: '2099-12-31T00:00:00Z',
          },
        },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: true });

    const req = createReq({ email: 'existing@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.isExisting).toBe(true);
    expect((res as any).body.inviteCode).toBe('EXIST1');
    expect((res as any).body.emailSent).toBe(true);
    expect(sendEmail).toHaveBeenCalled();
  });

  it('updates limits when re-using existing invite', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'req-1', role: 'super_admin' } }],
      signup_invites: [
        // Existing invite
        {
          data: {
            id: 'inv-1',
            invite_code: 'EXIST1',
            expires_at: '2099-12-31T00:00:00Z',
          },
        },
        // Update limits call
        { data: null, error: null },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: true });

    const req = createReq({
      email: 'existing@example.com',
      activeAgentLimit: 10000,
      resurrectionLimit: 5000,
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.isExisting).toBe(true);
    // The update call should have been made on signup_invites
    expect(supabase.from).toHaveBeenCalledWith('signup_invites');
  });

  it('creates new invite and sends email on success', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'req-1', role: 'super_admin' } }],
      signup_invites: [
        // No existing invite
        { data: null, error: { code: 'PGRST116' } },
        // Insert new invite — success
        { data: null, error: null },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: true });

    const req = createReq({ email: ' New@Example.com ' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.emailSent).toBe(true);
    expect((res as any).body.inviteCode).toBeDefined();
    expect((res as any).body.expiresAt).toBeDefined();
    // isExisting should not be present for new invites
    expect((res as any).body.isExisting).toBeUndefined();
  });

  it('returns success with emailSent=false when email fails', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'req-1', role: 'super_admin' } }],
      signup_invites: [
        { data: null, error: { code: 'PGRST116' } },
        { data: null, error: null },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: false, error: 'SMTP timeout' });

    const req = createReq({ email: 'new@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.emailSent).toBe(false);
  });

  it('returns 500 when invite insert fails', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'req-1', role: 'super_admin' } }],
      signup_invites: [
        { data: null, error: { code: 'PGRST116' } },
        // Insert fails
        { data: null, error: { message: 'DB error' } },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'new@example.com' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(500);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
