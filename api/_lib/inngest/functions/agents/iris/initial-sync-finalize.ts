/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Iris Initial Sync — Phase 2: Finalize
 *
 * Triggered by 'iris/initial-sync-analysis-complete' after the orchestrator
 * finishes polling. Runs in a FRESH function invocation with zero replay
 * overhead, solving the step memoization timeout issue.
 *
 * Responsibilities:
 * 1. Check if Atlas agent is active
 * 2. If Atlas is inactive, invoke outcome-tracker (Atlas finalize handles it otherwise)
 * 3. Emit event to trigger Phase 3 (post-processing), passing atlasActive flag
 */

import { referenceFunction } from 'inngest';
import { inngest } from '../../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';

const outcomeTrackerRef = referenceFunction({ functionId: 'outcome-tracker' });

export const irisInitialSyncFinalize = inngest.createFunction(
  {
    id: 'iris-initial-sync-finalize',
    retries: 3,
    onFailure: async ({ event, error }) => {
      console.error(
        `[Iris Finalize] Failed for workspace ${event.data.event.data.workspaceId}:`,
        error.message
      );
    },
  },
  { event: 'iris/initial-sync-analysis-complete' },
  async ({ event, step }) => {
    const { workspaceId, agentConfigurationId, processed, findings } = event.data;
    const supabase = await createWorkspaceScopedClient(workspaceId);

    // Step 1: Check if Atlas is active
    const atlasActive = await step.run('check-atlas-active', async () => {
      const { data: atlasConfigs } = await supabase
        .from('agent_configurations')
        .select('id, configuration')
        .eq('workspace_id', workspaceId)
        .eq('agent_type', 'active_deal_guardian');

      return (atlasConfigs || []).some((c) => (c.configuration as any)?.is_active);
    });

    // Step 2: If Atlas is inactive, invoke outcome-tracker here
    // When Atlas IS active, atlas-initial-sync-finalize will handle this
    if (!atlasActive) {
      await step.invoke('invoke-outcome-tracker', {
        function: outcomeTrackerRef,
        data: { workspaceId },
      });
      console.log(
        `[Iris Finalize] Outcome tracker completed for workspace ${workspaceId} (Atlas inactive)`
      );
    } else {
      console.log(`[Iris Finalize] Skipping outcome tracker — Atlas is active and will handle it`);
    }

    // Step 3: Emit event to trigger post-processing (pass atlasActive so
    // post-process knows whether to trigger cohort-snapshot)
    await step.sendEvent('emit-post-processing', {
      name: 'iris/initial-sync-post-processing-complete',
      data: { workspaceId, agentConfigurationId, processed, findings, atlasActive },
    });

    console.log(`[Iris Finalize] Emitted post-processing event for workspace ${workspaceId}`);

    return { workspaceId, atlasActive, status: 'finalized' };
  }
);
