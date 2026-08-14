/**
 * E2E: Inbox / Home page (/home)
 *
 * Tests the main workstation page — 4-agent grid, summary panels,
 * empty/error states via route interception.
 *
 * Runs in the "authenticated" Playwright project (storageState from global setup).
 */

import { test, expect, isAuthenticated } from './fixtures.js';
import { waitForAppReady } from './helpers.js';
import { mockProductAPIs, interceptWithError } from './route-helpers.js';

test.beforeEach(async () => {
  test.skip(!isAuthenticated(), 'No E2E credentials — skipping authenticated tests');
});

// =============================================================================
// Page rendering
// =============================================================================

test.describe('Inbox page rendering', () => {
  test('loads and shows main content', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/home');
    await waitForAppReady(page);

    // Should not be on login page
    expect(page.url()).not.toContain('/auth/login');

    // Page should have meaningful content
    const bodyText = await page.textContent('body');
    expect(bodyText!.length).toBeGreaterThan(50);
  });

  test('sidebar navigation has Inbox and Outcomes links', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/home');
    await waitForAppReady(page);

    await expect(page.getByText('Inbox', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Outcomes', { exact: true }).first()).toBeVisible();
  });

  test('shows agent references in the page', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/home');
    await waitForAppReady(page);

    // Page should reference at least one of the 4 agents
    const bodyText = await page.textContent('body');
    const hasAgentRef = /atlas|iris|phoenix|ember/i.test(bodyText || '');
    expect(hasAgentRef).toBe(true);
  });
});

// =============================================================================
// Route interception: empty state
// =============================================================================

test.describe('Inbox empty states', () => {
  test('handles empty agent states gracefully', async ({ page }) => {
    // Set up all product mocks with overrides for empty agent and findings data
    await mockProductAPIs(page, {
      '**/api/inbox/agent-states**': { agents: {}, initialSyncCompleted: true },
      '**/api/inbox/findings**': { findings: [], total: 0, page: 1, per_page: 25 },
    });

    await page.goto('/home');
    await waitForAppReady(page);

    // Should render without crashing — either welcome state or empty state
    const bodyText = await page.textContent('body');
    expect(bodyText).toBeTruthy();
    // Should not show an uncaught error
    await expect(page.locator('body')).not.toHaveText(/uncaught|unhandled|cannot read/i);
  });
});

// =============================================================================
// Route interception: error state
// =============================================================================

test.describe('Inbox error states', () => {
  test('handles API errors gracefully', async ({ page }) => {
    // Set up product mocks first (for non-inbox APIs), then override inbox APIs with errors
    await mockProductAPIs(page);
    await interceptWithError(page, '**/api/inbox/agent-states**', 500, 'Internal Server Error');
    await interceptWithError(page, '**/api/inbox/findings**', 500, 'Internal Server Error');

    await page.goto('/home');
    await waitForAppReady(page);

    // Should not crash — should show some error or fallback state
    const bodyText = await page.textContent('body');
    expect(bodyText).toBeTruthy();
    await expect(page.locator('body')).not.toHaveText(/uncaught|unhandled|cannot read/i);
  });
});

// =============================================================================
// Navigation
// =============================================================================

test.describe('Inbox navigation', () => {
  test('can navigate to Outcomes from sidebar', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/home');
    await waitForAppReady(page);

    await page.getByText('Outcomes', { exact: true }).first().click();
    await page.waitForURL(/\/outcomes/);
    expect(page.url()).toContain('/outcomes');
  });
});
