/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
import { Sentry } from '../sentry.js';
import { RateLimiter } from '../utils/rate-limit.js';
import { exponentialBackoffDelayMs, retryWithBackoff } from '../utils/retry.js';
import { fetchWithTimeout, getTimeoutMs } from '../utils/timeout.js';
import { getValidAccessToken, refreshHubSpotTokenSafe } from './token-refresh.js';
import { HubSpotRateLimitError } from './errors.js';
import {
  HUBSPOT_REQUEST_MAX_RETRIES,
  HUBSPOT_RETRY_BASE_DELAY_MS,
  HUBSPOT_RETRY_MAX_DELAY_MS,
  createRetryableHubSpotError,
  isHubSpotRetryableError,
  isTransientStatusCode,
} from './retry-policy.js';
import {
  normalizeHubSpotBatchEnvelope,
  normalizeHubSpotResultsEnvelope,
  normalizeHubSpotSearchEnvelope,
  parseHubSpotJsonResponse,
} from './response-guards.js';

const HUBSPOT_RATE_LIMIT = 100; // requests per 10 seconds
const HUBSPOT_REQUEST_TIMEOUT_MS = getTimeoutMs(process.env.HUBSPOT_REQUEST_TIMEOUT_MS, 30000);
const rateLimiter = new RateLimiter(HUBSPOT_RATE_LIMIT, 10000);

export { HubSpotRateLimitError } from './errors.js';

export class HubSpotAPI {
  private workspaceId: string;
  private accessToken?: string;

  constructor(workspaceId: string, accessToken?: string) {
    this.workspaceId = workspaceId;
    this.accessToken = accessToken;
  }

