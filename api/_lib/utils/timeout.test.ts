import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithTimeout, getTimeoutMs, withTimeout } from './timeout.js';

describe('timeout utilities', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('returns fallback for invalid timeout env values', () => {
    expect(getTimeoutMs(undefined, 1000)).toBe(1000);
    expect(getTimeoutMs('', 1000)).toBe(1000);
    expect(getTimeoutMs('abc', 1000)).toBe(1000);
    expect(getTimeoutMs('0', 1000)).toBe(1000);
    expect(getTimeoutMs('-10', 1000)).toBe(1000);
    expect(getTimeoutMs('2500', 1000)).toBe(2500);
  });

  it('resolves withTimeout when promise resolves before deadline', async () => {
    const result = await withTimeout(Promise.resolve('ok'), 100, 'fast-op');
    expect(result).toBe('ok');
  });

  it('rejects withTimeout when promise exceeds deadline', async () => {
    vi.useFakeTimers();
    const pending = new Promise<string>(() => {});
    const timed = withTimeout(pending, 100, 'slow-op');
    const assertion = expect(timed).rejects.toThrow('slow-op timed out after 100ms');

    await vi.advanceTimersByTimeAsync(101);
    await assertion;
  });

  it('returns response for fetchWithTimeout when fetch completes quickly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('ok', { status: 200, statusText: 'OK' }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await fetchWithTimeout('https://example.com', {}, 100, 'test-fetch');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok');
  });

  it('rejects fetchWithTimeout when request hangs past deadline', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener(
          'abort',
          () => reject((signal as AbortSignal).reason || new Error('aborted')),
          { once: true }
        );
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const pending = fetchWithTimeout('https://example.com', {}, 100, 'hanging-fetch');
    const assertion = expect(pending).rejects.toThrow('hanging-fetch timed out after 100ms');
    await vi.advanceTimersByTimeAsync(101);
    await assertion;
  });
});
