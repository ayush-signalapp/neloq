/* eslint-disable no-console */
/**
 * Iris Initial Sync — Phase 3: Post-Processing
 *
 * Triggered by 'iris/initial-sync-post-processing-complete' after the
 * finalize phase completes (atlas-active check + optional outcome tracking).
 *
 * Responsibilities:
 * 1. Trigger cohort snapshot generation (only when Atlas is inactive)
 * 2. Emit iris/initial-sync-complete (triggers atlasInitialSyncTrigger if Atlas active)
 * 3. Generate LLM insight (non-blocking)
 *
 * Note: The atlasActive flag is passed from the finalize phase via event data.
 * When Atlas IS active, cohort-snapshot is skipped here because Atlas's
 * post-process will trigger it — preventing duplicate expensive calls.
 */

import { inngest } from '../../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';
import { generateAndStoreLLMInsight } from '../../../../insights/index.js';

export const irisInitialSyncPostProcess = inngest.createFunction(
  {
    id: 'iris-initial-sync-post-process',
    retries: 2,
    onFailure: async ({ event, error }) => {
      console.error(
        `[Iris Post-Process] Failed for workspace ${event.data.event.data.workspaceId}:`,
        error.message
      );
    },
  },
  { event: 'iris/initial-sync-post-processing-complete' },
  async ({ event, step }) => {
    const { workspaceId, agentConfigurationId, processed, findings, atlasActive } = event.data;
    const supabase = await createWorkspaceScopedClient(workspaceId);

    // Step 1: Trigger cohort snapshot ONLY if Atlas is inactive
    // When Atlas is active, atlas-initial-sync-post-process handles cohort-snapshot
    // to avoid duplicate expensive calls (HubSpot API + computation)
    if (!atlasActive) {
      await step.run('trigger-cohort-snapshot', async () => {
        await inngest.send({
          name: 'crm/cohort-generate-snapshot',
          data: { workspaceId, trigger: 'initial_sync' },
        });
        console.log(
          `[Iris Post-Process] Triggered cohort snapshot for workspace ${workspaceId} (Atlas inactive)`
        );
      });
    } else {
      console.log(
        `[Iris Post-Process] Skipping cohort snapshot — Atlas post-process will handle it`
      );
    }

    // Step 2: Emit completion event (triggers atlasInitialSyncTrigger if Atlas is active)
    await step.sendEvent('emit-completion', {
      name: 'iris/initial-sync-complete',
      data: { workspaceId, agentConfigurationId, processed, findings },
    });

    console.log(`[Iris Post-Process] Emitted completion event for workspace ${workspaceId}`);

    // Step 3: Generate LLM insight (non-blocking — failures are logged, not thrown)
    await step.run('generate-insight', async () => {
      try {
        await generateAndStoreLLMInsight(
          supabase,
          workspaceId,
          agentConfigurationId,
          'active_lead_monitor'
        );
        console.log(`[Iris Post-Process] Insight generated for workspace ${workspaceId}`);
      } catch (err) {
        console.error(
          `[Iris Post-Process] Insight generation failed (non-blocking):`,
          (err as Error).message
        );
        // Fall through — insight is supplementary, not critical
      }
    });

    return { workspaceId, status: 'post-processed' };
  }
);
