import { createClient, SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';
import type { Database } from '../types/database.js';

let envInitialized = false;
let cachedSupabaseUrl: string | null = null;
let cachedServiceRoleKey: string | null = null;
let cachedAnonKey: string | null = null;

function ensureEnvLoaded() {
  if (envInitialized) return;
  dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
  envInitialized = true;
}

function getRequiredEnv(
  name: 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_ANON_KEY'
): string {
  ensureEnvLoaded();
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(`[supabase] Missing required environment variable: ${name}`);
  }
  return value;
}

function getSupabaseUrl(): string {
  if (!cachedSupabaseUrl) {
    cachedSupabaseUrl = getRequiredEnv('SUPABASE_URL');
  }
  return cachedSupabaseUrl;
}

function resolveSupabaseServiceRoleKey(): string {
  if (!cachedServiceRoleKey) {
    cachedServiceRoleKey = getRequiredEnv('SUPABASE_SERVICE_ROLE_KEY');
  }
  return cachedServiceRoleKey;
}

function resolveSupabaseAnonKey(): string {
  if (!cachedAnonKey) {
    cachedAnonKey = getRequiredEnv('SUPABASE_ANON_KEY');
  }
  return cachedAnonKey;
}

ensureEnvLoaded();

/**
 * Create a service-role Supabase client.
 * Use this for backend routes/jobs that should bypass RLS.
 */
export function createServiceRoleClient(): SupabaseClient<Database> {
  return createClient<Database>(getSupabaseUrl(), resolveSupabaseServiceRoleKey(), {
    auth: { persistSession: false },
  });
}

/**
 * Create a Supabase client that enforces RLS using an end-user access token.
 *
 * IMPORTANT:
 * - Uses SUPABASE_ANON_KEY (never service role) so PostgREST executes as anon/authenticated.
 * - Authorization uses the provided user token, so auth.uid() is set and RLS applies.
 */
export function createRlsClient(authToken: string): SupabaseClient<Database> {
  return createClient<Database>(getSupabaseUrl(), resolveSupabaseAnonKey(), {
    global: {
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    },
    auth: { persistSession: false },
  });
}

/**
 * Create a workspace-scoped service client for background jobs.
 * Service role bypasses RLS, so workspace scoping is enforced at query level.
 */
export async function createWorkspaceScopedClient(
  _workspaceId: string
): Promise<SupabaseClient<Database>> {
  return createServiceRoleClient();
}

/**
 * Validate user token and extract workspace_id.
 * Queries users table to find the workspace linked to the auth user.
 */
export async function validateUserToken(authToken: string): Promise<{
  userId: string;
  workspaceId: string;
}> {
  const supabase = createServiceRoleClient();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(authToken);

  if (error || !user) {
    throw new Error('Invalid authentication token');
  }

  const { data: appUser, error: userError } = await supabase
    .from('users')
    .select('workspace_id')
    .eq('auth_user_id', user.id)
    .single();

  if (userError || !appUser) {
    throw new Error('User not linked to any workspace');
  }

  return {
    userId: user.id,
    workspaceId: appUser.workspace_id,
  };
}

export function getSupabaseServiceRoleKey(): string {
  return resolveSupabaseServiceRoleKey();
}
