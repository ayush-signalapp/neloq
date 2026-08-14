import { afterEach, describe, expect, it } from 'vitest';
import { getAppBaseUrl } from './app-url.js';

const ORIGINAL_ENV = {
  FRONTEND_URL: process.env.FRONTEND_URL,
  APP_URL: process.env.APP_URL,
  VITE_APP_URL: process.env.VITE_APP_URL,
  VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
};

function resetEnv() {
  process.env.FRONTEND_URL = ORIGINAL_ENV.FRONTEND_URL;
  process.env.APP_URL = ORIGINAL_ENV.APP_URL;
  process.env.VITE_APP_URL = ORIGINAL_ENV.VITE_APP_URL;
  process.env.VERCEL_PROJECT_PRODUCTION_URL = ORIGINAL_ENV.VERCEL_PROJECT_PRODUCTION_URL;
}

function clearEnv() {
  delete process.env.FRONTEND_URL;
  delete process.env.APP_URL;
  delete process.env.VITE_APP_URL;
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
}

describe('getAppBaseUrl', () => {
  afterEach(() => {
    clearEnv();
    resetEnv();
  });

  it('prefers FRONTEND_URL when present', () => {
    clearEnv();
    process.env.FRONTEND_URL = 'https://frontend.example.com';
    process.env.APP_URL = 'https://app.example.com';
    process.env.VITE_APP_URL = 'https://vite.example.com';

    expect(getAppBaseUrl()).toBe('https://frontend.example.com');
  });

  it('falls back to APP_URL when FRONTEND_URL is absent', () => {
    clearEnv();
    process.env.APP_URL = 'https://app.example.com';
    process.env.VITE_APP_URL = 'https://vite.example.com';

    expect(getAppBaseUrl()).toBe('https://app.example.com');
  });

  it('falls back to VITE_APP_URL when FRONTEND_URL and APP_URL are absent', () => {
    clearEnv();
    process.env.VITE_APP_URL = 'https://vite.example.com';

    expect(getAppBaseUrl()).toBe('https://vite.example.com');
  });

  it('uses Vercel production URL when explicit app URLs are absent', () => {
    clearEnv();
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'neloq.vercel.app';

    expect(getAppBaseUrl()).toBe('https://neloq.vercel.app');
  });

  it('keeps protocol when Vercel URL already includes https', () => {
    clearEnv();
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'https://neloq.vercel.app';

    expect(getAppBaseUrl()).toBe('https://neloq.vercel.app');
  });

  it('normalizes trailing slashes', () => {
    clearEnv();
    process.env.FRONTEND_URL = 'https://app.neloq.com///';

    expect(getAppBaseUrl()).toBe('https://app.neloq.com');
  });

  it('returns default when no env vars are provided', () => {
    clearEnv();

    expect(getAppBaseUrl()).toBe('https://app.neloq.com');
  });
});
