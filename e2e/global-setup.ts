/* eslint-disable no-console */
/**
 * Playwright Global Setup — runs once before all test projects.
 *
 * 1. Launches a browser
 * 2. Mocks the complete-signup API (so we don't need vercel dev)
 * 3. Logs in with E2E credentials via real Supabase Auth
 * 4. Saves the authenticated session to e2e/.auth/user.json
 * 5. Detects the landing page and writes to e2e/.auth/landing.json
 *
 * Subsequent test projects reuse the stored session via `storageState`,
 * avoiding repeated logins and keeping the suite fast.
 *
 * Note: In CI, we serve the pre-built app with `npx serve dist/` (static files
 * only — no API backend). Supabase Auth calls go directly to *.supabase.co,
 * and the complete-signup API call (made by AuthContext after login) is intercepted
 * via Playwright route mocking. All product page tests also mock their APIs.
 */

import { chromium, type FullConfig } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const AUTH_DIR = path.join(__dirname, '.auth');
const STORAGE_STATE_PATH = path.join(AUTH_DIR, 'user.json');
const LANDING_INFO_PATH = path.join(AUTH_DIR, 'landing.json');

export { STORAGE_STATE_PATH, LANDING_INFO_PATH };

async function globalSetup(_config: FullConfig) {
  const email = process.env.E2E_EMAIL;
  const password = process.env.E2E_PASSWORD;

  // Ensure the .auth directory exists
  fs.mkdirSync(AUTH_DIR, { recursive: true });

  if (!email || !password) {
    // No credentials — write empty storage state + landing info for unauthenticated mode.
    // The storageState file must exist even when empty, otherwise Playwright projects
    // that reference it will fail to start.
    fs.writeFileSync(STORAGE_STATE_PATH, JSON.stringify({ cookies: [], origins: [] }, null, 2));
    fs.writeFileSync(
      LANDING_INFO_PATH,
      JSON.stringify({ state: 'unauthenticated', path: '/auth/login' }, null, 2)
    );
    console.log('[global-setup] No E2E credentials — skipping auth setup');
    return;
  }

  const baseURL = process.env.E2E_BASE_URL || 'http://localhost:8080';

  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    // Mock the complete-signup API call that AuthContext makes after login.
    // This allows us to run E2E tests without a real API backend — just a static
    // file server + real Supabase Auth (which is external at *.supabase.co).
    await page.route('**/api/auth/complete-signup**', (route) => {
      console.log('[global-setup] Intercepted complete-signup API call');
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          workspace_id: 'ws-e2e-test',
          user_id: 'u-e2e-test',
          onboarding_step: 'completed',
          already_exists: true,
        }),
      });
    });

    // Also mock any other API calls that AuthContext or the app might make on load
    await page.route('**/api/inbox/**', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ agents: [], findings: [], total: 0 }),
      });
    });

    await page.route('**/api/settings/**', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    });

    await page.route('**/api/agents/**', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ configurations: [] }),
      });
    });

    await page.route('**/api/outcomes/**', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ active_monitoring: {}, resurrection_runs: [] }),
      });
    });

    // Navigate to login
    await page.goto(`${baseURL}/auth/login`);
    await page.waitForSelector('input[type="email"], input[name="email"], [aria-label="Email"]', {
      timeout: 15_000,
    });

    // Fill credentials and submit
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: /sign in/i }).click();

    // Wait for navigation away from login (AuthContext calls complete-signup, then redirects)
    await page.waitForURL((url) => !url.pathname.includes('/auth/login'), {
      timeout: 30_000,
    });

    // Wait for the SPA to settle (AuthContext, onboarding redirects, etc.)
    await page.waitForLoadState('networkidle');

    // Detect the landing page
    const currentUrl = new URL(page.url());
    const landingPath = currentUrl.pathname;

    const isOnboarding = landingPath.startsWith('/onboarding');
    const landingInfo = {
      state: isOnboarding ? 'onboarding' : 'app',
      path: landingPath,
    };

    // Save storage state (cookies + localStorage)
    await context.storageState({ path: STORAGE_STATE_PATH });

    // Save landing info for other test projects to read
    fs.writeFileSync(LANDING_INFO_PATH, JSON.stringify(landingInfo, null, 2));

    console.log(
      `[global-setup] Login successful — landed on ${landingPath} (${landingInfo.state})`
    );
  } catch (error) {
    // Even if login fails, write files so Playwright projects don't crash on missing storageState
    if (!fs.existsSync(STORAGE_STATE_PATH)) {
      fs.writeFileSync(STORAGE_STATE_PATH, JSON.stringify({ cookies: [], origins: [] }, null, 2));
    }
    fs.writeFileSync(
      LANDING_INFO_PATH,
      JSON.stringify({ state: 'failed', path: '/auth/login', error: String(error) }, null, 2)
    );
    console.error('[global-setup] Login failed:', error);
  } finally {
    await browser.close();
  }
}

export default globalSetup;
