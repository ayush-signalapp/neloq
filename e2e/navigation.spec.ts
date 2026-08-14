/**
 * E2E: Navigation and page structure
 *
 * Tests that the SPA routing works correctly, the 404 page renders,
 * and authenticated navigation flows work end-to-end.
 *
 * Prerequisites:
 *   - Dev server running on port 8080
 */

import { test, expect } from '@playwright/test';
import { waitForAppReady, loginViaUI } from './helpers.js';
import { mockProductAPIs } from './route-helpers.js';

// =============================================================================
// 404 handling
// =============================================================================

test.describe('404 page', () => {
  test('shows not found for unknown routes', async ({ page }) => {
    // Navigate to a route that doesn't exist
    await page.goto('/this-page-does-not-exist');
    await waitForAppReady(page);

    // The app should either show a 404 page or redirect to login
    // (depends on whether the route is caught by React Router or ProtectedRoute)
    const content = await page.textContent('body');
    const is404 = /not found|404|page.*exist/i.test(content || '');
    const isLogin = page.url().includes('/auth/login');

    expect(is404 || isLogin).toBe(true);
  });
});

// =============================================================================
// Authenticated navigation (requires credentials)
// =============================================================================

test.describe('Authenticated navigation', () => {
  test.skip(
    !process.env.E2E_EMAIL || !process.env.E2E_PASSWORD,
    'Set E2E_EMAIL and E2E_PASSWORD to run authenticated E2E tests'
  );

  test.beforeEach(async ({ page }) => {
    // Mock all API calls before login — in CI there's no API backend, only
    // a static file server. AuthContext calls complete-signup after login,
    // and the app may fetch inbox/settings data on the landing page.
    await mockProductAPIs(page);
    await loginViaUI(page);
  });

  test('home page loads after login', async ({ page }) => {
    // After login, user should land on home, onboarding, or connect-crm
    const url = page.url();
    const validPaths = ['/home', '/onboarding', '/findings'];
    const isOnValidPath = validPaths.some((path) => url.includes(path));
    expect(isOnValidPath).toBe(true);
  });

  test('can navigate to outcomes page', async ({ page }) => {
    await page.goto('/outcomes');
    await waitForAppReady(page);

    // Should load without redirecting to login
    expect(page.url()).toContain('/outcomes');
  });

  test('sidebar navigation is visible', async ({ page }) => {
    // After login, the sidebar/nav should be visible
    // Wait for navigation element to appear (may take a moment after login redirect)
    await page.locator('nav, [role="navigation"], aside').first().waitFor({
      state: 'visible',
      timeout: 10_000,
    });
    const hasNav = await page.locator('nav, [role="navigation"], aside').first().isVisible();
    expect(hasNav).toBe(true);
  });
});

// =============================================================================
// Page load performance
// =============================================================================

test.describe('Performance', () => {
  test('login page loads within 5 seconds', async ({ page }) => {
    const start = Date.now();
    await page.goto('/auth/login');
    await page.getByLabel('Email').waitFor({ state: 'visible' });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(5_000);
  });

  test('signup page loads within 5 seconds', async ({ page }) => {
    const start = Date.now();
    await page.goto('/auth/signup');
    await page.getByLabel('Email').waitFor({ state: 'visible' });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(5_000);
  });
});
