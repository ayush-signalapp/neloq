/**
 * Route interception utilities for Playwright E2E tests.
 *
 * These helpers mock API responses so tests can exercise specific UI states
 * (empty data, error responses, specific data shapes) without depending on
 * real backend state.
 *
 * Usage:
 *
 *   // Return specific data for an API call
 *   await interceptWithData(page, AGENT_STATES_PATTERN, { agents: [] });
 *
 *   // Simulate a 500 error
 *   await interceptWithError(page, FINDINGS_PATTERN, 500, 'DB error');
 *
 *   // Set up multiple interceptions at once
 *   await interceptMultiple(page, [
 *     { pattern: AGENT_STATES_PATTERN, data: mockAgentStates },
 *     { pattern: FINDINGS_PATTERN, data: mockFindings },
 *   ]);
 */

import type { Page, Route } from '@playwright/test';

// =============================================================================
// Core interception helpers
// =============================================================================

/**
 * Intercept an API route and return specific JSON data.
 */
export async function interceptWithData(
  page: Page,
  pattern: string,
  data: unknown,
  options?: { status?: number; headers?: Record<string, string> }
): Promise<void> {
  await page.route(pattern, (route: Route) => {
    route.fulfill({
      status: options?.status ?? 200,
      contentType: 'application/json',
      headers: options?.headers,
      body: JSON.stringify(data),
    });
  });
}

/**
 * Intercept an API route and return an error response.
 */
export async function interceptWithError(
  page: Page,
  pattern: string,
  status: number = 500,
  errorMessage: string = 'Internal Server Error'
): Promise<void> {
  await page.route(pattern, (route: Route) => {
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify({ error: errorMessage }),
    });
  });
}

/**
 * Intercept an API route and return empty data (empty array or null).
 */
export async function interceptWithEmpty(
  page: Page,
  pattern: string,
  shape: 'array' | 'null' | 'object' = 'array'
): Promise<void> {
  const emptyBodies: Record<string, unknown> = {
    array: [],
    null: null,
    object: {},
  };

  await page.route(pattern, (route: Route) => {
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(emptyBodies[shape]),
    });
  });
}

interface RouteInterception {
  pattern: string;
  data?: unknown;
  status?: number;
  error?: string;
}

/**
 * Set up multiple route interceptions at once.
 * If `error` is provided, returns an error response. Otherwise uses `data`.
 */
export async function interceptMultiple(page: Page, routes: RouteInterception[]): Promise<void> {
  for (const route of routes) {
    if (route.error) {
      await interceptWithError(page, route.pattern, route.status ?? 500, route.error);
    } else {
      await interceptWithData(page, route.pattern, route.data, { status: route.status });
    }
  }
}

// =============================================================================
// Pre-configured mock sets for common scenarios
// =============================================================================

/**
 * Mock all onboarding-related APIs with successful responses.
 * Use this to simulate completing onboarding via route interception.
 */
export async function mockOnboardingAPIs(page: Page): Promise<void> {
  // CRM integration status — already connected
  await interceptWithData(page, '**/api/integrations/status**', {
    connected: true,
    provider: 'hubspot',
    status: 'active',
  });

  // HubSpot pipelines
  await interceptWithData(page, '**/api/hubspot/pipelines**', {
    pipelines: [
      { id: 'pipe-1', label: 'Sales Pipeline', stages: [{ id: 's1', label: 'Prospecting' }] },
    ],
  });

  // Import scope / analysis
  await interceptWithData(page, '**/api/onboarding/analysis**', {
    total_contacts: 500,
    total_deals: 200,
    status: 'completed',
  });

  // Agent configurations
  await interceptWithData(page, '**/api/agents/configurations**', {
    configurations: [
      { id: 'ac-1', agent_type: 'deal_guardian', enabled: true },
      { id: 'ac-2', agent_type: 'lead_monitor', enabled: true },
      { id: 'ac-3', agent_type: 'deal_resurrection', enabled: true },
      { id: 'ac-4', agent_type: 'lead_resurrection', enabled: true },
    ],
  });

  // Workspace settings update (advancing onboarding step)
  await interceptWithData(page, '**/api/settings/workspace**', { success: true });

  // Complete signup / auth refresh
  await interceptWithData(page, '**/api/auth/complete-signup**', {
    workspace_id: 'ws-test',
    user_id: 'u-test',
    onboarding_step: 'completed',
    already_exists: true,
  });
}

/**
 * Default mocks for product pages (sensible defaults with real-looking data).
 * Callers can override individual routes afterward.
 */
