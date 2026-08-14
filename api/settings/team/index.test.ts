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
import handler from './index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeListChain(result: { data?: any; error?: any }) {
  const chain: Record<string, any> = {};
  chain.data = result.data ?? null;
  chain.error = result.error ?? null;

  const methods = ['select', 'eq', 'ilike', 'is', 'gt', 'neq', 'in'];
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain);
  chain.order = vi.fn().mockReturnValue(chain);
  chain.single = vi
    .fn()
    .mockReturnValue({ data: result.data ?? null, error: result.error ?? null });
  return chain;
}

function createSupabaseMock(queues: Record<string, Array<{ data?: any; error?: any }>>) {
  return {
    from: vi.fn((table: string) => {
      const q = queues[table];
      if (q && q.length > 0) return makeListChain(q.shift()!);
      return makeListChain({});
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

function createReq(): VercelRequest {
  return {
    method: 'GET',
    headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
    body: {},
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

describe('GET /api/settings/team', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(AUTH);
  });

  it('returns 500 when users fetch fails', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: null, error: { message: 'DB error' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(500);
  });

  it('returns empty lists for workspace with no users', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: [] }],
      workspace_invites: [{ data: [] }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.members).toEqual([]);
    expect((res as any).body.crm_users).toEqual([]);
  });

  it('categorizes auth users as members', async () => {
    const supabase = createSupabaseMock({
      users: [
        {
          data: [
            {
              id: 'u1',
              email: 'admin@acme.com',
              full_name: 'Admin',
              role: 'super_admin',
              status: 'active',
              avatar_url: null,
              crm_id: null,
              last_active_at: null,
              auth_user_id: 'auth-1',
            },
          ],
        },
      ],
      workspace_invites: [{ data: [] }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.members).toHaveLength(1);
    expect((res as any).body.members[0].id).toBe('u1');
    expect((res as any).body.crm_users).toHaveLength(0);
  });

  it('categorizes shadow users without pending invites as crm_users', async () => {
    const supabase = createSupabaseMock({
      users: [
        {
          data: [
            {
              id: 'u1',
              email: 'shadow@acme.com',
              full_name: 'CRM User',
              role: null,
              status: 'shadow',
              avatar_url: null,
              crm_id: 'crm-1',
              last_active_at: null,
              auth_user_id: null,
            },
          ],
        },
      ],
      workspace_invites: [{ data: [] }], // no pending invites
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.members).toHaveLength(0);
    expect((res as any).body.crm_users).toHaveLength(1);
    expect((res as any).body.crm_users[0].id).toBe('u1');
  });

  it('moves shadow users with pending invites to members list', async () => {
    const supabase = createSupabaseMock({
      users: [
        {
          data: [
            {
              id: 'u1',
              email: 'shadow@acme.com',
              full_name: 'CRM User',
              role: null,
              status: 'shadow',
              avatar_url: null,
              crm_id: 'crm-1',
              last_active_at: null,
              auth_user_id: null,
            },
          ],
        },
      ],
      workspace_invites: [
        {
          data: [{ user_id: 'u1' }], // pending invite for this user
        },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.members).toHaveLength(1);
    expect((res as any).body.members[0].pending_invite).toBe(true);
    expect((res as any).body.members[0].status).toBe('invited');
    expect((res as any).body.crm_users).toHaveLength(0);
  });

  it('mixes all user types correctly', async () => {
    const supabase = createSupabaseMock({
      users: [
        {
          data: [
            // Auth user (active member)
            {
              id: 'u1',
              email: 'admin@acme.com',
              full_name: 'Admin',
              role: 'super_admin',
              status: 'active',
              avatar_url: null,
              crm_id: null,
              last_active_at: null,
              auth_user_id: 'auth-1',
            },
            // Invited user (no auth_user_id but status=invited)
            {
              id: 'u2',
              email: 'invited@acme.com',
              full_name: 'Invited',
              role: 'admin',
              status: 'invited',
              avatar_url: null,
              crm_id: null,
              last_active_at: null,
              auth_user_id: null,
            },
            // Shadow with pending invite
            {
              id: 'u3',
              email: 'pending@acme.com',
              full_name: 'Pending',
              role: null,
              status: 'shadow',
              avatar_url: null,
              crm_id: 'crm-3',
              last_active_at: null,
              auth_user_id: null,
            },
            // Shadow without invite (CRM user)
            {
              id: 'u4',
              email: 'crm@acme.com',
              full_name: 'CRM Only',
              role: null,
              status: 'shadow',
              avatar_url: null,
              crm_id: 'crm-4',
              last_active_at: null,
              auth_user_id: null,
            },
            // Disabled user (should be excluded from both lists)
            {
              id: 'u5',
              email: 'disabled@acme.com',
              full_name: 'Gone',
              role: 'member',
              status: 'disabled',
              avatar_url: null,
              crm_id: null,
              last_active_at: null,
              auth_user_id: null,
            },
          ],
        },
      ],
      workspace_invites: [
        {
          data: [{ user_id: 'u3' }], // Only u3 has a pending invite
        },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(200);

    const members = (res as any).body.members;
    const crmUsers = (res as any).body.crm_users;

    // u1 (auth), u2 (invited status), u3 (shadow + pending invite) → members
    expect(members).toHaveLength(3);
    const memberIds = members.map((m: any) => m.id);
    expect(memberIds).toContain('u1');
    expect(memberIds).toContain('u2');
    expect(memberIds).toContain('u3');

    // u4 (shadow, no invite) → crm_users
    expect(crmUsers).toHaveLength(1);
    expect(crmUsers[0].id).toBe('u4');

    // u5 (disabled) → neither list
  });

  it('handles invites fetch error gracefully (non-blocking)', async () => {
    const supabase = createSupabaseMock({
      users: [
        {
          data: [
            {
              id: 'u1',
              email: 'admin@acme.com',
              full_name: 'Admin',
              role: 'super_admin',
              status: 'active',
              avatar_url: null,
              crm_id: null,
              last_active_at: null,
              auth_user_id: 'auth-1',
            },
            {
              id: 'u2',
              email: 'shadow@acme.com',
              full_name: 'CRM',
              role: null,
              status: 'shadow',
              avatar_url: null,
              crm_id: 'crm-2',
              last_active_at: null,
              auth_user_id: null,
            },
          ],
        },
      ],
      workspace_invites: [{ data: null, error: { message: 'DB error' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    // Should still return 200 — invite failure is non-blocking
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.members).toHaveLength(1);
    // Without invite data, shadow user goes to crm_users
    expect((res as any).body.crm_users).toHaveLength(1);
  });
});
