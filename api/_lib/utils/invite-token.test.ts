// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { generateInviteToken, hashInviteToken } from './invite-token.js';

describe('invite-token', () => {
  it('generates a URL-safe token', () => {
    const token = generateInviteToken();
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(20);
    // base64url charset (no '+', '/', '=')
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('hashes tokens deterministically to 64 hex chars', () => {
    const token = 'token-123';
    const h1 = hashInviteToken(token);
    const h2 = hashInviteToken(token);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('produces different hashes for different tokens', () => {
    expect(hashInviteToken('a')).not.toBe(hashInviteToken('b'));
  });
});
