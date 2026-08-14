/**
 * Shared test utilities for API endpoint tests.
 *
 * Consolidates duplicated mock factories used across 20+ test files:
 * - Fake Vercel request/response objects
 * - Supabase chainable query mocks with queue-based responses
 * - Standard auth mock payloads
 * - Common vi.mock() target factories (Sentry, inngest, etc.)
 *
 * @example
 * ```ts
 * import { createFakeRequest, createFakeResponse, createSupabaseMock, DEFAULT_AUTH } from '../_lib/test-helpers/index.js';
 * ```
 */

import { vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// =============================================================================
// AUTH CONSTANTS
// =============================================================================

/**
 * Default auth payload used in most authenticated endpoint tests.
 * Matches the shape returned by `requireAuth()` / `getRequestAuth()`.
 */
export const DEFAULT_AUTH = {
  authToken: 'test-token',
  workspaceId: 'ws-1',
  user: { id: 'auth-user-1', email: 'admin@example.com' },
} as const;

// =============================================================================
// FAKE VERCEL REQUEST
// =============================================================================

interface FakeRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: any;
  query?: Record<string, string | string[]>;
}

/**
 * Create a fake VercelRequest for handler-level tests.
 *
 * @example
 * ```ts
 * const req = createFakeRequest({ method: 'POST', body: { name: 'test' } });
 * const req = createFakeRequest({ query: { id: '123' } });
 * ```
 */
export function createFakeRequest(options: FakeRequestOptions = {}): VercelRequest {
  return {
    method: options.method ?? 'POST',
    headers: {
      authorization: 'Bearer test-token',
      origin: 'https://app.neloq.com',
      ...options.headers,
    },
    body: options.body ?? {},
    query: options.query ?? {},
  } as unknown as VercelRequest;
}

// =============================================================================
// FAKE VERCEL RESPONSE
// =============================================================================

export interface FakeResponse extends VercelResponse {
  /** Captured HTTP status code */
  statusCode: number;
  /** Captured JSON body from `.json()` */
  body: unknown;
  /** Captured redirect URL from `.redirect()` */
  redirectUrl?: string;
  /** Captured headers from `.setHeader()` */
  headers: Record<string, string>;
}

/**
 * Create a fake VercelResponse that captures status, body, headers, and redirects.
 *
 * @example
 * ```ts
 * const res = createFakeResponse();
 * await handler(req, res);
 * expect(res.statusCode).toBe(200);
 * expect(res.body).toEqual({ success: true });
 * ```
 */
export function createFakeResponse(): FakeResponse {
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
  return response as unknown as FakeResponse;
}

// =============================================================================
// SUPABASE QUERY CHAIN MOCK
// =============================================================================

interface ChainResult {
  data?: any;
  error?: any;
  count?: number;
}

/**
 * Create a chainable Supabase query mock.
 * All chainable methods (select, eq, neq, in, etc.) return `this`.
 * Terminal methods (single) return the result directly.
 *
 * @internal Usually called by `createSupabaseMock`, not directly.
 */
export function makeChain(result: ChainResult = {}): Record<string, any> {
  const chain: Record<string, any> = {};

  // Terminal properties (accessed after awaiting the chain)
  chain.data = result.data ?? null;
  chain.error = result.error ?? null;
  if (result.count !== undefined) chain.count = result.count;

  // "Thenable" support — allows `await supabase.from('x').select().eq()`
  chain.then = (resolve: (v: any) => void) =>
    resolve({ data: chain.data, error: chain.error, count: chain.count });

  // Chainable filter methods
  const filterMethods = [
    'select',
    'eq',
    'neq',
    'ilike',
    'like',
    'is',
    'in',
    'gt',
    'gte',
    'lt',
    'lte',
    'not',
    'or',
    'filter',
    'order',
    'limit',
    'range',
    'match',
    'contains',
    'containedBy',
    'overlaps',
    'textSearch',
  ];
  for (const method of filterMethods) {
    chain[method] = vi.fn().mockReturnValue(chain);
  }

  // Mutation methods — also chainable
  for (const method of ['insert', 'update', 'upsert', 'delete']) {
    chain[method] = vi.fn().mockReturnValue(chain);
  }

  // Terminal method: single()
  chain.single = vi.fn().mockReturnValue({
    data: result.data ?? null,
    error: result.error ?? null,
  });

  // Terminal method: maybeSingle()
  chain.maybeSingle = vi.fn().mockReturnValue({
    data: result.data ?? null,
    error: result.error ?? null,
  });

  return chain;
}

// =============================================================================
// SUPABASE CLIENT MOCK
// =============================================================================

interface SupabaseMockConfig {
  /**
   * Queue-based table responses. Each call to `.from('tableName')` pops
   * the next entry from that table's queue. If the queue is empty, returns
   * `{ data: null, error: null }`.
   *
   * @example
   * ```ts
   * tableQueues: {
   *   users: [
   *     { data: { id: 'u1', role: 'admin' } },  // 1st .from('users')
   *     { data: null, error: { code: '404' } },  // 2nd .from('users')
   *   ],
   *   workspaces: [
   *     { data: { id: 'ws-1', name: 'Test' } },
   *   ],
   * }
   * ```
   */
  tableQueues?: Record<string, ChainResult[]>;

  /**
   * Auth mock for supabase.auth.getUser().
   * If omitted, auth.getUser() returns `{ data: { user: null }, error: null }`.
   */
  authUser?: { id: string; email: string; user_metadata?: Record<string, any> } | null;
  authError?: any;
}

/**
 * Create a mock Supabase client with queue-based `.from()` responses.
 *
 * Each table has a FIFO queue — successive `.from('table')` calls
 * pop the next response, letting you control multi-query flows.
 *
 * @example
 * ```ts
 * const supabase = createSupabaseMock({
 *   tableQueues: {
 *     users: [{ data: { id: 'u1' } }],
 *     workspaces: [{ data: { id: 'ws-1' } }],
 *   },
 * });
 * vi.mocked(createServiceRoleClient).mockReturnValue(supabase as any);
 * ```
 */
export function createSupabaseMock(config: SupabaseMockConfig = {}): Record<string, any> {
  const queues = { ...config.tableQueues };

  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: config.authUser ?? null },
        error: config.authError ?? null,
      }),
    },
    from: vi.fn((table: string) => {
      const queue = queues[table];
      if (queue && queue.length > 0) {
        return makeChain(queue.shift()!);
      }
      return makeChain({ data: null, error: null });
    }),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
}

// =============================================================================
// COMMON MOCK FACTORIES
// =============================================================================

/**
 * Standard Sentry mock shape, usable with `vi.mock()`:
 *
 * @example
 * ```ts
 * vi.mock('../_lib/sentry.js', () => sentryMock());
 * ```
 */
export function sentryMock() {
  return {
    initSentry: vi.fn(),
    Sentry: {
      captureException: vi.fn(),
      captureMessage: vi.fn(),
      setUser: vi.fn(),
      setTag: vi.fn(),
      flush: vi.fn().mockResolvedValue(true),
    },
  };
}

/**
 * Standard Inngest mock shape, usable with `vi.mock()`:
 *
 * @example
 * ```ts
 * vi.mock('../_lib/inngest.js', () => inngestMock());
 * ```
 */
export function inngestMock() {
  return {
    inngest: {
      send: vi.fn().mockResolvedValue({ ids: ['test-event-id'] }),
      createFunction: vi.fn().mockReturnValue(vi.fn()),
    },
  };
}
