import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { createServiceRoleClientMock, refreshHubSpotTokenSafeMock } = vi.hoisted(() => ({
  createServiceRoleClientMock: vi.fn(),
  refreshHubSpotTokenSafeMock: vi.fn(),
}));

vi.mock('../../../supabase/client.js', () => ({
  createServiceRoleClient: createServiceRoleClientMock,
}));

vi.mock('../../../hubspot/token-refresh.js', () => ({
  refreshHubSpotTokenSafe: refreshHubSpotTokenSafeMock,
  getValidAccessToken: vi.fn(),
}));

import { HubSpotProvider } from './index.js';
import { HubSpotRateLimitError } from '../../../hubspot/errors.js';

describe('HubSpotProvider rate limit and retry handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('throws HubSpotRateLimitError on direct 429 response after exhausting retries', async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response('rate limited', {
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'retry-after': '5' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new HubSpotProvider('ws-1', 'access-token');

    const pending = provider.fetchPipelines().catch((err) => err);

    // Advance through retry delays (maxRetries=2, so 2 retry waits)
    await vi.advanceTimersByTimeAsync(5000); // retry 1
    await vi.advanceTimersByTimeAsync(5000); // retry 2

    const error = await pending;
    expect(error).toBeInstanceOf(HubSpotRateLimitError);
    expect(error.retryAfterSeconds).toBe(5);
    expect(error.statusCode).toBe(429);
    // 1 initial + 2 retries = 3 total calls
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('falls back to default retry-after when 429 header is invalid', async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response('rate limited', {
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'retry-after': 'not-a-number' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new HubSpotProvider('ws-1', 'access-token');

    const pending = provider.fetchPipelines().catch((err) => err);

    // Default retry-after is 10s; advance through retries
    await vi.advanceTimersByTimeAsync(10000); // retry 1
    await vi.advanceTimersByTimeAsync(10000); // retry 2

    const error = await pending;
    expect(error).toBeInstanceOf(HubSpotRateLimitError);
    expect(error.retryAfterSeconds).toBe(10);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws HubSpotRateLimitError when retry request after 401 returns 429', async () => {
    vi.useFakeTimers();

    // First call: 401 → triggers token refresh → second call: 429 (persistent)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('unauthorized', {
          status: 401,
          statusText: 'Unauthorized',
        })
      )
      .mockResolvedValue(
        new Response('rate limited', {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'retry-after': '7' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    // Mock the imported refreshHubSpotTokenSafe function (called directly in 401 path)
    refreshHubSpotTokenSafeMock.mockResolvedValue({
      access_token: 'refreshed-token',
      refresh_token: 'refresh-1',
      expires_at: new Date().toISOString(),
    });

    const provider = new HubSpotProvider('ws-1', 'stale-token');

    const pending = provider.fetchPipelines().catch((err) => err);

    // Advance through retry delays for the 429 retries
    await vi.advanceTimersByTimeAsync(7000); // retry 1
    await vi.advanceTimersByTimeAsync(7000); // retry 2

    const error = await pending;
    expect(error).toBeInstanceOf(HubSpotRateLimitError);
    expect(error.retryAfterSeconds).toBe(7);
    // 1 (401) + 1 (429 initial after refresh) + 2 (429 retries) = 4
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(refreshHubSpotTokenSafeMock).toHaveBeenCalledTimes(1);
  });

  it('recovers from 429 on retry when rate limit clears', async () => {
    vi.useFakeTimers();

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('rate limited', {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'retry-after': '3' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ results: [] }), {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new HubSpotProvider('ws-1', 'access-token');
    const pending = provider.fetchPipelines();
    await vi.advanceTimersByTimeAsync(3000);

    await expect(pending).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries transient 5xx errors with backoff and succeeds', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('service unavailable', {
          status: 503,
          statusText: 'Service Unavailable',
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ results: [] }), {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new HubSpotProvider('ws-1', 'access-token');
    const pending = provider.fetchPipelines();
    await vi.advanceTimersByTimeAsync(1000);

    await expect(pending).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-transient 4xx errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('bad request', {
        status: 400,
        statusText: 'Bad Request',
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new HubSpotProvider('ws-1', 'access-token');
    const error = await provider.fetchPipelines().catch((err) => err);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('400');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
