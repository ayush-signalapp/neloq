/**
 * Tests for Resurrection Run Email Templates
 *
 * Verifies HTML generation, subject lines, and edge cases for:
 * - Success email (to user who triggered the run)
 * - Failure email (to user)
 * - Team alert email (internal, on failure)
 */

import { describe, expect, it } from 'vitest';
import {
  generateRunCompletedEmailHtml,
  generateRunCompletedSubject,
  generateRunFailedEmailHtml,
  generateRunFailedSubject,
  generateTeamAlertEmailHtml,
  generateTeamAlertSubject,
  type RunCompletedEmailParams,
  type RunFailedEmailParams,
  type TeamAlertEmailParams,
} from './resurrection-run';

// =============================================================================
// Subject Lines
// =============================================================================

describe('Subject line generation', () => {
  it('generates correct success subject for Phoenix', () => {
    expect(generateRunCompletedSubject('Phoenix')).toBe('Phoenix Run Completed');
  });

  it('generates correct success subject for Ember', () => {
    expect(generateRunCompletedSubject('Ember')).toBe('Ember Run Completed');
  });

  it('generates correct failure subject for Phoenix', () => {
    expect(generateRunFailedSubject('Phoenix')).toBe('Phoenix Run Failure');
  });

  it('generates correct failure subject for Ember', () => {
    expect(generateRunFailedSubject('Ember')).toBe('Ember Run Failure');
  });

  it('generates correct team alert subject', () => {
    expect(generateTeamAlertSubject('Phoenix', 'Closed Lost Q4')).toBe(
      '[Alert] Phoenix Run Failed — Closed Lost Q4'
    );
  });

  it('generates correct team alert subject for Ember', () => {
    expect(generateTeamAlertSubject('Ember', 'Stale Leads Jan')).toBe(
      '[Alert] Ember Run Failed — Stale Leads Jan'
    );
  });
});

// =============================================================================
// Success Email HTML
// =============================================================================

describe('generateRunCompletedEmailHtml', () => {
  const baseParams: RunCompletedEmailParams = {
    recipientName: 'Ayush',
    agentName: 'Phoenix',
    cohortName: 'Closed Lost Q4 2025',
    opportunitiesFound: 12,
    reviewUrl: 'https://app.neloq.com/findings/deal-resurrection?cohort_id=abc-123',
  };

  it('includes the recipient name', () => {
    const html = generateRunCompletedEmailHtml(baseParams);
    expect(html).toContain('Hi Ayush,');
  });

  it('includes the cohort name', () => {
    const html = generateRunCompletedEmailHtml(baseParams);
    expect(html).toContain('Closed Lost Q4 2025');
  });

  it('includes the opportunities count with plural', () => {
    const html = generateRunCompletedEmailHtml(baseParams);
    expect(html).toContain('12 opportunities');
  });

  it('uses singular "opportunity" when count is 1', () => {
    const html = generateRunCompletedEmailHtml({ ...baseParams, opportunitiesFound: 1 });
    expect(html).toContain('1 opportunity');
    expect(html).not.toContain('1 opportunities');
  });

  it('handles 0 opportunities', () => {
    const html = generateRunCompletedEmailHtml({ ...baseParams, opportunitiesFound: 0 });
    expect(html).toContain('0 opportunities');
  });

  it('includes the Review Findings CTA button with correct URL', () => {
    const html = generateRunCompletedEmailHtml(baseParams);
    expect(html).toContain('Review Findings');
    expect(html).toContain('https://app.neloq.com/findings/deal-resurrection?cohort_id=abc-123');
  });

  it('signs off as the agent name', () => {
    const html = generateRunCompletedEmailHtml(baseParams);
    expect(html).toContain('Best,');
    expect(html).toContain('Phoenix');
  });

  it('signs off as Ember when agent is Ember', () => {
    const html = generateRunCompletedEmailHtml({ ...baseParams, agentName: 'Ember' });
    expect(html).toContain('Ember');
  });

  it('falls back to "there" when recipient name is empty', () => {
    const html = generateRunCompletedEmailHtml({ ...baseParams, recipientName: '' });
    expect(html).toContain('Hi there,');
  });

  it('includes Neloq branding header', () => {
    const html = generateRunCompletedEmailHtml(baseParams);
    expect(html).toContain('Neloq');
    expect(html).toContain('Revenue Intelligence');
  });

  it('is valid HTML with doctype', () => {
    const html = generateRunCompletedEmailHtml(baseParams);
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('</html>');
  });

  it('includes email footer with trigger context', () => {
    const html = generateRunCompletedEmailHtml(baseParams);
    expect(html).toContain('you triggered a Phoenix run on Neloq');
  });
});

