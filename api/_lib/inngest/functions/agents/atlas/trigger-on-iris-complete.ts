/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Atlas Agent - Trigger on Iris Completion
 *
 * Listens for Iris completion events and triggers Atlas sync.
 * This ensures lead activities are analyzed before deal analysis,
 * so Atlas has access to semantic tags from lead activities.
 *
 * Events handled:
 * - iris/initial-sync-complete → triggers atlas/initial-sync
 * - iris/daily-sync-complete → triggers atlas/daily-analysis
 */

import { inngest } from '../../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../../supabase/client.js';

// =============================================================================
// PURE HELPERS — exported for testing
// =============================================================================

interface AtlasConfig {
  id: string;
  pipeline_id: string;
  configuration: { is_active?: boolean; scope?: any } | null;
}

/** @internal Exported for testing only */
export function filterActiveAtlasConfigs(configs: AtlasConfig[]): AtlasConfig[] {
  return (configs || []).filter((c) => (c.configuration as any)?.is_active);
}

/** @internal Exported for testing only */
export function computeTriggerResult(activeConfigs: AtlasConfig[]) {
  if (activeConfigs.length === 0) {
    return { triggered: false as const, reason: 'no_active_atlas_config' };
  }
  return {
    triggered: true as const,
    atlasConfigCount: activeConfigs.length,
    atlasConfigIds: activeConfigs.map((c) => c.id),
  };
}

/** @internal Exported for testing only */
export function buildAtlasEvents(
  activeConfigs: AtlasConfig[],
  workspaceId: string,
  eventName: 'atlas/initial-sync' | 'atlas/daily-analysis'
) {
  return activeConfigs.map((config) => ({
    name: eventName,
    data: {
      workspaceId,
      agentConfigurationId: config.id,
    },
  }));
}

// =============================================================================
// TRIGGER ATLAS INITIAL SYNC ON IRIS COMPLETION
// =============================================================================

export const atlasInitialSyncTrigger = inngest.createFunction(
  {
    id: 'atlas-initial-sync-trigger',
    retries: 3,
  },
  { event: 'iris/initial-sync-complete' },
  async ({ event, step }) => {
    const { workspaceId } = event.data;

    console.log(
      `[Atlas Trigger] Iris initial sync completed for workspace ${workspaceId}, triggering Atlas`
    );

    // Get all active Atlas configurations for this workspace
    const atlasConfigs = await step.run('get-atlas-configs', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      const { data: configs, error } = await supabase
        .from('agent_configurations')
        .select('id, pipeline_id, configuration')
        .eq('workspace_id', workspaceId)
        .eq('agent_type', 'active_deal_guardian');

      if (error) {
        console.error(`[Atlas Trigger] Error fetching Atlas configs: ${error.message}`);
        return [];
      }

      return filterActiveAtlasConfigs((configs || []) as AtlasConfig[]);
    });

    // Cast needed: Inngest's Jsonify makes step.run return types optional
    const typedConfigs = atlasConfigs as AtlasConfig[];
    const result = computeTriggerResult(typedConfigs);
    if (!result.triggered) {
      console.log(`[Atlas Trigger] No active Atlas agent configured for workspace ${workspaceId}`);
      return result;
    }

    // Trigger Atlas initial sync for each active configuration (one per pipeline)
    await step.sendEvent(
      'trigger-atlas-initial-syncs',
      buildAtlasEvents(typedConfigs, workspaceId, 'atlas/initial-sync')
    );

    console.log(`[Atlas Trigger] Triggered ${typedConfigs.length} Atlas initial sync(s)`);

    return result;
  }
);

// =============================================================================
// TRIGGER ATLAS DAILY SYNC ON IRIS COMPLETION
// =============================================================================

export const atlasDailySyncTrigger = inngest.createFunction(
  {
    id: 'atlas-daily-sync-trigger',
    retries: 3,
  },
  { event: 'iris/daily-sync-complete' },
  async ({ event, step }) => {
    const { workspaceId } = event.data;

    console.log(
      `[Atlas Trigger] Iris daily sync completed for workspace ${workspaceId}, triggering Atlas`
    );

    // Get all active Atlas configurations for this workspace
    const atlasConfigs = await step.run('get-atlas-configs', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      const { data: configs, error } = await supabase
        .from('agent_configurations')
        .select('id, pipeline_id, configuration')
        .eq('workspace_id', workspaceId)
        .eq('agent_type', 'active_deal_guardian');

      if (error) {
        console.error(`[Atlas Trigger] Error fetching Atlas configs: ${error.message}`);
        return [];
      }

      return filterActiveAtlasConfigs((configs || []) as AtlasConfig[]);
    });

    // Cast needed: Inngest's Jsonify makes step.run return types optional
    const typedConfigs = atlasConfigs as AtlasConfig[];
    const result = computeTriggerResult(typedConfigs);
    if (!result.triggered) {
      console.log(`[Atlas Trigger] No active Atlas agent configured for workspace ${workspaceId}`);
      return result;
    }

    // Trigger Atlas daily sync for each active configuration (one per pipeline)
    await step.sendEvent(
      'trigger-atlas-daily-syncs',
      buildAtlasEvents(typedConfigs, workspaceId, 'atlas/daily-analysis')
    );

    console.log(`[Atlas Trigger] Triggered ${typedConfigs.length} Atlas daily sync(s)`);

    return result;
  }
);