export async function mockProductAPIs(
  page: Page,
  overrides?: Record<string, unknown>
): Promise<void> {
  const defaults: Record<string, unknown> = {
    '**/api/inbox/agent-states**': {
      initialSyncCompleted: true,
      agents: {
        'deal-guardian': {
          hasConfig: true,
          status: 'LIVE',
          runState: 'idle',
          lastRun: new Date().toISOString(),
          metrics: {
            totalFindings: 12,
            atRiskCount: 5,
            stalledCount: 3,
            totalValue: 120000,
            currency: 'USD',
          },
          topInsight: { text: '5 deals showing competitor activity', priority: 'high' },
        },
        'lead-monitor': {
          hasConfig: true,
          status: 'LIVE',
          runState: 'idle',
          lastRun: new Date().toISOString(),
          metrics: {
            totalFindings: 8,
            atRiskCount: 2,
            stalledCount: 4,
            totalValue: 80000,
            currency: 'USD',
          },
          topInsight: { text: '2 leads going cold this week', priority: 'medium' },
        },
        'deal-resurrection': {
          hasConfig: true,
          status: 'Manual',
          runState: 'idle',
          lastRun: new Date().toISOString(),
          metrics: {
            totalFindings: 0,
            atRiskCount: 0,
            stalledCount: 0,
            totalValue: 0,
            currency: 'USD',
          },
          topInsight: { text: 'No resurrection runs yet', priority: 'low' },
        },
        'lead-resurrection': {
          hasConfig: true,
          status: 'Manual',
          runState: 'idle',
          lastRun: new Date().toISOString(),
          metrics: {
            totalFindings: 0,
            atRiskCount: 0,
            stalledCount: 0,
            totalValue: 0,
            currency: 'USD',
          },
          topInsight: { text: 'No resurrection runs yet', priority: 'low' },
        },
      },
    },
    // Inbox page uses /api/inbox/findings (useFindings hook)
    '**/api/inbox/findings**': {
      findings: [
        {
          id: 'f-1',
          entityType: 'deal',
          entityName: 'Acme Corp Deal',
          value: 50000,
          signalCategory: 'Competitor',
          aiDescription: 'Competitor activity detected.',
          flaggedAt: new Date().toISOString(),
          pipelineId: 'pipe-1',
        },
        {
          id: 'f-2',
          entityType: 'deal',
          entityName: 'Beta Inc Deal',
          value: 25000,
          signalCategory: 'Deal Velocity',
          aiDescription: 'No activity in 14 days.',
          flaggedAt: new Date().toISOString(),
          pipelineId: 'pipe-1',
        },
      ],
      overallMetrics: {
        atRiskCount: 2,
        stalledCount: 1,
        resurfaceCount: 0,
        atRiskValue: 50000,
        stalledValue: 25000,
        resurfaceValue: 0,
      },
      filteredMetrics: {
        atRiskCount: 2,
        stalledCount: 1,
        resurfaceCount: 0,
        atRiskValue: 50000,
        stalledValue: 25000,
        resurfaceValue: 0,
      },
      teams: [{ id: 'team-1', name: 'Sales' }],
      pipelines: [{ id: 'pipe-1', name: 'Enterprise' }],
    },
    // Findings page uses POST /api/findings/query (useFindingsFiltered hook)
    // Also keep /api/findings/list for backward compatibility with any remaining callers.
    '**/api/findings/query**': {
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
          explanation: 'Competitor activity detected.',
          status: 'flagged',
          createdAt: new Date().toISOString(),
          ownerName: 'John Doe',
          ownerInitials: 'JD',
          teamId: 'team-1',
          teamName: 'Sales',
          pipelineId: 'pipe-1',
          dealId: 'deal-1',
          crmRecordUrl: null,
          outcome: 'still_flagged',
          ownerNotifiedAt: null,
        },
        {
          id: 'f-2',
          entityType: 'deal',
          entityName: 'Beta Inc Deal',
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
          crmRecordUrl: null,
          outcome: 'progressed',
          ownerNotifiedAt: null,
        },
      ],
      totalCount: 2,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      teams: [{ id: 'team-1', name: 'Sales' }],
      pipelines: [{ id: 'pipe-1', name: 'Enterprise' }],
    },
    '**/api/outcomes/**': {
      active_monitoring: {
        total: 20,
        won: 5,
        engaged: 8,
        progressed: 4,
        dismissed: 2,
        no_change: 1,
      },
      resurrection_runs: [],
    },
    '**/api/settings/team/members**': {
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
    },
    // Settings team (for useCrmFilterOptions owner dropdown)
    '**/api/settings/team': {
      members: [
        {
          id: 'u-1',
          email: 'admin@test.com',
          full_name: 'Admin User',
          role: 'super_admin',
          status: 'active',
          avatar_url: null,
          crm_id: 'crm-1',
          last_active_at: null,
        },
        {
          id: 'u-2',
          email: 'member@test.com',
          full_name: 'Team Member',
          role: 'member',
          status: 'active',
          avatar_url: null,
          crm_id: 'crm-2',
          last_active_at: null,
        },
      ],
      crm_users: [],
    },
    // Settings agents + calibration (for useCrmFilterOptions dynamic options)
    '**/api/settings/agents**': { configurations: [], agent_types: [] },
    '**/api/onboarding/get-calibration-data**': {
      pipelines: [],
      lead_statuses: [],
      lead_attributes: [],
    },
    '**/api/agents/configurations**': {
      configurations: [
        { id: 'ac-1', agent_type: 'deal_guardian', enabled: true },
        { id: 'ac-2', agent_type: 'lead_monitor', enabled: true },
        { id: 'ac-3', agent_type: 'deal_resurrection', enabled: true },
        { id: 'ac-4', agent_type: 'lead_resurrection', enabled: true },
      ],
    },
    // Mock complete-signup to prevent AuthContext from hitting the real API
    // on session refresh. Without this, authenticated pages may trigger a real
    // complete-signup call that could fail or be slow in CI.
    '**/api/auth/complete-signup**': {
      workspace_id: 'ws-test',
      user_id: 'u-test',
      onboarding_step: 'completed',
      already_exists: true,
    },
  };

  // Merge defaults with any overrides
  const merged = { ...defaults, ...overrides };

  for (const [pattern, data] of Object.entries(merged)) {
    await interceptWithData(page, pattern, data);
  }
}