// =============================================================================
// Failure Email HTML
// =============================================================================

describe('generateRunFailedEmailHtml', () => {
  const baseParams: RunFailedEmailParams = {
    recipientName: 'Priya',
    agentName: 'Ember',
    cohortName: 'Stale Leads January 2026',
  };

  it('includes the recipient name', () => {
    const html = generateRunFailedEmailHtml(baseParams);
    expect(html).toContain('Hi Priya,');
  });

  it('includes the cohort name in failure message', () => {
    const html = generateRunFailedEmailHtml(baseParams);
    expect(html).toContain('Stale Leads January 2026');
  });

  it('includes reassurance about team notification', () => {
    const html = generateRunFailedEmailHtml(baseParams);
    expect(html).toContain("I've notified Neloq team about the failed run");
    expect(html).toContain('Someone will reach out to you soon');
  });

  it('does NOT include a Review Findings button', () => {
    const html = generateRunFailedEmailHtml(baseParams);
    expect(html).not.toContain('Review Findings');
  });

  it('signs off as the agent name', () => {
    const html = generateRunFailedEmailHtml(baseParams);
    expect(html).toContain('Best,');
    expect(html).toContain('Ember');
  });

  it('falls back to "there" when recipient name is empty', () => {
    const html = generateRunFailedEmailHtml({ ...baseParams, recipientName: '' });
    expect(html).toContain('Hi there,');
  });

  it('includes Neloq branding header', () => {
    const html = generateRunFailedEmailHtml(baseParams);
    expect(html).toContain('Neloq');
    expect(html).toContain('Revenue Intelligence');
  });

  it('is valid HTML with doctype', () => {
    const html = generateRunFailedEmailHtml(baseParams);
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('</html>');
  });

  it('includes email footer with trigger context', () => {
    const html = generateRunFailedEmailHtml(baseParams);
    expect(html).toContain('you triggered a Ember run on Neloq');
  });

  it('works with Phoenix agent name', () => {
    const html = generateRunFailedEmailHtml({ ...baseParams, agentName: 'Phoenix' });
    expect(html).toContain('Phoenix');
    expect(html).toContain('you triggered a Phoenix run on Neloq');
  });
});

// =============================================================================
// Team Alert Email HTML
// =============================================================================

describe('generateTeamAlertEmailHtml', () => {
  const baseParams: TeamAlertEmailParams = {
    agentName: 'Phoenix',
    cohortName: 'Closed Lost Q4 2025',
    workspaceId: 'ws-abc-123',
    agentRunId: 'run-def-456',
  };

  it('includes the agent name in header', () => {
    const html = generateTeamAlertEmailHtml(baseParams);
    expect(html).toContain('Phoenix Run Failed');
  });

  it('includes all context fields', () => {
    const html = generateTeamAlertEmailHtml(baseParams);
    expect(html).toContain('Phoenix');
    expect(html).toContain('Closed Lost Q4 2025');
    expect(html).toContain('ws-abc-123');
    expect(html).toContain('run-def-456');
  });

  it('includes field labels', () => {
    const html = generateTeamAlertEmailHtml(baseParams);
    expect(html).toContain('Agent');
    expect(html).toContain('Cohort');
    expect(html).toContain('Workspace ID');
    expect(html).toContain('Agent Run ID');
  });

  it('works with Ember agent name', () => {
    const html = generateTeamAlertEmailHtml({ ...baseParams, agentName: 'Ember' });
    expect(html).toContain('Ember Run Failed');
  });

  it('is valid HTML with doctype', () => {
    const html = generateTeamAlertEmailHtml(baseParams);
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('</html>');
  });
});
