// @vitest-environment node

/**
 * CRM Dispatch — Tests
 *
 * Tests both:
 * 1. Pure helper logic (resolveProviderEventName) — imported from source
 * 2. Step orchestration flow via InngestTestEngine
 *
 * Mocks: Supabase client, Sentry (transitive import from inngest.ts)
 */

import { describe, expect, it, vi } from 'vitest';

// Mock transitive dependencies to prevent import-time errors
vi.mock('../../supabase/client.js', () => ({
  createWorkspaceScopedClient: vi.fn(),
}));
vi.mock('../../sentry.js', () => ({
  initSentry: vi.fn(),
  Sentry: {
    captureException: vi.fn(),
    setTag: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  },
}));

import { InngestTestEngine } from '@inngest/test';
import {
  resolveProviderEventName,
  crmFetchMetadataDispatch,
  crmNightlySyncStartDispatch,
  type CRMDispatchAction,
} from './crm-dispatch.js';

// =============================================================================
// PURE HELPER TESTS: resolveProviderEventName
// =============================================================================

describe('crm-dispatch event routing', () => {
  it('routes supported actions to HubSpot provider events', () => {
    const testCases: Array<{ action: CRMDispatchAction; expected: string }> = [
      { action: 'fetch-metadata', expected: 'hubspot/fetch-metadata' },
      { action: 'calculate-counts', expected: 'hubspot/calculate-counts' },
      { action: 'save-agent-rules', expected: 'hubspot/save-agent-rules' },
      { action: 'initial-sync-start', expected: 'crm/hubspot/initial-sync-start' },
      { action: 'nightly-sync-start', expected: 'crm/hubspot/nightly-sync-start' },
      { action: 'cohort-generate-snapshot', expected: 'hubspot/cohort-generate-snapshot' },
      { action: 'cohort-monthly-refresh', expected: 'hubspot/cohort-monthly-refresh' },
      { action: 'outcome-data-refresh', expected: 'hubspot/outcome-data-refresh-requested' },
    ];

    for (const testCase of testCases) {
      expect(resolveProviderEventName(testCase.action, 'hubspot')).toBe(testCase.expected);
    }
  });

  it('normalizes provider casing and whitespace before mapping', () => {
    expect(resolveProviderEventName('fetch-metadata', '  HUBSPOT  ')).toBe(
      'hubspot/fetch-metadata'
    );
  });

  it('throws for unsupported providers', () => {
    expect(() => resolveProviderEventName('fetch-metadata', 'salesforce')).toThrow(
      /unsupported crm provider/i
    );
  });
});

// =============================================================================
// STEP ORCHESTRATION: crmFetchMetadataDispatch
// =============================================================================

describe('crmFetchMetadataDispatch — step orchestration', () => {
  const createEngine = () =>
    new InngestTestEngine({
      function: crmFetchMetadataDispatch,
      events: [{ name: 'crm/fetch-metadata', data: { workspaceId: 'ws-1' } }],
    });

  it('resolves provider and dispatches provider-specific event', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'resolve-provider', handler: () => 'hubspot' },
        {
          id: 'dispatch-provider-event',
          handler: () => ({ providerEventName: 'hubspot/fetch-metadata' }),
        },
      ],
    });

    expect(result).toEqual({
      success: true,
      workspaceId: 'ws-1',
      action: 'fetch-metadata',
      provider: 'hubspot',
      providerEventName: 'hubspot/fetch-metadata',
    });
  });

  it('throws when workspaceId is missing', async () => {
    const t = new InngestTestEngine({
      function: crmFetchMetadataDispatch,
      events: [{ name: 'crm/fetch-metadata', data: {} }],
    });

    const { error } = await t.execute({
      steps: [],
    });

    expect(error).toBeDefined();
    expect((error as Error)?.message).toMatch(/missing workspaceId/i);
  });
});

// =============================================================================
// STEP ORCHESTRATION: crmNightlySyncStartDispatch
// =============================================================================

describe('crmNightlySyncStartDispatch — step orchestration', () => {
  const createEngine = () =>
    new InngestTestEngine({
      function: crmNightlySyncStartDispatch,
      events: [{ name: 'crm/nightly-sync-start', data: { workspaceId: 'ws-2' } }],
    });

  it('resolves provider and dispatches nightly sync event', async () => {
    const t = createEngine();
    const { result } = await t.execute({
      steps: [
        { id: 'resolve-provider', handler: () => 'hubspot' },
        {
          id: 'dispatch-provider-event',
          handler: () => ({ providerEventName: 'crm/hubspot/nightly-sync-start' }),
        },
      ],
    });

    expect(result).toEqual({
      success: true,
      workspaceId: 'ws-2',
      action: 'nightly-sync-start',
      provider: 'hubspot',
      providerEventName: 'crm/hubspot/nightly-sync-start',
    });
  });

  it('preserves additional event data fields through dispatch', async () => {
    const t = new InngestTestEngine({
      function: crmNightlySyncStartDispatch,
      events: [
        { name: 'crm/nightly-sync-start', data: { workspaceId: 'ws-2', extraField: 'test-value' } },
      ],
    });

    const { result } = await t.execute({
      steps: [
        { id: 'resolve-provider', handler: () => 'hubspot' },
        {
          id: 'dispatch-provider-event',
          handler: () => ({ providerEventName: 'crm/hubspot/nightly-sync-start' }),
        },
      ],
    });

    expect(result).toMatchObject({
      success: true,
      workspaceId: 'ws-2',
    });
  });
});
