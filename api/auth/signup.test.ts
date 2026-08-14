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
import handler from './signup.js';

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

function createSupabaseMock(
  queues: Record<string, Array<{ data?: any; error?: any }>>,
  authAdmin?: { createUser?: any }
) {
  return {
    from: vi.fn((table: string) => {
      const q = queues[table];
      if (q && q.length > 0) return makeChain(q.shift()!);
      return makeChain();
    }),
    auth: {
      admin: {
        createUser: authAdmin?.createUser ?? vi.fn(),
      },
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

describe('POST /api/auth/signup', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(enforcePublicRateLimit).mockReturnValue(false);
  });

  it('returns 400 when email is missing', async () => {
    const req = createReq({ password: 'secret123', inviteCode: 'ABC123' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('required');
  });

  it('returns 400 when password is missing', async () => {
    const req = createReq({ email: 'test@example.com', inviteCode: 'ABC123' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
  });

  it('returns 400 when inviteCode is missing', async () => {
    const req = createReq({ email: 'test@example.com', password: 'secret123' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
  });

  it('returns 400 when password is too short', async () => {
    const req = createReq({ email: 'test@example.com', password: '12345', inviteCode: 'ABC123' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('6 characters');
  });

  it('returns early when rate limited', async () => {
    vi.mocked(enforcePublicRateLimit).mockReturnValue(true);
    const req = createReq({
      email: 'test@example.com',
      password: 'secret123',
      inviteCode: 'ABC123',
    });
    const res = createFakeResponse();
    await handler(req, res);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('returns 400 for invalid invite code', async () => {
    const supabase = createSupabaseMock({
      signup_invites: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({
      email: 'test@example.com',
      password: 'secret123',
      inviteCode: 'WRONG',
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Invalid invite');
  });

  it('returns 400 for already-used invite code', async () => {
    const supabase = createSupabaseMock({
      signup_invites: [
        {
          data: {
            id: 'inv-1',
            email: 'test@example.com',
            invite_code: 'ABC123',
            expires_at: '2099-12-31T00:00:00Z',
            used_at: '2025-01-01T00:00:00Z',
          },
        },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({
      email: 'test@example.com',
      password: 'secret123',
      inviteCode: 'ABC123',
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('already been used');
  });

  it('returns 400 for expired invite code', async () => {
    const supabase = createSupabaseMock({
      signup_invites: [
        {
          data: {
            id: 'inv-1',
            email: 'test@example.com',
            invite_code: 'ABC123',
            expires_at: '2020-01-01T00:00:00Z',
            used_at: null,
          },
        },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({
      email: 'test@example.com',
      password: 'secret123',
      inviteCode: 'ABC123',
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('expired');
  });

  it('returns 400 when invite email does not match', async () => {
    const supabase = createSupabaseMock({
      signup_invites: [
        {
          data: {
            id: 'inv-1',
            email: 'other@example.com',
            invite_code: 'ABC123',
            expires_at: '2099-12-31T00:00:00Z',
            used_at: null,
          },
        },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({
      email: 'test@example.com',
      password: 'secret123',
      inviteCode: 'ABC123',
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('not associated');
  });

  it('creates user successfully with valid invite', async () => {
    const supabase = createSupabaseMock(
      {
        signup_invites: [
          {
            data: {
              id: 'inv-1',
              email: 'test@example.com',
              invite_code: 'ABC123',
              expires_at: '2099-12-31T00:00:00Z',
              used_at: null,
            },
          },
        ],
      },
      {
        createUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'new-user-id' } },
          error: null,
        }),
      }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({
      email: 'Test@Example.com',
      password: 'secret123',
      inviteCode: 'abc123',
      fullName: 'Jane Doe',
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.userId).toBe('new-user-id');

    // Verify createUser was called with auto-confirmed email
    expect(supabase.auth.admin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'test@example.com',
        password: 'secret123',
        email_confirm: true,
      })
    );
  });

  it('returns 409 when user already exists', async () => {
    const supabase = createSupabaseMock(
      {
        signup_invites: [
          {
            data: {
              id: 'inv-1',
              email: 'test@example.com',
              invite_code: 'ABC123',
              expires_at: '2099-12-31T00:00:00Z',
              used_at: null,
            },
          },
        ],
      },
      {
        createUser: vi.fn().mockResolvedValue({
          data: null,
          error: { message: 'User already been registered' },
        }),
      }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({
      email: 'test@example.com',
      password: 'secret123',
      inviteCode: 'ABC123',
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(409);
    expect((res as any).body.error).toContain('already exists');
  });

  it('returns 400 for generic createUser errors', async () => {
    const supabase = createSupabaseMock(
      {
        signup_invites: [
          {
            data: {
              id: 'inv-1',
              email: 'test@example.com',
              invite_code: 'ABC123',
              expires_at: '2099-12-31T00:00:00Z',
              used_at: null,
            },
          },
        ],
      },
      {
        createUser: vi.fn().mockResolvedValue({
          data: null,
          error: { message: 'Weak password' },
        }),
      }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({
      email: 'test@example.com',
      password: 'secret123',
      inviteCode: 'ABC123',
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
  });

  it('returns 500 when createUser returns no user data', async () => {
    const supabase = createSupabaseMock(
      {
        signup_invites: [
          {
            data: {
              id: 'inv-1',
              email: 'test@example.com',
              invite_code: 'ABC123',
              expires_at: '2099-12-31T00:00:00Z',
              used_at: null,
            },
          },
        ],
      },
      {
        createUser: vi.fn().mockResolvedValue({
          data: { user: null },
          error: null,
        }),
      }
    );
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({
      email: 'test@example.com',
      password: 'secret123',
      inviteCode: 'ABC123',
    });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(500);
  });
});
