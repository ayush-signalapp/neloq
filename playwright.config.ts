import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright E2E configuration for Neloq App.
 *
 * Project dependency chain:
 *   setup → onboarding → authenticated
 *
 * - "setup" runs global-setup.ts: logs in once, saves the session (storageState),
 *   and detects whether the account is on onboarding or the main app.
 * - "onboarding" completes onboarding if the account is in that state (mocked APIs).
 * - "authenticated" runs all product page specs using the saved session.
 * - "unauthenticated" runs public page tests (login, signup, a11y) independently.
 *
 * Usage:
 *   npx playwright test                    # run all E2E tests
 *   npx playwright test --headed           # with visible browser
 *   npx playwright test --ui               # Playwright UI mode
 *   npx playwright test e2e/auth.spec.ts   # single file
 *
 * Prerequisites:
 *   1. Start the dev server: `npm run dev` (port 8080)
 *   2. Ensure .env.local has valid Supabase credentials
 *   3. Set E2E_EMAIL / E2E_PASSWORD for authenticated tests
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false, // Run sequentially — tests may share state
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1, // Single worker for E2E — avoids concurrent DB conflicts
  reporter: process.env.CI ? 'github' : 'html',
  timeout: 30_000,

  // Global setup: login once and save session before any tests run
  globalSetup: './e2e/global-setup.ts',

  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:8080',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },

  projects: [
    // -----------------------------------------------------------------------
    // Onboarding tests — complete onboarding if account is in that state
    // Uses saved auth session from global setup
    // -----------------------------------------------------------------------
    {
      name: 'onboarding',
      testMatch: /onboarding\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        storageState: './e2e/.auth/user.json',
      },
    },

    // -----------------------------------------------------------------------
    // Authenticated product page tests
    // Depends on onboarding (which ensures account is in app-ready state)
    // -----------------------------------------------------------------------
    {
      name: 'authenticated',
      testMatch: /\b(inbox|findings|outcomes|settings|admin|trigger-wizard)\.spec\.ts/,
      dependencies: ['onboarding'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: './e2e/.auth/user.json',
      },
    },

    // -----------------------------------------------------------------------
    // Unauthenticated tests (login, signup, a11y, navigation, auth-flows)
    // These run independently — no auth session needed
    // -----------------------------------------------------------------------
    {
      name: 'unauthenticated',
      testMatch: /\b(auth|accessibility|navigation|auth-flows)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  // Auto-start the dev server before running tests.
  //
  // CI: Serve the pre-built dist/ directory (uploaded as an artifact by the
  //     Build job and downloaded before Playwright runs). All API calls are
  //     intercepted via Playwright route mocking (global-setup mocks
  //     complete-signup; product tests use mockProductAPIs). Supabase Auth
  //     calls go directly to *.supabase.co (external).
  //
  // Local: Plain `npm run dev` (Vite on port 8080) — API calls proxy to a
  //     separate `vercel dev` backend.
  webServer: {
    command: process.env.CI ? 'npx serve dist/ --listen 3000 --single' : 'npm run dev',
    url: process.env.CI ? 'http://localhost:3000' : 'http://localhost:8080',
    reuseExistingServer: !process.env.CI,
    timeout: process.env.CI ? 30_000 : 120_000,
  },
});
