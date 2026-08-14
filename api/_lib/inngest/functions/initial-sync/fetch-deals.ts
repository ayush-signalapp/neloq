/**
 * Fetch Active Deals from HubSpot
 * Uses configured scope from agent_configurations to filter deals per pipeline
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { buildActiveDealFilters } from '../../../hubspot/filters.js';
import { sendErrorAlert } from '../../../utils/email.js';
import {
  assertInitialSyncWorkerInvocationAuthorized,
  transformHubSpotDeal,
  logPrefix,
  logProgress,
} from './utils.js';
import { SYSTEM_DEAL_PROPERTIES } from './types.js';
import {
  getWorkspaceFieldMappings,
  buildPropertyList,
  getImportedFieldKeys,
  type FieldMapping,
} from '../../../shared/workspace-field-mappings.js';

const MAX_PAGES_PER_PIPELINE = 150; // Safety limit per pipeline: 15,000 deals max per pipeline

export const fetchDeals = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-deals',
    retries: 3,
    concurrency: {
      limit: 5,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-deals' },
  async ({ event, step }) => {
    const { workspaceId, jobId, invocationToken } = event.data;
    const log = (msg: string) => console.info(`${logPrefix('fetch-deals', workspaceId)} ${msg}`);

    log(`Starting deals fetch for job: ${jobId}`);

    try {
      await step.run('validate-sync-job', async () => {
        await assertInitialSyncWorkerInvocationAuthorized(workspaceId, jobId, invocationToken);
        return { valid: true };
      });

      // ========================================================================
      // STEP 1: Get all deal guardian configurations (one per active pipeline)
      // ========================================================================
      const pipelineConfigs = await step.run('get-deal-configs', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { data: configs, error } = await supabase
          .from('agent_configurations')
          .select('id, pipeline_id, configuration')
          .eq('workspace_id', workspaceId)
          .eq('agent_type', 'active_deal_guardian');

        if (error) throw error;

        // Filter to only active pipelines
        return (configs || []).filter((config) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const configData = config.configuration as any;
          return configData?.scope?.is_active !== false;
        });
      });

      log(`Found ${pipelineConfigs.length} active pipeline configurations`);

      // ========================================================================
      // STEP 2: Get HubSpot portal ID for building CRM record URLs
      // ========================================================================
      const portalId = await step.run('get-portal-id', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const { data } = await supabase
          .from('integrations')
          .select('remote_id')
          .eq('workspace_id', workspaceId)
          .eq('provider', 'hubspot')
          .single();
        return data?.remote_id || null;
      });

      // ========================================================================
      // STEP 2b: Load workspace field mappings for dynamic property list
      // ========================================================================
      const dealFieldConfig = await step.run('load-deal-field-mappings', async () => {
        const mappings = await getWorkspaceFieldMappings(workspaceId, 'deal');
        const importedDealFields = await getImportedFieldKeys(workspaceId, 'deal');
        return {
          properties: buildPropertyList(mappings, SYSTEM_DEAL_PROPERTIES, importedDealFields),
          mappings,
          importedDealFields,
        };
      });

      // ========================================================================
      // STEP 3: Fetch deals for each pipeline
      // ========================================================================
      let totalFetchedCount = 0;
      const allDealIds: string[] = [];

      for (let pipelineIndex = 0; pipelineIndex < pipelineConfigs.length; pipelineIndex++) {
        const pipelineConfig = pipelineConfigs[pipelineIndex];
        const pipelineId = pipelineConfig.pipeline_id;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const scope = (pipelineConfig.configuration as any)?.scope || {};

        log(`Processing pipeline ${pipelineIndex + 1}/${pipelineConfigs.length}: ${pipelineId}`);

        // Build filters for this pipeline
        const filters = buildActiveDealFilters({
          pipeline_id: pipelineId || undefined,
          active_stages: scope.active_stages,
          date_filters: scope.date_filters,
          custom_filters: scope.custom_filters,
          team_ids: scope.teams?.included_ids,
        });

        // Get count for this pipeline
        const pipelineCount = await step.run(`get-deal-count-${pipelineId}`, async () => {
          const hubspot = await getHubSpotCompatClient(workspaceId);
          const result = await hubspot.searchDealsWithProperties(filters, [], 1);
          return result.total || 0;
        });

        log(`Pipeline ${pipelineId}: ${pipelineCount} deals to fetch`);

        // Paginate through deals for this pipeline
        let cursor: string | undefined;
        let pipelineFetchedCount = 0;
        let pageNumber = 0;

        while (pageNumber < MAX_PAGES_PER_PIPELINE) {
          const pageResult = await step.run(
            `fetch-deals-${pipelineId}-page-${pageNumber}`,
            async () => {
              const hubspot = await getHubSpotCompatClient(workspaceId);
              const response = await hubspot.searchDealsWithProperties(
                filters,
                dealFieldConfig.properties,
                100,
                cursor
              );

              return {
                results: response.results || [],
                nextCursor: response.paging?.next?.after,
                total: response.total,
              };
            }
          );

          if (pageResult.results.length === 0) {
            break;
          }

          // Transform and upsert deals
          await step.run(`upsert-deals-${pipelineId}-batch-${pageNumber}`, async () => {
            const supabase = await createWorkspaceScopedClient(workspaceId);

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const dealsToUpsert = pageResult.results.map((deal: any) =>
              transformHubSpotDeal(
                deal,
                workspaceId,
                true,
                portalId,
                dealFieldConfig.mappings as FieldMapping[],
                dealFieldConfig.importedDealFields
              )
            );

            const { error } = await supabase.from('deals').upsert(dealsToUpsert, {
              onConflict: 'workspace_id,crm_id',
              ignoreDuplicates: false,
            });

            if (error) {
              log(`Error upserting deals batch for pipeline ${pipelineId}: ${error.message}`);
              throw error;
            }

            return { upserted: dealsToUpsert.length };
          });

          // Collect deal IDs
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          allDealIds.push(...pageResult.results.map((r: any) => r.id));
          pipelineFetchedCount += pageResult.results.length;
          cursor = pageResult.nextCursor;

          logProgress(
            `fetch-deals:${pipelineId}`,
            workspaceId,
            pipelineFetchedCount,
            pipelineCount
          );

          if (!cursor) break;
          pageNumber++;
        }

        totalFetchedCount += pipelineFetchedCount;
        log(`Pipeline ${pipelineId}: Fetched ${pipelineFetchedCount} deals`);
      }

      log(
        `Completed: Fetched ${totalFetchedCount} total deals across ${pipelineConfigs.length} pipelines`
      );

      // ========================================================================
      // STEP 3: Emit completion event
      // ========================================================================
      await step.sendEvent('deals-complete-event', {
        name: 'crm/hubspot/initial-sync/fetch-deals-complete',
        data: {
          workspaceId,
          jobId,
          dealCount: totalFetchedCount,
          dealIds: allDealIds,
        },
      });

      return {
        success: true,
        workspaceId,
        jobId,
        dealCount: totalFetchedCount,
        dealIds: allDealIds,
        pipelinesProcessed: pipelineConfigs.length,
      };
    } catch (error) {
      await sendErrorAlert(error as Error, { workspaceId, jobId, step: 'fetch-deals' });
      throw error;
    }
  }
);
