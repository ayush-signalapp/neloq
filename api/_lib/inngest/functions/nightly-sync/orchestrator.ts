/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Nightly HubSpot Sync Orchestrator
 *
 * Provider-specific nightly sync runner for HubSpot.
 * Triggered by CRM dispatch event: crm/hubspot/nightly-sync-start.
 *
 * Agent Active Checks:
 * - Checks configuration.is_active flag before fetching data
 * - Lead sync phases only run if Iris (active_lead_monitor) is active
 * - Deal sync phases only run if Atlas (active_deal_guardian) is active
 * - Activity timestamps only computed if either agent is active
 *
 * Lead Sync Phases (if Iris active):
 * 1. Fetch incremental leads (new/updated matching Active Filters)
 * 2. Fetch incremental property changes (status, lifecycle) - BEFORE inactive check
 * 3. Check for inactive leads (no longer matching filters)
 * 4. Fetch incremental activities for leads
 * 5. Trigger Iris analysis
 *
 * Deal Sync Phases (if Atlas active):
 * 6. Fetch incremental deals (new/updated matching Pipeline/Stage filters)
 * 7. Fetch incremental deal property changes (stage, amount, closedate) - BEFORE inactive check
 * 8. Check for inactive deals (no longer matching filters)
 * 9. Sync deal-contact associations
 * 10. Fetch incremental activities for deals
 * 11. Compute activity timestamps (last_activity_at, next_task_at)
 * 12. Trigger Atlas analysis (directly if Iris inactive, via Iris completion otherwise)
 *
 * Always Runs:
 * - Outcome data refresh
 * - Monthly cohort refresh (1st of month)
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { computeActivityTimestamps } from '../initial-sync/compute-activity-timestamps.js';
import { initSentry, Sentry } from '../../../sentry.js';

// Lead sync functions
import { fetchIncrementalLeads } from './fetch-incremental-leads.js';
import { checkInactiveLeads } from './check-inactive-leads.js';
import { fetchIncrementalActivities } from './fetch-incremental-activities.js';
import { fetchIncrementalPropertyChanges } from './fetch-incremental-property-changes.js';

// Deal sync functions
import { fetchIncrementalDeals } from './fetch-incremental-deals.js';
import { checkInactiveDeals } from './check-inactive-deals.js';
import { syncDealContactAssociations } from './sync-deal-contact-associations.js';
import { fetchIncrementalActivitiesDeals } from './fetch-incremental-activities-deals.js';
import { fetchIncrementalPropertyChangesDeals } from './fetch-incremental-property-changes-deals.js';
import {
  NIGHTLY_HUBSPOT_SYNC_CONCURRENCY_KEY,
  NIGHTLY_SYNC_MIN_INTERVAL_MS,
  shouldSkipWorkspaceSync,
  minutesSinceLastSync,
} from './guards.js';

// =============================================================================
// TYPES
// =============================================================================

interface WorkspaceForSync {
  id: string;
  timezone: string;
}

// =============================================================================
// PURE HELPERS — exported for testing
// =============================================================================

/** @internal Exported for testing only */
export interface AgentConfig {
  id: string;
  pipeline_id?: string;
  configuration: { is_active?: boolean; scope?: any } | null;
}

/** @internal Exported for testing only */
export interface AgentActiveStates {
  irisActive: boolean;
  atlasActive: boolean;
  irisConfigId: string | null;
  activeAtlasConfigs: AgentConfig[];
}

/** @internal Exported for testing only — Pure logic from getAgentActiveStates */
export function computeAgentActiveStates(
  irisConfig: AgentConfig | null,
  atlasConfigs: AgentConfig[]
): AgentActiveStates {
  const irisActive = !!(irisConfig && (irisConfig.configuration as any)?.is_active);
  const activeAtlasConfigs = (atlasConfigs || []).filter(
    (c) => (c.configuration as any)?.is_active
  );
  const atlasActive = activeAtlasConfigs.length > 0;

  return { irisActive, atlasActive, irisConfigId: irisConfig?.id || null, activeAtlasConfigs };
}

/** @internal Exported for testing only */
export function shouldRunLeadSyncPhases(agentStates: AgentActiveStates): boolean {
  return agentStates.irisActive;
}

/** @internal Exported for testing only */
export function shouldRunDealSyncPhases(agentStates: AgentActiveStates): boolean {
  return agentStates.atlasActive;
}

/** @internal Exported for testing only */
export function shouldComputeTimestamps(agentStates: AgentActiveStates): boolean {
  return agentStates.irisActive || agentStates.atlasActive;
}

