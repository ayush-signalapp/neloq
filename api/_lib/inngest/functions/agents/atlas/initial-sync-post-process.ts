/* eslint-disable no-console */
/**
 * Atlas Initial Sync — Phase 3: Post-Processing
 *
 * Triggered by 'atlas/initial-sync-post-processing-complete' after the
 * finalize phase completes outcome tracking.
 *
 * Responsibilities:
 * 1. Trigger cohort snapshot generation (fire-and-forget)
 * 2. Emit completion event for onboarding-complete-notifier
 * 3. Generate LLM insight (non-blocking)
 */

import { inngest } from '../../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';
import { generateAndStoreLLMInsight } from '../../../../insights/index.js';

export const atlasInitialSyncPostProcess = inngest.createFunction(
  {
    id: 'atlas-initial-sync-post-process',
    retries: 2,
    onFailure: async ({ event, error }) => {
      console.error(
        `[Atlas Post-Process] Failed for workspace ${event.data.event.data.workspaceId}:`,
        error.message
      );
    },
  },
  { event: 'atlas/initial-sync-post-processing-complete' },
  async ({ event, step }) => {
    const { workspaceId, agentConfigurationId, processed, findings } = event.data;
    const supabase = await createWorkspaceScopedClient(workspaceId);

    // Step 1: Trigger cohort snapshot generation (fire-and-forget via inngest.send)
    await step.run('trigger-cohort-snapshot', async () => {
      await inngest.send({
        name: 'crm/cohort-generate-snapshot',
        data: { workspaceId, trigger: 'initial_sync' },
      });
      console.log(`[Atlas Post-Process] Triggered cohort snapshot for workspace ${workspaceId}`);
    });

    // Step 2: Emit completion event for onboarding-complete-notifier
    await step.sendEvent('emit-completion', {
      name: 'atlas/initial-sync-complete',
      data: { workspaceId, agentConfigurationId, processed, findings },
    });

    console.log(`[Atlas Post-Process] Emitted completion event for workspace ${workspaceId}`);

    // Step 3: Generate LLM insight (non-blocking — failures are logged, not thrown)
    await step.run('generate-insight', async () => {
      try {
        await generateAndStoreLLMInsight(
          supabase,
          workspaceId,
          agentConfigurationId,
          'active_deal_guardian'
        );
        console.log(`[Atlas Post-Process] Insight generated for workspace ${workspaceId}`);
      } catch (err) {
        console.error(
          `[Atlas Post-Process] Insight generation failed (non-blocking):`,
          (err as Error).message
        );
        // Fall through — insight is supplementary, not critical
      }
    });

    return { workspaceId, status: 'post-processed' };
  }
);
