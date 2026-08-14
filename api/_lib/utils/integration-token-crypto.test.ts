// @vitest-environment node

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { decryptIntegrationToken, encryptIntegrationToken } from './integration-token-crypto.js';

describe('integration-token-crypto', () => {
  const OLD_ENV = process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY;

  beforeEach(() => {
    // Deterministic key for tests (32 bytes, base64).
    process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  });

  afterEach(() => {
    process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY = OLD_ENV;
    vi.restoreAllMocks();
  });

  it('encrypts and decrypts tokens', () => {
    const token = 'access-token-123';
    const encrypted = encryptIntegrationToken(token);
    expect(encrypted).toMatch(/^enc:v1:/);
    expect(encrypted).not.toBe(token);

    const decrypted = decryptIntegrationToken(encrypted);
    expect(decrypted).toBe(token);
  });

  it('treats non-prefixed values as plaintext (backward compatible)', () => {
    expect(decryptIntegrationToken('plain-token')).toBe('plain-token');
  });

  it('throws when encrypting without a key', () => {
    delete process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY;
    expect(() => encryptIntegrationToken('x')).toThrow(/INTEGRATIONS_TOKEN_ENCRYPTION_KEY/);
  });
});
