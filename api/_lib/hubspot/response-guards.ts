interface JsonObject {
  [key: string]: unknown;
}

export interface HubSpotPaging {
  next?: { after: string };
}

export interface HubSpotResultsEnvelope<T = unknown> {
  results: T[];
  paging?: HubSpotPaging;
}

export interface HubSpotSearchEnvelope<T = unknown> extends HubSpotResultsEnvelope<T> {
  total: number;
}

export interface HubSpotBatchEnvelope<T = unknown, E = unknown> extends HubSpotResultsEnvelope<T> {
  errors?: E[];
}

export interface HubSpotAssociationResult {
  from: { id: string };
  to: Array<{ toObjectId: string; associationTypes?: unknown[] }>;
}

export interface HubSpotAssociationEnvelope {
  results: HubSpotAssociationResult[];
}

export interface HubSpotTokenEnvelope {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function normalizePaging(value: unknown): HubSpotPaging | undefined {
  if (!isObject(value)) return undefined;
  const paging = isObject(value.paging) ? value.paging : null;
  if (!paging) return undefined;

  const next = isObject(paging.next) ? paging.next : null;
  const after = asString(next?.after);

  return after ? { next: { after } } : undefined;
}

export async function parseHubSpotJsonResponse(
  response: Response,
  context: string
): Promise<unknown> {
  if (response.status === 204) {
    return {};
  }

  const body = await response.text();
  if (!body || body.trim() === '') {
    return {};
  }

  try {
    return JSON.parse(body) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    throw new Error(`${context}: invalid JSON response (${message})`);
  }
}

export function normalizeHubSpotResultsEnvelope<T = unknown>(
  value: unknown
): HubSpotResultsEnvelope<T> {
  const payload = isObject(value) ? value : {};
  const results = Array.isArray(payload.results) ? (payload.results as T[]) : [];
  const paging = normalizePaging(payload);
  return paging ? { results, paging } : { results };
}

/**
 * Normalizes HubSpot v4 batch association responses.
 *
 * HubSpot's v4 association API returns `toObjectId` as a JSON number,
 * but the v3 batch read API returns `id` as a string. This mismatch
 * causes silent Map/Set lookup failures when association IDs are later
 * compared against batch read IDs. This normalizer coerces all IDs to
 * strings at the boundary so downstream code can safely use strict equality.
 */
export function normalizeAssociationEnvelope(value: unknown): HubSpotAssociationEnvelope {
  const payload = isObject(value) ? value : {};
  const rawResults = Array.isArray(payload.results) ? payload.results : [];

  const results: HubSpotAssociationResult[] = rawResults.map((r: unknown) => {
    const item = isObject(r) ? r : {};
    const from = isObject(item.from) ? item.from : {};
    const to = Array.isArray(item.to) ? item.to : [];

    return {
      from: { id: String(from.id ?? '') },
      to: to.map((t: unknown) => {
        const entry = isObject(t) ? t : {};
        return {
          toObjectId: String(entry.toObjectId ?? ''),
          ...(Array.isArray(entry.associationTypes)
            ? { associationTypes: entry.associationTypes }
            : {}),
        };
      }),
    };
  });

  return { results };
}

export function normalizeHubSpotSearchEnvelope<T = unknown>(
  value: unknown
): HubSpotSearchEnvelope<T> {
  const normalized = normalizeHubSpotResultsEnvelope<T>(value);
  const payload = isObject(value) ? value : {};
  const total = asNumber(payload.total) ?? normalized.results.length;

  return {
    ...normalized,
    total,
  };
}

export function normalizeHubSpotBatchEnvelope<T = unknown, E = unknown>(
  value: unknown
): HubSpotBatchEnvelope<T, E> {
  const normalized = normalizeHubSpotResultsEnvelope<T>(value);
  const payload = isObject(value) ? value : {};
  const errors = Array.isArray(payload.errors) ? (payload.errors as E[]) : undefined;

  return errors ? { ...normalized, errors } : normalized;
}

export function normalizeHubSpotTokenEnvelope(
  value: unknown,
  context: string
): HubSpotTokenEnvelope {
  if (!isObject(value)) {
    throw new Error(`${context}: token response is not an object`);
  }

  const accessToken = asString(value.access_token);
  const expiresIn = asNumber(value.expires_in);
  const refreshToken = asString(value.refresh_token);

  if (!accessToken) {
    throw new Error(`${context}: missing access_token in token response`);
  }

  if (expiresIn === undefined || expiresIn <= 0) {
    throw new Error(`${context}: missing or invalid expires_in in token response`);
  }

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn,
  };
}

export function toHubSpotProperties(value: unknown): Record<string, string | undefined> {
  if (!isObject(value)) {
    return {};
  }

  const output: Record<string, string | undefined> = {};

  for (const [key, raw] of Object.entries(value)) {
    if (raw === null || raw === undefined) continue;

    if (typeof raw === 'string') {
      output[key] = raw;
      continue;
    }

    if (typeof raw === 'number' || typeof raw === 'boolean') {
      output[key] = String(raw);
    }
  }

  return output;
}

export function toHubSpotOptions(value: unknown): Array<{ label: string; value: string }> {
  if (!Array.isArray(value)) {
    return [];
  }

  const options: Array<{ label: string; value: string }> = [];

  for (const entry of value) {
    if (!isObject(entry)) continue;
    const label = asString(entry.label);
    const optionValue = asString(entry.value);
    if (!label || !optionValue) continue;
    options.push({ label, value: optionValue });
  }

  return options;
}
