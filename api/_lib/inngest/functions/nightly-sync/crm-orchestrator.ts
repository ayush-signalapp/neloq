import { inngest } from '../../../inngest.js';
import { createServiceRoleClient } from '../../../supabase/client.js';
import { getLocalHourFromTimezone } from '../../../shared/timezone.js';

interface WorkspaceForSync {
  id: string;
  timezone: string;
}

export const nightlyCRMSyncOrchestrator = inngest.createFunction(
  {
    id: 'crm-nightly-sync-orchestrator',
    concurrency: { limit: 5 },
    retries: 2,
  },
  { cron: '0 * * * *' },
  async ({ step }) => {
    const currentHourUTC = new Date().getUTCHours();
    console.log(`[Nightly CRM Sync] Running at UTC hour ${currentHourUTC}`);

    const workspaces = await step.run('get-workspaces-for-sync', async () => {
      const supabase = createServiceRoleClient();

      const { data: integrationRows, error: integrationError } = await supabase
        .from('integrations')
        .select('workspace_id')
        .eq('is_active', true)
        .in('provider', ['hubspot', 'pipedrive', 'salesforce'])
        .or('category.eq.crm,category.is.null');

      if (integrationError) {
        console.error(
          '[Nightly CRM Sync] Failed to fetch active CRM integrations:',
          integrationError
        );
        return [] as WorkspaceForSync[];
      }

      const workspaceIds = Array.from(
        new Set((integrationRows || []).map((row) => row.workspace_id))
      );
      if (workspaceIds.length === 0) {
        console.log('[Nightly CRM Sync] No active CRM integrations found');
        return [] as WorkspaceForSync[];
      }

      const { data: workspaceRows, error: workspaceError } = await supabase
        .from('workspaces')
        .select('id, timezone')
        .in('id', workspaceIds)
        .not('timezone', 'is', null);

      if (workspaceError) {
        console.error(
          '[Nightly CRM Sync] Failed to fetch workspaces for active integrations:',
          workspaceError
        );
        return [] as WorkspaceForSync[];
      }

      const eligibleWorkspaces = (workspaceRows || []).filter((workspace: WorkspaceForSync) => {
        if (!workspace.timezone) return false;
        return getLocalHourFromTimezone(currentHourUTC, workspace.timezone) === 2;
      });

      console.log(
        `[Nightly CRM Sync] Found ${eligibleWorkspaces.length} eligible workspaces at 2 AM local time (from ${workspaceIds.length} active CRM integrations)`
      );

      return eligibleWorkspaces as WorkspaceForSync[];
    });

    if (workspaces.length === 0) {
      return {
        status: 'completed',
        message: 'No workspaces to sync at this hour',
        workspacesProcessed: 0,
      };
    }

    const dispatchResult = await step.run('dispatch-nightly-sync-events', async () => {
      await inngest.send(
        workspaces.map((workspace) => ({
          name: 'crm/nightly-sync-start' as const,
          data: { workspaceId: workspace.id },
        }))
      );

      return { dispatched: workspaces.length };
    });

    return {
      status: 'completed',
      message: `Dispatched nightly CRM sync for ${dispatchResult.dispatched} workspaces`,
      workspacesProcessed: dispatchResult.dispatched,
    };
  }
);
