import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../../_lib/api-handler.js';
import { SignJWT } from 'jose';

async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const clientId = process.env.HUBSPOT_CLIENT_ID?.trim();
    const redirectUri = process.env.HUBSPOT_REDIRECT_URI?.trim();
    const secret = process.env.SUPABASE_JWT_SECRET?.trim();

    if (!clientId || !redirectUri || !secret) {
      return res.status(500).json({ error: 'Missing required environment variables' });
    }

    // Required scopes — available on ALL HubSpot tiers, block OAuth if not granted
    const requiredScopes = [
      'crm.objects.deals.read',
      'crm.objects.contacts.read',
      'crm.objects.owners.read',
      'settings.users.teams.read',
    ].join(' ');

    // Optional scopes — tier-gated or feature-gated; OAuth proceeds even if denied
    const optionalScopes = [
      'sales-email-read', // email engagements (requires connected inbox)
      'crm.objects.leads.read', // Sales Hub Professional+ (future use)
      'crm.schemas.custom.read', // Enterprise only (future use)
    ].join(' ');

    // Security: workspaceId comes from authenticated context (never from user input)
    const workspaceId = auth.workspaceId;

    // Carry a frontend origin for local dev; callback will ignore unsafe origins.
    const frontendUrl =
      (typeof req.headers.origin === 'string' && req.headers.origin.trim() !== ''
        ? req.headers.origin.trim()
        : process.env.FRONTEND_URL?.trim()) || 'http://localhost:8080';

    const jwtSecretEncoded = new TextEncoder().encode(secret);
    const state = await new SignJWT({
      workspace_id: workspaceId,
      frontend_url: frontendUrl,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('15m')
      .sign(jwtSecretEncoded);

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: requiredScopes,
      optional_scope: optionalScopes,
      state,
    });

    const url = `https://app.hubspot.com/oauth/authorize?${params.toString()}`;
    return res.status(200).json({ url });
  } catch (err) {
    console.error('[oauth/hubspot/start] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
