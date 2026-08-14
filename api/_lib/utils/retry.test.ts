import { afterEach, describe, expect, it, vi } from 'vitest';
import { exponentialBackoffDelayMs, retryWithBackoff } from './retry.js';

describe('retryWithBackoff', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('retries retryable failures and eventually resolves', async () => {
    vi.useFakeTimers();

    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(Object.assign(new Error('temporary'), { retryable: true }))
      .mockResolvedValueOnce('ok');

    const pending = retryWithBackoff(operation, {
      maxRetries: 2,
      baseDelayMs: 100,
      maxDelayMs: 500,
      jitterFactor: 0,
      shouldRetry: (error) => (error as { retryable?: boolean }).retryable === true,
    });

    await vi.advanceTimersByTimeAsync(100);
    await expect(pending).resolves.toBe('ok');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-retryable failures', async () => {
    const operation = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('fatal'));

    const pending = retryWithBackoff(operation, {
      maxRetries: 2,
      shouldRetry: () => false,
    });

    await expect(pending).rejects.toThrow('fatal');
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('throws after max retries are exhausted', async () => {
    vi.useFakeTimers();

    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(Object.assign(new Error('still failing'), { retryable: true }));

    const pending = retryWithBackoff(operation, {
      maxRetries: 2,
      baseDelayMs: 100,
      maxDelayMs: 500,
      jitterFactor: 0,
      shouldRetry: (error) => (error as { retryable?: boolean }).retryable === true,
    });
    const assertion = expect(pending).rejects.toThrow('still failing');

    await vi.advanceTimersByTimeAsync(300);
    await assertion;
    expect(operation).toHaveBeenCalledTimes(3);
  });
});

describe('exponentialBackoffDelayMs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns deterministic delay when jitter is disabled', () => {
    expect(exponentialBackoffDelayMs(0, 100, 1000, 0)).toBe(100);
    expect(exponentialBackoffDelayMs(1, 100, 1000, 0)).toBe(200);
    expect(exponentialBackoffDelayMs(4, 100, 1000, 0)).toBe(1000);
  });

  it('adds jitter within expected bounds', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const delay = exponentialBackoffDelayMs(1, 100, 1000, 0.2);
    expect(delay).toBe(220);
  });
});
