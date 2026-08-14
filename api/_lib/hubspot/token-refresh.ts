import { Sentry } from '../sentry.js';
import { createServiceRoleClient } from '../supabase/client.js';
import { fetchWithTimeout, getTimeoutMs } from '../utils/timeout.js';
import {
  decryptIntegrationToken,
  encryptIntegrationToken,
} from '../utils/integration-token-crypto.js';
import { normalizeHubSpotTokenEnvelope, parseHubSpotJsonResponse } from './response-guards.js';
import { createRetryableHubSpotError, isTransientStatusCode } from './retry-policy.js';

const HUBSPOT_REQUEST_TIMEOUT_MS = getTimeoutMs(process.env.HUBSPOT_REQUEST_TIMEOUT_MS, 30000);

// =============================================================================
// Types
// =============================================================================

export interface TokenRefreshResult {
  access_token: string;
  refresh_token: string;
  expires_at: string;
  /** 'refreshed' = we performed the refresh. 're-read' = another process beat us. */
  source: 'refreshed' | 're-read';
}

// =============================================================================
// Race-safe token refresh (optimistic concurrency)
// =============================================================================

/**
 * Refresh HubSpot OAuth tokens with optimistic concurrency protection.
 *
 * Uses a `token_version` column to detect concurrent refresh attempts:
 * 1. Read current refresh_token + token_version from DB
 * 2. Fast path: if token is still valid (>5 min until expiry), return it
 * 3. Exchange refresh_token at HubSpot for new tokens
 * 4. Conditional UPDATE: write new tokens only if token_version hasn't changed
 * 5. If another process won the race, re-read their tokens from DB
 */
