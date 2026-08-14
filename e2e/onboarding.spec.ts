/**
 * E2E: Onboarding flow
 *
 * Tests the complete onboarding flow using route interception to mock
 * HubSpot OAuth and CRM API responses.
 *
 * This spec runs as the "onboarding" Playwright project. If the E2E account
 * is on the onboarding flow, these tests step through each page and complete
 * onboarding so that product page tests can run afterward.
 *
 * If the account is already past onboarding, tests are skipped.
 */

import { test, expect, getLandingInfo, isAuthenticated } from './fixtures.js';
import { waitForAppReady } from './helpers.js';
import { interceptWithData, mockOnboardingAPIs } from './route-helpers.js';

// Skip entire file if not authenticated
test.beforeEach(async () => {
  test.skip(!isAuthenticated(), 'No E2E credentials — skipping onboarding tests');
});

// =============================================================================
// Connect CRM page
// =============================================================================

test.describe('Onboarding: Connect CRM', () => {
  test.beforeEach(async () => {
    const info = getLandingInfo();
    test.skip(info.state !== 'onboarding', 'Account is not in onboarding state');
  });

  test('renders CRM connection options', async ({ page }) => {
    await page.goto('/onboarding/connect-crm');
    await waitForAppReady(page);

    // Should show CRM provider options
    await expect(page.getByText(/HubSpot/i).first()).toBeVisible();
    // Check for other CRM options
    await expect(page.getByText(/Salesforce/i).first()).toBeVisible();
  });

  test('shows connected state after successful OAuth callback', async ({ page }) => {
    // Navigate to connect-crm with a success status param (simulating OAuth callback)
    await page.goto('/onboarding/connect-crm?status=success');
    await waitForAppReady(page);

    // Should show a success toast or connected state
    await expect(page.getByText(/connected|success/i).first()).toBeVisible({ timeout: 5_000 });
  });

  test('shows error toast when OAuth fails', async ({ page }) => {
    await page.goto('/onboarding/connect-crm?error=invalid_request');
    await waitForAppReady(page);

    // Should show an error message
    await expect(page.getByText(/failed|error|try again/i).first()).toBeVisible({ timeout: 5_000 });
  });
});

// =============================================================================
// Import Scope page
// =============================================================================

test.describe('Onboarding: Import Scope', () => {
  test.beforeEach(async () => {
    const info = getLandingInfo();
    // This test works if on onboarding OR if we manually navigate
    test.skip(
      info.state !== 'onboarding' && info.path !== '/onboarding/import-scope',
      'Account is not in onboarding state'
    );
  });

  test('renders scope selection UI', async ({ page }) => {
    await mockOnboardingAPIs(page);
    await page.goto('/onboarding/import-scope');
    await waitForAppReady(page);

    // Should show some content related to scope/analysis
    const bodyText = await page.textContent('body');
    expect(bodyText).toBeTruthy();

    // The page should not be a blank error page
    await expect(page.locator('body')).not.toHaveText(/404|not found/i);
  });
});

// =============================================================================
// Meet Your Agents page
// =============================================================================

test.describe('Onboarding: Meet Your Agents', () => {
  test.beforeEach(async () => {
    const info = getLandingInfo();
    test.skip(
      info.state !== 'onboarding' && info.path !== '/onboarding/meet-your-agents',
      'Account is not in onboarding state'
    );
  });

  test('renders agent calibration cards', async ({ page }) => {
    await mockOnboardingAPIs(page);
    await page.goto('/onboarding/meet-your-agents');
    await waitForAppReady(page);

    // Should show agent names — these are the 4 core agents
    const bodyText = await page.textContent('body');
    const hasAgentReference = /atlas|iris|phoenix|ember|deal guardian|lead monitor/i.test(
      bodyText || ''
    );
    expect(hasAgentReference).toBe(true);
  });
});

// =============================================================================
// Onboarding Success page
// =============================================================================

test.describe('Onboarding: Success', () => {
  test('renders success state with agent avatars', async ({ page }) => {
    await mockOnboardingAPIs(page);

    // Intercept the workspace settings to return completed state
    await interceptWithData(page, '**/api/auth/complete-signup**', {
      workspace_id: 'ws-test',
      user_id: 'u-test',
      onboarding_step: 'completed',
      already_exists: true,
    });

    await page.goto('/onboarding/success');
    await waitForAppReady(page);

    // Should show processing/success content with agent references
    const bodyText = await page.textContent('body');
    const hasContent = /setting up|processing|success|agents|ready/i.test(bodyText || '');
    expect(hasContent).toBe(true);
  });
});
