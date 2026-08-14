// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('../../_lib/auth/middleware.js', () => ({
  requireAuth: vi.fn(),
}));

vi.mock('../../_lib/supabase/client.js', () => ({
  createRlsClient: vi.fn(),
}));

vi.mock('../../_lib/email/resend.js', () => ({
  sendEmail: vi.fn(),
}));

vi.mock('../../_lib/utils/invite-token.js', () => ({
  generateInviteToken: vi.fn(() => 'mock-invite-token'),
  hashInviteToken: vi.fn(() => 'mock-hashed-token'),
}));

vi.mock('../../_lib/shared/app-url.js', () => ({
  getAppBaseUrl: vi.fn(() => 'https://app.neloq.com'),
}));

vi.mock('../../_lib/email/templates/workspace-invite.js', () => ({
  generateWorkspaceInviteHtml: vi.fn(() => '<html>invite</html>'),
  generateInviteSubject: vi.fn(() => 'You have been invited'),
}));

vi.mock('../../_lib/sentry.js', () => ({
  initSentry: vi.fn(),
  Sentry: {
    captureException: vi.fn(),
    captureMessage: vi.fn(),
    setUser: vi.fn(),
    setTag: vi.fn(),
    flush: vi.fn().mockResolvedValue(true),
  },
}));

import { requireAuth } from '../../_lib/auth/middleware.js';
import { createRlsClient } from '../../_lib/supabase/client.js';
import { sendEmail } from '../../_lib/email/resend.js';
import { hashInviteToken } from '../../_lib/utils/invite-token.js';
import handler from './invite.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeChain(result: { data?: any; error?: any; count?: number } = {}) {
  const chain: Record<string, any> = {};
  chain.data = result.data ?? null;
  chain.error = result.error ?? null;
  if (result.count !== undefined) chain.count = result.count;

  const methods = ['select', 'eq', 'ilike', 'is', 'gt', 'neq', 'in'];
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain);
  chain.single = vi
    .fn()
    .mockReturnValue({ data: result.data ?? null, error: result.error ?? null });
  chain.insert = vi.fn().mockReturnValue(chain);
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

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('POST /api/settings/team/invite', () => {
  const AUTH = {
    authToken: 'test-token',
    workspaceId: 'ws-1',
    user: { id: 'auth-user-1', email: 'admin@example.com' },
  };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(AUTH);
  });

  it('returns 400 when user_id is missing from body', async () => {
    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: {},
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    vi.mocked(createRlsClient).mockReturnValue({} as any);
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('user_id');
  });

  it('returns 403 when requester is not found in workspace', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: { user_id: 'target-user' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    await handler(req, res);
    expect((res as any).statusCode).toBe(403);
  });

  it('returns 403 when requester is not admin or super_admin', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'req-1', full_name: 'Member', role: 'member' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: { user_id: 'target-user' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    await handler(req, res);
    expect((res as any).statusCode).toBe(403);
    expect((res as any).body.error).toContain('admin');
  });

  it('returns 404 when invitee is not found', async () => {
    const supabase = createSupabaseMock({
      users: [
        { data: { id: 'req-1', full_name: 'Admin', role: 'admin' } },
        { data: null, error: { code: 'PGRST116' } },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: { user_id: 'nonexistent' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    await handler(req, res);
    expect((res as any).statusCode).toBe(404);
  });

  it('returns 400 when invitee status is not shadow', async () => {
    const supabase = createSupabaseMock({
      users: [
        { data: { id: 'req-1', full_name: 'Admin', role: 'admin' } },
        {
          data: {
            id: 'target-1',
            email: 'active@example.com',
            full_name: 'Active User',
            status: 'active',
          },
        },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: { user_id: 'target-1' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('shadow');
  });

  it('returns 400 when a pending invite already exists', async () => {
    const supabase = createSupabaseMock({
      users: [
        { data: { id: 'req-1', full_name: 'Admin', role: 'admin' } },
        {
          data: {
            id: 'target-1',
            email: 'shadow@example.com',
            full_name: 'Shadow',
            status: 'shadow',
          },
        },
      ],
      workspace_invites: [{ data: { id: 'inv-1', expires_at: '2025-12-31T00:00:00Z' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: { user_id: 'target-1' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.expires_at).toBeDefined();
  });

  it('happy path: creates invite, updates status, sends email → 200', async () => {
    const supabase = createSupabaseMock({
      users: [
        // Requester
        { data: { id: 'req-1', full_name: 'Admin User', role: 'super_admin' } },
        // Invitee
        {
          data: {
            id: 'target-1',
            email: 'shadow@example.com',
            full_name: 'Shadow User',
            status: 'shadow',
          },
        },
        // Update status to 'invited'
        { data: null, error: null },
      ],
      workspace_invites: [
        // No existing invite
        { data: null, error: { code: 'PGRST116' } },
        // Insert new invite — success
        { data: null, error: null },
      ],
      workspaces: [
        // Workspace name
        { data: { name: 'My Workspace' } },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: true });

    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: { user_id: 'target-1' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.email_sent).toBe(true);
    // Verify token hash is stored, not raw token (security)
    expect(hashInviteToken).toHaveBeenCalled();
    expect(sendEmail).toHaveBeenCalled();
  });

  it('returns success with email_sent=false when email delivery fails', async () => {
    const supabase = createSupabaseMock({
      users: [
        { data: { id: 'req-1', full_name: 'Admin', role: 'admin' } },
        {
          data: {
            id: 'target-1',
            email: 'shadow@example.com',
            full_name: 'Shadow',
            status: 'shadow',
          },
        },
        { data: null, error: null },
      ],
      workspace_invites: [
        { data: null, error: { code: 'PGRST116' } },
        { data: null, error: null },
      ],
      workspaces: [{ data: { name: 'My Workspace' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);
    vi.mocked(sendEmail).mockResolvedValue({ success: false, error: 'SMTP timeout' });

    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: { user_id: 'target-1' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    await handler(req, res);

    // Invite still created successfully — just email failed
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.email_sent).toBe(false);
  });

  it('returns 500 when invite insert fails', async () => {
    const supabase = createSupabaseMock({
      users: [
        { data: { id: 'req-1', full_name: 'Admin', role: 'admin' } },
        {
          data: {
            id: 'target-1',
            email: 'shadow@example.com',
            full_name: 'Shadow',
            status: 'shadow',
          },
        },
      ],
      workspace_invites: [
        { data: null, error: { code: 'PGRST116' } },
        // Insert fails
        { data: null, error: { message: 'FK violation' } },
      ],
      workspaces: [{ data: { name: 'My Workspace' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: { user_id: 'target-1' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(500);
    expect((res as any).body.error).toContain('invitation');
    // Email should NOT have been sent
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
