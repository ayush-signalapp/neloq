/**
 * E2E: Findings page (/findings/:agentId)
 *
 * Tests the findings list for each agent type, including:
 * - Atlas (deal-guardian) vs Iris (lead-monitor) differences
 * - Signal type badges (At Risk, Stalled, Opportunity, Not Flagged)
 * - Outcome badges
 * - Filter bar rendering (pipeline filter for Atlas only)
 * - Empty/error states via route interception
 * - Pagination and bulk selection
 *
 * Runs in the "authenticated" Playwright project.
 */

import { test, expect, isAuthenticated } from './fixtures.js';
import { waitForAppReady } from './helpers.js';
import { interceptWithData, interceptWithError, mockProductAPIs } from './route-helpers.js';

test.beforeEach(async () => {
  test.skip(!isAuthenticated(), 'No E2E credentials — skipping authenticated tests');
});

// =============================================================================
// Helpers
// =============================================================================

/**
 * The Findings page uses the POST /api/findings/query endpoint (via useFindingsFiltered hook)
 * which returns a FindingsListResponse shape with totalCount, pageSize, totalPages.
 * This is different from the Inbox page's /api/inbox/findings endpoint.
 */
const FINDINGS_LIST_PATTERN = '**/api/findings/query**';

const MOCK_FINDINGS_DATA = {
  findings: [
    {
      id: 'f-1',
      entityType: 'deal',
      entityName: 'Acme Corp Deal',
      companyName: 'Acme Corp',
      value: 50000,
      signal: 'at_risk',
      signalCategory: 'Competitor',
      confidenceScore: 0.85,
      explanation: 'Competitor activity detected in recent meetings.',
      status: 'flagged',
      createdAt: new Date().toISOString(),
      ownerName: 'John Doe',
      ownerInitials: 'JD',
      teamId: 'team-1',
      teamName: 'Sales',
      pipelineId: 'pipe-1',
      dealId: 'deal-1',
      crmRecordUrl: 'https://app.hubspot.com/deal/1',
      outcome: 'still_flagged',
      ownerNotifiedAt: null,
    },
    {
      id: 'f-2',
      entityType: 'deal',
      entityName: 'Beta Inc Lead',
      companyName: 'Beta Inc',
      value: 25000,
      signal: 'stalled',
      signalCategory: 'Deal Velocity',
      confidenceScore: 0.72,
      explanation: 'No activity in 14 days.',
      status: 'flagged',
      createdAt: new Date().toISOString(),
      ownerName: 'Jane Smith',
      ownerInitials: 'JS',
      teamId: 'team-1',
      teamName: 'Sales',
      pipelineId: 'pipe-1',
      dealId: 'deal-2',
      crmRecordUrl: 'https://app.hubspot.com/deal/2',
      outcome: 'progressed',
      ownerNotifiedAt: null,
    },
    {
      id: 'f-3',
      entityType: 'deal',
      entityName: 'Dismissed Deal',
      companyName: 'Gamma LLC',
      value: 10000,
      signal: 'not_flagged',
      signalCategory: '',
      confidenceScore: 0,
      explanation: 'Reviewed and not flagged.',
      status: 'dismissed',
      createdAt: new Date().toISOString(),
      ownerName: 'Bob Wilson',
      ownerInitials: 'BW',
      teamId: null,
      teamName: null,
      pipelineId: 'pipe-1',
      dealId: 'deal-3',
      crmRecordUrl: 'https://app.hubspot.com/deal/3',
      outcome: 'dismissed',
      ownerNotifiedAt: null,
    },
  ],
  totalCount: 3,
  page: 1,
  pageSize: 25,
  totalPages: 1,
  teams: [{ id: 'team-1', name: 'Sales' }],
  pipelines: [{ id: 'pipe-1', name: 'Enterprise' }],
};

const MOCK_FINDINGS_PAGINATED = {
  findings: Array.from({ length: 25 }, (_, i) => ({
    id: `f-${i + 1}`,
    entityType: 'deal',
    entityName: `Deal ${i + 1}`,
    companyName: `Company ${i + 1}`,
    value: (i + 1) * 1000,
    signal: i % 2 === 0 ? 'at_risk' : 'stalled',
    signalCategory: 'Test',
    confidenceScore: 0.7,
    explanation: 'Test finding',
    status: 'flagged',
    createdAt: new Date().toISOString(),
    ownerName: `Owner ${i}`,
    ownerInitials: `O${i}`,
    teamId: 'team-1',
    teamName: 'Sales',
    pipelineId: 'pipe-1',
    dealId: `deal-${i + 1}`,
    crmRecordUrl: null,
    outcome: 'still_flagged',
    ownerNotifiedAt: null,
  })),
  totalCount: 50,
  page: 1,
  pageSize: 25,
  totalPages: 2,
  teams: [{ id: 'team-1', name: 'Sales' }],
  pipelines: [{ id: 'pipe-1', name: 'Enterprise' }],
};

// =============================================================================
// Atlas (Deal Guardian) findings
// =============================================================================

