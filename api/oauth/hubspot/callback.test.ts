// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { SignJWT } from 'jose';
import { resolveSafeFrontendUrl } from './callback.js';

describe('resolveSafeFrontendUrl (pure helper)', () => {
  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.neloq.com';
  });

  it('returns allowed origin when stateFrontendUrl is on the allowlist', () => {
    expect(resolveSafeFrontendUrl('https://app.neloq.com/some/path')).toBe('https://app.neloq.com');
  });

  it('rejects a malicious URL and falls back to env FRONTEND_URL', () => {
    expect(resolveSafeFrontendUrl('https://evil.attacker.com')).toBe('https://app.neloq.com');
  });

  it('handles a malformed URL gracefully', () => {
    expect(resolveSafeFrontendUrl('not-a-url')).toBe('https://app.neloq.com');
  });

  it('returns env FRONTEND_URL when stateFrontendUrl is empty string', () => {
    expect(resolveSafeFrontendUrl('')).toBe('https://app.neloq.com');
  });

  it('returns env FRONTEND_URL when stateFrontendUrl is undefined', () => {
    expect(resolveSafeFrontendUrl(undefined)).toBe('https://app.neloq.com');
  });

  it('returns localhost fallback when FRONTEND_URL is not set', () => {
    delete process.env.FRONTEND_URL;
    expect(resolveSafeFrontendUrl(undefined)).toBe('http://localhost:8080');
  });

  it('allows localhost origins for local development', () => {
    expect(resolveSafeFrontendUrl('http://localhost:8080/dashboard')).toBe('http://localhost:8080');
    expect(resolveSafeFrontendUrl('http://localhost:5173/something')).toBe('http://localhost:5173');
  });
});

// ---------------------------------------------------------------------------
// Part 2: Handler tests (Pattern B — module mocks + fake req/res)
// ---------------------------------------------------------------------------

// Mock modules before importing handler
vi.mock('../../_lib/supabase/client.js', () => ({
  createServiceRoleClient: vi.fn(),
}));

vi.mock('../../_lib/inngest.js', () => ({
  inngest: { send: vi.fn() },
}));

