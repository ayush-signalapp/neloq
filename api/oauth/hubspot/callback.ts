import { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../../_lib/api-handler.js';
import { jwtVerify } from 'jose';
import { createServiceRoleClient } from '../../_lib/supabase/client.js';
import { fetchWithTimeout, getTimeoutMs } from '../../_lib/utils/timeout.js';
import { encryptIntegrationToken } from '../../_lib/utils/integration-token-crypto.js';
import { isAllowedOrigin } from '../../_lib/cors.js';
import {
  normalizeHubSpotTokenEnvelope,
  parseHubSpotJsonResponse,
} from '../../_lib/hubspot/response-guards.js';
import { Sentry } from '../../_lib/sentry.js';

// Fallback frontend URL for local dev when state does not carry a frontend_url
const DEFAULT_FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:8080';
const HUBSPOT_REQUEST_TIMEOUT_MS = getTimeoutMs(process.env.HUBSPOT_REQUEST_TIMEOUT_MS, 30000);

/** @internal Exported for unit testing */
export function resolveSafeFrontendUrl(stateFrontendUrl?: string): string {
  const envFrontend = process.env.FRONTEND_URL?.trim();

  // Only accept a state-carried frontend_url if it's on our explicit allowlist.
  // This prevents open-redirects if state signing keys are ever leaked/misused.
  if (stateFrontendUrl && stateFrontendUrl.trim() !== '') {
    try {
      const u = new URL(stateFrontendUrl);
      if (isAllowedOrigin(u.origin)) return u.origin;
    } catch {
      // ignore
    }
  }

  // Default to env frontend URL or fallback (local dev)
  if (envFrontend && envFrontend !== '') {
    try {
      return new URL(envFrontend).origin;
    } catch {
      return envFrontend;
    }
  }

  return DEFAULT_FRONTEND_URL;
}

// Inline token exchange function
async function exchangeCodeForTokens(code: string): Promise<{
  access_token: string;
  refresh_token: string;
  expires_in: number;
}> {
  const response = await fetchWithTimeout(
    'https://api.hubapi.com/oauth/v1/token',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env.HUBSPOT_CLIENT_ID!,
        client_secret: process.env.HUBSPOT_CLIENT_SECRET!,
        redirect_uri: process.env.HUBSPOT_REDIRECT_URI!,
        code,
      }),
    },
    HUBSPOT_REQUEST_TIMEOUT_MS,
    'HubSpot OAuth token exchange'
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Token exchange failed: ${response.statusText} - ${errorText}`);
  }

  const payload = await parseHubSpotJsonResponse(response, 'HubSpot OAuth token exchange');
  const normalized = normalizeHubSpotTokenEnvelope(payload, 'HubSpot OAuth token exchange');

  if (!normalized.refresh_token) {
    throw new Error('HubSpot OAuth token exchange: missing refresh_token in token response');
  }

  return {
    access_token: normalized.access_token,
    refresh_token: normalized.refresh_token,
    expires_in: normalized.expires_in,
  };
}

type OAuthStatePayload = {
  workspace_id: string;
  frontend_url?: string;
};

// Inline state token verification (HS256) + expiry enforcement
async function verifyOAuthStateToken(stateToken: string): Promise<OAuthStatePayload> {
  // Security: OAuth state must be signed with HS256 using SUPABASE_JWT_SECRET
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret || secret.trim() === '') {
    throw new Error('Missing SUPABASE_JWT_SECRET');
  }

  const JWT_SECRET = new TextEncoder().encode(secret);
  const { payload } = await jwtVerify(stateToken, JWT_SECRET, {
    algorithms: ['HS256'],
  });

  const workspaceId = (payload as OAuthStatePayload).workspace_id;
  if (!workspaceId || typeof workspaceId !== 'string') {
    throw new Error('Invalid state token: missing workspace_id');
  }

  const frontendUrl = (payload as OAuthStatePayload).frontend_url;
  return {
    workspace_id: workspaceId,
    frontend_url: typeof frontendUrl === 'string' ? frontendUrl : undefined,
  };
}

async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const { code, state, error } = req.query;
    const fallbackFrontendUrl = resolveSafeFrontendUrl();

    // Handle OAuth error - redirect to frontend with error parameter (XSS fix)
    if (error) {
      const errorType = typeof error === 'string' ? error : 'auth_failed';
      return res.redirect(
        `${fallbackFrontendUrl}/onboarding/connect-crm?error=${encodeURIComponent(errorType)}`
      );
    }

    // Validate required parameters
    if (!code || !state || typeof code !== 'string' || typeof state !== 'string') {
      return res.redirect(`${fallbackFrontendUrl}/onboarding/connect-crm?error=invalid_request`);
    }

    // Verify state token and extract workspace_id (CSRF fix)
    let workspaceId: string;
    let frontendUrl: string;
    try {
      const verified = await verifyOAuthStateToken(state);
      workspaceId = verified.workspace_id;
      frontendUrl = resolveSafeFrontendUrl(verified.frontend_url);
    } catch (err) {
      Sentry.captureException(err, {
        tags: { oauth_error: 'invalid_state' },
        extra: { statePresent: !!state },
      });
      console.error('State token verification failed:', err);
      return res.redirect(`${fallbackFrontendUrl}/onboarding/connect-crm?error=invalid_state`);
    }

    // Exchange code for tokens
    const tokens = await exchangeCodeForTokens(code);

    // Calculate expiry timestamp
    const expiresAt = new Date(Date.now() + tokens.expires_in * 1000);

    // Create Supabase client
    const supabase = createServiceRoleClient();

    const { error: dbError } = await supabase.from('integrations').upsert(
      {
        workspace_id: workspaceId,
        provider: 'hubspot',
        category: 'crm',
        access_token: encryptIntegrationToken(tokens.access_token),
        refresh_token: encryptIntegrationToken(tokens.refresh_token),
        expires_at: expiresAt.toISOString(),
        updated_at: new Date().toISOString(),
        is_active: true,
      },
      {
        onConflict: 'workspace_id,provider',
      }
    );

    if (dbError) {
      Sentry.captureException(new Error(`OAuth DB upsert failed: ${dbError.message}`), {
        tags: { oauth_error: 'db_error' },
        extra: { workspaceId, dbErrorDetails: dbError },
      });
      console.error('Database error:', dbError);
      return res.redirect(`${frontendUrl}/onboarding/connect-crm?error=db_error`);
    }

    // Update onboarding_step to import_scope
    const { error: stepError } = await supabase
      .from('workspace_settings')
      .update({ onboarding_step: 'import_scope' })
      .eq('workspace_id', workspaceId);

    if (stepError) {
      Sentry.captureMessage('OAuth: onboarding_step update failed (non-blocking)', {
        level: 'warning',
        tags: { oauth_error: 'step_update' },
        extra: { workspaceId, stepError },
      });
      console.error('Error updating onboarding_step:', stepError);
      // Don't block OAuth success for this
    }

    // Metadata workflow is triggered by the frontend (OnboardingAnalysisResult)
    // via POST /api/onboarding/trigger-analysis once the page loads.
    // Sending the event here as well caused duplicate Inngest runs.

    // Redirect to success page
    return res.redirect(`${frontendUrl}/onboarding/connect-crm?status=success`);
  } catch (error) {
    Sentry.captureException(error, {
      tags: { oauth_error: 'top_level' },
    });
    await Sentry.flush(2000);
    console.error('[OAuth Callback] Top-level catch block', {
      error: String(error),
      errorStack: (error as Error)?.stack,
      errorName: (error as Error)?.name,
      errorMessage: (error as Error)?.message,
    });
    return res.redirect(`${resolveSafeFrontendUrl()}/onboarding/connect-crm?error=server_error`);
  }
}

export default withApiHandler({ method: 'GET' }, handler);
