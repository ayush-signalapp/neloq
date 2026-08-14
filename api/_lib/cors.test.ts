/**
 * Tests for api/_lib/cors.ts — CORS handler and origin validation.
 *
 * Security-critical: ensures only allowlisted origins can access the API,
 * and that OPTIONS preflight is handled correctly.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// We need to test with different env values, so we dynamically import after setting env
function createFakeReq(options: { method?: string; origin?: string }): VercelRequest {
  return {
    method: options.method ?? 'GET',
    headers: {
      origin: options.origin,
    },
  } as unknown as VercelRequest;
}

function createFakeRes() {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    setHeader(key: string, value: string) {
      this.headers[key] = value;
      return this;
    },
    end: vi.fn(),
  };
  return res as unknown as VercelResponse & {
    statusCode: number;
    body: unknown;
    headers: Record<string, string>;
  };
}

describe('cors', () => {
  let isAllowedOrigin: typeof import('./cors.js').isAllowedOrigin;
  let handleCors: typeof import('./cors.js').handleCors;

  beforeEach(async () => {
    // Reset module cache so env var changes take effect
    vi.resetModules();
    const mod = await import('./cors.js');
    isAllowedOrigin = mod.isAllowedOrigin;
    handleCors = mod.handleCors;
  });

  // =========================================================================
  // isAllowedOrigin
  // =========================================================================

  describe('isAllowedOrigin', () => {
    it('allows localhost:8080', () => {
      expect(isAllowedOrigin('http://localhost:8080')).toBe(true);
    });

    it('allows localhost:5173', () => {
      expect(isAllowedOrigin('http://localhost:5173')).toBe(true);
    });

    it('allows app.neloq.com', () => {
      expect(isAllowedOrigin('https://app.neloq.com')).toBe(true);
    });

    it('rejects unknown origin', () => {
      expect(isAllowedOrigin('https://evil.com')).toBe(false);
    });

    it('rejects similar-looking origin (subdomain attack)', () => {
      expect(isAllowedOrigin('https://fake-app.neloq.com')).toBe(false);
    });

    it('rejects origin with extra path', () => {
      // Origin should be just protocol + host + port
      expect(isAllowedOrigin('https://app.neloq.com/admin')).toBe(false);
    });

    it('rejects empty string', () => {
      expect(isAllowedOrigin('')).toBe(false);
    });
  });

  describe('isAllowedOrigin with CORS_ALLOWED_ORIGINS env', () => {
    beforeEach(async () => {
      vi.resetModules();
      process.env.CORS_ALLOWED_ORIGINS = 'https://staging.neloq.com, https://preview.neloq.com';
      const mod = await import('./cors.js');
      isAllowedOrigin = mod.isAllowedOrigin;
    });

    afterEach(() => {
      delete process.env.CORS_ALLOWED_ORIGINS;
    });

    it('allows env-specified origins', () => {
      expect(isAllowedOrigin('https://staging.neloq.com')).toBe(true);
      expect(isAllowedOrigin('https://preview.neloq.com')).toBe(true);
    });

    it('still allows static origins', () => {
      expect(isAllowedOrigin('https://app.neloq.com')).toBe(true);
    });

    it('still rejects unknown origins', () => {
      expect(isAllowedOrigin('https://evil.com')).toBe(false);
    });
  });

  // =========================================================================
  // handleCors
  // =========================================================================

  describe('handleCors', () => {
    it('sets CORS headers for allowed origin', () => {
      const req = createFakeReq({ origin: 'https://app.neloq.com' });
      const res = createFakeRes();

      handleCors(req, res);

      expect(res.headers['Access-Control-Allow-Origin']).toBe('https://app.neloq.com');
      expect(res.headers['Vary']).toBe('Origin');
      expect(res.headers['Access-Control-Allow-Methods']).toContain('GET');
      expect(res.headers['Access-Control-Allow-Headers']).toContain('Authorization');
      expect(res.headers['Access-Control-Allow-Credentials']).toBe('true');
    });

    it('does NOT set Allow-Origin for disallowed origin', () => {
      const req = createFakeReq({ origin: 'https://evil.com' });
      const res = createFakeRes();

      handleCors(req, res);

      expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
    });

    it('sets generic headers even for disallowed origin (non-OPTIONS)', () => {
      const req = createFakeReq({ origin: 'https://evil.com' });
      const res = createFakeRes();

      handleCors(req, res);

      expect(res.headers['Access-Control-Allow-Methods']).toBeDefined();
      expect(res.headers['Access-Control-Allow-Credentials']).toBe('true');
    });

    it('handles OPTIONS preflight for allowed origin — returns true', () => {
      const req = createFakeReq({ method: 'OPTIONS', origin: 'https://app.neloq.com' });
      const res = createFakeRes();

      const handled = handleCors(req, res);

      expect(handled).toBe(true);
      expect(res.statusCode).toBe(200);
      expect(res.end).toHaveBeenCalled();
    });

    it('handles OPTIONS preflight for disallowed origin — 403', () => {
      const req = createFakeReq({ method: 'OPTIONS', origin: 'https://evil.com' });
      const res = createFakeRes();

      const handled = handleCors(req, res);

      expect(handled).toBe(true);
      expect(res.statusCode).toBe(403);
      expect(res.body).toEqual({ error: 'CORS origin not allowed' });
    });

    it('returns false for non-OPTIONS requests', () => {
      const req = createFakeReq({ method: 'GET', origin: 'https://app.neloq.com' });
      const res = createFakeRes();

      const handled = handleCors(req, res);

      expect(handled).toBe(false);
    });

    it('handles request with no origin header', () => {
      const req = createFakeReq({ method: 'GET', origin: undefined });
      const res = createFakeRes();

      const handled = handleCors(req, res);

      expect(handled).toBe(false);
      expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
    });
  });
});
