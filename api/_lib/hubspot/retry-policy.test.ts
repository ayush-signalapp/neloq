import { describe, expect, it } from 'vitest';
import { HubSpotRateLimitError } from './errors.js';
import {
  isHubSpotRetryableError,
  isTransientStatusCode,
  createRetryableHubSpotError,
} from './retry-policy.js';

describe('isTransientStatusCode', () => {
  it('returns true for 408 (Request Timeout)', () => {
    expect(isTransientStatusCode(408)).toBe(true);
  });

  it('returns true for 5xx status codes', () => {
    expect(isTransientStatusCode(500)).toBe(true);
    expect(isTransientStatusCode(502)).toBe(true);
    expect(isTransientStatusCode(503)).toBe(true);
    expect(isTransientStatusCode(599)).toBe(true);
  });

  it('returns false for 4xx (non-408) status codes', () => {
    expect(isTransientStatusCode(400)).toBe(false);
    expect(isTransientStatusCode(401)).toBe(false);
    expect(isTransientStatusCode(403)).toBe(false);
    expect(isTransientStatusCode(404)).toBe(false);
    expect(isTransientStatusCode(429)).toBe(false); // 429 handled via HubSpotRateLimitError
  });

  it('returns false for 2xx/3xx status codes', () => {
    expect(isTransientStatusCode(200)).toBe(false);
    expect(isTransientStatusCode(301)).toBe(false);
  });
});

describe('isHubSpotRetryableError', () => {
  it('returns true for HubSpotRateLimitError (429)', () => {
    const error = new HubSpotRateLimitError(10);
    expect(isHubSpotRetryableError(error)).toBe(true);
  });

  it('returns true for HubSpotRateLimitError with custom retryAfter', () => {
    const error = new HubSpotRateLimitError(30);
    expect(isHubSpotRetryableError(error)).toBe(true);
    expect(error.retryAfterSeconds).toBe(30);
  });

  it('returns true for HubSpotRateLimitError with default retryAfter', () => {
    const error = new HubSpotRateLimitError();
    expect(isHubSpotRetryableError(error)).toBe(true);
    expect(error.retryAfterSeconds).toBe(10);
  });

  it('returns true for errors with retryable=true', () => {
    const error = createRetryableHubSpotError('test error', 500);
    expect(isHubSpotRetryableError(error)).toBe(true);
  });

  it('returns true for errors with transient statusCode', () => {
    const error = Object.assign(new Error('server error'), { statusCode: 502 });
    expect(isHubSpotRetryableError(error)).toBe(true);
  });

  it('returns true for errors with transient status (alternative field)', () => {
    const error = Object.assign(new Error('timeout'), { status: 408 });
    expect(isHubSpotRetryableError(error)).toBe(true);
  });

  it('returns true for retryable network error codes', () => {
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED']) {
      const error = Object.assign(new Error('network error'), { code });
      expect(isHubSpotRetryableError(error)).toBe(true);
    }
  });

  it('returns true for TypeError: fetch failed wrapping an ECONNRESET (undici/native fetch shape)', () => {
    // Node.js native fetch (undici) throws TypeError: fetch failed with the real
    // network error nested in .cause — this is the actual shape from production.
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED']) {
      const cause = Object.assign(new Error(`read ${code}`), { code });
      const error = Object.assign(new TypeError('fetch failed'), { cause });
      expect(isHubSpotRetryableError(error)).toBe(true);
    }
  });

  it('returns true for errors with retryable message patterns', () => {
    const patterns = ['timed out', 'network error', 'socket hang up', 'connection reset'];
    for (const msg of patterns) {
      expect(isHubSpotRetryableError(new Error(msg))).toBe(true);
    }
  });

  it('returns false for non-retryable errors', () => {
    expect(isHubSpotRetryableError(new Error('Not found'))).toBe(false);
    expect(isHubSpotRetryableError(new Error('Invalid request'))).toBe(false);
  });

  it('returns false for errors with non-transient status codes', () => {
    const error = Object.assign(new Error('bad request'), { statusCode: 400 });
    expect(isHubSpotRetryableError(error)).toBe(false);
  });

  it('returns false for null and non-objects', () => {
    expect(isHubSpotRetryableError(null)).toBe(false);
    expect(isHubSpotRetryableError(undefined)).toBe(false);
    expect(isHubSpotRetryableError('string')).toBe(false);
    expect(isHubSpotRetryableError(42)).toBe(false);
  });

  it('HubSpotRateLimitError carries correct properties', () => {
    const error = new HubSpotRateLimitError(15);
    expect(error.name).toBe('HubSpotRateLimitError');
    expect(error.statusCode).toBe(429);
    expect(error.retryable).toBe(true);
    expect(error.retryAfterSeconds).toBe(15);
    expect(error.message).toContain('429');
    expect(error.message).toContain('15s');
  });
});
