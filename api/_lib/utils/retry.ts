export interface RetryContext {
  attempt: number;
  maxRetries: number;
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterFactor?: number;
  shouldRetry?: (error: unknown, context: RetryContext) => boolean;
  getDelayMs?: (error: unknown, context: RetryContext) => number;
  onRetry?: (error: unknown, context: RetryContext & { delayMs: number }) => void;
}

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 1000;
const DEFAULT_MAX_DELAY_MS = 30000;
const DEFAULT_JITTER_FACTOR = 0.2;

export function exponentialBackoffDelayMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  jitterFactor: number = DEFAULT_JITTER_FACTOR
): number {
  const boundedAttempt = Math.max(0, attempt);
  const exponentialDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** boundedAttempt);
  if (jitterFactor <= 0) return Math.round(exponentialDelay);

  const jitter = exponentialDelay * jitterFactor * Math.random();
  return Math.round(Math.min(maxDelayMs, exponentialDelay + jitter));
}

export async function retryWithBackoff<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const jitterFactor = options.jitterFactor ?? DEFAULT_JITTER_FACTOR;
  const shouldRetry = options.shouldRetry ?? (() => true);
  const getDelayMs =
    options.getDelayMs ??
    ((_, context) =>
      exponentialBackoffDelayMs(context.attempt, baseDelayMs, maxDelayMs, jitterFactor));

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const context: RetryContext = { attempt, maxRetries };
      const isLastAttempt = attempt >= maxRetries;
      if (isLastAttempt || !shouldRetry(error, context)) {
        throw error;
      }

      const delayMs = Math.max(0, Math.round(getDelayMs(error, context)));
      options.onRetry?.(error, { ...context, delayMs });
      await sleep(delayMs);
    }
  }

  throw new Error('Retry loop exited unexpectedly');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
