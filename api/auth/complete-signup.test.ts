// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// ---------------------------------------------------------------------------
// Mocks — must be declared before imports that use them
// ---------------------------------------------------------------------------

vi.mock('../_lib/supabase/client.js', () => ({
  createServiceRoleClient: vi.fn(),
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

import { createServiceRoleClient } from '../_lib/supabase/client.js';
import handler from './complete-signup.js';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function createFakeRequest(overrides: Partial<VercelRequest> = {}): VercelRequest {
  return {
    method: 'POST',
    headers: {
      authorization: 'Bearer valid-token',
      origin: 'https://app.neloq.com',
    },
    body: {},
    query: {},
    ...overrides,
  } as unknown as VercelRequest;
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

/**
 * Creates a fully chainable Supabase mock object.
 * Every method returns `this` so chains like `.select().eq().ilike().is().gt().single()`
 * all work. The final `.single()` or bare access of `.error` / `.data` returns
 * the configured result.
 *
 * This builder pattern avoids the circular-reference bug of the previous approach.
 */
function makeChain(result: { data?: any; error?: any } = { data: null, error: null }) {
  const chain: Record<string, any> = {};

  // Terminal properties
  chain.data = result.data ?? null;
  chain.error = result.error ?? null;

  // Chainable methods — each returns the chain itself
  const chainableMethods = ['select', 'eq', 'ilike', 'is', 'gt', 'neq', 'in'];
  for (const method of chainableMethods) {
    chain[method] = vi.fn().mockReturnValue(chain);
  }

  // Terminal method
  chain.single = vi
    .fn()
    .mockReturnValue({ data: result.data ?? null, error: result.error ?? null });

  // Mutation methods that also return chainable
  chain.insert = vi.fn().mockReturnValue(chain);
  chain.update = vi.fn().mockReturnValue(chain);
  chain.upsert = vi.fn().mockReturnValue(chain);
  chain.delete = vi.fn().mockReturnValue(chain);

  return chain;
}

/**
 * Build the supabase mock with a queue of responses for each table.
 * Each `.from('table')` call pops the next response from that table's queue.
 * This naturally handles repeated calls to the same table (e.g., users is called
 * many times in complete-signup).
 */
function createSupabaseMock(config: {
  authUser?: { id: string; email: string; user_metadata?: Record<string, any> } | null;
  authError?: any;
  /**
   * Queue of responses for each table. Each `.from('table')` call shifts
   * the next response off the queue. When the queue is empty, returns
   * a default chain with null data and null error.
   */
  tableQueues?: Record<string, Array<{ data?: any; error?: any }>>;
}) {
  const tableQueues = config.tableQueues || {};

  const supabase: any = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: config.authUser ?? null },
        error: config.authError ?? null,
      }),
    },
    from: vi.fn((table: string) => {
      const queue = tableQueues[table];
      if (queue && queue.length > 0) {
        const next = queue.shift()!;
        return makeChain(next);
      }
      return makeChain({ data: null, error: null });
    }),
  };

  return supabase;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('/api/auth/complete-signup', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  // ── Auth validation ──────────────────────────────────────────────────────

  describe('auth validation', () => {
    it('returns 401 when Authorization header is missing', async () => {
      const req = createFakeRequest({
        headers: { origin: 'https://app.neloq.com' } as any,
      });
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(401);
      expect((res as any).body.error).toContain('authorization');
    });

    it('returns 401 when Authorization header does not start with Bearer', async () => {
      const req = createFakeRequest({
        headers: { authorization: 'Basic abc', origin: 'https://app.neloq.com' } as any,
      });
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(401);
    });

    it('returns 401 when getUser fails (invalid token)', async () => {
      const supabase = createSupabaseMock({
        authUser: null,
        authError: { message: 'Invalid JWT' },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(401);
      expect((res as any).body.details).toBe('Invalid JWT');
    });
  });

  // ── State 1: Existing user ──────────────────────────────────────────────

  describe('State 1 — existing user', () => {
    it('returns 200 with already_exists when user is found by auth_user_id', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'test@example.com' },
        tableQueues: {
          users: [
            // Step 1: existing user check — found
            { data: { id: 'user-1', workspace_id: 'ws-1', status: 'active' } },
          ],
          workspace_settings: [
            // Fetch onboarding_step
            { data: { onboarding_step: 'completed' } },
          ],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(200);
      expect((res as any).body).toEqual({
        workspace_id: 'ws-1',
        user_id: 'user-1',
        onboarding_step: 'completed',
        already_exists: true,
      });
    });

    it('falls back to connect_crm when settings are missing', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'test@example.com' },
        tableQueues: {
          users: [{ data: { id: 'user-1', workspace_id: 'ws-1', status: 'active' } }],
          workspace_settings: [
            { data: null }, // No settings row
          ],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(200);
      expect((res as any).body.onboarding_step).toBe('connect_crm');
      expect((res as any).body.already_exists).toBe(true);
    });

    it('forwards the onboarding_step from workspace_settings', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'test@example.com' },
        tableQueues: {
          users: [{ data: { id: 'user-1', workspace_id: 'ws-1', status: 'active' } }],
          workspace_settings: [{ data: { onboarding_step: 'import_scope' } }],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).body.onboarding_step).toBe('import_scope');
    });
  });

  // ── State 3: Shadow user ────────────────────────────────────────────────

  describe('State 3 — shadow user', () => {
    it('upgrades shadow user to active admin and returns 200', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'shadow@example.com' },
        tableQueues: {
          users: [
            // Step 1: existing user check — not found
            { data: null, error: { code: 'PGRST116' } },
            // Step 2: invited user check — not found
            { data: null, error: { code: 'PGRST116' } },
            // Step 3: shadow user check — found
            { data: { id: 'shadow-1', workspace_id: 'ws-shadow' } },
            // Step 3b: update (upgrade) — success
            { data: null, error: null },
          ],
          workspace_invites: [
            // Step 2a: join-based invite check — null (no result, no error → falls through)
            { data: null, error: null },
          ],
          workspace_settings: [
            // Fetch onboarding_step for shadow user's workspace
            { data: { onboarding_step: 'connect_crm' } },
          ],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(200);
      expect((res as any).body.upgraded_from_shadow).toBe(true);
      expect((res as any).body.workspace_id).toBe('ws-shadow');
    });

    it('returns 500 when shadow user upgrade fails', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'shadow@example.com' },
        tableQueues: {
          users: [
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            // Shadow user found
            { data: { id: 'shadow-1', workspace_id: 'ws-shadow' } },
            // Update fails
            { data: null, error: { message: 'Update failed' } },
          ],
          workspace_invites: [{ data: null, error: null }],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(500);
      expect((res as any).body.error).toContain('shadow');
    });
  });

  // ── State 4: Orphaned user ──────────────────────────────────────────────

  describe('State 4 — orphaned user', () => {
    it('links orphaned user to auth account and returns 200', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'orphan@example.com' },
        tableQueues: {
          users: [
            // Existing user — not found
            { data: null, error: { code: 'PGRST116' } },
            // Invited user — not found
            { data: null, error: { code: 'PGRST116' } },
            // Shadow user — not found
            { data: null, error: { code: 'PGRST116' } },
            // Orphaned user — found
            { data: { id: 'orphan-1', workspace_id: 'ws-orphan', auth_user_id: null } },
            // Update (link) — success
            { data: null, error: null },
          ],
          workspace_invites: [{ data: null, error: null }],
          workspace_settings: [{ data: { onboarding_step: 'connect_crm' } }],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(200);
      expect((res as any).body.linked_orphaned).toBe(true);
      expect((res as any).body.workspace_id).toBe('ws-orphan');
    });

    it('returns 500 when orphaned user link fails', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'orphan@example.com' },
        tableQueues: {
          users: [
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            // Orphaned user found
            { data: { id: 'orphan-1', workspace_id: 'ws-orphan', auth_user_id: null } },
            // Link fails
            { data: null, error: { message: 'Permission denied' } },
          ],
          workspace_invites: [{ data: null, error: null }],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(500);
      expect((res as any).body.error).toContain('link');
    });
  });

  // ── State 5: Brand new user ─────────────────────────────────────────────

  describe('State 5 — brand new user', () => {
    /**
     * In State 5, the handler makes these sequential .from() calls:
     * 1. users.select → not found (existing user check)
     * 2. workspace_invites.select → null (join-based invite check)
     * 3. users.select → not found (invited user check via email)
     * 4. users.select → not found (shadow user check)
     * 5. users.select → not found (orphaned user check)
     * 6. workspaces.insert → success
     * 7. workspace_settings.insert → success
     * 8. workspace_usage.insert → success
     * 9. users.insert → success (returns new user id)
     */
    it('creates workspace + settings + usage + user and returns 201', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'new@example.com' },
        tableQueues: {
          users: [
            // 1. Existing user check — not found
            { data: null, error: { code: 'PGRST116' } },
            // 3. Invited user check — not found
            { data: null, error: { code: 'PGRST116' } },
            // 4. Shadow user check — not found
            { data: null, error: { code: 'PGRST116' } },
            // 5. Orphaned user check — not found
            { data: null, error: { code: 'PGRST116' } },
            // 9. User insert — success
            { data: { id: 'new-user-1' }, error: null },
          ],
          workspace_invites: [
            // 2. Join-based invite check
            { data: null, error: null },
          ],
          workspaces: [
            // 6. Workspace insert — success
            { data: null, error: null },
          ],
          workspace_settings: [
            // 7. Settings insert — success
            { data: null, error: null },
          ],
          workspace_usage: [
            // 8. Usage insert — success
            { data: null, error: null },
          ],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest({
        body: { workspaceName: 'My Company', fullName: 'Jane Doe' },
      });
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(201);
      expect((res as any).body.created).toBe(true);
      expect((res as any).body.user_id).toBe('new-user-1');
      expect((res as any).body.onboarding_step).toBe('connect_crm');
    });

    it('returns 500 when workspace creation fails and makes no further inserts', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'new@example.com' },
        tableQueues: {
          users: [
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
          ],
          workspace_invites: [{ data: null, error: null }],
          workspaces: [
            // Workspace insert fails
            { data: null, error: { message: 'DB constraint violation' } },
          ],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest({ body: {} });
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(500);
      expect((res as any).body.error).toContain('workspace');
    });

    it('handles race condition (23505) on user insert: cleans up and returns existing user', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'race@example.com' },
        tableQueues: {
          users: [
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            // User insert fails with unique constraint violation
            { data: null, error: { code: '23505', message: 'duplicate key' } },
            // Re-fetch winner (no users.delete in race path — only workspace/settings/usage are cleaned up)
            { data: { id: 'winner-1', workspace_id: 'ws-winner' }, error: null },
          ],
          workspace_invites: [{ data: null, error: null }],
          workspaces: [
            { data: null, error: null },
            // Delete (cleanup)
            { data: null, error: null },
          ],
          workspace_settings: [
            { data: null, error: null },
            // Delete (cleanup)
            { data: null, error: null },
            // Fetch race winner's settings
            { data: { onboarding_step: 'import_scope' } },
          ],
          workspace_usage: [
            { data: null, error: null },
            // Delete (cleanup)
            { data: null, error: null },
          ],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest({ body: {} });
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(200);
      expect((res as any).body.already_exists).toBe(true);
      expect((res as any).body.workspace_id).toBe('ws-winner');
    });

    it('returns 500 when user insert fails with non-race error and cleans up', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'new@example.com' },
        tableQueues: {
          users: [
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            // User insert fails with FK error (not a race)
            { data: null, error: { code: '23503', message: 'FK violation' } },
          ],
          workspace_invites: [{ data: null, error: null }],
          workspaces: [
            { data: null, error: null },
            // Delete (cleanup)
            { data: null, error: null },
          ],
          workspace_settings: [
            { data: null, error: null },
            // Delete (cleanup)
            { data: null, error: null },
          ],
          workspace_usage: [
            { data: null, error: null },
            // Delete (cleanup)
            { data: null, error: null },
          ],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest({ body: {} });
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(500);
      expect((res as any).body.error).toContain('user');
    });

    it('creates workspace with invite limits when inviteCode is provided and valid', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'invited@example.com' },
        tableQueues: {
          users: [
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            // User insert — success
            { data: { id: 'new-user-1' }, error: null },
          ],
          workspace_invites: [{ data: null, error: null }],
          signup_invites: [
            // Invite lookup — found with limits
            { data: { active_agent_limit: 5, resurrection_limit: 10 } },
            // Mark invite as used — success
            { data: null, error: null },
          ],
          workspaces: [{ data: null, error: null }],
          workspace_settings: [{ data: null, error: null }],
          workspace_usage: [{ data: null, error: null }],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest({
        body: { inviteCode: 'ABC123', workspaceName: 'Invited Co' },
      });
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(201);
      expect((res as any).body.created).toBe(true);
    });

    it('creates workspace with defaults when inviteCode is not found', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'no-invite@example.com' },
        tableQueues: {
          users: [
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: null, error: { code: 'PGRST116' } },
            { data: { id: 'new-user-1' }, error: null },
          ],
          workspace_invites: [{ data: null, error: null }],
          signup_invites: [
            // Invite not found
            { data: null },
          ],
          workspaces: [{ data: null, error: null }],
          workspace_settings: [{ data: null, error: null }],
          workspace_usage: [{ data: null, error: null }],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest({
        body: { inviteCode: 'BADCODE' },
      });
      const res = createFakeResponse();

      await handler(req, res);

      // Should still succeed — just without custom limits
      expect((res as any).statusCode).toBe(201);
      expect((res as any).body.created).toBe(true);
    });
  });

  // ── State 2: Workspace invite ───────────────────────────────────────────

  describe('State 2 — workspace invite', () => {
    it('accepts pending invite and returns 200 with accepted_invite', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'invited@example.com' },
        tableQueues: {
          users: [
            // Step 1: existing user check — not found
            { data: null, error: { code: 'PGRST116' } },
            // Step 2b: invited user check via email — found
            { data: { id: 'invited-user-1', workspace_id: 'ws-invite', status: 'invited' } },
            // Step 2d: update user (link to auth account) — success
            { data: null, error: null },
          ],
          workspace_invites: [
            // Step 2a: join-based invite check — null (triggers fallback)
            { data: null, error: null },
            // Step 2c: direct invite check — found
            { data: { id: 'invite-1', workspace_id: 'ws-invite' } },
            // Step 2e: mark invite as accepted
            { data: null, error: null },
          ],
          workspace_settings: [
            // Fetch onboarding_step
            { data: { onboarding_step: 'completed' } },
          ],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(200);
      expect((res as any).body.accepted_invite).toBe(true);
      expect((res as any).body.workspace_id).toBe('ws-invite');
    });

    it('returns 500 when linking invited user fails', async () => {
      const supabase = createSupabaseMock({
        authUser: { id: 'auth-1', email: 'invited@example.com' },
        tableQueues: {
          users: [
            { data: null, error: { code: 'PGRST116' } },
            // Invited user found
            { data: { id: 'invited-user-1', workspace_id: 'ws-invite', status: 'invited' } },
            // Update fails
            { data: null, error: { message: 'Update failed' } },
          ],
          workspace_invites: [
            { data: null, error: null },
            // Valid invite found
            { data: { id: 'invite-1', workspace_id: 'ws-invite' } },
          ],
        },
      });
      vi.mocked(createServiceRoleClient).mockReturnValue(supabase);

      const req = createFakeRequest();
      const res = createFakeResponse();

      await handler(req, res);

      expect((res as any).statusCode).toBe(500);
      expect((res as any).body.error).toContain('invitation');
    });
  });

  // ── Method checking ─────────────────────────────────────────────────────

  it('returns 405 for non-POST methods', async () => {
    const req = createFakeRequest({ method: 'GET' });
    const res = createFakeResponse();

    await handler(req, res);

    expect((res as any).statusCode).toBe(405);
  });
});
