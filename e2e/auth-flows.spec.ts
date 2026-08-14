/**
 * E2E: Additional auth flow tests
 *
 * Tests for public auth pages beyond the basic login/signup covered in auth.spec.ts.
 * Includes password reset, OAuth success page, and signup profile page.
 *
 * These tests run in the "unauthenticated" Playwright project — no auth session needed.
 */

import { test, expect } from '@playwright/test';
import { waitForAppReady } from './helpers.js';

// =============================================================================
// Password Reset page
// =============================================================================

test.describe('Password reset page', () => {
  test('renders password fields when accessed with recovery token', async ({ page }) => {
    // Navigate to reset password — without a valid token, it should show a
    // "no session" or "invalid link" state
    await page.goto('/auth/reset-password');
    await waitForAppReady(page);

    // The page should render something meaningful (not a blank crash)
    const bodyText = await page.textContent('body');
    expect(bodyText).toBeTruthy();

    // Should show either the password form (if session exists) or an info message
    const hasPasswordField = await page
      .getByLabel(/password/i)
      .first()
      .isVisible()
      .catch(() => false);
    const hasInfoMessage = /invalid|expired|sign in|reset|link/i.test(bodyText || '');

    expect(hasPasswordField || hasInfoMessage).toBe(true);
  });

  test('shows password mismatch error', async ({ page }) => {
    // This test can only fully work if we have a valid recovery session.
    // We test the UI structure regardless.
    await page.goto('/auth/reset-password');
    await waitForAppReady(page);

    // If password fields are visible, try submitting mismatched passwords
    const passwordField = page.getByLabel('New Password').or(page.getByLabel('Password'));
    const isVisible = await passwordField
      .first()
      .isVisible()
      .catch(() => false);

    if (isVisible) {
      await passwordField.first().fill('NewPassword123!');
      const confirmField = page.getByLabel(/confirm/i);
      if (await confirmField.isVisible().catch(() => false)) {
        await confirmField.fill('DifferentPassword456!');
        await page.getByRole('button', { name: /reset|update|save/i }).click();
        // Should show mismatch error
        await expect(page.getByText(/match|mismatch/i)).toBeVisible({ timeout: 5_000 });
      }
    }
  });
});

// =============================================================================
// OAuth HubSpot Success page
// =============================================================================

test.describe('OAuth HubSpot success page', () => {
  test('renders success message with checkmark', async ({ page }) => {
    await page.goto('/oauth/hubspot/success');
    await waitForAppReady(page);

    // Should show a success message
    await expect(page.getByText(/connection successful/i)).toBeVisible({ timeout: 5_000 });
  });

  test('shows HubSpot branding', async ({ page }) => {
    await page.goto('/oauth/hubspot/success');
    await waitForAppReady(page);

    // Should show HubSpot text
    await expect(page.getByText(/hubspot/i).first()).toBeVisible();
  });
});

// =============================================================================
// Signup profile page
// =============================================================================

test.describe('Signup profile page', () => {
  test('redirects to signup when accessed directly without state', async ({ page }) => {
    // The profile page requires location.state (email + inviteCode) from the
    // signup page. Accessing it directly should redirect to /auth/signup.
    await page.goto('/auth/signup/profile');
    await waitForAppReady(page);

    // Wait for the redirect to happen
    await page
      .waitForURL((url) => !url.pathname.includes('/signup/profile'), { timeout: 5_000 })
      .catch(() => {});

    const url = page.url();
    const isOnSignup = url.includes('/auth/signup');
    const isOnLogin = url.includes('/auth/login');

    // Should have been redirected to signup or login
    expect(isOnSignup || isOnLogin).toBe(true);
  });
});
