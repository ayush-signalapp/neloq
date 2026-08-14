// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('../_lib/auth/middleware.js', () => ({
  requireAuth: vi.fn(),
}));

vi.mock('../_lib/supabase/client.js', () => ({
  createRlsClient: vi.fn(),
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

import { requireAuth } from '../_lib/auth/middleware.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import handler from './feedback.js';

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
    headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
    body,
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

describe('POST /api/findings/feedback', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(AUTH);
  });

  it('returns 400 when finding_id is missing', async () => {
    vi.mocked(createRlsClient).mockReturnValue({} as any);
    const req = createReq({ feedback_type: 'finding_helpful' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('finding_id');
  });

  it('returns 400 when feedback_type is missing', async () => {
    vi.mocked(createRlsClient).mockReturnValue({} as any);
    const req = createReq({ finding_id: 'f-1' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('feedback_type');
  });

  it('returns 404 when finding is not found', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1' } }],
      findings: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ finding_id: 'nonexistent', feedback_type: 'finding_helpful' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(404);
  });

  it('returns 500 when feedback_log insert fails', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1' } }],
      findings: [{ data: { id: 'f-1', workspace_id: 'ws-1', status: 'active' } }],
      decision_traces: [{ data: { id: 'dt-1' } }],
      feedback_log: [{ data: null, error: { message: 'DB error' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ finding_id: 'f-1', feedback_type: 'finding_helpful' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(500);
  });

  it('records helpful feedback and updates decision trace', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1' } }],
      findings: [{ data: { id: 'f-1', workspace_id: 'ws-1', status: 'active' } }],
      decision_traces: [
        // Fetch decision trace
        { data: { id: 'dt-1' } },
        // Update decision trace
        { data: null, error: null },
      ],
      feedback_log: [{ data: { id: 'fb-1' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ finding_id: 'f-1', feedback_type: 'finding_helpful' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.feedback_id).toBe('fb-1');
  });

  it('records not_helpful feedback with negative signal', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1' } }],
      findings: [{ data: { id: 'f-1', workspace_id: 'ws-1', status: 'active' } }],
      decision_traces: [{ data: { id: 'dt-1' } }, { data: null, error: null }],
      feedback_log: [{ data: { id: 'fb-2' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ finding_id: 'f-1', feedback_type: 'finding_not_helpful' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
  });

  it('false_positive feedback dismisses the finding', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1' } }],
      findings: [
        // Fetch finding
        { data: { id: 'f-1', workspace_id: 'ws-1', status: 'active' } },
        // Update finding status to dismissed
        { data: null, error: null },
      ],
      decision_traces: [{ data: { id: 'dt-1' } }, { data: null, error: null }],
      feedback_log: [{ data: { id: 'fb-3' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ finding_id: 'f-1', feedback_type: 'false_positive' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    // Finding should have been updated — verify from() was called with 'findings' more than once
    const fromCalls = vi.mocked(supabase.from).mock.calls.map((c) => c[0]);
    expect(fromCalls.filter((c) => c === 'findings').length).toBeGreaterThanOrEqual(2);
  });

  it('works when decision trace does not exist', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1' } }],
      findings: [{ data: { id: 'f-1', workspace_id: 'ws-1', status: 'active' } }],
      decision_traces: [{ data: null, error: { code: 'PGRST116' } }],
      feedback_log: [{ data: { id: 'fb-4' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ finding_id: 'f-1', feedback_type: 'finding_helpful' });
    const res = createFakeResponse();
    await handler(req, res);

    // Should still succeed — decision_trace is optional
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
  });

  it('handles null app user gracefully', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: null, error: { code: 'PGRST116' } }],
      findings: [{ data: { id: 'f-1', workspace_id: 'ws-1', status: 'active' } }],
      decision_traces: [{ data: null, error: { code: 'PGRST116' } }],
      feedback_log: [{ data: { id: 'fb-5' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ finding_id: 'f-1', feedback_type: 'finding_helpful' });
    const res = createFakeResponse();
    await handler(req, res);

    // Should succeed even when user_id is null
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
  });
});