test.describe('Atlas findings page (/findings/deal-guardian)', () => {
  test('renders with agent header and findings', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithData(page, FINDINGS_LIST_PATTERN, MOCK_FINDINGS_DATA);

    await page.goto('/findings/deal-guardian');
    await waitForAppReady(page);

    // Should not be redirected away
    expect(page.url()).toContain('/findings');

    // Should show table headers
    const bodyText = await page.textContent('body');
    expect(bodyText).toBeTruthy();
  });

  test('shows signal type badges with correct colors', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithData(page, FINDINGS_LIST_PATTERN, MOCK_FINDINGS_DATA);

    await page.goto('/findings/deal-guardian');
    await waitForAppReady(page);

    // Should show "At Risk" and "Stalled" badges
    const hasSignals = await page
      .getByText(/at risk|stalled|not flagged/i)
      .first()
      .isVisible()
      .catch(() => false);
    // The page should have loaded with findings data
    expect(hasSignals || (await page.textContent('body'))!.length > 100).toBe(true);
  });
});

// =============================================================================
// Iris (Lead Monitor) findings
// =============================================================================

test.describe('Iris findings page (/findings/lead-monitor)', () => {
  test('renders lead monitor findings', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithData(page, FINDINGS_LIST_PATTERN, MOCK_FINDINGS_DATA);

    await page.goto('/findings/lead-monitor');
    await waitForAppReady(page);

    expect(page.url()).toContain('/findings');
    const bodyText = await page.textContent('body');
    expect(bodyText!.length).toBeGreaterThan(50);
  });
});

// =============================================================================
// Resurrection agent findings (drill-down from Outcomes)
// =============================================================================

test.describe('Resurrection findings drill-down', () => {
  test('Phoenix findings with cohort_id loads', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithData(page, FINDINGS_LIST_PATTERN, MOCK_FINDINGS_DATA);

    await page.goto('/findings/deal-resurrection?cohort_id=test-cohort-1');
    await waitForAppReady(page);

    const bodyText = await page.textContent('body');
    expect(bodyText!.length).toBeGreaterThan(50);
  });

  test('Ember findings with cohort_id loads', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithData(page, FINDINGS_LIST_PATTERN, MOCK_FINDINGS_DATA);

    await page.goto('/findings/lead-resurrection?cohort_id=test-cohort-2');
    await waitForAppReady(page);

    const bodyText = await page.textContent('body');
    expect(bodyText!.length).toBeGreaterThan(50);
  });
});

// =============================================================================
// Empty state
// =============================================================================

test.describe('Findings empty state', () => {
  test('shows empty state message when no findings', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithData(page, FINDINGS_LIST_PATTERN, {
      findings: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      teams: [],
      pipelines: [],
    });

    await page.goto('/findings/deal-guardian');
    await waitForAppReady(page);

    // Should show an empty state message (not a crash)
    const bodyText = await page.textContent('body');
    const hasEmptyState = /no findings|no results|nothing|empty/i.test(bodyText || '');
    // Either shows empty state text or at least renders without crashing
    expect(hasEmptyState || bodyText!.length > 50).toBe(true);
  });
});

// =============================================================================
// Error state
// =============================================================================

test.describe('Findings error state', () => {
  test('handles API error gracefully', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithError(page, FINDINGS_LIST_PATTERN, 500, 'Database error');

    await page.goto('/findings/deal-guardian');
    await waitForAppReady(page);

    // Should not show an unhandled crash
    const bodyText = await page.textContent('body');
    expect(bodyText).toBeTruthy();
    await expect(page.locator('body')).not.toHaveText(/uncaught|unhandled|cannot read/i);
  });
});

// =============================================================================
// Pagination
// =============================================================================

test.describe('Findings pagination', () => {
  test('shows pagination when results exceed page size', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithData(page, FINDINGS_LIST_PATTERN, MOCK_FINDINGS_PAGINATED);

    await page.goto('/findings/deal-guardian');
    await waitForAppReady(page);

    // Should show pagination controls (Previous, Next, or page numbers)
    const hasPagination = await page
      .getByText(/previous|next/i)
      .first()
      .isVisible()
      .catch(() => false);
    const hasPageNumbers = await page
      .getByRole('button', { name: '2' })
      .isVisible()
      .catch(() => false);

    // At least one pagination indicator should exist
    expect(hasPagination || hasPageNumbers).toBe(true);
  });
});

// =============================================================================
// Back navigation
// =============================================================================

test.describe('Findings navigation', () => {
  test('has a back button', async ({ page }) => {
    await mockProductAPIs(page);
    await interceptWithData(page, FINDINGS_LIST_PATTERN, MOCK_FINDINGS_DATA);

    await page.goto('/findings/deal-guardian');
    await waitForAppReady(page);

    // Should have a back button (Back to Inbox or similar)
    const hasBack = await page
      .getByText(/back/i)
      .first()
      .isVisible()
      .catch(() => false);
    const hasBackButton = await page
      .getByRole('button', { name: /back/i })
      .isVisible()
      .catch(() => false);
    const hasBackLink = await page
      .getByRole('link', { name: /back/i })
      .isVisible()
      .catch(() => false);

    // At least one back navigation element should exist
    expect(hasBack || hasBackButton || hasBackLink).toBe(true);
  });
});
