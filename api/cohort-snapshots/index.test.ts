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
import handler from './index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The cohort-snapshots endpoint uses a heavily chained query:
 * .from('cohort_snapshots').select().eq().eq().eq()...filter().order().limit().single()
 * We need a chain that supports all these methods and finally returns via .single()
 */
function makeSnapshotChain(result: { data?: any; error?: any }) {
  const chain: Record<string, any> = {};
  const methods = ['select', 'eq', 'is', 'filter', 'order', 'limit', 'gt', 'neq', 'ilike', 'in'];
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain);
  chain.single = vi
    .fn()
    .mockReturnValue({ data: result.data ?? null, error: result.error ?? null });
  return chain;
}

function createSupabaseMock(snapshotResult: { data?: any; error?: any }) {
  return {
    from: vi.fn(() => makeSnapshotChain(snapshotResult)),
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

const VALID_QUERY = {
  entity_type: 'deal',
  y_axis: 'stages',
  x_axis: 'created_date',
  group_by: 'months',
  date_range: '6',
};

function createReq(query: Record<string, string> = VALID_QUERY): VercelRequest {
  return {
    method: 'GET',
    headers: { authorization: 'Bearer t', origin: 'https://app.neloq.com' },
    body: {},
    query,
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

describe('GET /api/cohort-snapshots', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(AUTH);
  });

  // ── Validation ──────────────────────────────────────────────────────

  it('returns 400 when required parameters are missing', async () => {
    vi.mocked(createRlsClient).mockReturnValue({} as any);
    const req = createReq({});
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.required).toBeDefined();
  });

  it('returns 400 for invalid entity_type', async () => {
    vi.mocked(createRlsClient).mockReturnValue({} as any);
    const req = createReq({ ...VALID_QUERY, entity_type: 'contact' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('entity_type');
  });

  it('returns 400 for invalid y_axis', async () => {
    vi.mocked(createRlsClient).mockReturnValue({} as any);
    const req = createReq({ ...VALID_QUERY, y_axis: 'invalid' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
    expect((res as any).body.error).toContain('y_axis');
  });

  it('returns 400 for invalid x_axis', async () => {
    vi.mocked(createRlsClient).mockReturnValue({} as any);
    const req = createReq({ ...VALID_QUERY, x_axis: 'invalid' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
  });

  it('returns 400 for invalid group_by', async () => {
    vi.mocked(createRlsClient).mockReturnValue({} as any);
    const req = createReq({ ...VALID_QUERY, group_by: 'days' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
  });

  it('returns 400 for invalid date_range', async () => {
    vi.mocked(createRlsClient).mockReturnValue({} as any);
    const req = createReq({ ...VALID_QUERY, date_range: '99' });
    const res = createFakeResponse();
    await handler(req, res);
    expect((res as any).statusCode).toBe(400);
  });

  // ── Happy path ──────────────────────────────────────────────────────

  it('returns snapshot data on success', async () => {
    const snapshotData = {
      id: 'snap-1',
      counts: [{ segment: 'Enterprise', count: 10 }],
      preview_records: { Enterprise: [{ id: 'd-1' }] },
      segment_metadata: { segments: ['Enterprise'] },
      value_percentiles: { p50: 50000 },
      snapshot_date: '2026-02-01',
      generation_status: 'completed',
    };
    const supabase = createSupabaseMock({ data: snapshotData });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq();
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.id).toBe('snap-1');
    expect((res as any).body.counts).toEqual(snapshotData.counts);
    expect((res as any).body.generation_status).toBe('completed');
  });

  it('returns not_generated status when no snapshot exists (PGRST116)', async () => {
    const supabase = createSupabaseMock({ data: null, error: { code: 'PGRST116' } });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq();
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    expect((res as any).body.id).toBeNull();
    expect((res as any).body.generation_status).toBe('not_generated');
    expect((res as any).body.counts).toEqual([]);
  });

  it('returns 500 on database error', async () => {
    const supabase = createSupabaseMock({
      data: null,
      error: { code: 'INTERNAL', message: 'DB error' },
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq();
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(500);
  });

  it('works with lead entity_type (pipeline_id is null)', async () => {
    const supabase = createSupabaseMock({
      data: {
        id: 'snap-2',
        counts: [],
        preview_records: {},
        segment_metadata: { segments: [] },
        value_percentiles: null,
        snapshot_date: '2026-02-01',
        generation_status: 'completed',
      },
    });
    vi.mocked(createRlsClient).mockReturnValue(supabase as any);

    const req = createReq({ ...VALID_QUERY, entity_type: 'lead', y_axis: 'employee_count' });
    const res = createFakeResponse();
    await handler(req, res);

    expect((res as any).statusCode).toBe(200);
    // For leads, .is('pipeline_id', null) should be called instead of .eq()
  });
});
