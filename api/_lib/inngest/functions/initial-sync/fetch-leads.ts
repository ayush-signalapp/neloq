/**
 * Fetch Active Leads from HubSpot
 * Uses configured scope from agent_configurations to filter leads
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { buildActiveLeadFilters } from '../../../hubspot/filters.js';
import { sendErrorAlert } from '../../../utils/email.js';
import {
  assertInitialSyncWorkerInvocationAuthorized,
  transformContactToLead,
  logPrefix,
  logProgress,
} from './utils.js';
import { SYSTEM_CONTACT_PROPERTIES } from './types.js';
import {
  getWorkspaceFieldMappings,
  buildPropertyList,
  getImportedFieldKeys,
  type FieldMapping,
} from '../../../shared/workspace-field-mappings.js';

const MAX_PAGES = 350; // Safety limit: 35,000 leads max (increased from 200 to support larger workspaces)

export const fetchLeads = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-leads',
    retries: 3,
    concurrency: {
      limit: 5,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-leads' },
  async ({ event, step }) => {
    const { workspaceId, jobId, invocationToken } = event.data;
    const log = (msg: string) => console.info(`${logPrefix('fetch-leads', workspaceId)} ${msg}`);

    log(`Starting leads fetch for job: ${jobId}`);

    try {
      await step.run('validate-sync-job', async () => {
        await assertInitialSyncWorkerInvocationAuthorized(workspaceId, jobId, invocationToken);
        return { valid: true };
      });

      // ========================================================================
      // STEP 1: Get existing leads to preserve is_deal_associated flag
      // ========================================================================
      const existingLeadFlags = await step.run('get-existing-lead-flags', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { data: leads, error } = await supabase
          .from('leads')
          .select('crm_id, is_deal_associated')
          .eq('workspace_id', workspaceId);

        if (error) throw error;

        // Return as array of [crm_id, is_deal_associated] pairs (JSON-serializable)
        return (leads || []).map((l) => [l.crm_id, l.is_deal_associated] as [string, boolean]);
      });

      // Convert to Map after step for efficient lookups
      const existingDealAssociatedMap = new Map<string, boolean>(existingLeadFlags);

      // ========================================================================
      // STEP 2: Get lead scope configuration
      // ========================================================================
      const scope = await step.run('get-lead-scope', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { data: config, error } = await supabase
          .from('agent_configurations')
          .select('configuration')
          .eq('workspace_id', workspaceId)
          .eq('agent_type', 'active_lead_monitor')
          .single();

        if (error && error.code !== 'PGRST116') {
          throw error;
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const configData = config?.configuration as any;
        return configData?.scope || {};
      });

      // ========================================================================
      // STEP 2b: Get HubSpot portal ID for building CRM record URLs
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
      // STEP 2c: Load workspace field mappings for dynamic property list
      // ========================================================================
      const leadFieldConfig = await step.run('load-lead-field-mappings', async () => {
        const mappings = await getWorkspaceFieldMappings(workspaceId, 'lead');
        const importedLeadFields = await getImportedFieldKeys(workspaceId, 'contact');
        return {
          properties: buildPropertyList(mappings, SYSTEM_CONTACT_PROPERTIES, importedLeadFields),
          mappings,
          importedLeadFields,
        };
      });

      log(`Lead scope: ${JSON.stringify(scope)}`);

      // Build filters from scope
      const filters = buildActiveLeadFilters({
        active_statuses: scope.active_statuses,
        date_filters: scope.date_filters,
        custom_filters: scope.custom_filters,
        team_ids: scope.teams?.included_ids,
      });

      // ========================================================================
      // STEP 3: Get total count first
      // ========================================================================
      const totalCount = await step.run('get-lead-count', async () => {
        const hubspot = await getHubSpotCompatClient(workspaceId);
        const result = await hubspot.searchContactsWithProperties(filters, [], 1);
        return result.total || 0;
      });

      log(`Total leads to fetch: ${totalCount}`);

      // ========================================================================
      // STEP 4: Paginate through all leads
      // ========================================================================
      let cursor: string | undefined;
      let fetchedCount = 0;
      let pageNumber = 0;
      const allLeadIds: string[] = [];

      while (pageNumber < MAX_PAGES) {
        const pageResult = await step.run(`fetch-leads-page-${pageNumber}`, async () => {
          const hubspot = await getHubSpotCompatClient(workspaceId);
          const response = await hubspot.searchContactsWithProperties(
            filters,
            leadFieldConfig.properties,
            100,
            cursor
          );

          return {
            results: response.results || [],
            nextCursor: response.paging?.next?.after,
            total: response.total,
          };
        });

        if (pageResult.results.length === 0) {
          log('No more results, ending pagination');
          break;
        }

        // Transform and upsert leads (preserving existing is_deal_associated flag)
        await step.run(`upsert-leads-batch-${pageNumber}`, async () => {
          const supabase = await createWorkspaceScopedClient(workspaceId);

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const leadsToUpsert = pageResult.results.map((contact: any) => {
            const existingIsDealAssociated = existingDealAssociatedMap.get(contact.id) || false;
            return transformContactToLead(
              contact,
              workspaceId,
              {
                isActiveLead: true,
                isDealAssociated: existingIsDealAssociated,
              },
              portalId,
              leadFieldConfig.mappings as FieldMapping[],
              leadFieldConfig.importedLeadFields
            );
          });

          // Note: New columns (is_active_lead, is_deal_associated) added via migration
          // Use any cast until Supabase types are regenerated
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { error } = await supabase.from('leads').upsert(leadsToUpsert as any, {
            onConflict: 'workspace_id,crm_id',
            ignoreDuplicates: false,
          });

          if (error) {
            log(`Error upserting leads batch ${pageNumber}: ${error.message}`);
            throw error;
          }

          return { upserted: leadsToUpsert.length };
        });

        // Collect lead IDs
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        allLeadIds.push(...pageResult.results.map((r: any) => r.id));
        fetchedCount += pageResult.results.length;
        cursor = pageResult.nextCursor;

        logProgress('fetch-leads', workspaceId, fetchedCount, totalCount);

        if (!cursor) {
          log('No more cursor, ending pagination');
          break;
        }

        pageNumber++;
      }

      if (pageNumber >= MAX_PAGES) {
        log(`Warning: Reached max pages limit (${MAX_PAGES}), some leads may not be fetched`);
      }

      log(`Completed: Fetched ${fetchedCount} leads`);

      // ========================================================================
      // STEP 5: Emit completion event
      // ========================================================================
      await step.sendEvent('leads-complete-event', {
        name: 'crm/hubspot/initial-sync/fetch-leads-complete',
        data: {
          workspaceId,
          jobId,
          leadCount: fetchedCount,
          leadIds: allLeadIds,
        },
      });

      return {
        success: true,
        workspaceId,
        jobId,
        leadCount: fetchedCount,
        leadIds: allLeadIds,
      };
    } catch (error) {
      await sendErrorAlert(error as Error, { workspaceId, jobId, step: 'fetch-leads' });
      throw error;
    }
  }
);
