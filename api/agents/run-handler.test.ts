// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

/**
 * Handler-level tests for POST /api/agents/run
 *
 * These test the actual handler by mocking its dependencies:
 * Supabase client, Inngest event dispatch, and advanceRecommendation.
 */

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('../_lib/auth/middleware.js', () => ({
  requireAuth: vi.fn(),
}));

vi.mock('../_lib/supabase/client.js', () => ({
  createRlsClient: vi.fn(),
}));

vi.mock('../_lib/inngest.js', () => ({
  inngest: { send: vi.fn() },
}));

vi.mock('../_lib/cohort-snapshot/recommendations.js', () => ({
  advanceRecommendation: vi.fn(),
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
import { inngest } from '../_lib/inngest.js';
import { advanceRecommendation } from '../_lib/cohort-snapshot/recommendations.js';
import handler from './run.js';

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

describe('POST /api/agents/run handler', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(AUTH);
  });

  it('returns 400 when agent_configuration_id is missing', async () => {
    vi.mocked(createRlsClient).mockReturnValue({} as any);

    const req = createReq({});
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('agent_configuration_id');
  });

  it('returns 404 when requester is not found', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ agent_configuration_id: 'config-1' });
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(404);
  });

  it('returns 403 when requester is not admin', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1', email: 'member@example.com', role: 'member' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ agent_configuration_id: 'config-1' });
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(403);
  });

  it('returns 404 when agent configuration is not found', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1', email: 'admin@example.com', role: 'admin' } }],
      agent_configurations: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ agent_configuration_id: 'nonexistent' });
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(404);
  });

  it('returns 400 for unsupported agent type', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1', email: 'admin@example.com', role: 'admin' } }],
      agent_configurations: [
        { data: { id: 'config-1', agent_type: 'unknown_agent', workspace_id: 'ws-1' } },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ agent_configuration_id: 'config-1' });
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('Unsupported');
  });

  it('triggers iris/daily-analysis for active_lead_monitor and returns 200', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1', email: 'admin@example.com', role: 'admin' } }],
      agent_configurations: [
        { data: { id: 'config-1', agent_type: 'active_lead_monitor', workspace_id: 'ws-1' } },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);
    vi.mocked(inngest.send).mockResolvedValue({ ids: ['evt-123'] } as any);

    const req = createReq({ agent_configuration_id: 'config-1' });
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.agent_type).toBe('active_lead_monitor');

    expect(inngest.send).toHaveBeenCalledWith({
      name: 'iris/daily-analysis',
      data: { workspaceId: 'ws-1', agentConfigurationId: 'config-1' },
    });
  });

  it('triggers atlas/daily-analysis for active_deal_guardian and returns 200', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1', email: 'admin@example.com', role: 'admin' } }],
      agent_configurations: [
        { data: { id: 'config-1', agent_type: 'active_deal_guardian', workspace_id: 'ws-1' } },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);
    vi.mocked(inngest.send).mockResolvedValue({ ids: ['evt-456'] } as any);

    const req = createReq({ agent_configuration_id: 'config-1' });
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.agent_type).toBe('active_deal_guardian');

    expect(inngest.send).toHaveBeenCalledWith({
      name: 'atlas/daily-analysis',
      data: { workspaceId: 'ws-1', agentConfigurationId: 'config-1' },
    });
  });

  it('creates cohort + run records and emits resurrection event for deal_resurrection', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1', email: 'admin@example.com', role: 'admin' } }],
      agent_configurations: [
        { data: { id: 'config-1', agent_type: 'deal_resurrection', workspace_id: 'ws-1' } },
      ],
      resurrection_cohorts: [
        // Insert cohort — success
        { data: { id: 'cohort-1' } },
        // Update with agent_run_id — success
        { data: null, error: null },
      ],
      agent_runs: [
        // Insert run — success
        { data: { id: 'run-1' } },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);
    vi.mocked(inngest.send).mockResolvedValue({ ids: ['evt-789'] } as any);
    vi.mocked(advanceRecommendation).mockResolvedValue(undefined as any);

    const req = createReq({
      agent_configuration_id: 'config-1',
      cohort: { segment: 'Enterprise', period: 'Q1', count: 10, totalValue: 500000 },
    });
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.resurrection_cohort_id).toBe('cohort-1');
    expect((res as any).body.agent_run_id).toBe('run-1');

    // Should have dispatched resurrection event
    expect(inngest.send).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'resurrection/run-requested',
        data: expect.objectContaining({
          workspaceId: 'ws-1',
          resurrectionCohortId: 'cohort-1',
        }),
      })
    );

    // Should have advanced recommendation
    expect(advanceRecommendation).toHaveBeenCalled();
  });

  it('still succeeds when advanceRecommendation throws (non-fatal)', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1', email: 'admin@example.com', role: 'admin' } }],
      agent_configurations: [
        { data: { id: 'config-1', agent_type: 'deal_resurrection', workspace_id: 'ws-1' } },
      ],
      resurrection_cohorts: [{ data: { id: 'cohort-1' } }, { data: null, error: null }],
      agent_runs: [{ data: { id: 'run-1' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);
    vi.mocked(inngest.send).mockResolvedValue({ ids: ['evt-789'] } as any);
    // advanceRecommendation throws — should be non-fatal
    vi.mocked(advanceRecommendation).mockRejectedValue(new Error('Redis timeout'));

    const req = createReq({
      agent_configuration_id: 'config-1',
      cohort: { segment: 'SMB', period: 'Q2', count: 5 },
    });
    const res = createFakeResponse();

    await handler(req, res);

    // Run should still succeed despite advanceRecommendation failure
    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
  });

  it('returns 500 when cohort insert fails', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { id: 'user-1', email: 'admin@example.com', role: 'admin' } }],
      agent_configurations: [
        { data: { id: 'config-1', agent_type: 'deal_resurrection', workspace_id: 'ws-1' } },
      ],
      resurrection_cohorts: [
        // Cohort insert fails
        { data: null, error: { message: 'DB error' } },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({
      agent_configuration_id: 'config-1',
      cohort: { segment: 'Enterprise', period: 'Q1' },
    });
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(500);
    expect((res as any).body.error).toContain('cohort');
    // Inngest should NOT have been called
    expect(inngest.send).not.toHaveBeenCalled();
  });

  it('returns 405 for non-POST methods', async () => {
    const req = {
      method: 'GET',
      headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
      body: {},
      query: {},
    } as unknown as VercelRequest;
    const res = createFakeResponse();

    await handler(req, res);
    expect((res as any).statusCode).toBe(405);
  });
});
