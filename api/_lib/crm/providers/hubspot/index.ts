/**
 * HubSpot CRM Provider
 *
 * Implements the CRMProvider interface for HubSpot.
 * This wraps the existing HubSpot API client and transformation logic.
 */

import { refreshHubSpotTokenSafe, getValidAccessToken } from '../../../hubspot/token-refresh.js';
import type {
  CRMProvider,
  CRMProviderName,
  TokenSet,
  RateLimitConfig,
  Pipeline,
  Owner,
  Team,
  PropertyDefinition,
  ActivityTypeDefinition,
  CRMAccountInfo,
  CanonicalDeal,
  CanonicalLead,
  CanonicalFilterGroup,
  PaginationOptions,
  PaginatedResult,
} from '../../types.js';

import { RateLimiter } from '../../../utils/rate-limit.js';
import { exponentialBackoffDelayMs, retryWithBackoff } from '../../../utils/retry.js';
import { fetchWithTimeout, getTimeoutMs } from '../../../utils/timeout.js';
import {
  transformDeals,
  transformContacts,
  transformPipelines,
  transformOwners,
  transformTeams,
  transformProperties,
  transformActivityTypes,
} from './transformers.js';
import { translateFilters } from './filters.js';
import {
  toHubSpotField,
  toCanonicalField,
  toHubSpotFields,
  DEFAULT_DEAL_PROPERTIES,
  DEFAULT_CONTACT_PROPERTIES,
} from './field-mappings.js';
import {
  HUBSPOT_REQUEST_MAX_RETRIES,
  HUBSPOT_RETRY_BASE_DELAY_MS,
  HUBSPOT_RETRY_MAX_DELAY_MS,
  createRetryableHubSpotError,
  isHubSpotRetryableError,
  isTransientStatusCode,
} from '../../../hubspot/retry-policy.js';
import {
  normalizeAssociationEnvelope,
  normalizeHubSpotBatchEnvelope,
  normalizeHubSpotResultsEnvelope,
  normalizeHubSpotSearchEnvelope,
  normalizeHubSpotTokenEnvelope,
  parseHubSpotJsonResponse,
} from '../../../hubspot/response-guards.js';
import { HubSpotRateLimitError } from '../../../hubspot/errors.js';

// ============================================================================
// Constants
// ============================================================================

const HUBSPOT_API_BASE = 'https://api.hubapi.com';
const HUBSPOT_RATE_LIMIT = 100; // requests per 10 seconds
const RATE_LIMIT_WINDOW_MS = 10000;
const HUBSPOT_REQUEST_TIMEOUT_MS = getTimeoutMs(process.env.HUBSPOT_REQUEST_TIMEOUT_MS, 30000);

// Shared rate limiter across all HubSpot provider instances
const rateLimiter = new RateLimiter(HUBSPOT_RATE_LIMIT, RATE_LIMIT_WINDOW_MS);

function parseRetryAfterSeconds(retryAfterHeader: string | null): number {
  const parsed = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
  const seconds = Number.isNaN(parsed) ? 10 : parsed;
  // Cap to prevent absurd Retry-After values from causing unbounded waits
  return Math.min(Math.max(seconds, 1), 120);
}

// ============================================================================
// HubSpot Provider Implementation
// ============================================================================

export class HubSpotProvider implements CRMProvider {
  readonly name: CRMProviderName = 'hubspot';
  readonly workspaceId: string;

  private accessToken?: string;

  constructor(workspaceId: string, accessToken?: string) {
    this.workspaceId = workspaceId;
    this.accessToken = accessToken;
  }

  // ==========================================================================
  // Internal API Methods
  // ==========================================================================

  /**
   * Get a valid access token (refreshes if needed)
   * Delegates to shared getValidAccessToken for consistent expiry checking.
   */
  private async getAccessToken(): Promise<string> {
    if (this.accessToken) {
      return this.accessToken;
    }

    const token = await getValidAccessToken(this.workspaceId);
    this.accessToken = token;
    return token;
  }

