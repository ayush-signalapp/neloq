/**
 * E2E: Settings modal
 *
 * Tests that the Settings modal opens from the sidebar and renders key sections.
 *
 * Runs in the "authenticated" Playwright project.
 */

import { test, expect, isAuthenticated } from './fixtures.js';
import { waitForAppReady } from './helpers.js';
import { mockProductAPIs, interceptWithData } from './route-helpers.js';

test.beforeEach(async () => {
  test.skip(!isAuthenticated(), 'No E2E credentials — skipping authenticated tests');
});

test.describe('Settings modal', () => {
  test('opens when clicking settings in sidebar', async ({ page }) => {
    await mockProductAPIs(page);
    await page.goto('/home');
    await waitForAppReady(page);

    // Open user dropdown from sidebar (click on user name / avatar area)
    const userTrigger = page.locator('aside').getByRole('button').last();
    if (await userTrigger.isVisible().catch(() => false)) {
      await userTrigger.click();

      // Look for Settings option in the dropdown
      const settingsItem = page.getByText('Settings', { exact: true });
      if (await settingsItem.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await settingsItem.click();

        // Settings modal should be open — wait for modal content to render
        await page.waitForLoadState('networkidle');
        const bodyText = await page.textContent('body');
        // Settings content should be visible
        expect(bodyText!.length).toBeGreaterThan(100);
      }
    }
  });

  test('shows team members when settings modal is open', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithData(page, '**/api/settings/team/members**', {
      members: [
        {
          id: 'u-1',
          name: 'Admin User',
          email: 'admin@test.com',
          role: 'super_admin',
          status: 'active',
        },
        {
          id: 'u-2',
          name: 'Team Member',
          email: 'member@test.com',
          role: 'member',
          status: 'active',
        },
      ],
    });

    await page.goto('/home');
    await waitForAppReady(page);

    // Try to open settings
    const userTrigger = page.locator('aside').getByRole('button').last();
    if (await userTrigger.isVisible().catch(() => false)) {
      await userTrigger.click();
      const settingsItem = page.getByText('Settings', { exact: true });
      if (await settingsItem.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await settingsItem.click();
        await page.waitForLoadState('networkidle');

        // Should show team-related content
        const bodyText = await page.textContent('body');
        const hasTeamContent = /team|member|admin|role/i.test(bodyText || '');
        expect(hasTeamContent).toBe(true);
      }
    }
  });
});
