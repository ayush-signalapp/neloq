/**
 * Custom Playwright test fixtures for authenticated E2E tests.
 *
 * Provides:
 * - `landingInfo` — where the user landed after login (onboarding or app)
 * - Helper functions to check state and conditionally skip tests
 *
 * Usage:
 * ```ts
 * import { test, expect } from './fixtures.js';
 *
 * test('my authenticated test', async ({ page, landingInfo }) => {
 *   if (landingInfo.state !== 'app') test.skip();
 *   // ... test product pages
 * });
 * ```
 */

import { test as base, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LANDING_INFO_PATH = path.join(__dirname, '.auth', 'landing.json');

export interface LandingInfo {
  /** 'onboarding' | 'app' | 'unauthenticated' | 'failed' */
  state: string;
  /** The URL path where login landed (e.g., '/home' or '/onboarding/connect-crm') */
  path: string;
  /** Error message if login failed */
  error?: string;
}

function readLandingInfo(): LandingInfo {
  try {
    const raw = fs.readFileSync(LANDING_INFO_PATH, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return { state: 'unauthenticated', path: '/auth/login' };
  }
}

// =============================================================================
// Custom test fixture
// =============================================================================

type CustomFixtures = {
  /** Where the E2E user landed after login */
  landingInfo: LandingInfo;
};

/**
 * Extended Playwright test with custom fixtures.
 * Use this instead of the bare `@playwright/test` import in authenticated specs.
 */
export const test = base.extend<CustomFixtures>({
  // eslint-disable-next-line no-empty-pattern
  landingInfo: async ({}, use) => {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    await use(readLandingInfo());
  },
});

export { expect };

// =============================================================================
// Convenience helpers (can be used outside fixtures too)
// =============================================================================

/**
 * Read the landing info synchronously. Useful in test.describe blocks
 * where fixtures aren't available yet.
 */
export function getLandingInfo(): LandingInfo {
  return readLandingInfo();
}

/**
 * Check if the E2E user is on the onboarding flow.
 */
export function isOnboarding(): boolean {
  return readLandingInfo().state === 'onboarding';
}

/**
 * Check if the E2E user is on the main app pages.
 */
export function isApp(): boolean {
  return readLandingInfo().state === 'app';
}

/**
 * Check if E2E credentials were provided and login was successful.
 */
export function isAuthenticated(): boolean {
  const info = readLandingInfo();
  return info.state === 'app' || info.state === 'onboarding';
}
