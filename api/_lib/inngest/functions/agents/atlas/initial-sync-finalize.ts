/* eslint-disable no-console */
/**
 * Atlas Initial Sync — Phase 2: Finalize
 *
 * Triggered by 'atlas/initial-sync-analysis-complete' after the orchestrator
 * finishes polling. Runs in a FRESH function invocation with zero replay
 * overhead, solving the step memoization timeout issue.
 *
 * Responsibilities:
 * 1. Invoke outcome-tracker (heavy DB work — needs clean 300s budget)
 * 2. Emit event to trigger Phase 3 (post-processing)
 */

import { referenceFunction } from 'inngest';
import { inngest } from '../../../../inngest.js';

const outcomeTrackerRef = referenceFunction({ functionId: 'outcome-tracker' });

export const atlasInitialSyncFinalize = inngest.createFunction(
  {
    id: 'atlas-initial-sync-finalize',
    retries: 3,
    onFailure: async ({ event, error }) => {
      console.error(
        `[Atlas Finalize] Failed for workspace ${event.data.event.data.workspaceId}:`,
        error.message
      );
    },
  },
  { event: 'atlas/initial-sync-analysis-complete' },
  async ({ event, step }) => {
    const { workspaceId, agentConfigurationId, processed, findings } = event.data;

    // Step 1: Invoke outcome-tracker (slow, blocking — fresh function = zero replay overhead)
    await step.invoke('invoke-outcome-tracker', {
      function: outcomeTrackerRef,
      data: { workspaceId },
    });

    console.log(`[Atlas Finalize] Outcome tracker completed for workspace ${workspaceId}`);

    // Step 2: Emit event to trigger post-processing (cohort, notify, insight)
    await step.sendEvent('emit-post-processing', {
      name: 'atlas/initial-sync-post-processing-complete',
      data: { workspaceId, agentConfigurationId, processed, findings },
    });

    console.log(`[Atlas Finalize] Emitted post-processing event for workspace ${workspaceId}`);

    return { workspaceId, status: 'finalized' };
  }
);
