import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from './api-handler.js';
import { handleCors } from './cors.js';
import { requireAuth } from './auth/middleware.js';
import { Sentry } from './sentry.js';

vi.mock('./cors.js', () => ({
  handleCors: vi.fn(),
}));

vi.mock('./auth/middleware.js', () => ({
  requireAuth: vi.fn(),
}));

vi.mock('./sentry.js', () => ({
  initSentry: vi.fn(),
  Sentry: {
    captureException: vi.fn(),
    setUser: vi.fn(),
    setTag: vi.fn(),
    flush: vi.fn().mockResolvedValue(true),
  },
}));

function createRequest(method: string): VercelRequest {
  return { method, headers: {}, url: '/api/test', query: {} } as unknown as VercelRequest;
}

function createResponse(options?: { headersSent?: boolean }): VercelResponse {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    headersSent: options?.headersSent ?? false,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    setHeader: vi.fn(),
    end: vi.fn(),
  };

  return response as unknown as VercelResponse;
}

describe('withApiHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('short-circuits when CORS preflight is handled', async () => {
    vi.mocked(handleCors).mockReturnValue(true);
    const handlerSpy = vi.fn();
    const wrapped = withApiHandler({ method: 'GET' }, handlerSpy);

    await wrapped(createRequest('OPTIONS'), createResponse());

    expect(handlerSpy).not.toHaveBeenCalled();
  });

  it('returns 405 when request method is not allowed', async () => {
    vi.mocked(handleCors).mockReturnValue(false);
    const handlerSpy = vi.fn();
    const wrapped = withApiHandler({ method: 'POST' }, handlerSpy);
    const res = createResponse();

    await wrapped(createRequest('GET'), res);

    expect((res as any).statusCode).toBe(405);
    expect((res as any).body).toEqual({ error: 'Method not allowed' });
    expect(handlerSpy).not.toHaveBeenCalled();
  });

  it('enforces auth when auth=required', async () => {
    vi.mocked(handleCors).mockReturnValue(false);
    vi.mocked(requireAuth).mockResolvedValue(null);
    const handlerSpy = vi.fn();
    const wrapped = withApiHandler({ method: 'GET', auth: 'required' }, handlerSpy);

    await wrapped(createRequest('GET'), createResponse());

    expect(requireAuth).toHaveBeenCalledTimes(1);
    expect(handlerSpy).not.toHaveBeenCalled();
  });

  it('attaches auth context on request for authenticated handlers', async () => {
    vi.mocked(handleCors).mockReturnValue(false);
    vi.mocked(requireAuth).mockResolvedValue({
      authToken: 'test-token',
      workspaceId: 'ws_123',
      user: { id: 'u_1', email: 'test@neloq.com' },
    });

    let observedWorkspaceId: string | null = null;
    const wrapped = withApiHandler(
      { methods: ['GET', 'POST'], auth: 'required' },
      async (req, res) => {
        observedWorkspaceId = getRequestAuth(req).workspaceId;
        return res.status(200).json({ ok: true });
      }
    );

    const res = createResponse();
    await wrapped(createRequest('GET'), res);

    expect(observedWorkspaceId).toBe('ws_123');
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body).toEqual({ ok: true });
  });

  it('accepts any method when no method constraint is specified', async () => {
    vi.mocked(handleCors).mockReturnValue(false);
    const handlerSpy = vi.fn();
    const wrapped = withApiHandler({}, handlerSpy);

    await wrapped(createRequest('DELETE'), createResponse());

    expect(handlerSpy).toHaveBeenCalled();
  });

  it('allows multiple methods via methods array', async () => {
    vi.mocked(handleCors).mockReturnValue(false);
    const handlerSpy = vi.fn();
    const wrapped = withApiHandler({ methods: ['GET', 'POST'] }, handlerSpy);

    // GET should work
    await wrapped(createRequest('GET'), createResponse());
    expect(handlerSpy).toHaveBeenCalledTimes(1);

    // POST should work
    await wrapped(createRequest('POST'), createResponse());
    expect(handlerSpy).toHaveBeenCalledTimes(2);

    // PUT should be rejected
    const res = createResponse();
    await wrapped(createRequest('PUT'), res);
    expect((res as any).statusCode).toBe(405);
    expect(handlerSpy).toHaveBeenCalledTimes(2); // No additional call
  });

  it('method check is case-insensitive', async () => {
    vi.mocked(handleCors).mockReturnValue(false);
    const handlerSpy = vi.fn();
    const wrapped = withApiHandler({ method: 'POST' }, handlerSpy);

    // Lowercase "post" should match "POST"
    await wrapped(createRequest('post'), createResponse());

    expect(handlerSpy).toHaveBeenCalled();
  });

  it('sets Sentry user context for authenticated requests', async () => {
    vi.mocked(handleCors).mockReturnValue(false);
    vi.mocked(requireAuth).mockResolvedValue({
      authToken: 'tok',
      workspaceId: 'ws-42',
      user: { id: 'user-1', email: 'hello@neloq.com' },
    });

    const wrapped = withApiHandler({ method: 'GET', auth: 'required' }, vi.fn());
    await wrapped(createRequest('GET'), createResponse());

    expect(Sentry.setUser).toHaveBeenCalledWith({
      id: 'user-1',
      email: 'hello@neloq.com',
      workspace_id: 'ws-42',
    });
    expect(Sentry.setTag).toHaveBeenCalledWith('workspace_id', 'ws-42');
  });

  it('passes auth=null for non-authenticated handlers', async () => {
    vi.mocked(handleCors).mockReturnValue(false);

    let observedAuth: unknown = 'unset';
    const wrapped = withApiHandler({ method: 'GET' }, async (_req, _res, context) => {
      observedAuth = context.auth;
    });

    await wrapped(createRequest('GET'), createResponse());

    expect(observedAuth).toBeNull();
    expect(requireAuth).not.toHaveBeenCalled();
  });

  // =========================================================================
  // Error handling
  // =========================================================================

  it('captures unhandled handler exceptions with Sentry', async () => {
    vi.mocked(handleCors).mockReturnValue(false);
    const testError = new Error('Something broke');
    const wrapped = withApiHandler({ method: 'GET' }, () => {
      throw testError;
    });

    const res = createResponse();
    await wrapped(createRequest('GET'), res);

    expect(Sentry.captureException).toHaveBeenCalledWith(testError, {
      extra: expect.objectContaining({
        method: 'GET',
        url: '/api/test',
      }),
    });
    expect(Sentry.flush).toHaveBeenCalledWith(2000);
    expect((res as any).statusCode).toBe(500);
    expect((res as any).body).toEqual({
      error: 'Internal server error',
      message: 'An unexpected error occurred',
    });
  });

  it('does not send 500 response if headers already sent', async () => {
    vi.mocked(handleCors).mockReturnValue(false);
    const wrapped = withApiHandler({ method: 'GET' }, () => {
      throw new Error('Late error');
    });

    const res = createResponse({ headersSent: true });
    await wrapped(createRequest('GET'), res);

    // Should NOT call status/json because headers were already sent
    expect((res as any).statusCode).toBe(200); // Unchanged
    expect((res as any).body).toBeUndefined(); // Unchanged
    // But Sentry still gets the exception
    expect(Sentry.captureException).toHaveBeenCalled();
  });
});

// =========================================================================
// getRequestAuth
// =========================================================================

describe('getRequestAuth', () => {
  it('throws when auth context is missing from request', () => {
    const req = createRequest('GET');

    expect(() => getRequestAuth(req)).toThrow('Missing auth context');
  });

  it('returns auth context when present', () => {
    const req = createRequest('GET');
    (req as any).auth = {
      authToken: 'tok',
      workspaceId: 'ws-1',
      user: { id: 'u-1', email: 'test@neloq.com' },
    };

    const auth = getRequestAuth(req);

    expect(auth.workspaceId).toBe('ws-1');
    expect(auth.user.email).toBe('test@neloq.com');
  });
});