/** @internal Exported for testing only */
export function shouldTriggerIrisDaily(agentStates: AgentActiveStates): boolean {
  return agentStates.irisActive && !!agentStates.irisConfigId;
}

/** @internal Exported for testing only — Atlas triggered directly only when Iris NOT triggered */
export function shouldTriggerAtlasDirectly(
  agentStates: AgentActiveStates,
  irisTriggered: boolean
): boolean {
  return agentStates.atlasActive && !irisTriggered;
}

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Get the last nightly sync timestamp for a workspace
 */
async function getLastSyncTimestamp(workspaceId: string): Promise<string> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  const { data } = await supabase
    .from('workspace_settings')
    .select('last_nightly_sync_at')
    .eq('workspace_id', workspaceId)
    .single();

  // Default to 24 hours ago if no previous sync
  return data?.last_nightly_sync_at || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Update the last nightly sync timestamp for a workspace
 */
async function updateLastSyncTimestamp(workspaceId: string): Promise<void> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  await supabase.from('workspace_settings').upsert(
    {
      workspace_id: workspaceId,
      last_nightly_sync_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'workspace_id' }
  );
}

/**
 * Get active states for both Iris and Atlas agents.
 * Checks configuration.is_active flag to determine if agents should run.
 */
async function getAgentActiveStates(workspaceId: string) {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  const { data: irisConfig } = await supabase
    .from('agent_configurations')
    .select('id, configuration')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', 'active_lead_monitor')
    .single();

  const { data: atlasConfigs } = await supabase
    .from('agent_configurations')
    .select('id, pipeline_id, configuration')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', 'active_deal_guardian');

  return computeAgentActiveStates(
    irisConfig as AgentConfig | null,
    (atlasConfigs || []) as AgentConfig[]
  );
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export const nightlyHubspotSync = inngest.createFunction(
  {
    id: 'nightly-hubspot-sync',
    concurrency: {
      limit: 1,
      key: NIGHTLY_HUBSPOT_SYNC_CONCURRENCY_KEY,
    },
    retries: 2,
    onFailure: async ({ event, error }) => {
      initSentry();

      const failureData = (event.data as any)?.event?.data || (event.data as any);
      const workspaceId = failureData?.workspaceId as string | undefined;

      console.error(
        `[Nightly HubSpot Sync] onFailure for workspace ${workspaceId || 'unknown'}:`,
        error.message
      );

      Sentry.captureException(error, {
        tags: { inngest_function: 'nightly-hubspot-sync' },
        extra: { workspaceId },
      });
      await Sentry.flush(2000);
    },
  },
  { event: 'crm/hubspot/nightly-sync-start' },
  async ({ event, step }) => {
    const workspaceId = event.data.workspaceId as string;
    if (!workspaceId) {
      throw new Error('[Nightly HubSpot Sync] Missing workspaceId in event payload');
    }

    const workspaces: WorkspaceForSync[] = [{ id: workspaceId, timezone: 'event-driven' }];

    // =========================================================================
    // Step 2: Process each workspace
    // =========================================================================
    // Totals for leads
    let totalLeadsSynced = 0;
    let totalLeadsDeactivated = 0;
    let totalLeadActivitiesSynced = 0;
    let totalLeadPropertyChangesSynced = 0;
    let totalIrisTriggered = 0;

    // Totals for deals
    let totalDealsSynced = 0;
    let totalDealsDeactivated = 0;
    let totalDealAssociationsUpdated = 0;
    let totalDealActivitiesSynced = 0;
    let totalDealPropertyChangesSynced = 0;
    let totalAtlasTriggered = 0;

    // Totals for periodic cohort tasks
    let totalCohortMonthlyRefreshTriggered = 0;
    let totalSkippedDueToRecentSync = 0;

    for (const workspace of workspaces) {
      const wsId = workspace.id;
      const wsKey = wsId;

      // =====================================================================
      // Pre-check: skip if recent sync, load agent states
      // =====================================================================
      const syncCheck = await step.run(`check-${wsKey}`, async () => {
        try {
          const lastSyncAt = await getLastSyncTimestamp(wsId);
          const nowMs = Date.now();
          if (shouldSkipWorkspaceSync(lastSyncAt, nowMs)) {
            const minutesSince = minutesSinceLastSync(lastSyncAt, nowMs);
            console.log(
              `[Nightly HubSpot Sync] Skipping workspace ${wsId}: last sync was ` +
                `${minutesSince ?? 'unknown'} minutes ago (< ${Math.floor(NIGHTLY_SYNC_MIN_INTERVAL_MS / (60 * 1000))} min threshold)`
            );
            return { skip: true as const, reason: 'recent_sync' as const };
          }
          const agentStates = await getAgentActiveStates(wsId);
          console.log(
            `[Nightly HubSpot Sync] Agent states - Iris: ${agentStates.irisActive ? 'active' : 'inactive'}, Atlas: ${agentStates.atlasActive ? 'active' : 'inactive'}`
          );
          return { skip: false as const, lastSyncAt, agentStates };
        } catch (error) {
          initSentry();
          Sentry.captureException(error, {
            tags: { inngest_function: 'nightly-hubspot-sync', sync_phase: 'workspace_processing' },
            extra: { workspaceId: wsId },
          });
          console.error(`[Nightly HubSpot Sync] Error in pre-check for workspace ${wsId}:`, error);
          return { skip: true as const, reason: 'error' as const };
        }
      });

      if (syncCheck.skip) {
        if ((syncCheck as any).reason === 'recent_sync') {
          totalSkippedDueToRecentSync++;
        }
        continue;
      }

      // After the skip guard above, we know these fields exist.
      // Inngest's Jsonify serialization loses discriminated union narrowing, so we cast.
      const lastSyncAt = (syncCheck as any).lastSyncAt as string;
      const agentStates = (syncCheck as any).agentStates as AgentActiveStates;

      // Track phase errors to gate the finalize timestamp update
      let phaseErrors = 0;

      // =====================================================================
      // LEAD SYNC PHASES (only if Iris is active)
      // =====================================================================
      let leadCount = 0;
      let leadsDeactivated = 0;
      let leadActivityCount = 0;
      let leadPropertyChangeCount = 0;
      let newLeadCrmIds: string[] = [];

      if (agentStates.irisActive) {
        const leadsResult = await step.run(`leads-${wsKey}`, async () => {
          try {
            return await fetchIncrementalLeads(wsId, lastSyncAt);
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: { inngest_function: 'nightly-hubspot-sync', sync_phase: 'fetch_leads' },
              extra: { workspaceId: wsId },
            });
            console.error(`[Nightly HubSpot Sync] Error fetching leads for ${wsId}:`, error);
            phaseErrors++;
            return { newLeadCrmIds: [] as string[], leadCount: 0 };
          }
        });
        newLeadCrmIds = leadsResult.newLeadCrmIds;
        leadCount = leadsResult.leadCount;
        console.log(
          `[Nightly HubSpot Sync] Fetched ${leadCount} leads (${newLeadCrmIds.length} new)`
        );

        const propResult = await step.run(`lead-props-${wsKey}`, async () => {
          try {
            return await fetchIncrementalPropertyChanges(wsId, lastSyncAt);
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: {
                inngest_function: 'nightly-hubspot-sync',
                sync_phase: 'lead_property_changes',
              },
              extra: { workspaceId: wsId },
            });
            console.error(
              `[Nightly HubSpot Sync] Error fetching lead property changes for ${wsId}:`,
              error
            );
            phaseErrors++;
            return { propertyChangeCount: 0 };
          }
        });
        leadPropertyChangeCount = propResult.propertyChangeCount;

        const inactiveResult = await step.run(`lead-inactive-${wsKey}`, async () => {
          try {
            return await checkInactiveLeads(wsId);
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: {
                inngest_function: 'nightly-hubspot-sync',
                sync_phase: 'check_inactive_leads',
              },
              extra: { workspaceId: wsId },
            });
            console.error(
              `[Nightly HubSpot Sync] Error checking inactive leads for ${wsId}:`,
              error
            );
            phaseErrors++;
            return { deactivatedCount: 0 };
          }
        });
        leadsDeactivated = inactiveResult.deactivatedCount;

        const activitiesResult = await step.run(`lead-activities-${wsKey}`, async () => {
          try {
            return await fetchIncrementalActivities(wsId, newLeadCrmIds, lastSyncAt);
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: { inngest_function: 'nightly-hubspot-sync', sync_phase: 'lead_activities' },
              extra: { workspaceId: wsId },
            });
            console.error(
              `[Nightly HubSpot Sync] Error fetching lead activities for ${wsId}:`,
              error
            );
            phaseErrors++;
            return { activityCount: 0 };
          }
        });
        leadActivityCount = activitiesResult.activityCount;
      }

      // Trigger Iris analysis
      let irisTriggered = false;
      if (shouldTriggerIrisDaily(agentStates)) {
        await step.sendEvent(`trigger-iris-${wsKey}`, {
          name: 'iris/daily-analysis',
          data: { workspaceId: wsId, agentConfigurationId: agentStates.irisConfigId },
        });
        irisTriggered = true;
        console.log(`[Nightly HubSpot Sync] Triggered Iris analysis for workspace ${wsId}`);
      }

      // =====================================================================
      // DEAL SYNC PHASES (only if Atlas is active)
      // =====================================================================
      let dealCount = 0;
      let dealsDeactivated = 0;
      let dealAssociationsUpdated = 0;
      let dealActivityCount = 0;
      let dealPropertyChangeCount = 0;

      if (agentStates.atlasActive) {
        const dealsResult = await step.run(`deals-${wsKey}`, async () => {
          try {
            return await fetchIncrementalDeals(wsId, lastSyncAt);
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: { inngest_function: 'nightly-hubspot-sync', sync_phase: 'fetch_deals' },
              extra: { workspaceId: wsId },
            });
            console.error(`[Nightly HubSpot Sync] Error fetching deals for ${wsId}:`, error);
            phaseErrors++;
            return { newDealCrmIds: [] as string[], dealCount: 0 };
          }
        });
        const newDealCrmIds = dealsResult.newDealCrmIds;
        dealCount = dealsResult.dealCount;
        console.log(
          `[Nightly HubSpot Sync] Fetched ${dealCount} deals (${newDealCrmIds.length} new)`
        );

        const dealPropResult = await step.run(`deal-props-${wsKey}`, async () => {
          try {
            return await fetchIncrementalPropertyChangesDeals(wsId, lastSyncAt);
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: {
                inngest_function: 'nightly-hubspot-sync',
                sync_phase: 'deal_property_changes',
              },
              extra: { workspaceId: wsId },
            });
            console.error(
              `[Nightly HubSpot Sync] Error fetching deal property changes for ${wsId}:`,
              error
            );
            phaseErrors++;
            return { propertyChangeCount: 0 };
          }
        });
        dealPropertyChangeCount = dealPropResult.propertyChangeCount;

        const dealInactiveResult = await step.run(`deal-inactive-${wsKey}`, async () => {
          try {
            const { deactivatedCount, contactsUpdated } = await checkInactiveDeals(wsId);
            return { deactivatedCount, contactsUpdated };
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: {
                inngest_function: 'nightly-hubspot-sync',
                sync_phase: 'check_inactive_deals',
              },
              extra: { workspaceId: wsId },
            });
            console.error(
              `[Nightly HubSpot Sync] Error checking inactive deals for ${wsId}:`,
              error
            );
            phaseErrors++;
            return { deactivatedCount: 0, contactsUpdated: 0 };
          }
        });
        dealsDeactivated = dealInactiveResult.deactivatedCount;

        const assocResult = await step.run(`deal-assoc-${wsKey}`, async () => {
          try {
            return await syncDealContactAssociations(wsId, newDealCrmIds);
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: { inngest_function: 'nightly-hubspot-sync', sync_phase: 'deal_associations' },
              extra: { workspaceId: wsId },
            });
            console.error(
              `[Nightly HubSpot Sync] Error syncing deal associations for ${wsId}:`,
              error
            );
            phaseErrors++;
            return { dealsUpdated: 0, totalAssociations: 0, contactsFlaggedAsDealAssociated: 0 };
          }
        });
        dealAssociationsUpdated = assocResult.dealsUpdated;

        const dealActivitiesResult = await step.run(`deal-activities-${wsKey}`, async () => {
          try {
            return await fetchIncrementalActivitiesDeals(wsId, newDealCrmIds, lastSyncAt);
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: { inngest_function: 'nightly-hubspot-sync', sync_phase: 'deal_activities' },
              extra: { workspaceId: wsId },
            });
            console.error(
              `[Nightly HubSpot Sync] Error fetching deal activities for ${wsId}:`,
              error
            );
            phaseErrors++;
            return { activityCount: 0 };
          }
        });
        dealActivityCount = dealActivitiesResult.activityCount;
      }

      // =====================================================================
      // ACTIVITY TIMESTAMPS (if either agent active)
      // =====================================================================
      if (shouldComputeTimestamps(agentStates)) {
        await step.run(`timestamps-${wsKey}`, async () => {
          try {
            const timestampsResult = await computeActivityTimestamps(wsId);
            console.log(
              `[Nightly HubSpot Sync] Computed activity timestamps: ${timestampsResult.leadsUpdated} leads, ${timestampsResult.dealsUpdated} deals`
            );
            return timestampsResult;
          } catch (error) {
            initSentry();
            Sentry.captureException(error, {
              tags: { inngest_function: 'nightly-hubspot-sync', sync_phase: 'activity_timestamps' },
              extra: { workspaceId: wsId },
            });
            console.error(`[Nightly HubSpot Sync] Error computing timestamps for ${wsId}:`, error);
            phaseErrors++;
            return { leadsUpdated: 0, dealsUpdated: 0 };
          }
        });
      }

      // =====================================================================
      // TRIGGER ATLAS (directly if Iris inactive)
      // =====================================================================
      if (shouldTriggerAtlasDirectly(agentStates, irisTriggered)) {
        for (const config of agentStates.activeAtlasConfigs) {
          await step.sendEvent(`trigger-atlas-${wsKey}-${config.id.substring(0, 8)}`, {
            name: 'atlas/daily-analysis',
            data: { workspaceId: wsId, agentConfigurationId: config.id },
          });
        }
        console.log(
          `[Nightly HubSpot Sync] Triggered Atlas analysis directly (${agentStates.activeAtlasConfigs.length} configs, Iris inactive)`
        );
      }

      // =====================================================================
      // FINALIZE: Update timestamp, trigger outcome refresh, monthly cohort
      // =====================================================================
      await step.run(`finalize-${wsKey}`, async () => {
        if (phaseErrors === 0) {
          await updateLastSyncTimestamp(wsId);
        } else {
          console.warn(
            `[Nightly HubSpot Sync] ${phaseErrors} phase(s) failed for workspace ${wsId}, skipping timestamp update to allow retry`
          );
        }
      });

      // Idempotent event sends via step.sendEvent (safe on Inngest retry/replay)
      await step.sendEvent(`trigger-outcome-refresh-${wsKey}`, {
        name: 'crm/outcome-data-refresh',
        data: { workspaceId: wsId },
      });

      const dayOfMonth = new Date().getUTCDate();
      if (dayOfMonth === 1) {
        await step.sendEvent(`trigger-cohort-monthly-${wsKey}`, {
          name: 'crm/cohort-monthly-refresh',
          data: { workspaceId: wsId },
        });
      }

      // =====================================================================
      // ACCUMULATE TOTALS
      // =====================================================================
      totalLeadsSynced += leadCount;
      totalLeadsDeactivated += leadsDeactivated;
      totalLeadActivitiesSynced += leadActivityCount;
      totalLeadPropertyChangesSynced += leadPropertyChangeCount;
      if (irisTriggered) totalIrisTriggered++;

      totalDealsSynced += dealCount;
      totalDealsDeactivated += dealsDeactivated;
      totalDealAssociationsUpdated += dealAssociationsUpdated;
      totalDealActivitiesSynced += dealActivityCount;
      totalDealPropertyChangesSynced += dealPropertyChangeCount;
      if (shouldTriggerAtlasDirectly(agentStates, irisTriggered)) totalAtlasTriggered++;

      // Monthly cohort check for metrics
      if (new Date().getUTCDate() === 1) totalCohortMonthlyRefreshTriggered++;
    }

    console.log(`[Nightly HubSpot Sync] Completed: ${workspaces.length} workspaces`);
    console.log(
      `[Nightly HubSpot Sync] Leads: ${totalLeadsSynced} synced, ${totalLeadsDeactivated} deactivated, ${totalLeadActivitiesSynced} activities`
    );
    console.log(
      `[Nightly HubSpot Sync] Deals: ${totalDealsSynced} synced, ${totalDealsDeactivated} deactivated, ${totalDealActivitiesSynced} activities`
    );
    if (totalCohortMonthlyRefreshTriggered > 0) {
      console.log(
        `[Nightly HubSpot Sync] Cohort Refresh: ${totalCohortMonthlyRefreshTriggered} triggered (monthly refresh)`
      );
    }

    return {
      status: 'completed',
      workspacesProcessed: workspaces.length,
      workspacesSkippedDueToRecentSync: totalSkippedDueToRecentSync,
      leads: {
        synced: totalLeadsSynced,
        deactivated: totalLeadsDeactivated,
        activities: totalLeadActivitiesSynced,
        propertyChanges: totalLeadPropertyChangesSynced,
        irisTriggered: totalIrisTriggered,
      },
      deals: {
        synced: totalDealsSynced,
        deactivated: totalDealsDeactivated,
        associationsUpdated: totalDealAssociationsUpdated,
        activities: totalDealActivitiesSynced,
        propertyChanges: totalDealPropertyChangesSynced,
        atlasTriggered: totalAtlasTriggered,
      },
      cohortSnapshots: {
        triggered: totalCohortMonthlyRefreshTriggered,
      },
    };
  }
);