export async function refreshHubSpotTokenSafe(workspaceId: string): Promise<TokenRefreshResult> {
  const supabase = createServiceRoleClient();

  // 1. Read current tokens + version
  // Note: token_version isn't in generated types yet — use select('*') and cast via `as any`
  const { data: rawRow, error: fetchError } = await supabase
    .from('integrations')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'hubspot')
    .single();

  if (fetchError || !rawRow?.refresh_token) {
    throw new Error('No refresh token found for workspace');
  }

  const integration = rawRow as any;
  const readVersion = (integration.token_version as number) ?? 0;

  // 2. Fast path: if another process already refreshed and token is still valid,
  //    skip the HubSpot exchange and return the fresh token from DB.
  const expiresAt = new Date(integration.expires_at);
  const fiveMinutesFromNow = new Date(Date.now() + 5 * 60 * 1000);

  if (expiresAt > fiveMinutesFromNow) {
    return {
      access_token: decryptIntegrationToken(integration.access_token),
      refresh_token: decryptIntegrationToken(integration.refresh_token),
      expires_at: integration.expires_at,
      source: 're-read',
    };
  }

  // 3. Exchange refresh token at HubSpot
  const refreshTokenPlaintext = decryptIntegrationToken(integration.refresh_token);

  const response = await fetchWithTimeout(
    'https://api.hubapi.com/oauth/v1/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: process.env.HUBSPOT_CLIENT_ID!,
        client_secret: process.env.HUBSPOT_CLIENT_SECRET!,
        refresh_token: refreshTokenPlaintext,
      }),
    },
    HUBSPOT_REQUEST_TIMEOUT_MS,
    `HubSpot token refresh (${workspaceId})`
  );

  if (!response.ok) {
    const errorText = await response.text();
    const message = `Token refresh failed: ${response.statusText} - ${errorText}`;

    // Wrap transient errors (5xx, 408) as retryable so outer retry loops can handle them
    if (isTransientStatusCode(response.status)) {
      Sentry.addBreadcrumb({
        category: 'hubspot.token_refresh',
        message: `Transient refresh failure (${response.status})`,
        level: 'warning',
        data: { workspaceId, statusCode: response.status },
      });
      throw createRetryableHubSpotError(message, response.status);
    }

    const refreshError = new Error(message);
    Sentry.captureException(refreshError, {
      tags: { service: 'hubspot', operation: 'token_refresh' },
      extra: { workspaceId, statusCode: response.status },
    });
    throw refreshError;
  }

  const tokenPayload = await parseHubSpotJsonResponse(
    response,
    `HubSpot token refresh (${workspaceId})`
  );
  const tokens = normalizeHubSpotTokenEnvelope(
    tokenPayload,
    `HubSpot token refresh (${workspaceId})`
  );
  const nextRefreshTokenPlaintext = tokens.refresh_token || refreshTokenPlaintext;
  const newExpiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

  // 4. Conditional UPDATE — only write if token_version hasn't changed
  // Cast to `any` to bypass generated types that don't include token_version yet.
  // After running `supabase gen types`, these casts can be removed.
  const updateQuery = supabase
    .from('integrations')
    .update({
      access_token: encryptIntegrationToken(tokens.access_token),
      refresh_token: encryptIntegrationToken(nextRefreshTokenPlaintext),
      expires_at: newExpiresAt,
      token_version: readVersion + 1,
      updated_at: new Date().toISOString(),
    } as any)
    .eq('workspace_id', workspaceId)
    .eq('provider', 'hubspot') as any;

  const { data: updateResult, error: updateError } = await updateQuery
    .eq('token_version', readVersion)
    .select('id');

  if (updateError) {
    const dbError = new Error(`Failed to update tokens: ${updateError.message}`);
    Sentry.captureException(dbError, {
      tags: { service: 'hubspot', operation: 'token_refresh_db_update' },
      extra: { workspaceId, dbErrorDetails: updateError },
    });
    throw dbError;
  }

  // 5. Check if our write won the race
  if (updateResult && updateResult.length > 0) {
    // We won — our tokens are now in the DB
    console.log(
      `✅ Refreshed HubSpot tokens for workspace ${workspaceId} (v${readVersion} → v${readVersion + 1})`
    );

    Sentry.addBreadcrumb({
      category: 'hubspot.token_refresh',
      message: `Token refreshed (v${readVersion} → v${readVersion + 1})`,
      level: 'info',
      data: { workspaceId, source: 'refreshed' },
    });

    return {
      access_token: tokens.access_token,
      refresh_token: nextRefreshTokenPlaintext,
      expires_at: newExpiresAt,
      source: 'refreshed',
    };
  }

  // 6. Race lost — another process already refreshed. Re-read their tokens.
  console.warn(
    `[token-refresh] Race lost for workspace ${workspaceId} (v${readVersion}), re-reading winner's tokens`
  );

  const { data: freshRow, error: reReadError } = await supabase
    .from('integrations')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'hubspot')
    .single();

  if (reReadError || !freshRow) {
    throw new Error('Failed to re-read tokens after race loss');
  }

  const fresh = freshRow as any;
  const freshVersion = (fresh.token_version as number) ?? 0;

  Sentry.addBreadcrumb({
    category: 'hubspot.token_refresh',
    message: `Token re-read after race loss (v${readVersion} → v${freshVersion})`,
    level: 'warning',
    data: { workspaceId, source: 're-read' },
  });

  return {
    access_token: decryptIntegrationToken(fresh.access_token),
    refresh_token: decryptIntegrationToken(fresh.refresh_token),
    expires_at: fresh.expires_at!,
    source: 're-read',
  };
}

// =============================================================================
// Backward-compatible wrapper
// =============================================================================

/** @deprecated Use refreshHubSpotTokenSafe instead */
export async function refreshHubSpotToken(workspaceId: string): Promise<{
  access_token: string;
  refresh_token: string;
  expires_at: string;
}> {
  const result = await refreshHubSpotTokenSafe(workspaceId);
  return {
    access_token: result.access_token,
    refresh_token: result.refresh_token,
    expires_at: result.expires_at,
  };
}

// =============================================================================
// Token validity check
// =============================================================================

export async function getValidAccessToken(workspaceId: string): Promise<string> {
  const supabase = createServiceRoleClient();

  const { data: integration, error } = await supabase
    .from('integrations')
    .select('access_token, expires_at')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'hubspot')
    .single();

  if (error || !integration) {
    throw new Error('No HubSpot integration found for workspace');
  }

  // Check if token expires in less than 5 minutes
  const expiresAt = new Date(integration.expires_at!);
  const fiveMinutesFromNow = new Date(Date.now() + 5 * 60 * 1000);

  if (expiresAt <= fiveMinutesFromNow) {
    console.log(`🔄 Token expires soon, refreshing...`);
    const refreshed = await refreshHubSpotTokenSafe(workspaceId);
    return refreshed.access_token;
  }

  return decryptIntegrationToken(integration.access_token);
}
