/**
 * Shared test utilities for Inngest function tests.
 *
 * Provides helpers for:
 * - Creating InngestTestEngine instances with standard defaults
 * - Mocking step outputs (success and failure)
 * - Standard event data shapes
 *
 * @example
 * ```ts
 * import { createTestEngine, mockStep, mockFailingStep, DEFAULT_EVENT_DATA } from '../../test-helpers/inngest.js';
 * ```
 */

import { InngestTestEngine } from '@inngest/test';

// =============================================================================
// DEFAULT EVENT DATA
// =============================================================================

/**
 * Standard workspace-scoped event data used across most Inngest function tests.
 */
export const DEFAULT_EVENT_DATA = {
  workspaceId: 'ws-test-1',
} as const;

// =============================================================================
// ENGINE FACTORY
// =============================================================================

/**
 * Create an InngestTestEngine for a given function with standard defaults.
 *
 * @example
 * ```ts
 * const t = createTestEngine(atlasInitialSyncTrigger, 'iris/initial-sync-complete');
 * const { result, ctx } = await t.execute({ steps: [...] });
 * ```
 */
export function createTestEngine(
  fn: any,
  eventName: string,
  eventData: Record<string, any> = {}
): InngestTestEngine {
  return new InngestTestEngine({
    function: fn,
    events: [
      {
        name: eventName,
        data: { ...DEFAULT_EVENT_DATA, ...eventData },
      },
    ],
  });
}

// =============================================================================
// STEP MOCK HELPERS
// =============================================================================

/**
 * Create a mock step that returns a successful result.
 *
 * @example
 * ```ts
 * steps: [mockStep('resolve-provider', 'hubspot')]
 * ```
 */
export function mockStep(id: string, data: any) {
  return { id, handler: () => data };
}

/**
 * Create a mock step that throws an error.
 *
 * @example
 * ```ts
 * steps: [mockFailingStep('fetch-data', 'DB connection failed')]
 * ```
 */
export function mockFailingStep(id: string, errorMessage: string) {
  return {
    id,
    handler: () => {
      throw new Error(errorMessage);
    },
  };
}