vi.mock('../../_lib/utils/integration-token-crypto.js', () => ({
  encryptIntegrationToken: vi.fn((t: string) => `encrypted_${t}`),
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

vi.mock('../../_lib/logging.js', () => ({
  debugLog: vi.fn(),
}));

vi.mock('../../_lib/utils/timeout.js', () => ({
  fetchWithTimeout: vi.fn(),
  getTimeoutMs: vi.fn(() => 30000),
}));

vi.mock('../../_lib/hubspot/response-guards.js', () => ({
  normalizeHubSpotTokenEnvelope: vi.fn((payload: any) => payload),
  parseHubSpotJsonResponse: vi.fn(async (res: any) => res.json()),
}));

import { createServiceRoleClient } from '../../_lib/supabase/client.js';
import { inngest } from '../../_lib/inngest.js';
import { fetchWithTimeout } from '../../_lib/utils/timeout.js';
import handler from './callback.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createFakeResponse() {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    redirectUrl: undefined as string | undefined,
    headers: {} as Record<string, string>,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    redirect(url: string) {
      this.redirectUrl = url;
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

/** Create a valid HS256 state JWT with the given payload */
async function createStateJwt(
  payload: Record<string, unknown>,
  secret = 'test-jwt-secret'
): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(secret));
}

/**
 * Build a simple chainable mock for the Supabase client.
 * Each `.from(table)` returns a builder that supports `.upsert()`, `.update()`, `.eq()`.
 */
function createSupabaseMock(overrides?: { upsertError?: any; updateError?: any }) {
  const chainable = (error: any = null) => {
    const chain: any = {
      upsert: vi.fn().mockReturnValue({ error: error }),
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ error: overrides?.updateError || null }),
      }),
      eq: vi.fn().mockReturnThis(),
    };
    return chain;
  };

  const supabase = {
    from: vi.fn((table: string) => {
      if (table === 'integrations') {
        return chainable(overrides?.upsertError || null);
      }
      if (table === 'workspace_settings') {
        return chainable(null);
      }
      return chainable(null);
    }),
  };

  return supabase;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('/api/oauth/hubspot/callback handler', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_JWT_SECRET = 'test-jwt-secret';
    process.env.FRONTEND_URL = 'https://app.neloq.com';
    process.env.HUBSPOT_CLIENT_ID = 'hs-client-id';
    process.env.HUBSPOT_CLIENT_SECRET = 'hs-client-secret';
    process.env.HUBSPOT_REDIRECT_URI = 'https://api.neloq.com/api/oauth/hubspot/callback';
  });

  it('redirects with error param when OAuth error query param is present', async () => {
    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      query: { error: 'access_denied' },
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).redirectUrl).toContain('/onboarding/connect-crm?error=access_denied');
    // No DB calls should be made
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('redirects with invalid_request when code is missing', async () => {
    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      query: { state: 'some-state' },
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).redirectUrl).toContain('error=invalid_request');
  });

  it('redirects with invalid_request when state is missing', async () => {
    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      query: { code: 'some-code' },
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).redirectUrl).toContain('error=invalid_request');
  });

  it('redirects with invalid_state when state JWT is signed with wrong secret', async () => {
    const badState = await createStateJwt({ workspace_id: 'ws-1' }, 'wrong-secret');

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      query: { code: 'valid-code', state: badState },
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).redirectUrl).toContain('error=invalid_state');
  });

  it('redirects with invalid_state when state JWT is missing workspace_id', async () => {
    const noWsState = await createStateJwt({ foo: 'bar' });

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      query: { code: 'valid-code', state: noWsState },
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).redirectUrl).toContain('error=invalid_state');
  });

  it('completes full OAuth flow: exchanges code, upserts integration, redirects to success', async () => {
    const validState = await createStateJwt({
      workspace_id: 'ws-123',
      frontend_url: 'https://app.neloq.com',
    });

    // Mock token exchange response
    vi.mocked(fetchWithTimeout).mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'hs-access-token',
        refresh_token: 'hs-refresh-token',
        expires_in: 21600,
      }),
    } as any);

    const supabaseMock = createSupabaseMock();
    vi.mocked(createServiceRoleClient).mockReturnValue(supabaseMock as any);
    vi.mocked(inngest.send).mockResolvedValue(undefined as any);

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      query: { code: 'auth-code-123', state: validState },
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    // Should redirect to success
    expect((res as any).redirectUrl).toBe(
      'https://app.neloq.com/onboarding/connect-crm?status=success'
    );

    // Should have called token exchange
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);

    // Should have created DB client
    expect(createServiceRoleClient).toHaveBeenCalledTimes(1);

    // Should have upserted integrations
    expect(supabaseMock.from).toHaveBeenCalledWith('integrations');

    // Metadata workflow is now triggered solely by the frontend
    // (OnboardingAnalysisResult → POST /api/onboarding/trigger-analysis)
    // to avoid duplicate Inngest runs.
    expect(inngest.send).not.toHaveBeenCalled();
  });

  it('redirects with db_error when integration upsert fails', async () => {
    const validState = await createStateJwt({
      workspace_id: 'ws-123',
      frontend_url: 'https://app.neloq.com',
    });

    vi.mocked(fetchWithTimeout).mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'hs-access-token',
        refresh_token: 'hs-refresh-token',
        expires_in: 21600,
      }),
    } as any);

    const supabaseMock = createSupabaseMock({
      upsertError: { message: 'DB connection failed' },
    });
    vi.mocked(createServiceRoleClient).mockReturnValue(supabaseMock as any);

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      query: { code: 'auth-code', state: validState },
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).redirectUrl).toContain('error=db_error');
  });

  it('uses the frontendUrl from state JWT for redirects (open-redirect protection)', async () => {
    // The state JWT carries a frontend_url that's on the allowlist
    const validState = await createStateJwt({
      workspace_id: 'ws-123',
      frontend_url: 'http://localhost:5173',
    });

    vi.mocked(fetchWithTimeout).mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'at',
        refresh_token: 'rt',
        expires_in: 3600,
      }),
    } as any);

    const supabaseMock = createSupabaseMock();
    vi.mocked(createServiceRoleClient).mockReturnValue(supabaseMock as any);
    vi.mocked(inngest.send).mockResolvedValue(undefined as any);

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      query: { code: 'code', state: validState },
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    // Should redirect to the allowed frontend_url from the state JWT
    expect((res as any).redirectUrl).toContain('localhost:5173');
    expect((res as any).redirectUrl).toContain('status=success');
  });

  it('rejects malicious frontend_url in state JWT and uses env fallback', async () => {
    // Attacker crafts a state JWT with an evil frontend_url
    const validState = await createStateJwt({
      workspace_id: 'ws-123',
      frontend_url: 'https://evil.com/steal-tokens',
    });

    vi.mocked(fetchWithTimeout).mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'at',
        refresh_token: 'rt',
        expires_in: 3600,
      }),
    } as any);

    const supabaseMock = createSupabaseMock();
    vi.mocked(createServiceRoleClient).mockReturnValue(supabaseMock as any);
    vi.mocked(inngest.send).mockResolvedValue(undefined as any);

    const req = {
      method: 'GET',
      headers: { origin: 'https://app.neloq.com' },
      query: { code: 'code', state: validState },
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    // Should fall back to env FRONTEND_URL, NOT redirect to evil.com
    expect((res as any).redirectUrl).toContain('app.neloq.com');
    expect((res as any).redirectUrl).not.toContain('evil.com');
  });

  it('returns 405 for non-GET methods', async () => {
    const req = {
      method: 'POST',
      headers: { origin: 'https://app.neloq.com' },
      query: {},
    } as unknown as VercelRequest;

    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(405);
  });
});