  private async getAccessToken(): Promise<string> {
    // If token provided in constructor and still valid, use it
    if (this.accessToken) {
      return this.accessToken;
    }

    // Otherwise, get valid token from database (auto-refreshes if needed)
    return await getValidAccessToken(this.workspaceId);
  }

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
          `[HubSpotAPI] Transient request failure (attempt ${context.attempt + 1}/${context.maxRetries + 1}) for ${endpoint}. Retrying in ${context.delayMs}ms${isRateLimit ? ' (rate-limit delay)' : ''}. Error: ${message}`
        );
        Sentry.addBreadcrumb({
          category: 'hubspot.retry',
          message: `Retry ${context.attempt + 1}/${context.maxRetries + 1} for ${endpoint}`,
          level: 'warning',
          data: { errorMessage: message, delayMs: context.delayMs, isRateLimit },
        });
      },
    });
  }

  private async requestOnce<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    await rateLimiter.waitForSlot();

    const accessToken = await this.getAccessToken();
    const url = `https://api.hubapi.com${endpoint}`;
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
      `HubSpot API ${endpoint}`
    );

    if (!response.ok) {
      // Token invalid, force refresh and retry once
      if (response.status === 401) {
        console.log('🔄 Received 401, forcing token refresh...');
        Sentry.addBreadcrumb({
          category: 'hubspot.auth',
          message: 'Forced token refresh due to 401',
          level: 'info',
          data: { endpoint, workspaceId: this.workspaceId },
        });
        this.accessToken = undefined; // Clear cached token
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
          `HubSpot API ${endpoint} after token refresh`
        );

        if (!retryResponse.ok) {
          await this.throwHubSpotResponseError(retryResponse, 'HubSpot API error after refresh');
        }

        return (await parseHubSpotJsonResponse(
          retryResponse,
          `HubSpot API ${endpoint} after token refresh`
        )) as T;
      }

      // Handle 429 Rate Limit with structured error
      await this.throwHubSpotResponseError(response, 'HubSpot API error');
    }

    return (await parseHubSpotJsonResponse(response, `HubSpot API ${endpoint}`)) as T;
  }

  private async throwHubSpotResponseError(response: Response, prefix: string): Promise<never> {
    if (response.status === 429) {
      const retryAfterHeader = response.headers.get('retry-after');
      const retryAfterRaw = retryAfterHeader ? parseInt(retryAfterHeader, 10) : 10;
      const retryDelay = Math.min(
        Math.max(Number.isNaN(retryAfterRaw) ? 10 : retryAfterRaw, 1),
        120
      );
      console.warn(`[HubSpotAPI] Rate limited (429). Retry-After: ${retryDelay}s`);
      Sentry.addBreadcrumb({
        category: 'hubspot.ratelimit',
        message: `Rate limited (429), waiting ${retryDelay}s`,
        level: 'warning',
      });
      throw new HubSpotRateLimitError(retryDelay);
    }

    const errorText = await response.text();
    const message = `${prefix}: ${response.status} ${response.statusText} - ${errorText}`;
    if (isTransientStatusCode(response.status)) {
      throw createRetryableHubSpotError(message, response.status);
    }
    throw new Error(message);
  }

  // Metadata APIs
  async getTeams() {
    const payload = await this.request<unknown>('/settings/v3/users/teams');
    return normalizeHubSpotResultsEnvelope(payload);
  }

  async getOwners(limit = 100) {
    const payload = await this.request<unknown>(`/crm/v3/owners?limit=${limit}&archived=false`);
    return normalizeHubSpotResultsEnvelope(payload);
  }

  async getContactProperties() {
    const payload = await this.request<unknown>('/crm/v3/properties/contacts');
    return normalizeHubSpotResultsEnvelope(payload);
  }

  async getDealProperties() {
    const payload = await this.request<unknown>('/crm/v3/properties/deals');
    return normalizeHubSpotResultsEnvelope(payload);
  }

  async getDealPipelines() {
    const payload = await this.request<unknown>('/crm/v3/pipelines/deals');
    return normalizeHubSpotResultsEnvelope(payload);
  }

  async getAccountInfo() {
    return this.request<any>('/account-info/v3/details');
  }

  // Search APIs
  async searchDeals(filters: any, limit = 0) {
    const payload = await this.request<unknown>('/crm/v3/objects/deals/search', {
      method: 'POST',
      body: JSON.stringify({
        filterGroups: filters,
        limit,
        properties: [],
      }),
    });
    return normalizeHubSpotSearchEnvelope(payload);
  }

  async searchContacts(filters: any, limit = 0) {
    const payload = await this.request<unknown>('/crm/v3/objects/contacts/search', {
      method: 'POST',
      body: JSON.stringify({
        filterGroups: filters,
        limit,
        properties: [],
      }),
    });
    return normalizeHubSpotSearchEnvelope(payload);
  }

  /**
   * Search deals with pagination support and specific properties
   * Used for calibration calculations that need deal amounts
   */
  async searchDealsWithProperties(
    filters: any,
    properties: string[],
    limit = 100,
    after?: string
  ): Promise<{
    results: any[];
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

  /**
   * Search contacts with pagination support and specific properties
   * Used for high-potential lead analysis
   */
  async searchContactsWithProperties(
    filters: any,
    properties: string[],
    limit = 100,
    after?: string
  ): Promise<{
    results: any[];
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

  /**
   * Get call activity types (hs_activity_type property with enumeration options)
   * Returns { name, options: [{label, value}, ...], type: 'enumeration', ... }
   */
  async getCallActivityTypes(): Promise<any> {
    return this.request<any>('/crm/v3/properties/calls/hs_activity_type');
  }

  /**
   * Get meeting activity types (hs_activity_type property with enumeration options)
   * Returns { name, options: [{label, value}, ...], type: 'enumeration', ... }
   */
  async getMeetingActivityTypes(): Promise<any> {
    return this.request<any>('/crm/v3/properties/meetings/hs_activity_type');
  }

  /**
   * Get communication channel types (hs_communication_channel_type property)
   * Returns { name, options: [{label, value}, ...], type: 'enumeration', ... }
   */
  async getCommunicationChannelTypes(): Promise<any> {
    return this.request<any>('/crm/v3/properties/communications/hs_communication_channel_type');
  }

  // =========================================================================
  // Batch APIs for Initial Sync
  // =========================================================================

  /**
   * Batch read contacts by IDs (max 100 per call)
   */
  async batchReadContacts(
    ids: string[],
    properties: string[]
  ): Promise<{ results: any[]; errors?: any[] }> {
    if (ids.length === 0) return { results: [] };
    if (ids.length > 100) {
      throw new Error('batchReadContacts: Maximum 100 IDs per call');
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

  /**
   * Batch read deals by IDs (max 100 per call)
   */
  async batchReadDeals(
    ids: string[],
    properties: string[]
  ): Promise<{ results: any[]; errors?: any[] }> {
    if (ids.length === 0) return { results: [] };
    if (ids.length > 100) {
      throw new Error('batchReadDeals: Maximum 100 IDs per call');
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

  /**
   * Batch read contacts with property history (max 50 per call for history reads)
   * Returns current properties plus timestamped history for specified properties.
   * Used for tracking property changes (e.g., hs_lead_status, lifecyclestage).
   */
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
        Array<{ value: string; timestamp: string; sourceType?: string; sourceId?: string }>
      >;
    }>;
    errors?: any[];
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

  /**
   * Batch read deals with property history (max 50 per call for history reads)
   * Returns current properties plus timestamped history for specified properties.
   * Used for tracking property changes (e.g., dealstage, amount, closedate).
   */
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
        Array<{ value: string; timestamp: string; sourceType?: string; sourceId?: string }>
      >;
    }>;
    errors?: any[];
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

  /**
   * Batch get deal-contact associations using v4 API
   * Returns associations for multiple deals at once
   */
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
    return normalizeHubSpotResultsEnvelope(payload);
  }

  /**
   * Batch get associations for engagements to contacts using v4 API
   * Used to find which contacts an engagement is associated with
   */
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
    return normalizeHubSpotResultsEnvelope(payload);
  }

  /**
   * Batch get associations for engagements to deals using v4 API
   * Used to find which deals an engagement is associated with
   */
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
    return normalizeHubSpotResultsEnvelope(payload);
  }

  /**
   * Get associations with pagination support for high-volume records
   * Used to fetch engagements linked to contacts/deals (and reverse)
   */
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

  /**
   * Batch read engagements by type and IDs (max 100 per call)
   */
  async batchReadEngagements(
    engagementType: 'emails' | 'calls' | 'meetings' | 'notes' | 'tasks' | 'communications',
    ids: string[],
    properties: string[]
  ): Promise<{ results: any[]; errors?: any[] }> {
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

  /**
   * Search engagements with pagination
   * Used as fallback if association-based fetching is needed
   */
  async searchEngagements(
    objectType: 'emails' | 'calls' | 'meetings' | 'notes' | 'tasks' | 'communications',
    filters: any[],
    properties: string[],
    limit: number = 100,
    after?: string
  ): Promise<{
    results: any[];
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
}
