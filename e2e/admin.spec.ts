/**
 * E2E: Admin page (/admin)
 *
 * Tests the admin panel for creating signup invites.
 * This page is restricted to super_admin users.
 *
 * Runs in the "authenticated" Playwright project.
 */

import { test, expect, isAuthenticated } from './fixtures.js';
import { waitForAppReady } from './helpers.js';
import { mockProductAPIs } from './route-helpers.js';

test.beforeEach(async () => {
  test.skip(!isAuthenticated(), 'No E2E credentials — skipping authenticated tests');
});

test.describe('Admin page', () => {
  test('loads and shows admin content or redirects', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/admin');
    await waitForAppReady(page);

    // Admin page should either show the invite form (if super_admin)
    // or redirect away (if not authorized)
    const url = page.url();
    const isOnAdmin = url.includes('/admin');
    const isRedirected = url.includes('/home') || url.includes('/auth/login');

    expect(isOnAdmin || isRedirected).toBe(true);

    if (isOnAdmin) {
      // Should show the admin heading
      await expect(page.getByText('Admin', { exact: true }).first()).toBeVisible();
      // Should show the invite form
      await expect(page.getByText(/send invite/i).first()).toBeVisible();
    }
  });

  test('shows invite form with email input', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/admin');
    await waitForAppReady(page);

    // Only test if we're actually on the admin page
    if (page.url().includes('/admin')) {
      // Email input should be present
      const emailInput = page.getByLabel('Email').or(page.locator('#invite-email'));
      await expect(emailInput.first()).toBeVisible();

      // Submit button should be present
      await expect(page.getByRole('button', { name: /send invite/i })).toBeVisible();
    }
  });
});
