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

vi.mock('../_lib/utils/invite-token.js', () => ({
  hashInviteToken: vi.fn((token: string) => `hashed_${token}`),
}));

vi.mock('../_lib/shared/app-url.js', () => ({
  getAppBaseUrl: vi.fn(() => 'https://app.neloq.com'),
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
import handler from './accept-invite.js';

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
  chain.insert = vi.fn().mockReturnValue(chain);
  chain.update = vi.fn().mockReturnValue(chain);
  chain.delete = vi.fn().mockReturnValue(chain);
  return chain;
}

/**
 * Creates a Supabase mock with queue-based responses.
 * Also supports auth.getUser for POST accept-invite flow.
 */
function createSupabaseMock(
  queues: Record<string, Array<{ data?: any; error?: any }>>,
  authGetUser?: { data?: any; error?: any }
) {
  return {
    from: vi.fn((table: string) => {
      const q = queues[table];
      if (q && q.length > 0) return makeChain(q.shift()!);
      return makeChain();
    }),
    auth: {
      getUser: vi
        .fn()
        .mockResolvedValue(
          authGetUser ?? { data: { user: null }, error: { message: 'No mock configured' } }
        ),
    },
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
// Tests — GET (validate invite token)
// ---------------------------------------------------------------------------

describe('GET /api/auth/accept-invite', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(enforcePublicRateLimit).mockReturnValue(false);
  });

  it('returns 400 when token query param is missing', async () => {
    const supabase = createSupabaseMock({});
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      body: {},
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Missing invite token');
  });

  it('returns 404 when token hash is not found', async () => {
    const supabase = createSupabaseMock({
      workspace_invites: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      body: {},
      query: { token: 'invalid-token' },
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(404);
  });

  it('returns 400 when invite is already accepted', async () => {
    const supabase = createSupabaseMock({
      workspace_invites: [
        {
          data: {
            id: 'inv-1',
            workspace_id: 'ws-1',
            user_id: 'user-1',
            expires_at: '2099-12-31T00:00:00Z',
            accepted_at: '2025-01-15T00:00:00Z',
            workspaces: { name: 'Test Workspace' },
            users: { email: 'test@example.com', full_name: 'Jane' },
          },
        },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      body: {},
      query: { token: 'valid-token' },
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('already been accepted');
    expect((res as any).body.redirect).toContain('/login');
  });

  it('returns 400 when invite is expired', async () => {
    const supabase = createSupabaseMock({
      workspace_invites: [
        {
          data: {
            id: 'inv-1',
            workspace_id: 'ws-1',
            user_id: 'user-1',
            expires_at: '2020-01-01T00:00:00Z',
            accepted_at: null,
            workspaces: { name: 'Test Workspace' },
            users: { email: 'test@example.com', full_name: 'Jane' },
          },
        },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      body: {},
      query: { token: 'valid-token' },
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('expired');
  });

  it('returns valid invite details on success', async () => {
    const supabase = createSupabaseMock({
      workspace_invites: [
        {
          data: {
            id: 'inv-1',
            workspace_id: 'ws-1',
            user_id: 'user-1',
            expires_at: '2099-12-31T00:00:00Z',
            accepted_at: null,
            workspaces: { name: 'Acme Corp' },
            users: { email: 'jane@acme.com', full_name: 'Jane Doe' },
          },
        },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      body: {},
      query: { token: 'valid-token' },
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.valid).toBe(true);
    expect((res as any).body.workspace_name).toBe('Acme Corp');
    expect((res as any).body.email).toBe('jane@acme.com');
    expect((res as any).body.name).toBe('Jane Doe');
  });
});

// ---------------------------------------------------------------------------
// Tests — POST (accept invite)
// ---------------------------------------------------------------------------

describe('POST /api/auth/accept-invite', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(enforcePublicRateLimit).mockReturnValue(false);
  });

  it('returns 401 when authorization header is missing', async () => {
    const supabase = createSupabaseMock({});
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com' },
      body: { token: 'invite-token' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(401);
  });

  it('returns 400 when invite token is missing from body', async () => {
    const supabase = createSupabaseMock({});
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com', authorization: 'Bearer valid-jwt' },
      body: {},
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Missing invite token');
  });

  it('returns 401 when auth token is invalid', async () => {
    const supabase = createSupabaseMock(
      {},
      { data: { user: null }, error: { message: 'Invalid token' } }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com', authorization: 'Bearer bad-jwt' },
      body: { token: 'invite-token' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(401);
    expect((res as any).body.error).toContain('Invalid authentication');
  });

  it('returns 404 when invite token hash is not found', async () => {
    const supabase = createSupabaseMock(
      {
        workspace_invites: [{ data: null, error: { code: 'PGRST116' } }],
      },
      { data: { user: { id: 'auth-1', email: 'test@example.com' } }, error: null }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com', authorization: 'Bearer valid-jwt' },
      body: { token: 'unknown-token' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(404);
  });

  it('returns 400 when invite is already accepted', async () => {
    const supabase = createSupabaseMock(
      {
        workspace_invites: [
          {
            data: {
              id: 'inv-1',
              workspace_id: 'ws-1',
              user_id: 'user-1',
              expires_at: '2099-12-31T00:00:00Z',
              accepted_at: '2025-01-15T00:00:00Z',
              users: { id: 'user-1', email: 'test@example.com', status: 'active' },
            },
          },
        ],
      },
      { data: { user: { id: 'auth-1', email: 'test@example.com' } }, error: null }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com', authorization: 'Bearer valid-jwt' },
      body: { token: 'invite-token' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('already been accepted');
  });

  it('returns 400 when invite is expired', async () => {
    const supabase = createSupabaseMock(
      {
        workspace_invites: [
          {
            data: {
              id: 'inv-1',
              workspace_id: 'ws-1',
              user_id: 'user-1',
              expires_at: '2020-01-01T00:00:00Z',
              accepted_at: null,
              users: { id: 'user-1', email: 'test@example.com', status: 'invited' },
            },
          },
        ],
      },
      { data: { user: { id: 'auth-1', email: 'test@example.com' } }, error: null }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com', authorization: 'Bearer valid-jwt' },
      body: { token: 'invite-token' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('expired');
  });

  it('returns 403 when email does not match (case-insensitive)', async () => {
    const supabase = createSupabaseMock(
      {
        workspace_invites: [
          {
            data: {
              id: 'inv-1',
              workspace_id: 'ws-1',
              user_id: 'user-1',
              expires_at: '2099-12-31T00:00:00Z',
              accepted_at: null,
              users: { id: 'user-1', email: 'other@example.com', status: 'invited' },
            },
          },
        ],
      },
      { data: { user: { id: 'auth-1', email: 'test@example.com' } }, error: null }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com', authorization: 'Bearer valid-jwt' },
      body: { token: 'invite-token' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(403);
    expect((res as any).body.error).toContain('different email');
    expect((res as any).body.expected_email).toBe('other@example.com');
  });

  it('returns 500 when user link operation fails', async () => {
    const supabase = createSupabaseMock(
      {
        workspace_invites: [
          {
            data: {
              id: 'inv-1',
              workspace_id: 'ws-1',
              user_id: 'user-1',
              expires_at: '2099-12-31T00:00:00Z',
              accepted_at: null,
              users: { id: 'user-1', email: 'test@example.com', status: 'invited' },
            },
          },
        ],
        // user update (link) fails
        users: [{ data: null, error: { message: 'DB error' } }],
      },
      { data: { user: { id: 'auth-1', email: 'test@example.com' } }, error: null }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com', authorization: 'Bearer valid-jwt' },
      body: { token: 'invite-token' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(500);
    expect((res as any).body.error).toContain('Failed to accept');
  });

  it('accepts invite successfully — links user and returns workspace info', async () => {
    const supabase = createSupabaseMock(
      {
        workspace_invites: [
          // Fetch invite
          {
            data: {
              id: 'inv-1',
              workspace_id: 'ws-1',
              user_id: 'user-1',
              expires_at: '2099-12-31T00:00:00Z',
              accepted_at: null,
              users: { id: 'user-1', email: 'Test@Example.com', status: 'invited' },
            },
          },
          // Mark invite as accepted
          { data: null, error: null },
        ],
        // User link update (success)
        users: [{ data: null, error: null }],
        // Workspace settings
        workspace_settings: [{ data: { onboarding_step: 'connect_crm' } }],
      },
      { data: { user: { id: 'auth-1', email: 'Test@Example.com' } }, error: null }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com', authorization: 'Bearer valid-jwt' },
      body: { token: 'invite-token' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.workspace_id).toBe('ws-1');
    expect((res as any).body.user_id).toBe('user-1');
    expect((res as any).body.onboarding_step).toBe('connect_crm');
  });

  it('defaults onboarding_step to completed when settings are missing', async () => {
    const supabase = createSupabaseMock(
      {
        workspace_invites: [
          {
            data: {
              id: 'inv-1',
              workspace_id: 'ws-1',
              user_id: 'user-1',
              expires_at: '2099-12-31T00:00:00Z',
              accepted_at: null,
              users: { id: 'user-1', email: 'test@example.com', status: 'invited' },
            },
          },
          { data: null, error: null },
        ],
        users: [{ data: null, error: null }],
        workspace_settings: [{ data: null, error: { code: 'PGRST116' } }],
      },
      { data: { user: { id: 'auth-1', email: 'test@example.com' } }, error: null }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com', authorization: 'Bearer valid-jwt' },
      body: { token: 'invite-token' },
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.onboarding_step).toBe('completed');
  });
});
