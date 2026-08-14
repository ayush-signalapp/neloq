/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Main orchestrator for HubSpot Initial Data Sync
 * Coordinates the parallel and sequential phases of data fetching
 *
 * Uses step.invoke for direct function calls to avoid race conditions
 * with sendEvent + waitForEvent
 */

import { randomBytes } from 'node:crypto';
import { referenceFunction } from 'inngest';
import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { sendErrorAlert } from '../../../utils/email.js';
import {
  assertActiveHubSpotCRMIntegration,
  hashInitialSyncInvocationToken,
  logPrefix,
} from './utils.js';
import { computeActivityTimestamps } from './compute-activity-timestamps.js';

// Type definitions for step.invoke results
interface LeadsResult {
  success: boolean;
  workspaceId: string;
  jobId: string;
  leadCount: number;
  leadIds: string[];
}

interface DealsResult {
  success: boolean;
  workspaceId: string;
  jobId: string;
  dealCount: number;
  dealIds: string[];
}

interface DealContactsResult {
  success: boolean;
  workspaceId: string;
  jobId: string;
  contactCount: number;
  newContactsFetched: number;
  dealsUpdated: number;
}

interface ActivitiesResult {
  success: boolean;
  workspaceId: string;
  jobId: string;
  totalActivities: number;
  breakdown: {
    emails: number;
    calls: number;
    meetings: number;
    notes: number;
    tasks: number;
  };
}

interface PropertyChangesResult {
  success: boolean;
  workspaceId: string;
  jobId: string;
  leadPropertyChanges: number;
  dealPropertyChanges: number;
}

// =============================================================================
// PURE HELPERS — exported for testing
// =============================================================================

/** @internal Exported for testing only */
export interface AgentConfig {
  id: string;
  configuration: { is_active?: boolean; scope?: any } | null;
}

/** @internal Exported for testing only */
export function isIrisActive(irisConfig: AgentConfig | null): boolean {
  return !!(irisConfig && (irisConfig.configuration as any)?.is_active);
}

/** @internal Exported for testing only */
export function isAtlasActive(atlasConfigs: AgentConfig[]): boolean {
  return atlasConfigs.some((c) => (c.configuration as any)?.is_active);
}

/** @internal Exported for testing only */
export function getActiveAtlasConfigs(atlasConfigs: AgentConfig[]): AgentConfig[] {
  return atlasConfigs.filter((c) => (c.configuration as any)?.is_active);
}

/** @internal Exported for testing only — Leads fetched only if Iris is active */
export function shouldFetchLeads(irisActiveFlag: boolean): boolean {
  return irisActiveFlag;
}

/** @internal Exported for testing only — Deals fetched only if Atlas is active */
export function shouldFetchDeals(atlasActiveFlag: boolean): boolean {
  return atlasActiveFlag;
}

/** @internal Exported for testing only — Shared data fetched if EITHER agent is active */
export function shouldFetchSharedData(irisActiveFlag: boolean, atlasActiveFlag: boolean): boolean {
  return irisActiveFlag || atlasActiveFlag;
}

/** @internal Exported for testing only */
export function shouldTriggerIris(irisActiveFlag: boolean, irisConfigId: string | null): boolean {
  return irisActiveFlag && !!irisConfigId;
}

/** @internal Exported for testing only — Atlas triggered directly only when Atlas active AND Iris NOT triggered */
export function shouldTriggerAtlasDirectly(
  atlasActiveFlag: boolean,
  irisTriggered: boolean
): boolean {
  return atlasActiveFlag && !irisTriggered;
}

// Function references for step.invoke
const fetchLeadsRef = referenceFunction({ functionId: 'crm-hubspot-initial-sync-fetch-leads' });
const fetchDealsRef = referenceFunction({ functionId: 'crm-hubspot-initial-sync-fetch-deals' });
const fetchDealContactsRef = referenceFunction({
  functionId: 'crm-hubspot-initial-sync-fetch-deal-contacts',
});
const fetchActivitiesOrchestratorRef = referenceFunction({
  functionId: 'crm-hubspot-initial-sync-fetch-activities-orchestrator',
});
const fetchPropertyChangesRef = referenceFunction({
  functionId: 'crm-hubspot-initial-sync-fetch-property-changes',
});

