import { supabase } from '@/integrations/supabase/client';
import { Sentry } from '@/lib/sentry';

function getApiBase(): string {
  // Check for explicit env var first
  if (import.meta.env.VITE_API_BASE_URL) {
    return import.meta.env.VITE_API_BASE_URL;
  }

  // Default: same-origin (production)
  return '';
}

export const API_BASE = getApiBase();

async function parseApiResponse<T>(response: Response): Promise<T> {
  let payload: unknown = null;

  if (response.status !== 204) {
    payload = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const errorPayload =
      payload && typeof payload === 'object'
        ? (payload as { error?: string; message?: string })
        : null;
    const errorMessage =
      errorPayload?.error ||
      errorPayload?.message ||
      `Request failed with status ${response.status}`;
    throw new Error(errorMessage);
  }

  return payload as T;
}

/**
 * Fetch with authentication
 * Automatically adds the current session's Bearer token to requests
 */
export async function fetchWithAuth(url: string, options: RequestInit = {}): Promise<Response> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) {
    throw new Error('Not authenticated');
  }

  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${session.access_token}`);

  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  Sentry.addBreadcrumb({
    category: 'api',
    message: `${options.method || 'GET'} ${url}`,
    level: 'info',
  });

  return fetch(`${API_BASE}${url}`, {
    ...options,
    headers,
    credentials: 'include',
  });
}

/**
 * Authenticated GET request
 */
export async function apiGet<T>(url: string): Promise<T> {
  const response = await fetchWithAuth(url);
  return parseApiResponse<T>(response);
}

/**
 * Authenticated POST request
 */
export async function apiPost<T>(url: string, data?: unknown): Promise<T> {
  const response = await fetchWithAuth(url, {
    method: 'POST',
    body: data ? JSON.stringify(data) : undefined,
  });
  return parseApiResponse<T>(response);
}

/**
 * Authenticated PUT request
 */
export async function apiPut<T>(url: string, data?: unknown): Promise<T> {
  const response = await fetchWithAuth(url, {
    method: 'PUT',
    body: data ? JSON.stringify(data) : undefined,
  });
  return parseApiResponse<T>(response);
}

/**
 * Authenticated DELETE request
 */
export async function apiDelete<T>(url: string): Promise<T> {
  const response = await fetchWithAuth(url, {
    method: 'DELETE',
  });
  return parseApiResponse<T>(response);
}

/**
 * Public POST request (no session auth header).
 */
export async function apiPublicPost<T>(url: string, data?: unknown): Promise<T> {
  const headers = new Headers();
  if (data !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_BASE}${url}`, {
    method: 'POST',
    headers,
    body: data !== undefined ? JSON.stringify(data) : undefined,
    credentials: 'include',
  });

  return parseApiResponse<T>(response);
}

/**
 * POST request with explicit bearer token.
 */
export async function apiPostWithToken<T>(url: string, token: string, data?: unknown): Promise<T> {
  const headers = new Headers();
  headers.set('Authorization', `Bearer ${token}`);
  if (data !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_BASE}${url}`, {
    method: 'POST',
    headers,
    body: data !== undefined ? JSON.stringify(data) : undefined,
    credentials: 'include',
  });

  return parseApiResponse<T>(response);
}
