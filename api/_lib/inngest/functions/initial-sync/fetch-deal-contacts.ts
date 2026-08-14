/**
 * Fetch Contacts Associated with Active Deals
 *
 * Each step is self-contained: fetches associations, fetches new contacts,
 * upserts leads, and updates deal associations — returning only a tiny summary.
 * This avoids cross-step state accumulation that causes Inngest memoization
 * overhead and Vercel serverless timeouts at scale (~7K+ deals).
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { sendErrorAlert } from '../../../utils/email.js';
import {
  assertInitialSyncWorkerInvocationAuthorized,
  transformContactToLead,
  chunk,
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
import {
  updateExistingDealAssociations,
  type DealAssociationSupabase,
} from './deal-association-updates.js';

const BATCH_SIZE = 100; // HubSpot batch API limit

export const fetchDealContacts = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-deal-contacts',
    retries: 3,
    concurrency: {
      limit: 5,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-deal-contacts' },
  async ({ event, step }) => {
    const { workspaceId, jobId, dealIds, invocationToken } = event.data;
    const log = (msg: string) =>
      console.info(`${logPrefix('fetch-deal-contacts', workspaceId)} ${msg}`);

    log(`Starting deal contacts fetch for ${dealIds.length} deals`);

    try {
      await step.run('validate-sync-job', async () => {
        await assertInitialSyncWorkerInvocationAuthorized(workspaceId, jobId, invocationToken);
        return { valid: true };
      });

      // ========================================================================
      // STEP 1: Get HubSpot portal ID for building CRM record URLs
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
      // STEP 2: Process deals in self-contained batches
      //
      // Each batch: get associations → identify new contacts → fetch from
      // HubSpot → upsert to leads → update deal associations. Returns only
      // a tiny summary { dealsProcessed, newContacts, dealsUpdated }.
      // ========================================================================
      // Load workspace field mappings for dynamic property list
      const leadFieldConfig = await step.run('load-lead-field-mappings', async () => {
        const mappings = await getWorkspaceFieldMappings(workspaceId, 'lead');
        const importedLeadFields = await getImportedFieldKeys(workspaceId, 'contact');
        return {
          properties: buildPropertyList(mappings, SYSTEM_CONTACT_PROPERTIES, importedLeadFields),
          mappings,
          importedLeadFields,
        };
      });

      const dealBatches = chunk(dealIds, BATCH_SIZE);
      let totalNewContacts = 0;
      let totalDealsUpdated = 0;

      log(`Processing ${dealIds.length} deals in ${dealBatches.length} self-contained batches`);

      for (let batchIndex = 0; batchIndex < dealBatches.length; batchIndex++) {
        const batchDealIds = dealBatches[batchIndex];

        const batchResult = await step.run(`process-deal-batch-${batchIndex}`, async () => {
          const hubspot = await getHubSpotCompatClient(workspaceId);
          const supabase = await createWorkspaceScopedClient(workspaceId);

          // 1. Get associations: which contacts are linked to these deals?
          const assocResult = await hubspot.batchGetDealContactAssociations(
            batchDealIds as string[]
          );
          const associations = assocResult.results || [];

          // 2. Build deal → contact mapping and collect all unique contact IDs
          const dealContactEntries: Array<[string, string[]]> = [];
          const allContactCrmIds = new Set<string>();

          for (const assoc of associations) {
            const dealCrmId = assoc.from?.id;
            const contactIds = (assoc.to || []).map((c: { toObjectId: string }) => c.toObjectId);

            if (dealCrmId && contactIds.length > 0) {
              dealContactEntries.push([dealCrmId, contactIds]);
              for (const cid of contactIds) {
                allContactCrmIds.add(cid);
              }
            }
          }

          if (allContactCrmIds.size === 0) {
            return { dealsProcessed: batchDealIds.length, newContacts: 0, dealsUpdated: 0 };
          }

          // 3. Check which contacts already exist in Supabase
          const contactCrmIdArray = Array.from(allContactCrmIds);
          const { data: existingLeads, error: existingLeadsError } = await supabase
            .from('leads')
            .select('crm_id, is_active_lead')
            .eq('workspace_id', workspaceId)
            .in('crm_id', contactCrmIdArray);

          if (existingLeadsError) {
            throw new Error(`Failed to check existing leads: ${existingLeadsError.message}`);
          }

          const existingLeadMap = new Map<string, boolean>(
            (existingLeads || []).map((l) => [l.crm_id, l.is_active_lead])
          );
          const existingCrmIds = new Set(existingLeadMap.keys());

          // 4. Filter to NEW contacts only (not yet in Supabase)
          const newContactCrmIds = contactCrmIdArray.filter((id) => !existingCrmIds.has(id));

          // 5. Fetch new contacts from HubSpot (chunked to respect 100-ID limit) and upsert
          let newContactsUpserted = 0;
          if (newContactCrmIds.length > 0) {
            const contactChunks = chunk(newContactCrmIds, BATCH_SIZE);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- HubSpot compat client returns any[]
            const contacts: any[] = [];
            for (const contactChunk of contactChunks) {
              const contactResult = await hubspot.batchReadContactsRaw(
                contactChunk,
                leadFieldConfig.properties
              );
              contacts.push(...(contactResult.results || []));
            }

            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- HubSpot contact type untyped
            const leadsToUpsert = contacts.map((contact: any) => {
              // Preserve existing is_active_lead flag if contact was already fetched
              const existingIsActiveLead = existingLeadMap.get(contact.id) || false;
              return transformContactToLead(
                contact,
                workspaceId,
                {
                  isActiveLead: existingIsActiveLead,
                  isDealAssociated: true,
                },
                portalId,
                leadFieldConfig.mappings as FieldMapping[],
                leadFieldConfig.importedLeadFields
              );
            });

            if (leadsToUpsert.length > 0) {
              const { error: upsertError } = await supabase
                .from('leads')
                // eslint-disable-next-line @typescript-eslint/no-explicit-any -- transformContactToLead returns loosely typed object
                .upsert(leadsToUpsert as any, {
                  onConflict: 'workspace_id,crm_id',
                  ignoreDuplicates: false,
                });

              if (upsertError) {
                throw new Error(
                  `Error upserting contacts batch ${batchIndex}: ${upsertError.message}`
                );
              }

              newContactsUpserted = leadsToUpsert.length;
            }
          }

          // 6. Update deal association columns
          let dealsUpdated = 0;
          if (dealContactEntries.length > 0) {
            const result = await updateExistingDealAssociations(
              supabase as unknown as DealAssociationSupabase,
              workspaceId,
              dealContactEntries
            );
            dealsUpdated = result.updatedCount;

            if (result.skippedCount > 0) {
              console.info(
                `${logPrefix('fetch-deal-contacts', workspaceId)} Skipped ${result.skippedCount} deal association updates (missing deals) in batch ${batchIndex}`
              );
            }
          }

          return {
            dealsProcessed: batchDealIds.length,
            newContacts: newContactsUpserted,
            dealsUpdated,
          };
        });

        totalNewContacts += batchResult.newContacts;
        totalDealsUpdated += batchResult.dealsUpdated;

        logProgress(
          'fetch-deal-contacts',
          workspaceId,
          (batchIndex + 1) * BATCH_SIZE,
          dealIds.length
        );
      }

      log(
        `Completed: Fetched ${totalNewContacts} new contacts, updated ${totalDealsUpdated} deal associations`
      );

      // ========================================================================
      // STEP 3: Emit completion event
      // ========================================================================
      await step.sendEvent('deal-contacts-complete-event', {
        name: 'crm/hubspot/initial-sync/fetch-deal-contacts-complete',
        data: {
          workspaceId,
          jobId,
          contactCount: totalNewContacts,
        },
      });

      return {
        success: true,
        workspaceId,
        jobId,
        contactCount: totalNewContacts,
        newContactsFetched: totalNewContacts,
        dealsUpdated: totalDealsUpdated,
      };
    } catch (error) {
      await sendErrorAlert(error as Error, { workspaceId, jobId, step: 'fetch-deal-contacts' });
      throw error;
    }
  }
);
