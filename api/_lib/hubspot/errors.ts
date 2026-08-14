/**
 * Structured error for HubSpot rate limiting (429).
 * Carries the Retry-After delay so callers can back off appropriately.
 */
export class HubSpotRateLimitError extends Error {
  readonly retryAfterSeconds: number;
  readonly statusCode = 429;
  readonly retryable = true;

  constructor(retryAfterSeconds: number = 10) {
    super(`HubSpot rate limited (429). Retry after ${retryAfterSeconds}s`);
    this.name = 'HubSpotRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
