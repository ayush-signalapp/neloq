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
import handler from './member.js';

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
  chain.single = vi.fn().mockReturnValue({
    data: result.data ?? null,
    error: result.error ?? null,
    count: result.count,
  });
  chain.insert = vi.fn().mockReturnValue(chain);
  chain.update = vi.fn().mockReturnValue(chain);
  chain.delete = vi.fn().mockReturnValue(chain);
  return chain;
}

function createSupabaseMock(
  queues: Record<string, Array<{ data?: any; error?: any; count?: number }>>
) {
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

function createReq(
  method: string,
  query: Record<string, string> = {},
  body: any = {}
): VercelRequest {
  return {
    method,
    headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
    body,
    query,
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

describe('/api/settings/team/member', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(AUTH);
  });

  it('returns 400 when userId query param is missing', async () => {
    const req = createReq('PUT', {});
    const res = createFakeResponse();
    vi.mocked(createRlsClient).mockReturnValue({} as any);

    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('userId');
  });

  it('returns 403 when requester is not found in workspace', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq('PUT', { userId: 'target-1' });
    const res = createFakeResponse();

    await handler(req, res);
    expect((res as any).statusCode).toBe(403);
  });

  it('returns 403 when requester is not admin', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'req-1', role: 'member' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq('PUT', { userId: 'target-1' });
    const res = createFakeResponse();

    await handler(req, res);
    expect((res as any).statusCode).toBe(403);
  });

  it('returns 404 when target user is not found', async () => {
    const supabase = createSupabaseMock({
      users: [
        { data: { id: 'req-1', role: 'admin' } },
        { data: null, error: { code: 'PGRST116' } },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq('PUT', { userId: 'nonexistent' });
    const res = createFakeResponse();

    await handler(req, res);
    expect((res as any).statusCode).toBe(404);
  });

  // ── PUT — update role ─────────────────────────────────────────────────

  describe('PUT — update role', () => {
    it('returns 400 for invalid role value', async () => {
      const supabase = createSupabaseMock({
        users: [
          { data: { id: 'req-1', role: 'admin' } },
          { data: { id: 'target-1', email: 'user@example.com', role: 'admin', status: 'active' } },
        ],
      });
      vi.mocked(createRlsClient).mockReturnValue(supabase as any);

      const req = createReq('PUT', { userId: 'target-1' }, { role: 'viewer' });
      const res = createFakeResponse();

      await handler(req, res);
      expect((res as any).statusCode).toBe(400);
      expect((res as any).body.error).toContain('role');
    });

    it('successfully updates role and returns updated member', async () => {
      const updatedMember = {
        id: 'target-1',
        email: 'user@example.com',
        full_name: 'Jane',
        role: 'super_admin',
        status: 'active',
        avatar_url: null,
      };

      const supabase = createSupabaseMock({
        users: [
          // Requester
          { data: { id: 'req-1', role: 'super_admin' } },
          // Target user
          { data: { id: 'target-1', email: 'user@example.com', role: 'admin', status: 'active' } },
          // Update result
          { data: updatedMember },
        ],
      });
      vi.mocked(createRlsClient).mockReturnValue(supabase as any);

      const req = createReq('PUT', { userId: 'target-1' }, { role: 'super_admin' });
      const res = createFakeResponse();

      await handler(req, res);
      expect((res as any).statusCode).toBe(200);
      expect((res as any).body.success).toBe(true);
      expect((res as any).body.member.role).toBe('super_admin');
    });

    it('returns 500 when DB update fails', async () => {
      const supabase = createSupabaseMock({
        users: [
          { data: { id: 'req-1', role: 'admin' } },
          { data: { id: 'target-1', email: 'user@example.com', role: 'admin', status: 'active' } },
          // Update error
          { data: null, error: { message: 'DB error' } },
        ],
      });
      vi.mocked(createRlsClient).mockReturnValue(supabase as any);

      const req = createReq('PUT', { userId: 'target-1' }, { role: 'admin' });
      const res = createFakeResponse();

      await handler(req, res);
      expect((res as any).statusCode).toBe(500);
    });
  });

  // ── DELETE — remove member ────────────────────────────────────────────

  describe('DELETE — remove member', () => {
    it('returns 400 when trying to remove self', async () => {
      const supabase = createSupabaseMock({
        users: [
          // Requester
          { data: { id: 'self-id', role: 'admin' } },
          // Target = same user
          { data: { id: 'self-id', email: 'admin@example.com', role: 'admin', status: 'active' } },
        ],
      });
      vi.mocked(createRlsClient).mockReturnValue(supabase as any);

      const req = createReq('DELETE', { userId: 'self-id' });
      const res = createFakeResponse();

      await handler(req, res);
      expect((res as any).statusCode).toBe(400);
      expect((res as any).body.error).toContain('yourself');
    });

    it('returns 400 when target is the last super_admin', async () => {
      const supabase = createSupabaseMock({
        users: [
          { data: { id: 'req-1', role: 'super_admin' } },
          {
            data: {
              id: 'target-1',
              email: 'owner@example.com',
              role: 'super_admin',
              status: 'active',
            },
          },
          // Super admin count = 1 (only one active super admin)
          { count: 1 },
        ],
      });
      vi.mocked(createRlsClient).mockReturnValue(supabase as any);

      const req = createReq('DELETE', { userId: 'target-1' });
      const res = createFakeResponse();

      await handler(req, res);
      expect((res as any).statusCode).toBe(400);
      expect((res as any).body.error).toContain('last super admin');
    });

    it('allows deletion when target is super_admin but 2+ exist', async () => {
      const supabase = createSupabaseMock({
        users: [
          { data: { id: 'req-1', role: 'super_admin' } },
          {
            data: {
              id: 'target-1',
              email: 'other@example.com',
              role: 'super_admin',
              status: 'active',
            },
          },
          // 2 active super admins
          { count: 2 },
          // Soft delete — success
          { data: null, error: null },
        ],
        workspace_invites: [
          // Cancel pending invites — success
          { data: null, error: null },
        ],
      });
      vi.mocked(createRlsClient).mockReturnValue(supabase as any);

      const req = createReq('DELETE', { userId: 'target-1' });
      const res = createFakeResponse();

      await handler(req, res);
      expect((res as any).statusCode).toBe(200);
      expect((res as any).body.success).toBe(true);
    });

    it('successfully soft-deletes member and cancels pending invites', async () => {
      const supabase = createSupabaseMock({
        users: [
          { data: { id: 'req-1', role: 'admin' } },
          {
            data: { id: 'target-1', email: 'member@example.com', role: 'admin', status: 'active' },
          },
          // Not a super admin, so no count check needed by the code path
          // But the code always counts super admins — this returns count for non-super admin target
          { count: 1 },
          // Soft delete
          { data: null, error: null },
        ],
        workspace_invites: [{ data: null, error: null }],
      });
      vi.mocked(createRlsClient).mockReturnValue(supabase as any);

      const req = createReq('DELETE', { userId: 'target-1' });
      const res = createFakeResponse();

      await handler(req, res);
      expect((res as any).statusCode).toBe(200);
      expect((res as any).body.success).toBe(true);
      expect((res as any).body.message).toContain('member@example.com');
    });

    it('returns 500 when soft delete fails', async () => {
      const supabase = createSupabaseMock({
        users: [
          { data: { id: 'req-1', role: 'admin' } },
          {
            data: { id: 'target-1', email: 'member@example.com', role: 'admin', status: 'active' },
          },
          { count: 1 },
          // Soft delete fails
          { data: null, error: { message: 'DB error' } },
        ],
      });
      vi.mocked(createRlsClient).mockReturnValue(supabase as any);

      const req = createReq('DELETE', { userId: 'target-1' });
      const res = createFakeResponse();

      await handler(req, res);
      expect((res as any).statusCode).toBe(500);
    });
  });
});
