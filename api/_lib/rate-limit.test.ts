// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { consumeRateLimit } from './rate-limit.js';

describe('rate limit buckets', () => {
  it('allows up to max within window, then blocks', () => {
    const key = 'test:key';
    const windowMs = 1000;
    const max = 3;
    const baseNow = Date.now();

    expect(consumeRateLimit(key, { max, windowMs, now: baseNow }).allowed).toBe(true);
    expect(consumeRateLimit(key, { max, windowMs, now: baseNow + 1 }).allowed).toBe(true);
    expect(consumeRateLimit(key, { max, windowMs, now: baseNow + 2 }).allowed).toBe(true);
    expect(consumeRateLimit(key, { max, windowMs, now: baseNow + 3 }).allowed).toBe(false);
  });

  it('resets after window', () => {
    const key = 'test:reset';
    const windowMs = 10;
    const max = 1;
    const baseNow = Date.now();

    expect(consumeRateLimit(key, { max, windowMs, now: baseNow }).allowed).toBe(true);
    expect(consumeRateLimit(key, { max, windowMs, now: baseNow + 1 }).allowed).toBe(false);
    expect(consumeRateLimit(key, { max, windowMs, now: baseNow + windowMs + 1 }).allowed).toBe(
      true
    );
  });
});
