// @vitest-environment node

import { describe, expect, it } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

import handler from './check-email.js';

function createResponse() {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    setHeader() {
      return this;
    },
    end() {
      return this;
    },
  };

  return response as unknown as VercelResponse;
}

describe('/api/auth/check-email (no enumeration)', () => {
  it('returns a constant response for different emails', async () => {
    const reqA = {
      method: 'POST',
      headers: {},
      body: { email: 'alice@example.com' },
    } as unknown as VercelRequest;
    const resA = createResponse();
    await handler(reqA, resA);

    const reqB = {
      method: 'POST',
      headers: {},
      body: { email: 'bob@example.com' },
    } as unknown as VercelRequest;
    const resB = createResponse();
    await handler(reqB, resB);

    expect((resA as any).statusCode).toBe(200);
    expect((resB as any).statusCode).toBe(200);
    expect((resA as any).body).toEqual({ exists: true });
    expect((resB as any).body).toEqual({ exists: true });
  });
});
