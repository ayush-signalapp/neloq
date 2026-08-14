/**
 * Tests for api/_lib/supabase/client.ts — Supabase client factory.
 *
 * Tests cover:
 * - Service role client creation (uses correct key + config)
 * - RLS client creation (uses anon key + auth token)
 * - Environment variable validation (throws on missing vars)
 * - validateUserToken flow (auth + workspace lookup)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock createClient before importing the module under test
const mockCreateClient = vi.fn().mockReturnValue({
  auth: { getUser: vi.fn() },
  from: vi.fn(),
});

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: any[]) => mockCreateClient(...args),
}));

vi.mock('dotenv', () => ({
  default: { config: vi.fn() },
}));

describe('supabase/client', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    // Set required env vars
    process.env.SUPABASE_URL = 'https://test.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key-123';
    process.env.SUPABASE_ANON_KEY = 'anon-key-456';
    mockCreateClient.mockClear();
  });

  afterEach(() => {
    // Restore original env
    process.env = { ...ORIGINAL_ENV };
  });

  describe('createServiceRoleClient', () => {
    it('creates client with service role key and persistSession=false', async () => {
      const { createServiceRoleClient } = await import('./client.js');

      createServiceRoleClient();

      expect(mockCreateClient).toHaveBeenCalledWith(
        'https://test.supabase.co',
        'service-role-key-123',
        { auth: { persistSession: false } }
      );
    });

    it('uses cached URL on second call', async () => {
      const { createServiceRoleClient } = await import('./client.js');

      createServiceRoleClient();
      createServiceRoleClient();

      // Both calls should use the same URL (cached)
      const [firstUrl] = mockCreateClient.mock.calls[0];
      const [secondUrl] = mockCreateClient.mock.calls[1];
      expect(firstUrl).toBe(secondUrl);
    });
  });

  describe('createRlsClient', () => {
    it('creates client with anon key and Authorization header', async () => {
      const { createRlsClient } = await import('./client.js');

      createRlsClient('user-token-789');

      expect(mockCreateClient).toHaveBeenCalledWith('https://test.supabase.co', 'anon-key-456', {
        global: {
          headers: {
            Authorization: 'Bearer user-token-789',
          },
        },
        auth: { persistSession: false },
      });
    });

    it('uses anon key, NOT service role key', async () => {
      const { createRlsClient } = await import('./client.js');

      createRlsClient('any-token');

      const [, key] = mockCreateClient.mock.calls[0];
      expect(key).toBe('anon-key-456');
      expect(key).not.toBe('service-role-key-123');
    });
  });

  describe('environment validation', () => {
    it('throws when SUPABASE_URL is missing', async () => {
      delete process.env.SUPABASE_URL;

      vi.resetModules();
      mockCreateClient.mockClear();

      // Module loads fine — the env check is deferred to first client creation
      const mod = await import('./client.js');

      expect(() => mod.createServiceRoleClient()).toThrow('SUPABASE_URL');
    });

    it('throws when SUPABASE_SERVICE_ROLE_KEY is missing', async () => {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;

      vi.resetModules();
      mockCreateClient.mockClear();

      const mod = await import('./client.js');

      expect(() => mod.createServiceRoleClient()).toThrow('SUPABASE_SERVICE_ROLE_KEY');
    });

    it('throws when SUPABASE_ANON_KEY is missing', async () => {
      delete process.env.SUPABASE_ANON_KEY;

      vi.resetModules();
      mockCreateClient.mockClear();

      const mod = await import('./client.js');

      expect(() => mod.createRlsClient('token')).toThrow('SUPABASE_ANON_KEY');
    });

    it('throws for empty string SUPABASE_URL', async () => {
      process.env.SUPABASE_URL = '   ';

      vi.resetModules();
      mockCreateClient.mockClear();

      // Env check is deferred — error happens on first createServiceRoleClient
      const mod = await import('./client.js');

      expect(() => mod.createServiceRoleClient()).toThrow('SUPABASE_URL');
    });
  });

  describe('createWorkspaceScopedClient', () => {
    it('returns a service role client (workspace scoping is at query level)', async () => {
      const { createWorkspaceScopedClient } = await import('./client.js');

      const client = await createWorkspaceScopedClient('ws-123');

      // Should create a service role client (same as createServiceRoleClient)
      expect(mockCreateClient).toHaveBeenCalledWith(
        'https://test.supabase.co',
        'service-role-key-123',
        expect.any(Object)
      );
      expect(client).toBeDefined();
    });
  });

  describe('validateUserToken', () => {
    it('throws for invalid auth token', async () => {
      const mockClient = {
        auth: {
          getUser: vi.fn().mockResolvedValue({
            data: { user: null },
            error: { message: 'invalid_jwt' },
          }),
        },
        from: vi.fn(),
      };
      mockCreateClient.mockReturnValue(mockClient);

      const { validateUserToken } = await import('./client.js');

      await expect(validateUserToken('bad-token')).rejects.toThrow('Invalid authentication token');
    });

    it('throws when user has no workspace', async () => {
      const mockChain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: null,
          error: { code: 'PGRST116' },
        }),
      };
      const mockClient = {
        auth: {
          getUser: vi.fn().mockResolvedValue({
            data: { user: { id: 'auth-1', email: 'test@example.com' } },
            error: null,
          }),
        },
        from: vi.fn().mockReturnValue(mockChain),
      };
      mockCreateClient.mockReturnValue(mockClient);

      const { validateUserToken } = await import('./client.js');

      await expect(validateUserToken('valid-token')).rejects.toThrow(
        'User not linked to any workspace'
      );
    });

    it('returns userId and workspaceId on success', async () => {
      const mockChain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: { workspace_id: 'ws-999' },
          error: null,
        }),
      };
      const mockClient = {
        auth: {
          getUser: vi.fn().mockResolvedValue({
            data: { user: { id: 'auth-42', email: 'user@example.com' } },
            error: null,
          }),
        },
        from: vi.fn().mockReturnValue(mockChain),
      };
      mockCreateClient.mockReturnValue(mockClient);

      const { validateUserToken } = await import('./client.js');

      const result = await validateUserToken('good-token');

      expect(result).toEqual({
        userId: 'auth-42',
        workspaceId: 'ws-999',
      });
    });
  });

  describe('getSupabaseServiceRoleKey', () => {
    it('returns the service role key', async () => {
      const { getSupabaseServiceRoleKey } = await import('./client.js');

      const key = getSupabaseServiceRoleKey();

      expect(key).toBe('service-role-key-123');
    });
  });
});
