/**
 * Tests for api/_lib/auth/middleware.ts — Auth middleware.
 *
 * Critical: every authenticated API endpoint depends on this middleware.
 * Tests cover:
 * - Missing/malformed Authorization header
 * - Invalid auth token (Supabase returns error)
 * - User not linked to workspace
 * - Successful auth flow
 * - optionalAuth (silent fallback)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAuth, optionalAuth } from './middleware.js';
import { createSupabaseMock } from '../test-helpers/index.js';

vi.mock('../supabase/client.js', () => ({
  createServiceRoleClient: vi.fn(),
}));

import { createServiceRoleClient } from '../supabase/client.js';

function createFakeReq(authHeader?: string): VercelRequest {
  const headers: Record<string, string | undefined> = {};
  if (authHeader !== undefined) {
    headers.authorization = authHeader;
  }
  return {
    method: 'GET',
    headers,
  } as unknown as VercelRequest;
}

function createFakeRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as VercelResponse & { statusCode: number; body: unknown };
}

describe('requireAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const req = createFakeReq(undefined);
    const res = createFakeRes();

    const result = await requireAuth(req, res);

    expect(result).toBeNull();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Missing or invalid authorization header' });
  });

  it('returns 401 when Authorization header is not Bearer', async () => {
    const req = createFakeReq('Basic abc123');
    const res = createFakeRes();

    const result = await requireAuth(req, res);

    expect(result).toBeNull();
    expect(res.statusCode).toBe(401);
  });

  it('returns 401 when auth token is invalid', async () => {
    const supabase = createSupabaseMock({
      authUser: null,
      authError: { message: 'invalid_token' },
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createFakeReq('Bearer bad-token');
    const res = createFakeRes();

    const result = await requireAuth(req, res);

    expect(result).toBeNull();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Invalid or expired token' });
  });

  it('returns 403 when user is not linked to workspace', async () => {
    const supabase = createSupabaseMock({
      authUser: { id: 'auth-1', email: 'test@example.com' },
      tableQueues: {
        users: [{ data: null, error: { code: 'PGRST116', message: 'not found' } }],
      },
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createFakeReq('Bearer valid-token');
    const res = createFakeRes();

    const result = await requireAuth(req, res);

    expect(result).toBeNull();
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'User not linked to any workspace' });
  });

  it('returns AuthResult on successful authentication', async () => {
    const supabase = createSupabaseMock({
      authUser: { id: 'auth-1', email: 'admin@neloq.com' },
      tableQueues: {
        users: [{ data: { workspace_id: 'ws-123' } }],
      },
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createFakeReq('Bearer good-token');
    const res = createFakeRes();

    const result = await requireAuth(req, res);

    expect(result).toEqual({
      authToken: 'good-token',
      user: { id: 'auth-1', email: 'admin@neloq.com' },
      workspaceId: 'ws-123',
    });
  });

  it('extracts token correctly (strips "Bearer " prefix)', async () => {
    const supabase = createSupabaseMock({
      authUser: { id: 'auth-1', email: 'test@example.com' },
      tableQueues: {
        users: [{ data: { workspace_id: 'ws-1' } }],
      },
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createFakeReq('Bearer my-special-token-123');
    const res = createFakeRes();

    const result = await requireAuth(req, res);

    // Verify auth.getUser was called with the extracted token (not the full header)
    expect(supabase.auth.getUser).toHaveBeenCalledWith('my-special-token-123');
    expect(result?.authToken).toBe('my-special-token-123');
  });
});

describe('optionalAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns null when Authorization header is missing (no error)', async () => {
    const req = createFakeReq(undefined);

    const result = await optionalAuth(req);

    expect(result).toBeNull();
  });

  it('returns null when token is invalid (no error response)', async () => {
    const supabase = createSupabaseMock({
      authUser: null,
      authError: { message: 'expired_token' },
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createFakeReq('Bearer expired-token');

    const result = await optionalAuth(req);

    expect(result).toBeNull();
  });

  it('returns null when user has no workspace (no error response)', async () => {
    const supabase = createSupabaseMock({
      authUser: { id: 'auth-1', email: 'test@example.com' },
      tableQueues: {
        users: [{ data: null, error: { code: 'PGRST116' } }],
      },
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createFakeReq('Bearer valid-but-no-workspace');

    const result = await optionalAuth(req);

    expect(result).toBeNull();
  });

  it('returns AuthResult on successful authentication', async () => {
    const supabase = createSupabaseMock({
      authUser: { id: 'auth-1', email: 'user@neloq.com' },
      tableQueues: {
        users: [{ data: { workspace_id: 'ws-456' } }],
      },
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);

    const req = createFakeReq('Bearer good-token');

    const result = await optionalAuth(req);

    expect(result).toEqual({
      authToken: 'good-token',
      user: { id: 'auth-1', email: 'user@neloq.com' },
      workspaceId: 'ws-456',
    });
  });

  it('returns null for non-Bearer auth header', async () => {
    const req = createFakeReq('Basic abc123');

    const result = await optionalAuth(req);

    expect(result).toBeNull();
  });
});
