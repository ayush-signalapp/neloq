// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const AUTH = {
  authToken: 'test-token',
  workspaceId: 'ws-1',
  user: { id: 'auth-user-1', email: 'admin@example.com' },
};

// Mock withApiHandler to bypass CORS/auth and inject auth on the request
vi.mock('../_lib/api-handler.js', () => ({
  getRequestAuth: vi.fn(() => AUTH),
  withApiHandler: vi.fn((_opts: any, handler: any) => {
    return async (req: VercelRequest, res: VercelResponse) => {
      (req as any).auth = AUTH;
      return handler(req, res);
    };
  }),
}));

vi.mock('../_lib/supabase/client.js', () => ({
  createRlsClient: vi.fn(),
}));

vi.mock('../_lib/sentry.js', () => ({
  initSentry: vi.fn(),
  Sentry: {
    captureException: vi.fn(),
    setUser: vi.fn(),
    setTag: vi.fn(),
    flush: vi.fn().mockResolvedValue(true),
  },
}));

import { createRlsClient } from '../_lib/supabase/client.js';
import handler from './column-preferences.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeChain(result: { data?: any; error?: any } = {}) {
  const chain: Record<string, any> = {};
  chain.data = result.data ?? null;
  chain.error = result.error ?? null;

  const methods = ['select', 'eq', 'ilike', 'is', 'gt', 'neq', 'in'];
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain);
  chain.single = vi.fn().mockResolvedValue({ data: result.data, error: result.error });
  chain.maybeSingle = vi.fn().mockResolvedValue({ data: result.data, error: result.error });
  chain.insert = vi.fn().mockReturnValue(chain);
  chain.update = vi.fn().mockReturnValue(chain);
  chain.upsert = vi.fn().mockResolvedValue({ error: null });
  chain.delete = vi.fn().mockReturnValue(chain);
  return chain;
}

function createReq(
  overrides: {
    method?: string;
    body?: any;
    query?: Record<string, string>;
  } = {}
): VercelRequest {
  return {
    method: overrides.method ?? 'GET',
    headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
    body: overrides.body ?? {},
    query: overrides.query ?? {},
  } as unknown as VercelRequest;
}

function createRes() {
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

describe('GET /api/findings/column-preferences', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns columns and viewState', async () => {
    const chain = makeChain({
      data: {
        columns: [{ key: 'entity_name', visible: true }],
        view_state: { signals: ['stalled'] },
      },
    });
    vi.mocked(createRlsClient).mockReturnValue({ from: vi.fn(() => chain) } as any);

    const req = createReq({ method: 'GET' });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body).toEqual({
      columns: [{ key: 'entity_name', visible: true }],
      viewState: { signals: ['stalled'] },
    });
  });

  it('returns empty columns and null viewState when no row exists', async () => {
    const chain = makeChain({ data: null });
    vi.mocked(createRlsClient).mockReturnValue({ from: vi.fn(() => chain) } as any);

    const req = createReq({ method: 'GET' });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body).toEqual({ columns: [], viewState: null });
  });
});

describe('PUT /api/findings/column-preferences', () => {
  let mockUpdate: ReturnType<typeof vi.fn>;
  let mockUpsert: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetAllMocks();

    // Build a chain where .update() returns a sub-chain with .eq() that resolves
    const updateChain: Record<string, any> = {};
    updateChain.eq = vi.fn().mockReturnValue(updateChain);
    // Terminal: the last .eq() resolves the promise
    updateChain.eq.mockReturnValue(
      Object.assign(updateChain, { then: (fn: any) => Promise.resolve({ error: null }).then(fn) })
    );
    mockUpdate = vi.fn().mockReturnValue(updateChain);
    mockUpsert = vi.fn().mockResolvedValue({ error: null });

    vi.mocked(createRlsClient).mockReturnValue({
      from: vi.fn(() => ({
        upsert: mockUpsert,
        update: mockUpdate,
      })),
    } as any);
  });

  it('saves columns only', async () => {
    const req = createReq({
      method: 'PUT',
      body: { columns: [{ key: 'entity_name', visible: true }] },
    });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    // Verify update was called with columns but not view_state
    expect(mockUpdate).toHaveBeenCalled();
    const updatePayload = mockUpdate.mock.calls[0][0];
    expect(updatePayload).toHaveProperty('columns');
    expect(updatePayload).not.toHaveProperty('view_state');
  });

  it('saves viewState only', async () => {
    const req = createReq({
      method: 'PUT',
      body: { viewState: { signals: ['at-risk'] } },
    });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect(mockUpdate).toHaveBeenCalled();
    const updatePayload = mockUpdate.mock.calls[0][0];
    expect(updatePayload).toHaveProperty('view_state');
    expect(updatePayload).not.toHaveProperty('columns');
  });

  it('rejects invalid viewState shape', async () => {
    const req = createReq({
      method: 'PUT',
      body: { viewState: { signals: 'not-an-array' } },
    });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Invalid viewState');
  });

  it('rejects when neither columns nor viewState provided', async () => {
    const req = createReq({ method: 'PUT', body: {} });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('columns and/or viewState');
  });

  it('saves viewState: null to clear saved view', async () => {
    const req = createReq({
      method: 'PUT',
      body: { viewState: null },
    });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    const updatePayload = mockUpdate.mock.calls[0][0];
    expect(updatePayload.view_state).toBeNull();
  });

  it('uses viewKey from body for per-agent saves', async () => {
    const req = createReq({
      method: 'PUT',
      body: {
        viewKey: 'findings:active_deal_guardian',
        viewState: { signals: ['at-risk'] },
      },
    });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
  });

  it('rejects invalid viewKey format', async () => {
    const req = createReq({
      method: 'PUT',
      body: {
        viewKey: '../../../etc/passwd',
        viewState: { signals: ['at-risk'] },
      },
    });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Invalid viewKey');
  });
});

describe('GET with viewKey query param', () => {
  it('rejects invalid viewKey format', async () => {
    const chain = makeChain({ data: null });
    vi.mocked(createRlsClient).mockReturnValue({ from: vi.fn(() => chain) } as any);

    const req = createReq({ method: 'GET', query: { viewKey: 'DROP TABLE' } });
    const res = createRes();
    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Invalid viewKey');
  });
});
