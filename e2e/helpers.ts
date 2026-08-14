/**
 * Shared helpers and fixtures for Playwright E2E tests.
 *
 * Provides:
 * - Environment-based test credentials
 * - Common page interaction helpers
 * - Auth utility functions
 */

import { type Page, expect } from '@playwright/test';

// =============================================================================
// Test credentials
// =============================================================================

/**
 * E2E test credentials from environment variables.
 * Set E2E_EMAIL and E2E_PASSWORD in .env.local or CI environment.
 *
 * These should point to a dedicated test account — never a production user.
 */
export const TEST_USER = {
  email: process.env.E2E_EMAIL || 'e2e-test@neloq.com',
  password: process.env.E2E_PASSWORD || 'TestPassword123!',
};

// =============================================================================
// Page interaction helpers
// =============================================================================

/**
 * Wait for the app to finish loading (no spinners, skeleton screens gone).
 */
export async function waitForAppReady(page: Page): Promise<void> {
  // Wait for the main layout to render (sign in form or dashboard)
  await page.waitForLoadState('networkidle');
}

/**
 * Login via the UI login form.
 * Navigates to /auth/login, fills credentials, submits, and waits for redirect.
 */
export async function loginViaUI(page: Page, email?: string, password?: string): Promise<void> {
  const e = email ?? TEST_USER.email;
  const p = password ?? TEST_USER.password;

  await page.goto('/auth/login');
  await page.waitForSelector('input[type="email"], input[name="email"], [aria-label="Email"]');

  // Fill the login form
  await page.getByLabel('Email').fill(e);
  await page.getByLabel('Password').fill(p);
  await page.getByRole('button', { name: /sign in/i }).click();

  // Wait for successful navigation away from login
  await page.waitForURL((url) => !url.pathname.includes('/auth/login'), {
    timeout: 15_000,
  });
}

/**
 * Assert the page has navigated to a specific path pattern.
 */
export async function expectPath(page: Page, pattern: string | RegExp): Promise<void> {
  if (typeof pattern === 'string') {
    await expect(page).toHaveURL(new RegExp(pattern.replace(/\//g, '\\/')));
  } else {
    await expect(page).toHaveURL(pattern);
  }
}

/**
 * Check if user is on the login page (redirected because not authenticated).
 */
export async function expectLoginRedirect(page: Page): Promise<void> {
  await page.waitForURL(/\/auth\/login/, { timeout: 10_000 });
  await expect(page.getByLabel('Email')).toBeVisible();
}
