// @vitest-environment node

/**
 * Resurrection Run Notifier — Tests
 *
 * Tests both:
 * 1. Pure helper logic (imported from source, not replicated)
 * 2. Step orchestration flow via InngestTestEngine
 *
 * Mocks: Supabase client, Sentry, sendEmail, app-url (transitive imports)
 */

import { describe, expect, it, vi } from 'vitest';

// Mock transitive dependencies to prevent import-time errors
vi.mock('../../../../supabase/client.js', () => ({
  createWorkspaceScopedClient: vi.fn(),
}));
vi.mock('../../../../sentry.js', () => ({
  initSentry: vi.fn(),
  Sentry: {
    captureException: vi.fn(),
    setTag: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('../../../../email/resend.js', () => ({
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock('../../../../shared/app-url.js', () => ({
  getAppBaseUrl: () => 'https://app.neloq.com',
}));
vi.mock('../../../../email/templates/resurrection-run.js', () => ({
  generateRunCompletedEmailHtml: vi.fn(() => '<html>completed</html>'),
  generateRunCompletedSubject: vi.fn(() => 'Run completed'),
  generateRunFailedEmailHtml: vi.fn(() => '<html>failed</html>'),
  generateRunFailedSubject: vi.fn(() => 'Run failed'),
  generateTeamAlertEmailHtml: vi.fn(() => '<html>alert</html>'),
  generateTeamAlertSubject: vi.fn(() => 'Team alert'),
}));

import { InngestTestEngine } from '@inngest/test';
import {
  getAgentName,
  getAgentRouteId,
  buildUserEmailIdempotencyKey,
  buildTeamAlertIdempotencyKey,
  buildReviewUrl,
  resurrectionRunNotifier,
} from './resurrection-run-notifier.js';

// =============================================================================
// PURE HELPER TESTS: getAgentName
// =============================================================================

describe('getAgentName', () => {
  it('returns Phoenix for deal_resurrection', () => {
    expect(getAgentName('deal_resurrection')).toBe('Phoenix');
  });

  it('returns Ember for lead_resurrection', () => {
    expect(getAgentName('lead_resurrection')).toBe('Ember');
  });

  it('returns Ember as default for null', () => {
    expect(getAgentName(null)).toBe('Ember');
  });

  it('returns Ember for unknown agent type', () => {
    expect(getAgentName('unknown')).toBe('Ember');
  });
});

// =============================================================================
// PURE HELPER TESTS: getAgentRouteId
// =============================================================================

describe('getAgentRouteId', () => {
  it('returns deal-resurrection for deal_resurrection', () => {
    expect(getAgentRouteId('deal_resurrection')).toBe('deal-resurrection');
  });

  it('returns lead-resurrection for lead_resurrection', () => {
    expect(getAgentRouteId('lead_resurrection')).toBe('lead-resurrection');
  });

  it('returns lead-resurrection for null', () => {
    expect(getAgentRouteId(null)).toBe('lead-resurrection');
  });
});

// =============================================================================
// PURE HELPER TESTS: buildReviewUrl
// =============================================================================

describe('buildReviewUrl', () => {
  it('constructs correct URL for Phoenix', () => {
    const url = buildReviewUrl('https://app.neloq.com', 'deal-resurrection', 'cohort-abc-123');
    expect(url).toBe(
      'https://app.neloq.com/findings/deal-resurrection?cohort_id=cohort-abc-123&signal=opportunities'
    );
  });

  it('constructs correct URL for Ember', () => {
    const url = buildReviewUrl('https://app.neloq.com', 'lead-resurrection', 'cohort-xyz-789');
    expect(url).toBe(
      'https://app.neloq.com/findings/lead-resurrection?cohort_id=cohort-xyz-789&signal=opportunities'
    );
  });

  it('works with localhost for dev', () => {
    const url = buildReviewUrl('http://localhost:3000', 'deal-resurrection', 'test-id');
    expect(url).toBe(
      'http://localhost:3000/findings/deal-resurrection?cohort_id=test-id&signal=opportunities'
    );
  });

  it('handles null cohort ID', () => {
    const url = buildReviewUrl('https://app.neloq.com', 'deal-resurrection', null);
    expect(url).toBe(
      'https://app.neloq.com/findings/deal-resurrection?cohort_id=null&signal=opportunities'
    );
  });
});

// =============================================================================
// PURE HELPER TESTS: Idempotency Keys
// =============================================================================

describe('idempotency key construction', () => {
  it('builds deterministic completed user key', () => {
    expect(buildUserEmailIdempotencyKey('run-123', true)).toBe(
      'resurrection-run-notifier:user:completed:run-123'
    );
  });

  it('builds deterministic failed user key', () => {
    expect(buildUserEmailIdempotencyKey('run-123', false)).toBe(
      'resurrection-run-notifier:user:failed:run-123'
    );
  });

  it('builds deterministic failed team alert key', () => {
    expect(buildTeamAlertIdempotencyKey('run-123')).toBe(
      'resurrection-run-notifier:team-alert:failed:run-123'
    );
  });
});

// =============================================================================
// PURE HELPER TESTS: End-to-end flow simulation
// =============================================================================

describe('End-to-end flow simulation', () => {
  it('Phoenix success flow produces correct email params', () => {
    const context = {
      agentType: 'deal_resurrection' as const,
      resurrectionCohortId: 'cohort-abc',
    };

    const agentName = getAgentName(context.agentType);
    const routeId = getAgentRouteId(context.agentType);
    const reviewUrl = buildReviewUrl(
      'https://app.neloq.com',
      routeId,
      context.resurrectionCohortId
    );

    expect(agentName).toBe('Phoenix');
    expect(routeId).toBe('deal-resurrection');
    expect(reviewUrl).toBe(
      'https://app.neloq.com/findings/deal-resurrection?cohort_id=cohort-abc&signal=opportunities'
    );
  });

  it('Ember failure flow defaults agent name correctly', () => {
    const agentType: string | null = null;
    expect(getAgentName(agentType)).toBe('Ember');
  });
});

// =============================================================================
// STEP ORCHESTRATION: resurrectionRunNotifier
// =============================================================================

describe('resurrectionRunNotifier — step orchestration', () => {
  it('skips when workspaceId is missing', async () => {
    const t = new InngestTestEngine({
      function: resurrectionRunNotifier,
      events: [
        { name: 'resurrection/run-completed', data: { workspaceId: '', agentRunId: 'run-1' } },
      ],
    });

    const { result } = await t.execute({ steps: [] });

    expect(result).toEqual({ skipped: true, reason: 'missing-identifiers' });
  });

  it('skips when agentRunId is missing', async () => {
    const t = new InngestTestEngine({
      function: resurrectionRunNotifier,
      events: [{ name: 'resurrection/run-completed', data: { workspaceId: 'ws-1' } }],
    });

    const { result } = await t.execute({ steps: [] });

    expect(result).toEqual({ skipped: true, reason: 'missing-identifiers' });
  });

  it('skips when context fetch returns null (no triggered user)', async () => {
    const t = new InngestTestEngine({
      function: resurrectionRunNotifier,
      events: [
        { name: 'resurrection/run-completed', data: { workspaceId: 'ws-1', agentRunId: 'run-1' } },
      ],
    });

    const { result } = await t.execute({
      steps: [{ id: 'fetch-context', handler: () => null }],
    });

    expect(result).toEqual({ skipped: true, reason: 'no-triggered-user' });
  });

  it('sends user email on completed event and returns success', async () => {
    const t = new InngestTestEngine({
      function: resurrectionRunNotifier,
      events: [
        {
          name: 'resurrection/run-completed',
          data: {
            workspaceId: 'ws-1',
            agentRunId: 'run-1',
            resurrectionCohortId: 'cohort-1',
            agentType: 'deal_resurrection',
          },
        },
      ],
    });

    const { result } = await t.execute({
      steps: [
        {
          id: 'fetch-context',
          handler: () => ({
            userEmail: 'user@example.com',
            userName: 'Test User',
            cohortName: 'Closed Lost Q4',
            findingsCreated: 5,
            resurrectionCohortId: 'cohort-1',
            agentType: 'deal_resurrection',
          }),
        },
        { id: 'send-user-email', handler: () => undefined },
      ],
    });

    expect(result).toEqual({
      success: true,
      type: 'completed',
      agentRunId: 'run-1',
      emailSentTo: 'user@example.com',
    });
  });

  it('sends user email AND team alert on failed event', async () => {
    const t = new InngestTestEngine({
      function: resurrectionRunNotifier,
      events: [
        {
          name: 'resurrection/run-failed',
          data: {
            workspaceId: 'ws-1',
            agentRunId: 'run-1',
            resurrectionCohortId: 'cohort-1',
            agentType: null,
          },
        },
      ],
    });

    const { result } = await t.execute({
      steps: [
        {
          id: 'fetch-context',
          handler: () => ({
            userEmail: 'user@example.com',
            userName: 'Test User',
            cohortName: 'Closed Lost Q4',
            findingsCreated: 0,
            resurrectionCohortId: 'cohort-1',
            agentType: 'lead_resurrection',
          }),
        },
        { id: 'send-user-email', handler: () => undefined },
        { id: 'send-team-alert', handler: () => undefined },
      ],
    });

    expect(result).toEqual({
      success: true,
      type: 'failed',
      agentRunId: 'run-1',
      emailSentTo: 'user@example.com',
    });
  });

  it('does NOT send team alert on completed event (only failed)', async () => {
    const t = new InngestTestEngine({
      function: resurrectionRunNotifier,
      events: [
        {
          name: 'resurrection/run-completed',
          data: {
            workspaceId: 'ws-1',
            agentRunId: 'run-1',
            agentType: 'deal_resurrection',
          },
        },
      ],
    });

    const { result, ctx } = await t.execute({
      steps: [
        {
          id: 'fetch-context',
          handler: () => ({
            userEmail: 'user@example.com',
            userName: 'Test User',
            cohortName: 'Test Cohort',
            findingsCreated: 3,
            resurrectionCohortId: 'cohort-1',
            agentType: 'deal_resurrection',
          }),
        },
        { id: 'send-user-email', handler: () => undefined },
      ],
    });

    // Should not have called send-team-alert step
    expect(result).toMatchObject({ success: true, type: 'completed' });
    // The step names that were executed should NOT include 'send-team-alert'
    const stepRunCalls = (ctx.step.run as any).mock?.calls || [];
    const stepNames = stepRunCalls.map((call: any[]) => call[0]);
    expect(stepNames).not.toContain('send-team-alert');
  });
});
