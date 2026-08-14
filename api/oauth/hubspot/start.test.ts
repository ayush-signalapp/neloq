// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { jwtVerify } from 'jose';

// The auth wrapper lives in api/_lib/api-handler.ts and imports requireAuth.
vi.mock('../../_lib/auth/middleware.js', () => ({
  requireAuth: vi.fn(),
}));

import { requireAuth } from '../../_lib/auth/middleware.js';
import handler from './start.js';

function createResponse() {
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

describe('/api/oauth/hubspot/start', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.HUBSPOT_CLIENT_ID = 'client_123';
    process.env.HUBSPOT_REDIRECT_URI = 'http://localhost:3000/api/oauth/hubspot/callback';
    process.env.SUPABASE_JWT_SECRET = 'test-secret';
    process.env.FRONTEND_URL = 'http://localhost:8080';
  });

  it('requires auth and signs state with the authenticated workspaceId (not the query param)', async () => {
    vi.mocked(requireAuth).mockResolvedValue({
      authToken: 'test-token',
      workspaceId: 'ws_auth',
      user: { id: 'u_1', email: 'test@neloq.com' },
    });

    const req = {
      method: 'GET',
      headers: {
        authorization: 'Bearer test',
        origin: 'http://localhost:8080',
      },
      // Attacker-controlled; must be ignored.
      query: { workspace_id: 'ws_evil' },
    } as unknown as VercelRequest;

    const res = createResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    const payload = (res as any).body as any;
    expect(typeof payload?.url).toBe('string');

    const url = new URL(payload.url);
    expect(url.origin).toBe('https://app.hubspot.com');
    expect(url.pathname).toBe('/oauth/authorize');

    const state = url.searchParams.get('state');
    expect(typeof state).toBe('string');

    const { payload: decoded } = await jwtVerify(
      state as string,
      new TextEncoder().encode('test-secret'),
      { algorithms: ['HS256'] }
    );

    expect((decoded as any).workspace_id).toBe('ws_auth');
    expect((decoded as any).workspace_id).not.toBe('ws_evil');
  });
});
