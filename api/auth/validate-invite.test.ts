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
  enforcePublicRateLimit: vi.fn(() => false), // default: not rate-limited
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
import handler from './validate-invite.js';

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

describe('POST /api/auth/validate-invite', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(enforcePublicRateLimit).mockReturnValue(false);
  });

  it('returns 400 when email is missing', async () => {
    const req = createReq({ inviteCode: 'ABC123' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.valid).toBe(false);
  });

  it('returns 400 when inviteCode is missing', async () => {
    const req = createReq({ email: 'test@example.com' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.valid).toBe(false);
  });

  it('returns rate limit response when enforcePublicRateLimit triggers', async () => {
    // When the rate limiter returns true, it means it already sent the response
    vi.mocked(enforcePublicRateLimit).mockReturnValue(true);

    const req = createReq({ email: 'test@example.com', inviteCode: 'ABC123' });
    const res = createFakeResponse();
    await handler(req, res);

    // Handler should return early — no supabase call made
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('returns valid:false when invite code is not found', async () => {
    const supabase = createSupabaseMock({
      signup_invites: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'test@example.com', inviteCode: 'INVALID' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.valid).toBe(false);
    expect((res as any).body.error).toContain('Invalid');
  });

  it('returns valid:false when invite is already used', async () => {
    const supabase = createSupabaseMock({
      signup_invites: [
        {
          data: {
            id: 'inv-1',
            email: 'test@example.com',
            invite_code: 'ABC123',
            expires_at: '2099-12-31T00:00:00Z',
            used_at: '2025-01-15T00:00:00Z',
          },
        },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'test@example.com', inviteCode: 'ABC123' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.valid).toBe(false);
    expect((res as any).body.error).toContain('already been used');
  });

  it('returns valid:false when invite is expired', async () => {
    const supabase = createSupabaseMock({
      signup_invites: [
        {
          data: {
            id: 'inv-1',
            email: 'test@example.com',
            invite_code: 'ABC123',
            expires_at: '2020-01-01T00:00:00Z', // past date
            used_at: null,
          },
        },
      ],
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'test@example.com', inviteCode: 'ABC123' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.valid).toBe(false);
    expect((res as any).body.error).toContain('expired');
  });

  it('returns valid:false when email does not match (case-insensitive)', async () => {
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

    const req = createReq({ email: 'test@example.com', inviteCode: 'ABC123' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.valid).toBe(false);
    expect((res as any).body.error).toContain('not associated');
  });

  it('returns valid:true for a valid invite', async () => {
    const supabase = createSupabaseMock({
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
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createReq({ email: 'Test@Example.com', inviteCode: ' abc123 ' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.valid).toBe(true);
  });
});
