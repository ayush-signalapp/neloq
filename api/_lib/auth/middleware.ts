import { VercelRequest, VercelResponse } from '@vercel/node';
import { createServiceRoleClient } from '../supabase/client.js';

export interface AuthResult {
  authToken: string;
  user: {
    id: string;
    email: string;
  };
  workspaceId: string;
}

/**
 * Require authentication for API endpoints
 * Validates Bearer token and returns user + workspace info
 * Sends 401/403 response if auth fails
 */
export async function requireAuth(
  req: VercelRequest,
  res: VercelResponse
): Promise<AuthResult | null> {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid authorization header' });
    return null;
  }

  const token = authHeader.substring(7);

  const supabase = createServiceRoleClient();

  // Validate the auth token
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser(token);

  if (authError || !user) {
    res.status(401).json({ error: 'Invalid or expired token' });
    return null;
  }

  // Get workspace_id from users table via auth_user_id
  const { data: appUser, error: userError } = await supabase
    .from('users')
    .select('workspace_id')
    .eq('auth_user_id', user.id)
    .single();

  if (userError || !appUser) {
    res.status(403).json({ error: 'User not linked to any workspace' });
    return null;
  }

  return {
    authToken: token,
    user: {
      id: user.id,
      email: user.email!,
    },
    workspaceId: appUser.workspace_id,
  };
}

/**
 * Optional auth - returns null if not authenticated instead of sending error
 * Useful for endpoints that work differently for authenticated vs anonymous users
 */
export async function optionalAuth(req: VercelRequest): Promise<AuthResult | null> {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.substring(7);

  const supabase = createServiceRoleClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser(token);

  if (authError || !user) {
    return null;
  }

  const { data: appUser, error: userError } = await supabase
    .from('users')
    .select('workspace_id')
    .eq('auth_user_id', user.id)
    .single();

  if (userError || !appUser) {
    return null;
  }

  return {
    authToken: token,
    user: {
      id: user.id,
      email: user.email!,
    },
    workspaceId: appUser.workspace_id,
  };
}
