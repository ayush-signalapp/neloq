/**
 * Cohort Snapshot - Rate Limiter
 *
 * Handles rate limiting for HubSpot API calls and database operations
 * during snapshot generation. Uses exponential backoff with jitter.
 */

// =============================================================================
// RATE LIMIT ERROR
// =============================================================================

/**
 * Custom error for rate limiting scenarios
 */
export class RateLimitError extends Error {
  retryAfter: number;

  constructor(retryAfter: number = 60) {
    super(`Rate limited. Retry after ${retryAfter}s`);
    this.name = 'RateLimitError';
    this.retryAfter = retryAfter;
  }
}

// =============================================================================
// RETRY LOGIC
// =============================================================================

interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  shouldRetry?: (error: unknown) => boolean;
}

const DEFAULT_OPTIONS: Required<RetryOptions> = {
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 30000,
  shouldRetry: isRetryableError,
};

/**
 * Wrap a function with retry logic and rate limit handling
 * Uses exponential backoff with jitter
 */
export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error: unknown) {
      lastError = error instanceof Error ? error : new Error(String(error));

      // Check if we should retry
      if (!opts.shouldRetry(error) || attempt === opts.maxRetries) {
        throw error;
      }

      // Calculate delay with exponential backoff + jitter
      const baseDelay = opts.baseDelayMs * Math.pow(2, attempt);
      const jitter = Math.random() * opts.baseDelayMs;
      const delay = Math.min(baseDelay + jitter, opts.maxDelayMs);

      console.log(
        `[RateLimiter] Attempt ${attempt + 1} failed: ${lastError.message}. Retrying in ${Math.round(delay)}ms...`
      );

      await sleep(delay);
    }
  }

  throw lastError || new Error('Retry failed with unknown error');
}

/**
 * Wrap a function with rate limit-specific retry logic
 * Throws RateLimitError if max retries exceeded
 */
export async function withRateLimitRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  baseDelayMs: number = 1000
): Promise<T> {
  return withRetry(fn, {
    maxRetries,
    baseDelayMs,
    shouldRetry: isRateLimitError,
  });
}

// =============================================================================
// ERROR DETECTION
// =============================================================================

/**
 * Check if an error is a rate limit error (HTTP 429)
 */
export function isRateLimitError(error: unknown): boolean {
  if (error instanceof RateLimitError) return true;

  // Check for HTTP 429 status
  if (typeof error === 'object' && error !== null) {
    const err = error as Record<string, unknown>;

    // Axios-style response
    if (err.response && typeof err.response === 'object') {
      const response = err.response as Record<string, unknown>;
      if (response.status === 429) return true;
    }

    // Direct status
    if (err.status === 429) return true;

    // HubSpot API error
    if (err.statusCode === 429) return true;

    // Error message check
    if (err.message && typeof err.message === 'string') {
      const msg = err.message.toLowerCase();
      if (msg.includes('rate limit') || msg.includes('too many requests')) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Check if an error is retryable (includes rate limits and transient errors)
 */
export function isRetryableError(error: unknown): boolean {
  // Rate limit errors are always retryable
  if (isRateLimitError(error)) return true;

  if (typeof error === 'object' && error !== null) {
    const err = error as Record<string, unknown>;

    // Check status codes for transient errors
    const status =
      err.status || err.statusCode || (err.response as Record<string, unknown> | undefined)?.status;

    if (typeof status === 'number') {
      // 5xx server errors are retryable
      if (status >= 500 && status < 600) return true;
      // 408 Request Timeout
      if (status === 408) return true;
    }

    // Network errors
    if (err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT' || err.code === 'ENOTFOUND') {
      return true;
    }

    // Error message patterns
    if (err.message && typeof err.message === 'string') {
      const msg = err.message.toLowerCase();
      if (
        msg.includes('timeout') ||
        msg.includes('network') ||
        msg.includes('connection') ||
        msg.includes('socket hang up')
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Extract retry-after value from error (in seconds)
 */
export function getRetryAfter(error: unknown): number {
  const DEFAULT_RETRY_AFTER = 60;

  if (error instanceof RateLimitError) {
    return error.retryAfter;
  }

  if (typeof error === 'object' && error !== null) {
    const err = error as Record<string, unknown>;

    // Check response headers
    if (err.response && typeof err.response === 'object') {
      const response = err.response as Record<string, unknown>;
      const headers = response.headers as Record<string, string> | undefined;

      if (headers?.['retry-after']) {
        const value = parseInt(headers['retry-after'], 10);
        if (!isNaN(value)) return value;
      }
    }

    // HubSpot-specific retry after
    if (typeof err.retryAfter === 'number') {
      return err.retryAfter;
    }
  }

  return DEFAULT_RETRY_AFTER;
}

// =============================================================================
// BATCH PROCESSING
// =============================================================================

interface BatchOptions {
  batchSize?: number;
  delayBetweenBatches?: number;
  maxConcurrent?: number;
}

/**
 * Process items in batches with rate limiting
 */
export async function processBatched<T, R>(
  items: T[],
  processor: (item: T) => Promise<R>,
  options: BatchOptions = {}
): Promise<R[]> {
  const { batchSize = 10, delayBetweenBatches = 100, maxConcurrent = 5 } = options;

  const results: R[] = [];

  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);

    // Process batch with limited concurrency
    const batchResults = await processWithConcurrency(batch, processor, maxConcurrent);

    results.push(...batchResults);

    // Delay between batches (except for last batch)
    if (i + batchSize < items.length && delayBetweenBatches > 0) {
      await sleep(delayBetweenBatches);
    }
  }

  return results;
}

/**
 * Process items with limited concurrency
 */
async function processWithConcurrency<T, R>(
  items: T[],
  processor: (item: T) => Promise<R>,
  maxConcurrent: number
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let currentIndex = 0;

  const workers = Array.from({ length: Math.min(maxConcurrent, items.length) }, async () => {
    while (currentIndex < items.length) {
      const index = currentIndex++;
      try {
        results[index] = await processor(items[index]);
      } catch (error) {
        // Re-throw to fail the entire batch
        throw error;
      }
    }
  });

  await Promise.all(workers);
  return results;
}

// =============================================================================
// THROTTLING
// =============================================================================

/**
 * Create a throttled version of a function
 * Ensures minimum delay between invocations
 */
export function createThrottled<T extends (...args: unknown[]) => Promise<unknown>>(
  fn: T,
  minDelayMs: number
): T {
  let lastCall = 0;

  return (async (...args: Parameters<T>): Promise<ReturnType<T>> => {
    const now = Date.now();
    const timeSinceLastCall = now - lastCall;

    if (timeSinceLastCall < minDelayMs) {
      await sleep(minDelayMs - timeSinceLastCall);
    }

    lastCall = Date.now();
    return fn(...args) as ReturnType<T>;
  }) as T;
}

// =============================================================================
// UTILITIES
// =============================================================================

/**
 * Sleep for a specified duration
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Create a timeout promise that rejects after specified duration
 */
export function timeout<T>(promise: Promise<T>, ms: number, message?: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(message || `Timeout after ${ms}ms`)), ms)
    ),
  ]);
}
