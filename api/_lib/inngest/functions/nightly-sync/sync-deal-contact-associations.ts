/**
 * Sync Deal-Contact Associations for Nightly Sync
 *
 * Fetches and updates the associated contacts for deals.
 * This is needed to keep deal.associated_contact_ids up to date.
 *
 * Also sets is_deal_associated = true for contacts associated with active deals.
 *
 * For NEW deals: Fetch all associations
 * For EXISTING deals: Refresh a deterministic rotating subset each night
 */

import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import { chunk, fetchAllRows } from '../initial-sync/utils.js';

// =============================================================================
// TYPES
// =============================================================================

interface SyncDealContactAssociationsResult {
  dealsUpdated: number;
  totalAssociations: number;
  contactsFlaggedAsDealAssociated: number;
}

// =============================================================================
// CONSTANTS
// =============================================================================

// Increased to 100 since we now use batch API (batchGetDealContactAssociations supports 100 per call)
const BATCH_SIZE = 100;
const EXISTING_DEAL_REFRESH_BUCKETS = 5; // ~20% per night in a predictable 5-day rotation

function stableHash(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) - hash + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function shouldRefreshExistingDeal(
  workspaceId: string,
  dealCrmId: string,
  dayBucket: number
): boolean {
  const base = stableHash(`${workspaceId}:${dealCrmId}`);
  return (base + dayBucket) % EXISTING_DEAL_REFRESH_BUCKETS === 0;
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export async function syncDealContactAssociations(
  workspaceId: string,
  newDealCrmIds: string[]
): Promise<SyncDealContactAssociationsResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  // Get all active deals that need association sync
  // For new deals, we definitely need to fetch associations
  // For existing deals, we refresh associations periodically
  // Uses fetchAllRows to paginate past PostgREST's 1,000-row default limit
  // Note: is_active_sync added via migration - use any cast
  const deals = await fetchAllRows<{ id: string; crm_id: string }>((from, to) =>
    (supabase.from('deals').select('id, crm_id').eq('workspace_id', workspaceId) as any)
      .eq('is_active_sync', true)
      .range(from, to)
  );

  if (deals.length === 0) {
    console.log(`[Sync Deal Associations] No active deals found`);
    return { dealsUpdated: 0, totalAssociations: 0, contactsFlaggedAsDealAssociated: 0 };
  }

  const newDealCrmIdSet = new Set(newDealCrmIds);
  const crmIdToDealId = new Map(deals.map((d) => [d.crm_id, d.id]));

  const dayBucket = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
  const newDealsToProcess = deals.filter((d) => newDealCrmIdSet.has(d.crm_id));
  const existingDealsToProcess = deals.filter(
    (d) =>
      !newDealCrmIdSet.has(d.crm_id) && shouldRefreshExistingDeal(workspaceId, d.crm_id, dayBucket)
  );
  const dealsToProcess = [...newDealsToProcess, ...existingDealsToProcess];

  console.log(
    `[Sync Deal Associations] Processing ${dealsToProcess.length} deals ` +
      `(${newDealsToProcess.length} new, ${existingDealsToProcess.length} existing in rotating window)`
  );

  let dealsUpdated = 0;
  let totalAssociations = 0;
  const allAssociatedContactCrmIds = new Set<string>();

  // OPTIMIZED: Use batch API to fetch all associations at once (100 deals per call)
  // Before: 1 API call per deal
  // After: 1 API call per 100 deals
  const batches = chunk(
    dealsToProcess.map((d) => d.crm_id),
    BATCH_SIZE
  );

  for (const [batchIndex, batch] of batches.entries()) {
    const dealAssociations = new Map<string, string[]>();

    // Batch fetch associations for up to 100 deals at once
    const associationsResult = await hubspot.batchGetDealContactAssociations(batch);

    // Map results to deal CRM IDs
    for (const assoc of associationsResult.results || []) {
      const dealCrmId = assoc.from.id;
      const contactIds = (assoc.to || []).map((t) => t.toObjectId);
      dealAssociations.set(dealCrmId, contactIds);
      totalAssociations += contactIds.length;
      // Collect all contact CRM IDs for later flagging
      contactIds.forEach((id: string) => allAssociatedContactCrmIds.add(id));
    }

    // Set empty arrays for deals that had no associations in the response
    for (const dealCrmId of batch) {
      if (!dealAssociations.has(dealCrmId)) {
        dealAssociations.set(dealCrmId, []);
      }
    }

    // Update deals with their contact associations
    for (const [dealCrmId, contactIds] of dealAssociations) {
      const dealId = crmIdToDealId.get(dealCrmId);
      if (!dealId) continue;

      const { error } = await supabase
        .from('deals')
        .update({
          associated_contact_ids: contactIds,
          updated_at: new Date().toISOString(),
        })
        .eq('id', dealId);

      if (error) {
        throw new Error(
          `[Sync Deal Associations] Failed updating deal ${dealId} from batch ${batchIndex}: ${error.message}`
        );
      }

      dealsUpdated++;
    }
  }

  console.log(
    `[Sync Deal Associations] Updated ${dealsUpdated} deals with ${totalAssociations} associations`
  );

  // Set is_deal_associated = true for all contacts associated with active deals
  let contactsFlaggedAsDealAssociated = 0;
  if (allAssociatedContactCrmIds.size > 0) {
    const contactCrmIdBatches = chunk(Array.from(allAssociatedContactCrmIds), 200);

    for (const contactBatch of contactCrmIdBatches) {
      // Note: is_deal_associated column added via migration - use any cast until types are regenerated
      const { error, data } = await (
        supabase
          .from('leads')
          .update({
            is_deal_associated: true,
            updated_at: new Date().toISOString(),
          } as any)
          .eq('workspace_id', workspaceId)
          .in('crm_id', contactBatch) as any
      )
        .eq('is_deal_associated', false)
        .select('id');

      if (error) {
        console.warn(`[Sync Deal Associations] Error flagging contacts:`, error);
      } else {
        contactsFlaggedAsDealAssociated += (data as any[])?.length || 0;
      }
    }

    if (contactsFlaggedAsDealAssociated > 0) {
      console.log(
        `[Sync Deal Associations] Flagged ${contactsFlaggedAsDealAssociated} contacts as deal-associated`
      );
    }
  }

  return { dealsUpdated, totalAssociations, contactsFlaggedAsDealAssociated };
}
