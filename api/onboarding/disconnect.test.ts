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
  createWorkspaceScopedClient: vi.fn(),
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
import { createWorkspaceScopedClient } from '../_lib/supabase/client.js';
import handler from './disconnect.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The disconnect handler makes 20+ .from() calls in sequence.
 * Instead of a queue-per-table, we use a universal mock that
 * returns success for all tables by default, with optional
 * overrides for specific tables to simulate failures.
 */
function createDisconnectSupabaseMock(options: {
  requester?: { data?: any; error?: any };
  failingTables?: string[];
  agentRunIds?: string[];
}) {
  const { requester, failingTables = [], agentRunIds = [] } = options;

  // Track how many times each table is accessed
  const callCounts: Record<string, number> = {};

  return {
    from: vi.fn((table: string) => {
      callCounts[table] = (callCounts[table] || 0) + 1;

      // First call to 'users' is always the requester role check
      if (table === 'users' && callCounts[table] === 1) {
        return makeSingleChain(requester ?? { data: { role: 'super_admin' } });
      }

      // agent_runs select for resurrection_run_chunks
      if (table === 'agent_runs' && callCounts[table] === 1) {
        return makeSelectChain(agentRunIds.map((id) => ({ id })));
      }

      // workspace_settings update
      if (table === 'workspace_settings') {
        const isFailing = failingTables.includes(table);
        return makeUpdateChain(isFailing ? { message: 'DB error' } : null);
      }

      // Default: delete chain that either fails or succeeds
      const isFailing = failingTables.includes(table);
      return makeDeleteChain(isFailing);
    }),
    _callCounts: callCounts,
  };
}

function makeSingleChain(result: { data?: any; error?: any }) {
  const chain: Record<string, any> = {};
  const methods = ['select', 'eq', 'ilike', 'is', 'gt', 'neq', 'in'];
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain);
  chain.single = vi
    .fn()
    .mockReturnValue({ data: result.data ?? null, error: result.error ?? null });
  chain.order = vi.fn().mockReturnValue(chain);
  return chain;
}

function makeSelectChain(data: any[]) {
  const chain: Record<string, any> = {};
  chain.data = data;
  chain.error = null;
  const methods = ['select', 'eq', 'ilike', 'is', 'gt', 'neq', 'in', 'order'];
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain);
  chain.single = vi.fn().mockReturnValue({ data: data[0] ?? null, error: null });
  return chain;
}

function makeDeleteChain(shouldFail: boolean) {
  const chain: Record<string, any> = {};
  const methods = ['eq', 'neq', 'is', 'gt', 'in', 'ilike'];
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain);
  chain.delete = vi.fn().mockReturnValue(chain);
  chain.select = vi.fn().mockReturnValue({
    data: shouldFail ? null : [{ id: 'del-1' }],
    error: shouldFail ? { message: 'DB error' } : null,
  });
  return chain;
}

function makeUpdateChain(error: any) {
  const chain: Record<string, any> = {};
  const methods = ['eq', 'neq', 'is', 'gt', 'in', 'ilike'];
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain);
  chain.update = vi.fn().mockReturnValue(chain);
  // update chains don't use select().single() — they return { error }
  chain.data = null;
  chain.error = error;
  return chain;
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

function createReq(): VercelRequest {
  return {
    method: 'POST',
    headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
    body: {},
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

describe('POST /api/onboarding/disconnect', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(AUTH);
  });

  it('returns 403 when user is not found in workspace', async () => {
    const supabase = createDisconnectSupabaseMock({
      requester: { data: null, error: { code: 'PGRST116' } },
    });
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(403);
  });

  it('returns 403 when user is not super_admin', async () => {
    const supabase = createDisconnectSupabaseMock({
      requester: { data: { role: 'admin' } },
    });
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(403);
    expect((res as any).body.error).toContain('super admins');
  });

  it('successfully deletes all workspace data and returns 200', async () => {
    const supabase = createDisconnectSupabaseMock({
      requester: { data: { role: 'super_admin' } },
      agentRunIds: ['run-1', 'run-2'],
    });
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.deleted_counts).toBeDefined();
    expect((res as any).body.preserved_user).toBe('admin@example.com');
  });

  it('returns 207 when some table deletions fail', async () => {
    const supabase = createDisconnectSupabaseMock({
      requester: { data: { role: 'super_admin' } },
      failingTables: ['findings', 'integrations'],
    });
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(207);
    expect((res as any).body.success).toBe(false);
    expect((res as any).body.failed_tables).toContain('findings');
    expect((res as any).body.failed_tables).toContain('integrations');
  });

  it('returns 207 when workspace_settings reset fails', async () => {
    const supabase = createDisconnectSupabaseMock({
      requester: { data: { role: 'super_admin' } },
      failingTables: ['workspace_settings'],
    });
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(207);
    expect((res as any).body.failed_tables).toContain('workspace_settings');
  });

  it('handles empty agent_runs gracefully (no resurrection_run_chunks to delete)', async () => {
    const supabase = createDisconnectSupabaseMock({
      requester: { data: { role: 'super_admin' } },
      agentRunIds: [], // no runs
    });
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
  });

  it('calls from() for all expected tables in the delete cascade', async () => {
    const supabase = createDisconnectSupabaseMock({
      requester: { data: { role: 'super_admin' } },
    });
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    // Verify that all expected tables were accessed
    const calledTables = vi.mocked(supabase.from).mock.calls.map((c) => c[0]);
    const expectedTables = [
      'users', // requester check
      'feedback_log',
      'decision_traces',
      'resurrection_outcome_snapshots',
      'agent_runs', // select for run IDs
      'findings',
      'resurrection_cohorts',
      'agent_runs', // delete
      'monthly_outcome_snapshots',
      'cohort_snapshot_cells_temp',
      'cohort_snapshots',
      'cohort_recommendations',
      'cohort_snapshot_jobs',
      'activities',
      'deals',
      'leads',
      'active_agent_rules',
      'resurrection_rule_sets',
      'agent_configurations',
      'activity_types',
      'crm_attributes',
      'crm_sync_state',
      'teams',
      'workspace_invites',
      'users', // delete non-caller users
      'integrations',
      'workspace_settings', // reset
    ];

    for (const table of expectedTables) {
      expect(calledTables).toContain(table);
    }
  });
});