export const initialSyncOrchestrator = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-orchestrator',
    retries: 2,
    concurrency: {
      limit: 3, // Max 3 concurrent orchestrators (different workspaces)
    },
  },
  { event: 'crm/hubspot/initial-sync-start' },
  async ({ event, step }) => {
    const { workspaceId } = event.data;
    const jobId = event.id; // Use Inngest event ID as job ID
    const log = (msg: string) => console.log(`${logPrefix('orchestrator', workspaceId)} ${msg}`);

    log(`Starting initial sync job: ${jobId}`);

    try {
      await step.run('validate-active-hubspot-provider', async () => {
        await assertActiveHubSpotCRMIntegration(workspaceId);
        return { valid: true };
      });

      // ========================================================================
      // STEP 1: Initialize sync status
      // ========================================================================
      type SyncInitResult =
        | { initialized: false; skipped: true; activeJobId: string | null | undefined }
        | { initialized: true; invocationToken: string };

      const syncState = await step.run('init-sync-status', async (): Promise<SyncInitResult> => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        // Prevent overlapping initial sync jobs from clobbering the active one.
        // If another job is in-progress and looks fresh, we skip this run entirely.
        const { data: existing, error: existingError } = await supabase
          .from('workspace_settings')
          .select('initial_sync_status, initial_sync_job_id, initial_sync_started_at')
          .eq('workspace_id', workspaceId)
          .maybeSingle();

        if (existingError) {
          throw new Error(
            `[initial-sync] Failed to read workspace_settings for workspace ${workspaceId}: ${existingError.message}`
          );
        }

        const existingStatus = (existing as any)?.initial_sync_status as string | null | undefined;
        const existingJobId = (existing as any)?.initial_sync_job_id as string | null | undefined;
        const existingStartedAt = (existing as any)?.initial_sync_started_at as
          | string
          | null
          | undefined;

        if (existingStatus === 'in_progress' && existingJobId && existingJobId !== jobId) {
          const startedAtMs = existingStartedAt ? Date.parse(existingStartedAt) : NaN;
          const isStale =
            Number.isFinite(startedAtMs) && Date.now() - startedAtMs > 6 * 60 * 60 * 1000; // 6h

          if (!isStale) {
            log(
              `Another initial sync is already in progress (activeJobId=${existingJobId}, startedAt=${existingStartedAt ?? 'null'}); skipping this run (jobId=${jobId})`
            );
            return { initialized: false, skipped: true, activeJobId: existingJobId };
          }

          log(
            `Found stale in-progress initial sync (activeJobId=${existingJobId}, startedAt=${existingStartedAt ?? 'null'}); overriding with new jobId=${jobId}`
          );
        }

        const invocationToken = randomBytes(32).toString('hex');
        const invocationTokenHash = hashInitialSyncInvocationToken(invocationToken);

        // Update workspace_settings with sync status
        const { error: upsertError } = await supabase.from('workspace_settings').upsert(
          {
            workspace_id: workspaceId,
            initial_sync_status: 'in_progress',
            initial_sync_job_id: jobId,
            initial_sync_started_at: new Date().toISOString(),
            initial_sync_completed_at: null,
            initial_sync_invocation_token_hash: invocationTokenHash,
            updated_at: new Date().toISOString(),
          } as any,
          { onConflict: 'workspace_id' }
        );

        if (upsertError) {
          throw new Error(
            `[initial-sync] Failed to initialize sync status for workspace ${workspaceId}: ${upsertError.message}`
          );
        }

        log('Sync status initialized');
        return { initialized: true, invocationToken };
      });
      // Cast needed: Inngest's Jsonify makes all union properties optional,
      // breaking TypeScript's discriminated union narrowing on `initialized`.
      const initResult = syncState as SyncInitResult;
      if (!initResult.initialized) {
        const skippedResult = initResult as Extract<SyncInitResult, { initialized: false }>;
        return {
          success: true,
          workspaceId,
          jobId,
          skipped: true,
          activeJobId: skippedResult.activeJobId ?? null,
        };
      }
      const { invocationToken } = initResult as Extract<SyncInitResult, { initialized: true }>;

      // ========================================================================
      // STEP 1.5: Check which agents are active (is_active flag)
      // Skip data fetching for disabled agents to save API calls and resources
      // ========================================================================
      const agentStates = await step.run('check-agent-states', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { data: irisConfig } = await supabase
          .from('agent_configurations')
          .select('id, configuration')
          .eq('workspace_id', workspaceId)
          .eq('agent_type', 'active_lead_monitor')
          .single();

        const { data: atlasConfigs } = await supabase
          .from('agent_configurations')
          .select('id, configuration')
          .eq('workspace_id', workspaceId)
          .eq('agent_type', 'active_deal_guardian');

        const irisActive = !!(irisConfig && (irisConfig.configuration as any)?.is_active);
        const atlasActive = (atlasConfigs || []).some((c) => (c.configuration as any)?.is_active);

        log(
          `Agent states - Iris: ${irisActive ? 'active' : 'inactive'}, Atlas: ${atlasActive ? 'active' : 'inactive'}`
        );
        return { irisActive, atlasActive, irisConfigId: irisConfig?.id || null };
      });

      // ========================================================================
      // STEP 2: Invoke leads and deals fetchers in parallel
      // Using step.invoke instead of sendEvent+waitForEvent to avoid race conditions
      // Only fetch data for active agents
      // ========================================================================
      const [leadsResult, dealsResult] = await Promise.all([
        agentStates.irisActive
          ? (step.invoke('invoke-fetch-leads', {
              function: fetchLeadsRef,
              data: { workspaceId, jobId, invocationToken },
            }) as Promise<LeadsResult | null>)
          : Promise.resolve({
              success: true,
              workspaceId,
              jobId,
              leadCount: 0,
              leadIds: [],
            } as LeadsResult),
        agentStates.atlasActive
          ? (step.invoke('invoke-fetch-deals', {
              function: fetchDealsRef,
              data: { workspaceId, jobId, invocationToken },
            }) as Promise<DealsResult | null>)
          : Promise.resolve({
              success: true,
              workspaceId,
              jobId,
              dealCount: 0,
              dealIds: [],
            } as DealsResult),
      ]);

      if (!agentStates.irisActive) log('Iris is inactive, skipped lead fetch');
      if (!agentStates.atlasActive) log('Atlas is inactive, skipped deal fetch');
      log(
        `Leads fetched: ${leadsResult?.leadCount || 0}, Deals fetched: ${dealsResult?.dealCount || 0}`
      );

      // ========================================================================
      // STEP 3: Invoke deal contacts fetch
      // ========================================================================
      const dealIds = dealsResult?.dealIds || [];

      if (dealIds.length > 0) {
        const dealContactsResult = (await step.invoke('invoke-fetch-deal-contacts', {
          function: fetchDealContactsRef,
          data: { workspaceId, jobId, dealIds, invocationToken },
        })) as DealContactsResult | null;

        log(`Deal contacts fetched: ${dealContactsResult?.contactCount || 0}`);
      } else {
        log('No deals to fetch contacts for, skipping deal contacts phase');
      }

      // ========================================================================
      // STEP 4: Invoke activities fetch orchestrator
      // Skip if both agents are inactive (no data to fetch activities for)
      // ========================================================================
      let activitiesResult: ActivitiesResult | null = null;
      if (agentStates.irisActive || agentStates.atlasActive) {
        activitiesResult = (await step.invoke('invoke-fetch-activities', {
          function: fetchActivitiesOrchestratorRef,
          data: { workspaceId, jobId, invocationToken },
        })) as ActivitiesResult | null;

        log(`Activities fetched: ${activitiesResult?.totalActivities || 0}`);
      } else {
        log('Both agents inactive, skipped activities fetch');
      }

      // ========================================================================
      // STEP 5: Fetch property change history (status, lifecycle, deal stage)
      // Skip if both agents are inactive
      // ========================================================================
      let propertyChangesResult: PropertyChangesResult | null = null;
      if (agentStates.irisActive || agentStates.atlasActive) {
        propertyChangesResult = (await step.invoke('invoke-fetch-property-changes', {
          function: fetchPropertyChangesRef,
          data: { workspaceId, jobId, invocationToken },
        })) as PropertyChangesResult | null;

        log(
          `Property changes fetched: ${propertyChangesResult?.leadPropertyChanges || 0} lead changes, ${propertyChangesResult?.dealPropertyChanges || 0} deal changes`
        );
      } else {
        log('Both agents inactive, skipped property changes fetch');
      }

      // ========================================================================
      // STEP 6: Compute activity timestamps (last_activity_at, next_task_at)
      // Skip if both agents are inactive
      // ========================================================================
      if (agentStates.irisActive || agentStates.atlasActive) {
        await step.run('compute-activity-timestamps', async () => {
          const result = await computeActivityTimestamps(workspaceId);
          log(
            `Computed activity timestamps: ${result.leadsUpdated} leads, ${result.dealsUpdated} deals updated`
          );
          return result;
        });
      } else {
        log('Both agents inactive, skipped activity timestamp computation');
      }

      // ========================================================================
      // STEP 7: Mark sync complete
      // ========================================================================
      await step.run('mark-sync-complete', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { error: completeError } = await supabase
          .from('workspace_settings')
          .update({
            initial_sync_status: 'completed',
            initial_sync_invocation_token_hash: null,
            initial_sync_completed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          } as any)
          .eq('workspace_id', workspaceId)
          .eq('initial_sync_job_id', jobId);

        if (completeError) {
          throw new Error(
            `[initial-sync] Failed to mark sync complete for workspace ${workspaceId} job ${jobId}: ${completeError.message}`
          );
        }

        log('Initial sync completed successfully');
        return { completed: true };
      });

      // ========================================================================
      // STEP 8: Trigger Iris Agent Initial Sync (if active)
      // ========================================================================
      const irisTriggered = await step.run('trigger-iris-initial-sync', async () => {
        if (!agentStates.irisActive || !agentStates.irisConfigId) {
          log('Iris agent is inactive, skipping Iris initial sync');
          return { triggered: false };
        }

        // Emit event to trigger Iris initial sync
        await inngest.send({
          name: 'iris/initial-sync',
          data: {
            workspaceId,
            agentConfigurationId: agentStates.irisConfigId,
          },
        });

        log(`Iris initial sync triggered (agent config: ${agentStates.irisConfigId})`);
        return { triggered: true, agentConfigurationId: agentStates.irisConfigId };
      });

      // ========================================================================
      // STEP 9: Trigger Atlas Initial Sync directly (if Iris is inactive)
      // When Iris is active, Atlas is triggered by iris/initial-sync-complete event.
      // When Iris is inactive, that event never fires, so we trigger Atlas directly.
      // ========================================================================
      let atlasDirectlyTriggered = false;
      let atlasConfigCount = 0;

      if (agentStates.atlasActive && !irisTriggered.triggered) {
        const atlasResult = await step.run('trigger-atlas-initial-sync-direct', async () => {
          const supabase = await createWorkspaceScopedClient(workspaceId);

          const { data: atlasConfigs } = await supabase
            .from('agent_configurations')
            .select('id, pipeline_id, configuration')
            .eq('workspace_id', workspaceId)
            .eq('agent_type', 'active_deal_guardian');

          const activeAtlasConfigs = (atlasConfigs || []).filter(
            (c) => (c.configuration as any)?.is_active
          );

          if (activeAtlasConfigs.length > 0) {
            await inngest.send(
              activeAtlasConfigs.map((config) => ({
                name: 'atlas/initial-sync' as const,
                data: { workspaceId, agentConfigurationId: config.id },
              }))
            );

            log(
              `Atlas initial sync triggered directly (${activeAtlasConfigs.length} configs, Iris inactive)`
            );
            return { triggered: true, count: activeAtlasConfigs.length };
          }

          return { triggered: false, count: 0 };
        });

        atlasDirectlyTriggered = atlasResult.triggered;
        atlasConfigCount = atlasResult.count;
      }

      // ========================================================================
      // NOTE: When Iris IS active, Atlas initial sync is triggered by
      // iris/initial-sync-complete event. See atlas/trigger-on-iris-complete.ts
      // ========================================================================

      return {
        success: true,
        workspaceId,
        jobId,
        summary: {
          leads: leadsResult?.leadCount || 0,
          deals: dealsResult?.dealCount || 0,
          activities: activitiesResult?.totalActivities || 0,
          propertyChanges: {
            leads: propertyChangesResult?.leadPropertyChanges || 0,
            deals: propertyChangesResult?.dealPropertyChanges || 0,
          },
        },
        agentStates: { irisActive: agentStates.irisActive, atlasActive: agentStates.atlasActive },
        irisTriggered: irisTriggered.triggered,
        atlasTriggered: atlasDirectlyTriggered,
        atlasConfigCount,
      };
    } catch (error) {
      // Mark sync as failed
      await step.run('mark-sync-failed', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { error: failedError } = await supabase
          .from('workspace_settings')
          .update({
            initial_sync_status: 'failed',
            initial_sync_invocation_token_hash: null,
            updated_at: new Date().toISOString(),
          } as any)
          .eq('workspace_id', workspaceId)
          .eq('initial_sync_job_id', jobId);

        // If this orchestrator isn't the active job for the workspace, don't clobber status.
        if (failedError) {
          console.error(
            `${logPrefix('orchestrator', workspaceId)} Failed marking sync failed for job ${jobId}: ${failedError.message}`
          );
        }

        return { marked: true };
      });

      await sendErrorAlert(error as Error, {
        workspaceId,
        jobId,
        step: 'initial-sync-orchestrator',
      });
      throw error;
    }
  }
);
