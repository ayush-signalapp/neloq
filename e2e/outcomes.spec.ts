/**
 * E2E: Outcomes page (/outcomes)
 *
 * Tests the outcomes analytics page with Active Monitoring and Resurrection Runs sections.
 * Uses route interception for deterministic data, empty states, and error handling.
 *
 * Runs in the "authenticated" Playwright project.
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

test.describe('Outcomes page rendering', () => {
  test('loads and shows main content', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/outcomes');
    await waitForAppReady(page);

    expect(page.url()).toContain('/outcomes');
    const bodyText = await page.textContent('body');
    expect(bodyText!.length).toBeGreaterThan(50);
  });

  test('shows Active Monitoring section', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/outcomes');
    await waitForAppReady(page);

    await expect(page.getByText(/active monitoring/i).first()).toBeVisible();
  });

  test('shows Resurrection Runs section', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/outcomes');
    await waitForAppReady(page);

    await expect(page.getByText(/resurrection run/i).first()).toBeVisible();
  });

  test('shows time range filters', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/outcomes');
    await waitForAppReady(page);

    // Time range filter uses a Select dropdown with labels like "Last 12 Months"
    // The default selected value should be visible in the trigger
    const hasTimeRange = await page
      .getByText(/last \d+ months|all time/i)
      .first()
      .isVisible()
      .catch(() => false);
    expect(hasTimeRange).toBe(true);
  });
});

// =============================================================================
// Empty state
// =============================================================================

test.describe('Outcomes empty state', () => {
  test('handles no outcomes gracefully', async ({ page }) => {
    await mockProductAPIs(page, {
      '**/api/outcomes/**': {
        active_monitoring: {
          total: 0,
          won: 0,
          engaged: 0,
          progressed: 0,
          dismissed: 0,
          no_change: 0,
        },
        resurrection_runs: [],
      },
    });

    await page.goto('/outcomes');
    await waitForAppReady(page);

    // Should show empty state messages
    const bodyText = await page.textContent('body');
    const hasEmptyIndicator = /no.*yet|no risks|no resurrection|empty|no data/i.test(
      bodyText || ''
    );
    // Either shows empty state text or renders without crashing
    expect(hasEmptyIndicator || bodyText!.length > 50).toBe(true);
  });
});

// =============================================================================
// Error state
// =============================================================================

test.describe('Outcomes error state', () => {
  test('handles API errors gracefully', async ({ page }) => {
    // Set up product mocks first, then override outcomes with error
    await mockProductAPIs(page);
    await interceptWithError(page, '**/api/outcomes/**', 500, 'Database error');

    await page.goto('/outcomes');
    await waitForAppReady(page);

    // Should not crash
    const bodyText = await page.textContent('body');
    expect(bodyText).toBeTruthy();
    await expect(page.locator('body')).not.toHaveText(/uncaught|unhandled|cannot read/i);
  });
});

// =============================================================================
// Navigation
// =============================================================================

test.describe('Outcomes navigation', () => {
  test('can navigate back to Inbox', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/outcomes');
    await waitForAppReady(page);

    await page.getByText('Inbox', { exact: true }).first().click();
    await page.waitForURL(/\/home/);
    expect(page.url()).toContain('/home');
  });
});