  /**
   * Make an API request to HubSpot
   */
  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    return await retryWithBackoff(async () => await this.requestOnce<T>(endpoint, options), {
      maxRetries: HUBSPOT_REQUEST_MAX_RETRIES,
      baseDelayMs: HUBSPOT_RETRY_BASE_DELAY_MS,
      maxDelayMs: HUBSPOT_RETRY_MAX_DELAY_MS,
      shouldRetry: (error) => isHubSpotRetryableError(error),
      getDelayMs: (error, context) => {
        if (error instanceof HubSpotRateLimitError) {
          return Math.min(error.retryAfterSeconds * 1000, HUBSPOT_RETRY_MAX_DELAY_MS);
        }
        return exponentialBackoffDelayMs(
          context.attempt,
          HUBSPOT_RETRY_BASE_DELAY_MS,
          HUBSPOT_RETRY_MAX_DELAY_MS
        );
      },
      onRetry: (error, context) => {
        const message = error instanceof Error ? error.message : String(error);
        const isRateLimit = error instanceof HubSpotRateLimitError;
        console.warn(
          `[HubSpotProvider] Transient request failure (attempt ${context.attempt + 1}/${context.maxRetries + 1}) for ${endpoint}. Retrying in ${context.delayMs}ms${isRateLimit ? ' (rate-limit delay)' : ''}. Error: ${message}`
        );
      },
    });
  }

  private async requestOnce<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    await rateLimiter.waitForSlot();

    const accessToken = await this.getAccessToken();
    const url = `${HUBSPOT_API_BASE}${endpoint}`;

    const response = await fetchWithTimeout(
      url,
      {
        ...options,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          ...options.headers,
        },
      },
      HUBSPOT_REQUEST_TIMEOUT_MS,
      `HubSpot provider API ${endpoint}`
    );

    if (!response.ok) {
      // Token invalid, force refresh and retry once
      if (response.status === 401) {
        console.info('🔄 Received 401, forcing token refresh...');
        this.accessToken = undefined;

        const refreshed = await refreshHubSpotTokenSafe(this.workspaceId);
        this.accessToken = refreshed.access_token;

        // Retry request with new token
        const retryResponse = await fetchWithTimeout(
          url,
          {
            ...options,
            headers: {
              Authorization: `Bearer ${refreshed.access_token}`,
              'Content-Type': 'application/json',
              ...options.headers,
            },
          },
          HUBSPOT_REQUEST_TIMEOUT_MS,
          `HubSpot provider API ${endpoint} after token refresh`
        );

        if (!retryResponse.ok) {
          await this.throwHubSpotResponseError(retryResponse, 'HubSpot API error after refresh');
        }

        return (await parseHubSpotJsonResponse(
          retryResponse,
          `HubSpot provider API ${endpoint} after token refresh`
        )) as T;
      }

      await this.throwHubSpotResponseError(response, 'HubSpot API error');
    }

    return (await parseHubSpotJsonResponse(response, `HubSpot provider API ${endpoint}`)) as T;
  }

  private async throwHubSpotResponseError(response: Response, prefix: string): Promise<never> {
    if (response.status === 429) {
      const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get('retry-after'));
      console.warn(`[HubSpotProvider] Rate limited (429). Retry-After: ${retryAfterSeconds}s`);
      throw new HubSpotRateLimitError(retryAfterSeconds);
    }

    const errorText = await response.text();
    const message = `${prefix}: ${response.status} ${response.statusText} - ${errorText}`;
    if (isTransientStatusCode(response.status)) {
      throw createRetryableHubSpotError(message, response.status);
    }

    throw new Error(message);
  }

  // ==========================================================================
  // OAuth Methods
  // ==========================================================================

  getAuthUrl(state: string, redirectUri: string): string {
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

    const params = new URLSearchParams({
      client_id: process.env.HUBSPOT_CLIENT_ID!,
      redirect_uri: redirectUri,
      scope: requiredScopes,
      optional_scope: optionalScopes,
      state,
    });

    return `https://app.hubspot.com/oauth/authorize?${params.toString()}`;
  }

  async exchangeCodeForTokens(code: string, redirectUri: string): Promise<TokenSet> {
    const response = await fetchWithTimeout(
      'https://api.hubapi.com/oauth/v1/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: process.env.HUBSPOT_CLIENT_ID!,
          client_secret: process.env.HUBSPOT_CLIENT_SECRET!,
          redirect_uri: redirectUri,
          code,
        }),
      },
      HUBSPOT_REQUEST_TIMEOUT_MS,
      'HubSpot provider token exchange'
    );

    if (!response.ok) {
      const errorText = await response.text();
      const message = `Token exchange failed: ${response.status} ${response.statusText} - ${errorText}`;
      if (isTransientStatusCode(response.status)) {
        throw createRetryableHubSpotError(message, response.status);
      }
      throw new Error(message);
    }

    const tokenPayload = await parseHubSpotJsonResponse(
      response,
      'HubSpot provider token exchange'
    );
    const tokens = normalizeHubSpotTokenEnvelope(tokenPayload, 'HubSpot provider token exchange');
    if (!tokens.refresh_token) {
      throw new Error('HubSpot provider token exchange: missing refresh_token in token response');
    }
    const expiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

    return {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: expiresAt,
    };
  }

  async refreshToken(_refreshToken: string): Promise<TokenSet> {
    // Delegate to race-safe shared implementation (uses optimistic concurrency).
    // _refreshToken parameter kept for CRMProvider interface compatibility.
    const result = await refreshHubSpotTokenSafe(this.workspaceId);
    this.accessToken = result.access_token;
    return {
      access_token: result.access_token,
      refresh_token: result.refresh_token,
      expires_at: result.expires_at,
    };
  }

  // ==========================================================================
  // Metadata Methods
  // ==========================================================================

  async fetchPipelines(): Promise<Pipeline[]> {
    const response = await this.request<unknown>('/crm/v3/pipelines/deals');
    return transformPipelines(
      normalizeHubSpotResultsEnvelope(response).results as Parameters<typeof transformPipelines>[0]
    );
  }

  async fetchOwners(): Promise<Owner[]> {
    const response = await this.request<unknown>('/crm/v3/owners?limit=100&archived=false');
    return transformOwners(
      normalizeHubSpotResultsEnvelope(response).results as Parameters<typeof transformOwners>[0]
    );
  }

  async fetchTeams(): Promise<Team[]> {
    const response = await this.request<unknown>('/settings/v3/users/teams');
    return transformTeams(
      normalizeHubSpotResultsEnvelope(response).results as Parameters<typeof transformTeams>[0]
    );
  }

  async fetchDealProperties(): Promise<PropertyDefinition[]> {
    const response = await this.request<unknown>('/crm/v3/properties/deals');
    return transformProperties(
      normalizeHubSpotResultsEnvelope(response).results as Parameters<typeof transformProperties>[0]
    );
  }

  async fetchContactProperties(): Promise<PropertyDefinition[]> {
    const response = await this.request<unknown>('/crm/v3/properties/contacts');
    return transformProperties(
      normalizeHubSpotResultsEnvelope(response).results as Parameters<typeof transformProperties>[0]
    );
  }

  async fetchActivityTypes(): Promise<ActivityTypeDefinition[]> {
    const results: ActivityTypeDefinition[] = [];

    // Fetch call activity types
    try {
      const callTypes = await this.request<{ options?: unknown[] }>(
        '/crm/v3/properties/calls/hs_activity_type'
      );
      if (Array.isArray(callTypes.options)) {
        results.push(
          ...transformActivityTypes(
            callTypes.options as Parameters<typeof transformActivityTypes>[0],
            'call'
          )
        );
      }
    } catch (_e) {
      // Property may not exist
    }

    // Fetch meeting activity types
    try {
      const meetingTypes = await this.request<{ options?: unknown[] }>(
        '/crm/v3/properties/meetings/hs_activity_type'
      );
      if (Array.isArray(meetingTypes.options)) {
        results.push(
          ...transformActivityTypes(
            meetingTypes.options as Parameters<typeof transformActivityTypes>[0],
            'meeting'
          )
        );
      }
    } catch (_e) {
      // Property may not exist
    }

    // Fetch communication channel types (SMS, WhatsApp, LinkedIn, etc.)
    try {
      const communicationTypes = await this.request<{ options?: unknown[] }>(
        '/crm/v3/properties/communications/hs_communication_channel_type'
      );
      if (Array.isArray(communicationTypes.options)) {
        for (const option of communicationTypes.options) {
          if (!option || typeof option !== 'object') continue;

          const value =
            typeof (option as { value?: unknown }).value === 'string'
              ? (option as { value: string }).value
              : '';
          if (!value) continue;

          const label =
            typeof (option as { label?: unknown }).label === 'string'
              ? (option as { label: string }).label
              : value;

          // Keep is_human false here; onboarding layer upgrades known human
          // communication channels (SMS/WHATS_APP/LINKEDIN_MESSAGE).
          results.push({
            value,
            label,
            category: 'note',
            is_human: false,
          });
        }
      }
    } catch (_e) {
      // Property may not exist
    }

    return results;
  }

  async fetchAccountInfo(): Promise<CRMAccountInfo> {
    const accountInfo = await this.request<Record<string, unknown>>('/account-info/v3/details');
    return {
      portal_id: accountInfo?.portalId ? String(accountInfo.portalId) : null,
      currency: (accountInfo?.companyCurrency as string) || null,
      timezone: (accountInfo?.timeZone as string) || null,
      utc_offset: (accountInfo?.utcOffset as string) || null,
    };
  }

  // ==========================================================================
  // HubSpot Compatibility Methods (legacy sync worker support)
  // ==========================================================================

  async searchDealsWithProperties(
    filters: Record<string, unknown>[],
    properties: string[],
    limit = 100,
    after?: string
  ): Promise<{
    results: Record<string, unknown>[];
    paging?: { next?: { after: string } };
    total: number;
  }> {
    const payload = await this.request<unknown>('/crm/v3/objects/deals/search', {
      method: 'POST',
      body: JSON.stringify({
        filterGroups: filters,
        limit,
        properties,
        ...(after ? { after } : {}),
      }),
    });
    return normalizeHubSpotSearchEnvelope(payload);
  }

  async searchContactsWithProperties(
    filters: Record<string, unknown>[],
    properties: string[],
    limit = 100,
    after?: string
  ): Promise<{
    results: Record<string, unknown>[];
    paging?: { next?: { after: string } };
    total: number;
  }> {
    const payload = await this.request<unknown>('/crm/v3/objects/contacts/search', {
      method: 'POST',
      body: JSON.stringify({
        filterGroups: filters,
        limit,
        properties,
        ...(after ? { after } : {}),
      }),
    });
    return normalizeHubSpotSearchEnvelope(payload);
  }

  async batchReadContactsWithHistory(
    ids: string[],
    properties: string[],
    historyProperties: string[]
  ): Promise<{
    results: Array<{
      id: string;
      properties: Record<string, string | undefined>;
      propertiesWithHistory?: Record<
        string,
        Array<{
          value: string;
          timestamp: string;
          sourceType?: string;
          sourceId?: string;
        }>
      >;
    }>;
    errors?: Record<string, unknown>[];
  }> {
    if (ids.length === 0) return { results: [] };
    if (ids.length > 50) {
      throw new Error(
        'batchReadContactsWithHistory: Maximum 50 IDs per call (HubSpot limit for property history batch reads)'
      );
    }

    const payload = await this.request<unknown>('/crm/v3/objects/contacts/batch/read', {
      method: 'POST',
      body: JSON.stringify({
        inputs: ids.map((id) => ({ id })),
        properties,
        propertiesWithHistory: historyProperties,
      }),
    });
    return normalizeHubSpotBatchEnvelope(payload);
  }

  async batchReadDealsWithHistory(
    ids: string[],
    properties: string[],
    historyProperties: string[]
  ): Promise<{
    results: Array<{
      id: string;
      properties: Record<string, string | undefined>;
      propertiesWithHistory?: Record<
        string,
        Array<{
          value: string;
          timestamp: string;
          sourceType?: string;
          sourceId?: string;
        }>
      >;
    }>;
    errors?: Record<string, unknown>[];
  }> {
    if (ids.length === 0) return { results: [] };
    if (ids.length > 50) {
      throw new Error(
        'batchReadDealsWithHistory: Maximum 50 IDs per call (HubSpot limit for property history batch reads)'
      );
    }

    const payload = await this.request<unknown>('/crm/v3/objects/deals/batch/read', {
      method: 'POST',
      body: JSON.stringify({
        inputs: ids.map((id) => ({ id })),
        properties,
        propertiesWithHistory: historyProperties,
      }),
    });
    return normalizeHubSpotBatchEnvelope(payload);
  }

  async batchReadContactsRaw(
    ids: string[],
    properties: string[]
  ): Promise<{ results: Record<string, unknown>[]; errors?: Record<string, unknown>[] }> {
    if (ids.length === 0) return { results: [] };
    if (ids.length > 100) {
      throw new Error('batchReadContactsRaw: Maximum 100 IDs per call');
    }

    const payload = await this.request<unknown>('/crm/v3/objects/contacts/batch/read', {
      method: 'POST',
      body: JSON.stringify({
        inputs: ids.map((id) => ({ id })),
        properties,
      }),
    });
    return normalizeHubSpotBatchEnvelope(payload);
  }

  async batchReadDealsRaw(
    ids: string[],
    properties: string[]
  ): Promise<{ results: Record<string, unknown>[]; errors?: Record<string, unknown>[] }> {
    if (ids.length === 0) return { results: [] };
    if (ids.length > 100) {
      throw new Error('batchReadDealsRaw: Maximum 100 IDs per call');
    }

    const payload = await this.request<unknown>('/crm/v3/objects/deals/batch/read', {
      method: 'POST',
      body: JSON.stringify({
        inputs: ids.map((id) => ({ id })),
        properties,
      }),
    });
    return normalizeHubSpotBatchEnvelope(payload);
  }

  async batchGetDealContactAssociations(
    dealIds: string[]
  ): Promise<{ results: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }> }> {
    if (dealIds.length === 0) return { results: [] };
    if (dealIds.length > 100) {
      throw new Error('batchGetDealContactAssociations: Maximum 100 deal IDs per call');
    }

    const payload = await this.request<unknown>('/crm/v4/associations/deals/contacts/batch/read', {
      method: 'POST',
      body: JSON.stringify({
        inputs: dealIds.map((id) => ({ id })),
      }),
    });
    return normalizeAssociationEnvelope(payload);
  }

  async batchGetEngagementContactAssociations(
    engagementType: 'emails' | 'calls' | 'meetings' | 'notes' | 'tasks' | 'communications',
    engagementIds: string[]
  ): Promise<{ results: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }> }> {
    if (engagementIds.length === 0) return { results: [] };
    if (engagementIds.length > 100) {
      throw new Error('batchGetEngagementContactAssociations: Maximum 100 engagement IDs per call');
    }

    const payload = await this.request<unknown>(
      `/crm/v4/associations/${engagementType}/contacts/batch/read`,
      {
        method: 'POST',
        body: JSON.stringify({
          inputs: engagementIds.map((id) => ({ id })),
        }),
      }
    );
    return normalizeAssociationEnvelope(payload);
  }

  async batchGetEngagementDealAssociations(
    engagementType: 'emails' | 'calls' | 'meetings' | 'notes' | 'tasks' | 'communications',
    engagementIds: string[]
  ): Promise<{ results: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }> }> {
    if (engagementIds.length === 0) return { results: [] };
    if (engagementIds.length > 100) {
      throw new Error('batchGetEngagementDealAssociations: Maximum 100 engagement IDs per call');
    }

    const payload = await this.request<unknown>(
      `/crm/v4/associations/${engagementType}/deals/batch/read`,
      {
        method: 'POST',
        body: JSON.stringify({
          inputs: engagementIds.map((id) => ({ id })),
        }),
      }
    );
    return normalizeAssociationEnvelope(payload);
  }

  /**
   * Batch get associations from entities (deals/contacts) to engagements.
   * Uses HubSpot v4 batch association API: POST /crm/v4/associations/{from}/{to}/batch/read
   * This is the inverse of batchGetEngagement*Associations — here we go FROM entities TO engagements.
   *
   * @param entityType - Source entity type ('deals' or 'contacts')
   * @param engagementType - Target engagement type ('emails', 'calls', etc.)
   * @param entityIds - CRM IDs of source entities (max 100)
   */
  async batchGetEntityEngagementAssociations(
    entityType: 'deals' | 'contacts',
    engagementType: 'emails' | 'calls' | 'meetings' | 'notes' | 'tasks' | 'communications',
    entityIds: string[]
  ): Promise<{ results: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }> }> {
    if (entityIds.length === 0) return { results: [] };
    if (entityIds.length > 100) {
      throw new Error('batchGetEntityEngagementAssociations: Maximum 100 entity IDs per call');
    }

    const payload = await this.request<unknown>(
      `/crm/v4/associations/${entityType}/${engagementType}/batch/read`,
      {
        method: 'POST',
        body: JSON.stringify({
          inputs: entityIds.map((id) => ({ id })),
        }),
      }
    );
    return normalizeAssociationEnvelope(payload);
  }

  async getAssociationsWithPagination(
    fromObjectType: string,
    fromObjectId: string,
    toObjectType: string,
    limit: number = 100,
    after?: string
  ): Promise<{
    results: Array<{ id: string; type: string }>;
    paging?: { next?: { after: string } };
  }> {
    const params = new URLSearchParams();
    params.set('limit', Math.min(limit, 100).toString());
    if (after) params.set('after', after);

    const payload = await this.request<unknown>(
      `/crm/v3/objects/${fromObjectType}/${fromObjectId}/associations/${toObjectType}?${params.toString()}`
    );
    return normalizeHubSpotResultsEnvelope(payload);
  }

  async batchReadEngagements(
    engagementType: 'emails' | 'calls' | 'meetings' | 'notes' | 'tasks' | 'communications',
    ids: string[],
    properties: string[]
  ): Promise<{ results: Record<string, unknown>[]; errors?: Record<string, unknown>[] }> {
    if (ids.length === 0) return { results: [] };
    if (ids.length > 100) {
      throw new Error('batchReadEngagements: Maximum 100 IDs per call');
    }

    const payload = await this.request<unknown>(`/crm/v3/objects/${engagementType}/batch/read`, {
      method: 'POST',
      body: JSON.stringify({
        inputs: ids.map((id) => ({ id })),
        properties,
      }),
    });
    return normalizeHubSpotBatchEnvelope(payload);
  }

  async searchEngagements(
    objectType: 'emails' | 'calls' | 'meetings' | 'notes' | 'tasks' | 'communications',
    filters: Record<string, unknown>[],
    properties: string[],
    limit: number = 100,
    after?: string
  ): Promise<{
    results: Record<string, unknown>[];
    paging?: { next?: { after: string } };
    total: number;
  }> {
    const payload = await this.request<unknown>(`/crm/v3/objects/${objectType}/search`, {
      method: 'POST',
      body: JSON.stringify({
        filterGroups: filters.length > 0 ? filters : [{ filters: [] }],
        limit: Math.min(limit, 100),
        properties,
        ...(after ? { after } : {}),
      }),
    });
    return normalizeHubSpotSearchEnvelope(payload);
  }

  // ==========================================================================
  // Search/Query Methods
  // ==========================================================================

  async searchDeals(
    filters: CanonicalFilterGroup[],
    properties: string[],
    options: PaginationOptions
  ): Promise<PaginatedResult<CanonicalDeal>> {
    const hubspotFilters = translateFilters(filters, 'deal');
    const hubspotProperties =
      properties.length > 0 ? toHubSpotFields(properties, 'deal') : DEFAULT_DEAL_PROPERTIES;

    const response = await this.request<unknown>('/crm/v3/objects/deals/search', {
      method: 'POST',
      body: JSON.stringify({
        filterGroups: hubspotFilters,
        properties: hubspotProperties,
        limit: options.limit,
        ...(options.cursor ? { after: options.cursor } : {}),
      }),
    });
    const normalized = normalizeHubSpotSearchEnvelope(response);

    return {
      items: transformDeals(normalized.results as Parameters<typeof transformDeals>[0]),
      nextCursor: normalized.paging?.next?.after,
      total: normalized.total,
    };
  }

  async searchContacts(
    filters: CanonicalFilterGroup[],
    properties: string[],
    options: PaginationOptions
  ): Promise<PaginatedResult<CanonicalLead>> {
    const hubspotFilters = translateFilters(filters, 'contact');
    const hubspotProperties =
      properties.length > 0 ? toHubSpotFields(properties, 'contact') : DEFAULT_CONTACT_PROPERTIES;

    const response = await this.request<unknown>('/crm/v3/objects/contacts/search', {
      method: 'POST',
      body: JSON.stringify({
        filterGroups: hubspotFilters,
        properties: hubspotProperties,
        limit: options.limit,
        ...(options.cursor ? { after: options.cursor } : {}),
      }),
    });
    const normalized = normalizeHubSpotSearchEnvelope(response);

    return {
      items: transformContacts(normalized.results as Parameters<typeof transformContacts>[0]),
      nextCursor: normalized.paging?.next?.after,
      total: normalized.total,
    };
  }

  // ==========================================================================
  // Batch Read Methods
  // ==========================================================================

  async batchReadDeals(ids: string[], properties: string[]): Promise<CanonicalDeal[]> {
    if (ids.length === 0) return [];
    if (ids.length > 100) {
      throw new Error('batchReadDeals: Maximum 100 IDs per call');
    }

    const hubspotProperties =
      properties.length > 0 ? toHubSpotFields(properties, 'deal') : DEFAULT_DEAL_PROPERTIES;

    const response = await this.request<unknown>('/crm/v3/objects/deals/batch/read', {
      method: 'POST',
      body: JSON.stringify({
        inputs: ids.map((id) => ({ id })),
        properties: hubspotProperties,
      }),
    });

    return transformDeals(
      normalizeHubSpotResultsEnvelope(response).results as Parameters<typeof transformDeals>[0]
    );
  }

  async batchReadContacts(ids: string[], properties: string[]): Promise<CanonicalLead[]> {
    if (ids.length === 0) return [];
    if (ids.length > 100) {
      throw new Error('batchReadContacts: Maximum 100 IDs per call');
    }

    const hubspotProperties =
      properties.length > 0 ? toHubSpotFields(properties, 'contact') : DEFAULT_CONTACT_PROPERTIES;

    const response = await this.request<unknown>('/crm/v3/objects/contacts/batch/read', {
      method: 'POST',
      body: JSON.stringify({
        inputs: ids.map((id) => ({ id })),
        properties: hubspotProperties,
      }),
    });

    return transformContacts(
      normalizeHubSpotResultsEnvelope(response).results as Parameters<typeof transformContacts>[0]
    );
  }

  // ==========================================================================
  // Association Methods
  // ==========================================================================

  async getDealContactAssociations(dealIds: string[]): Promise<Map<string, string[]>> {
    if (dealIds.length === 0) return new Map();
    if (dealIds.length > 100) {
      throw new Error('getDealContactAssociations: Maximum 100 deal IDs per call');
    }

    const response = await this.request<unknown>('/crm/v4/associations/deals/contacts/batch/read', {
      method: 'POST',
      body: JSON.stringify({
        inputs: dealIds.map((id) => ({ id })),
      }),
    });
    const normalized = normalizeHubSpotResultsEnvelope<{
      from?: { id?: string };
      to?: Array<{ toObjectId?: string }>;
    }>(response);

    const associations = new Map<string, string[]>();

    for (const result of normalized.results) {
      const dealId = result.from?.id;
      if (!dealId) continue;
      const contactIds = Array.isArray(result.to)
        ? result.to
            .map((t) => t.toObjectId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
      associations.set(dealId, contactIds);
    }

    return associations;
  }

  // ==========================================================================
  // Utility Methods
  // ==========================================================================

  getRateLimitConfig(): RateLimitConfig {
    return {
      requests_per_window: HUBSPOT_RATE_LIMIT,
      window_ms: RATE_LIMIT_WINDOW_MS,
    };
  }

  translateFieldName(canonicalField: string): string {
    // Parse entity.field format
    const [entity, field] = canonicalField.includes('.')
      ? canonicalField.split('.', 2)
      : ['deal', canonicalField];

    const entityType = entity === 'lead' || entity === 'contact' ? 'contact' : 'deal';
    return toHubSpotField(field, entityType);
  }

  toCanonicalFieldName(crmField: string, entityType: 'deal' | 'contact' | 'activity'): string {
    if (entityType === 'activity') {
      return crmField; // Activities don't have a reverse mapping currently
    }
    return toCanonicalField(crmField, entityType);
  }
}
