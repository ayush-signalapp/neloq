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

vi.mock('../_lib/inngest.js', () => ({
  inngest: { send: vi.fn() },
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
import handler from './generate.js';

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

describe('POST /api/cohort-snapshots/generate', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(AUTH);
  });

  it('returns 403 when user is not found in workspace', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(403);
  });

  it('returns 403 when user is not admin', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { role: 'member' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(403);
    expect((res as any).body.error).toContain('admins');
  });

  it('returns existing job status when generation is already running', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { role: 'admin' } }],
      cohort_snapshot_jobs: [
        {
          data: {
            id: 'job-1',
            status: 'in_progress',
            completed_permutations: 5,
            total_permutations: 20,
          },
        },
      ],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.status).toBe('already_running');
    expect((res as any).body.job_id).toBe('job-1');
    expect((res as any).body.progress.completed).toBe(5);
    expect((res as any).body.progress.total).toBe(20);
    // Should NOT have triggered Inngest
    expect(inngest.send).not.toHaveBeenCalled();
  });

  it('triggers new generation when no existing job', async () => {
    const supabase = createSupabaseMock({
      users: [{ data: { role: 'super_admin' } }],
      cohort_snapshot_jobs: [{ data: null, error: { code: 'PGRST116' } }],
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);
    vi.mocked(inngest.send).mockResolvedValue({ ids: ['evt-123'] } as any);

    const res = createFakeResponse();
    await handler(createReq(), res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.success).toBe(true);
    expect((res as any).body.status).toBe('started');
    expect((res as any).body.event_id).toBe('evt-123');

    expect(inngest.send).toHaveBeenCalledWith({
      name: 'crm/cohort-generate-snapshot',
      data: { workspaceId: 'ws-1', trigger: 'manual' },
    });
  });
});
