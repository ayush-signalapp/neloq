/**
 * Tests for src/lib/api.ts — the centralized API client
 *
 * Covers:
 * 1. parseApiResponse — error extraction from different response shapes
 * 2. fetchWithAuth — auth header injection + Sentry breadcrumbs
 * 3. apiPublicPost — no-auth POST requests
 * 4. apiPostWithToken — explicit bearer token POST
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';

// =============================================================================
// Mocks
// =============================================================================

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
    },
  },
}));

vi.mock('@/lib/sentry', () => ({
  Sentry: {
    addBreadcrumb: vi.fn(),
  },
}));

import { supabase } from '@/integrations/supabase/client';
import { Sentry } from '@/lib/sentry';
import {
  fetchWithAuth,
  apiGet,
  apiPost,
  apiPublicPost,
  apiPostWithToken,
  apiDelete,
  apiPut,
} from './api';

// =============================================================================
// Test setup
// =============================================================================

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// Helper to create a mock Response
function mockResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
    headers: new Headers(),
  } as unknown as Response;
}

beforeEach(() => {
  vi.clearAllMocks();
});

// =============================================================================
// fetchWithAuth
// =============================================================================

describe('fetchWithAuth', () => {
  it('throws when no session exists', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    } as any);

    await expect(fetchWithAuth('/api/test')).rejects.toThrow('Not authenticated');
  });

  it('adds Authorization header from session', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: {
        session: { access_token: 'my-token' },
      },
      error: null,
    } as any);
    mockFetch.mockResolvedValue(mockResponse({ ok: true }));

    await fetchWithAuth('/api/test');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, options] = mockFetch.mock.calls[0];
    const headers = new Headers(options.headers);
    expect(headers.get('Authorization')).toBe('Bearer my-token');
  });

  it('sets Content-Type for requests with body', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: {
        session: { access_token: 'my-token' },
      },
      error: null,
    } as any);
    mockFetch.mockResolvedValue(mockResponse({ ok: true }));

    await fetchWithAuth('/api/test', {
      method: 'POST',
      body: JSON.stringify({ foo: 'bar' }),
    });

    const [, options] = mockFetch.mock.calls[0];
    const headers = new Headers(options.headers);
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('does not override existing Content-Type', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: {
        session: { access_token: 'my-token' },
      },
      error: null,
    } as any);
    mockFetch.mockResolvedValue(mockResponse({ ok: true }));

    await fetchWithAuth('/api/test', {
      method: 'POST',
      body: 'raw',
      headers: { 'Content-Type': 'text/plain' },
    });

    const [, options] = mockFetch.mock.calls[0];
    const headers = new Headers(options.headers);
    expect(headers.get('Content-Type')).toBe('text/plain');
  });

  it('adds Sentry breadcrumb', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: {
        session: { access_token: 'my-token' },
      },
      error: null,
    } as any);
    mockFetch.mockResolvedValue(mockResponse({ ok: true }));

    await fetchWithAuth('/api/test', { method: 'POST' });

    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'api',
      message: 'POST /api/test',
      level: 'info',
    });
  });

  it('includes credentials in fetch call', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: {
        session: { access_token: 'my-token' },
      },
      error: null,
    } as any);
    mockFetch.mockResolvedValue(mockResponse({ ok: true }));

    await fetchWithAuth('/api/test');

    const [, options] = mockFetch.mock.calls[0];
    expect(options.credentials).toBe('include');
  });
});

// =============================================================================
// apiGet / apiPost / apiPut / apiDelete — response parsing
// =============================================================================

describe('API response parsing', () => {
  beforeEach(() => {
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: {
        session: { access_token: 'token' },
      },
      error: null,
    } as any);
  });

  it('apiGet returns parsed JSON on success', async () => {
    mockFetch.mockResolvedValue(mockResponse({ data: 'hello' }));
    const result = await apiGet<{ data: string }>('/api/test');
    expect(result.data).toBe('hello');
  });

  it('apiPost sends body as JSON', async () => {
    mockFetch.mockResolvedValue(mockResponse({ success: true }));
    await apiPost('/api/test', { key: 'value' });

    const [, options] = mockFetch.mock.calls[0];
    expect(options.method).toBe('POST');
    expect(JSON.parse(options.body)).toEqual({ key: 'value' });
  });

  it('apiPut sends body as JSON with PUT method', async () => {
    mockFetch.mockResolvedValue(mockResponse({ updated: true }));
    await apiPut('/api/test', { key: 'value' });

    const [, options] = mockFetch.mock.calls[0];
    expect(options.method).toBe('PUT');
  });

  it('apiDelete uses DELETE method', async () => {
    mockFetch.mockResolvedValue(mockResponse({ deleted: true }));
    await apiDelete('/api/test');

    const [, options] = mockFetch.mock.calls[0];
    expect(options.method).toBe('DELETE');
  });

  it('throws with error field from 4xx response', async () => {
    mockFetch.mockResolvedValue(mockResponse({ error: 'Not found' }, 404));
    await expect(apiGet('/api/test')).rejects.toThrow('Not found');
  });

  it('throws with message field from 5xx response', async () => {
    mockFetch.mockResolvedValue(mockResponse({ message: 'Server crash' }, 500));
    await expect(apiGet('/api/test')).rejects.toThrow('Server crash');
  });

  it('falls back to status-based message when no error/message field', async () => {
    mockFetch.mockResolvedValue(mockResponse(null, 403));
    await expect(apiGet('/api/test')).rejects.toThrow('Request failed with status 403');
  });

  it('prefers error field over message field', async () => {
    mockFetch.mockResolvedValue(
      mockResponse({ error: 'Specific error', message: 'Generic message' }, 400)
    );
    await expect(apiGet('/api/test')).rejects.toThrow('Specific error');
  });
});

// =============================================================================
// apiPublicPost
// =============================================================================

describe('apiPublicPost', () => {
  it('sends POST without Authorization header', async () => {
    mockFetch.mockResolvedValue(mockResponse({ success: true }));

    await apiPublicPost('/api/auth/validate-invite', { email: 'test@test.com' });

    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toContain('/api/auth/validate-invite');
    expect(options.method).toBe('POST');
    const headers = new Headers(options.headers);
    expect(headers.get('Authorization')).toBeNull();
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('includes credentials', async () => {
    mockFetch.mockResolvedValue(mockResponse({ success: true }));

    await apiPublicPost('/api/auth/validate-invite', { email: 'test@test.com' });

    const [, options] = mockFetch.mock.calls[0];
    expect(options.credentials).toBe('include');
  });

  it('does not set Content-Type when no body', async () => {
    mockFetch.mockResolvedValue(mockResponse({ success: true }));

    await apiPublicPost('/api/test');

    const [, options] = mockFetch.mock.calls[0];
    const headers = new Headers(options.headers);
    expect(headers.get('Content-Type')).toBeNull();
  });

  it('does not call supabase.auth.getSession', async () => {
    mockFetch.mockResolvedValue(mockResponse({ success: true }));
    await apiPublicPost('/api/test', {});
    expect(supabase.auth.getSession).not.toHaveBeenCalled();
  });
});

// =============================================================================
// apiPostWithToken
// =============================================================================

describe('apiPostWithToken', () => {
  it('sends explicit bearer token', async () => {
    mockFetch.mockResolvedValue(mockResponse({ workspace_id: 'ws-1' }));

    await apiPostWithToken('/api/auth/complete-signup', 'explicit-token', { foo: 'bar' });

    const [, options] = mockFetch.mock.calls[0];
    const headers = new Headers(options.headers);
    expect(headers.get('Authorization')).toBe('Bearer explicit-token');
  });

  it('does not call supabase.auth.getSession', async () => {
    mockFetch.mockResolvedValue(mockResponse({ success: true }));
    await apiPostWithToken('/api/auth/complete-signup', 'token');
    expect(supabase.auth.getSession).not.toHaveBeenCalled();
  });

  it('sets Content-Type for body', async () => {
    mockFetch.mockResolvedValue(mockResponse({ success: true }));
    await apiPostWithToken('/api/test', 'token', { data: true });

    const [, options] = mockFetch.mock.calls[0];
    const headers = new Headers(options.headers);
    expect(headers.get('Content-Type')).toBe('application/json');
  });
});
