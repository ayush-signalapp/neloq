/**
 * E2E: Authentication flows
 *
 * Tests the login page, signup page, auth redirects, and password reset dialog.
 * These tests run against a real Supabase instance.
 *
 * Prerequisites:
 *   - Dev server running on port 8080
 *   - Valid Supabase credentials in .env.local
 *   - (For login tests) E2E_EMAIL / E2E_PASSWORD set to a test account
 */

import { test, expect } from '@playwright/test';
import { TEST_USER, waitForAppReady, expectLoginRedirect } from './helpers.js';
import { mockProductAPIs } from './route-helpers.js';

// =============================================================================
// Login page rendering
// =============================================================================

test.describe('Login page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/auth/login');
    await waitForAppReady(page);
  });

  test('renders login form with email and password fields', async ({ page }) => {
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });

  test('has link to signup page', async ({ page }) => {
    const signupLink = page.getByText('Sign up');
    await expect(signupLink).toBeVisible();
  });

  test('has Request Access button', async ({ page }) => {
    await expect(page.getByText('Request Access')).toBeVisible();
  });

  test('shows validation for empty form submission', async ({ page }) => {
    // Try to submit without filling in fields
    await page.getByRole('button', { name: /sign in/i }).click();

    // HTML5 validation should prevent form submission with empty required fields
    // The email input should show a validation tooltip
    const emailInput = page.getByLabel('Email');
    const isInvalid = await emailInput.evaluate((el) => !(el as HTMLInputElement).validity.valid);
    expect(isInvalid).toBe(true);
  });

  test('shows error for invalid credentials', async ({ page }) => {
    await page.getByLabel('Email').fill('nonexistent@example.com');
    await page.getByLabel('Password').fill('wrong-password-12345');
    await page.getByRole('button', { name: /sign in/i }).click();

    // Should show an error message (either "Incorrect password" or "Something went wrong")
    await expect(page.getByText(/incorrect password|something went wrong|invalid/i)).toBeVisible({
      timeout: 10_000,
    });
  });

  test('has forgot password functionality', async ({ page }) => {
    // The forgot password flow is triggered from the wrong-password error message.
    // Enter invalid credentials to trigger the error, which includes a "reset password" link.
    await page.getByLabel('Email').fill('test@example.com');
    await page.getByLabel('Password').fill('wrong-password-12345');
    await page.getByRole('button', { name: /sign in/i }).click();

    // Wait for the error message that includes the reset password link
    await expect(page.getByText(/click here to reset password/i)).toBeVisible({ timeout: 10_000 });
  });
});

// =============================================================================
// Signup page rendering
// =============================================================================

test.describe('Signup page', () => {
  test('renders signup form', async ({ page }) => {
    await page.goto('/auth/signup');
    await waitForAppReady(page);

    // Signup page has Email and Invite Code (invite-gated flow)
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Invite Code')).toBeVisible();
  });

  test('has link back to login', async ({ page }) => {
    await page.goto('/auth/signup');
    await waitForAppReady(page);

    // Should have a link to go back to login
    await expect(page.getByText(/sign in|log in/i)).toBeVisible();
  });
});

// =============================================================================
// Auth-protected route redirects
// =============================================================================

test.describe('Auth-protected routes redirect to login', () => {
  test('/ redirects unauthenticated users to login', async ({ page }) => {
    await page.goto('/');
    await expectLoginRedirect(page);
  });

  test('/home redirects to login', async ({ page }) => {
    await page.goto('/home');
    await expectLoginRedirect(page);
  });

  test('/findings/some-agent redirects to login', async ({ page }) => {
    await page.goto('/findings/some-agent');
    await expectLoginRedirect(page);
  });

  test('/outcomes redirects to login', async ({ page }) => {
    await page.goto('/outcomes');
    await expectLoginRedirect(page);
  });

  test('/admin redirects to login', async ({ page }) => {
    await page.goto('/admin');
    await expectLoginRedirect(page);
  });

  test('/onboarding/connect-crm redirects to login', async ({ page }) => {
    await page.goto('/onboarding/connect-crm');
    await expectLoginRedirect(page);
  });
});

// =============================================================================
// Login flow (requires valid test credentials)
// =============================================================================

test.describe('Login flow', () => {
  // Skip if no test credentials are configured
  test.skip(
    !process.env.E2E_EMAIL || !process.env.E2E_PASSWORD,
    'Set E2E_EMAIL and E2E_PASSWORD to run authenticated E2E tests'
  );

  test('successful login navigates away from login page', async ({ page }) => {
    // Mock API calls that fire after login (AuthContext calls complete-signup,
    // then the landing page may fetch inbox/settings data)
    await mockProductAPIs(page);

    await page.goto('/auth/login');
    await waitForAppReady(page);

    await page.getByLabel('Email').fill(TEST_USER.email);
    await page.getByLabel('Password').fill(TEST_USER.password);
    await page.getByRole('button', { name: /sign in/i }).click();

    // Should navigate to either home, onboarding, or dashboard
    await page.waitForURL((url) => !url.pathname.includes('/auth/login'), { timeout: 15_000 });

    // Verify we're no longer on the login page
    expect(page.url()).not.toContain('/auth/login');
  });
});
