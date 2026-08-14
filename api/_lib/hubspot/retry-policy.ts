import { getTimeoutMs } from '../utils/timeout.js';
import { exponentialBackoffDelayMs, retryWithBackoff } from '../utils/retry.js';
import { HubSpotRateLimitError } from './errors.js';

const RETRYABLE_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
]);

export const HUBSPOT_REQUEST_MAX_RETRIES = getTimeoutMs(process.env.HUBSPOT_REQUEST_MAX_RETRIES, 2);
export const HUBSPOT_RETRY_BASE_DELAY_MS = getTimeoutMs(
  process.env.HUBSPOT_RETRY_BASE_DELAY_MS,
  1000
);
export const HUBSPOT_RETRY_MAX_DELAY_MS = getTimeoutMs(
  process.env.HUBSPOT_RETRY_MAX_DELAY_MS,
  30000
);

export type RetryableHubSpotError = Error & {
  retryable: true;
  statusCode?: number;
};

export function isTransientStatusCode(statusCode: number): boolean {
  return statusCode === 408 || (statusCode >= 500 && statusCode < 600);
}

export function createRetryableHubSpotError(
  message: string,
  statusCode?: number
): RetryableHubSpotError {
  const error = new Error(message) as RetryableHubSpotError;
  error.name = 'HubSpotRetryableError';
  error.retryable = true;
  if (typeof statusCode === 'number') {
    error.statusCode = statusCode;
  }
  return error;
}

export function isHubSpotRetryableError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;

  // 429 rate limit errors are retryable with server-specified delay
  if (error instanceof HubSpotRateLimitError) return true;

  const err = error as Record<string, unknown>;
  if (err.retryable === true) return true;

  const statusCode =
    typeof err.statusCode === 'number'
      ? err.statusCode
      : typeof err.status === 'number'
        ? err.status
        : undefined;
  if (typeof statusCode === 'number' && isTransientStatusCode(statusCode)) {
    return true;
  }

  const code = typeof err.code === 'string' ? err.code : '';
  if (RETRYABLE_NETWORK_CODES.has(code)) {
    return true;
  }

  // Node.js native fetch (undici) wraps network errors as TypeError: fetch failed
  // with the real error (e.g. ECONNRESET) nested in .cause — unwrap it.
  if (typeof err.cause === 'object' && err.cause !== null) {
    const cause = err.cause as Record<string, unknown>;
    const causeCode = typeof cause.code === 'string' ? cause.code : '';
    if (RETRYABLE_NETWORK_CODES.has(causeCode)) return true;
  }

  const message = typeof err.message === 'string' ? err.message.toLowerCase() : '';
  return (
    message.includes('timed out') ||
    message.includes('network') ||
    message.includes('socket hang up') ||
    message.includes('connection reset')
  );
}

export async function withHubSpotRetry<T>(
  operation: () => Promise<T>,
  label: string,
  options: {
    maxRetries?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
  } = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? HUBSPOT_REQUEST_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? HUBSPOT_RETRY_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? HUBSPOT_RETRY_MAX_DELAY_MS;

  return await retryWithBackoff(operation, {
    maxRetries,
    baseDelayMs,
    maxDelayMs,
    shouldRetry: (error) => isHubSpotRetryableError(error),
    getDelayMs: (error, context) => {
      if (error instanceof HubSpotRateLimitError) {
        return Math.min(error.retryAfterSeconds * 1000, maxDelayMs);
      }
      return exponentialBackoffDelayMs(context.attempt, baseDelayMs, maxDelayMs);
    },
    onRetry: (error, context) => {
      const message = error instanceof Error ? error.message : String(error);
      const isRateLimit = error instanceof HubSpotRateLimitError;
      console.warn(
        `[HubSpotRetry] ${label} failed (attempt ${context.attempt + 1}/${context.maxRetries + 1}). ` +
          `Retrying in ${context.delayMs}ms${isRateLimit ? ' (rate-limit delay)' : ''}. Error: ${message}`
      );
    },
  });
}
