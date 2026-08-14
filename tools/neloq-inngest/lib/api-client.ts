import { buildAuthHeader } from './auth.js';
import type { Config } from './config.js';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

type ApiResponse<T> = {
  ok: boolean;
  status: number;
  data: T;
};

/**
 * Thin wrapper around Inngest's REST API.
 *
 * Handles:
 * - Bearer token auth (raw signing key)
 * - JSON request/response
 * - Environment header for branch envs
 */
export class InngestApiClient {
  private authHeader: string;
  private apiUrl: string;
  private eventUrl: string;
  private eventKey: string | undefined;
  private env: string | undefined;

  constructor(config: Config) {
    this.authHeader = buildAuthHeader(config.signingKey);
    this.apiUrl = config.apiUrl;
    this.eventUrl = config.eventUrl;
    this.eventKey = config.eventKey;
    this.env = config.env;
  }

  // ─── Core HTTP ───────────────────────────────────────────────────────

  async request<T = unknown>(
    method: HttpMethod,
    path: string,
    body?: unknown
  ): Promise<ApiResponse<T>> {
    const url = `${this.apiUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: this.authHeader,
      'Content-Type': 'application/json',
    };

    if (this.env) {
      headers['X-Inngest-Env'] = this.env;
    }

    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });

    const data = (await res.json().catch(() => ({}))) as T;

    return { ok: res.ok, status: res.status, data };
  }

  // ─── Events ──────────────────────────────────────────────────────────

  /**
   * Send one or more events to Inngest.
   * Uses the Event API endpoint: POST https://inn.gs/e/:eventKey
   */
  async sendEvent(
    name: string,
    data: Record<string, unknown>
  ): Promise<ApiResponse<{ ids: string[]; status: number }>> {
    if (!this.eventKey) {
      throw new Error('INNGEST_EVENT_KEY is required to send events. Set it in your environment.');
    }

    const url = `${this.eventUrl}/e/${this.eventKey}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (this.env) {
      headers['X-Inngest-Env'] = this.env;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name, data }),
    });

    const responseData = (await res.json().catch(() => ({
      ids: [],
      status: res.status,
    }))) as { ids: string[]; status: number };

    return { ok: res.ok, status: res.status, data: responseData };
  }

  // ─── Event Runs ──────────────────────────────────────────────────────

  /**
   * List function runs triggered by a specific event.
   * GET /v1/events/:eventId/runs
   */
  async getEventRuns(eventId: string): Promise<ApiResponse<{ data: RunInfo[] }>> {
    return this.request('GET', `/v1/events/${eventId}/runs`);
  }

  /**
   * Get a single event by ID.
   * GET /v1/events/:eventId
   */
  async getEvent(eventId: string): Promise<ApiResponse<unknown>> {
    return this.request('GET', `/v1/events/${eventId}`);
  }

  /**
   * List recent events.
   * GET /v1/events?limit=N
   *
   * Note: This endpoint is undocumented but functional.
   * Returns both user-triggered and internal events (inngest/*).
   */
  async listEvents(limit = 25): Promise<ApiResponse<{ data: EventInfo[] }>> {
    return this.request('GET', `/v1/events?limit=${limit}`);
  }

  /**
   * Get a single run by ID.
   * GET /v1/runs/:runId
   *
   * Note: Returns run metadata (status, timestamps, event_id) but NOT the
   * output/error field. For output, use getEventRuns() with the event_id.
   */
  async getRun(runId: string): Promise<ApiResponse<{ data: RunInfo }>> {
    return this.request('GET', `/v1/runs/${runId}`);
  }

  /**
   * List recent function.finished events (internal Inngest events).
   * These are emitted when any function completes — success or failure.
   *
   * Each contains:
   * - data._inngest.status: "Completed" | "Failed"
   * - data.function_id: the function slug
   * - data.result: function output (error message on failure)
   * - data.run_id: the run ID
   *
   * This is the ONLY way to list failed runs via the REST API without
   * knowing the specific event ID that triggered them.
   *
   * Limitation: only returns events from the recent buffer (~1 hour).
   */
  async listFunctionFinishedEvents(
    limit = 50
  ): Promise<ApiResponse<{ data: FunctionFinishedEvent[] }>> {
    return this.request('GET', `/v1/events?name=inngest/function.finished&limit=${limit}`);
  }

  // ─── Cancellations ───────────────────────────────────────────────────

  /**
   * Bulk cancel function runs.
   * POST /v1/cancellations
   */
  async bulkCancel(params: {
    app_id: string;
    function_id: string;
    started_after: string;
    started_before: string;
    if?: string;
  }): Promise<ApiResponse<CancellationResult>> {
    return this.request('POST', '/v1/cancellations', params);
  }
}

// ─── Response Types ──────────────────────────────────────────────────────

export type RunStatus = 'Running' | 'Completed' | 'Failed' | 'Cancelled';

export type RunInfo = {
  run_id: string;
  run_started_at: string;
  function_id: string;
  function_version: number;
  environment_id: string;
  event_id: string;
  status: RunStatus;
  ended_at: string | null;
  output: unknown;
};

export type CancellationResult = {
  id: string;
  environment_id: string;
  function_id: string;
  started_after: string;
  started_before: string;
  if?: string;
};

export type EventInfo = {
  id: string;
  name: string;
  ts: number;
  event_size: number;
  received_at: string;
  source?: string;
  internal_id?: string;
};

/**
 * Shape of an `inngest/function.finished` event.
 * Emitted by Inngest whenever any function run completes (success or failure).
 */
export type FunctionFinishedEvent = {
  internal_id: string;
  id: string;
  name: 'inngest/function.finished';
  received_at: string;
  ts: number;
  data: {
    _inngest: { status: 'Completed' | 'Failed' };
    function_id: string;
    run_id: string;
    result: Record<string, unknown> | null;
    event: {
      name: string;
      data: Record<string, unknown>;
      ts: number;
    };
    events?: Array<{ name: string; data: Record<string, unknown> }>;
  };
};
