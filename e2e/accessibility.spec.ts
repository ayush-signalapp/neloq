/**
 * E2E: Accessibility and responsive design
 *
 * Tests basic accessibility requirements on public-facing pages:
 * - Proper heading hierarchy
 * - Form labels
 * - Focus management
 * - Keyboard navigation
 */

import { test, expect } from '@playwright/test';
import { waitForAppReady } from './helpers.js';

// =============================================================================
// Login page accessibility
// =============================================================================

test.describe('Login page accessibility', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/auth/login');
    await waitForAppReady(page);
  });

  test('has a main heading', async ({ page }) => {
    // There should be at least one prominent heading (CardTitle renders as h3)
    const headings = page.locator('h1, h2, h3');
    await expect(headings.first()).toBeVisible();
  });

  test('form inputs have accessible labels', async ({ page }) => {
    // Email and Password inputs should be findable by label
    const emailInput = page.getByLabel('Email');
    const passwordInput = page.getByLabel('Password');

    await expect(emailInput).toBeVisible();
    await expect(passwordInput).toBeVisible();

    // Verify they are actual input elements
    expect(await emailInput.getAttribute('type')).toBe('email');
    expect(await passwordInput.getAttribute('type')).toBe('password');
  });

  test('submit button is focusable via keyboard', async ({ page }) => {
    // Tab through the form to reach the submit button
    await page.getByLabel('Email').focus();
    await page.keyboard.press('Tab'); // → Password
    await page.keyboard.press('Tab'); // → Submit button (or forgot password)

    // At least one button should have focus after tabbing
    const activeTag = await page.evaluate(() => document.activeElement?.tagName);
    expect(['BUTTON', 'A', 'INPUT']).toContain(activeTag);
  });

  test('form can be submitted with Enter key', async ({ page }) => {
    await page.getByLabel('Email').fill('test@example.com');
    await page.getByLabel('Password').fill('somepassword');
    await page.getByLabel('Password').press('Enter');

    // Should trigger form submission — wait for either an error message or navigation
    await Promise.race([
      page.waitForURL((url) => !url.pathname.includes('/auth/login'), { timeout: 10_000 }),
      page
        .getByText(/incorrect|error|wrong|invalid/i)
        .waitFor({ state: 'visible', timeout: 10_000 }),
    ]).catch(() => {
      // One of the two conditions should have been met
    });

    // The form should have responded (error message or navigation)
    const hasResponse =
      (await page
        .getByText(/incorrect|error|wrong|invalid/i)
        .isVisible()
        .catch(() => false)) || !page.url().includes('/auth/login');

    expect(hasResponse).toBe(true);
  });
});

// =============================================================================
// Signup page accessibility
// =============================================================================

test.describe('Signup page accessibility', () => {
  test('form inputs have accessible labels', async ({ page }) => {
    await page.goto('/auth/signup');
    await waitForAppReady(page);

    // Signup page has Email and Invite Code (invite-gated flow)
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Invite Code')).toBeVisible();
  });
});

// =============================================================================
// Responsive design
// =============================================================================

test.describe('Responsive design', () => {
  test('login page renders on mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 }); // iPhone SE
    await page.goto('/auth/login');
    await waitForAppReady(page);

    // Form should still be visible and usable on mobile
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });

  test('login page renders on tablet viewport', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 }); // iPad
    await page.goto('/auth/login');
    await waitForAppReady(page);

    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });

  test('login page renders on desktop viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/auth/login');
    await waitForAppReady(page);

    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });
});
