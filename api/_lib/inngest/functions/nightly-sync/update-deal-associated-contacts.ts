/**
 * Update Deal-Associated Contacts for Nightly Sync
 *
 * When deals become inactive (is_active_sync = false), we need to update
 * the is_deal_associated flag for contacts that are no longer associated
 * with ANY active deal.
 *
 * A contact should have is_deal_associated = true only if it's associated
 * with at least one active deal.
 *
 * This uses LOCAL DB evaluation only - no HubSpot API calls.
 */

import { createWorkspaceScopedClient } from '../../../supabase/client.js';

// =============================================================================
// TYPES
// =============================================================================

interface UpdateDealAssociatedContactsResult {
  contactsUpdated: number;
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

/**
 * Update is_deal_associated flag for contacts after deals are deactivated
 *
 * @param workspaceId - The workspace ID
 * @param deactivatedDealIds - Internal IDs of deals that were just deactivated
 */
export async function updateDealAssociatedContacts(
  workspaceId: string,
  deactivatedDealIds: string[]
): Promise<UpdateDealAssociatedContactsResult> {
  if (deactivatedDealIds.length === 0) {
    return { contactsUpdated: 0 };
  }

  const supabase = await createWorkspaceScopedClient(workspaceId);

  console.log(`[Update Deal Contacts] Processing ${deactivatedDealIds.length} deactivated deals`);

  // Step 1: Get the CRM IDs (contact IDs from HubSpot) associated with deactivated deals
  const { data: deactivatedDeals, error: dealError } = await supabase
    .from('deals')
    .select('associated_contact_ids')
    .in('id', deactivatedDealIds);

  if (dealError) {
    console.error(`[Update Deal Contacts] Error fetching deactivated deals:`, dealError);
    return { contactsUpdated: 0 };
  }

  // Collect all contact CRM IDs from deactivated deals
  const affectedContactCrmIds = new Set<string>();
  for (const deal of deactivatedDeals || []) {
    const contactIds = (deal.associated_contact_ids as string[] | null) || [];
    for (const crmId of contactIds) {
      affectedContactCrmIds.add(crmId);
    }
  }

  if (affectedContactCrmIds.size === 0) {
    console.log(`[Update Deal Contacts] No associated contacts found`);
    return { contactsUpdated: 0 };
  }

  console.log(
    `[Update Deal Contacts] Found ${affectedContactCrmIds.size} potentially affected contacts`
  );

  // Step 2: Get all ACTIVE deals and their associated contacts
  const { data: activeDeals, error: activeError } = await supabase
    .from('deals')
    .select('associated_contact_ids')
    .eq('workspace_id', workspaceId)
    .eq('is_active_sync', true);

  if (activeError) {
    console.error(`[Update Deal Contacts] Error fetching active deals:`, activeError);
    return { contactsUpdated: 0 };
  }

  // Build set of contact CRM IDs that are still associated with active deals
  const contactsWithActiveDeals = new Set<string>();
  for (const deal of activeDeals || []) {
    const contactIds = (deal.associated_contact_ids as string[] | null) || [];
    for (const crmId of contactIds) {
      contactsWithActiveDeals.add(crmId);
    }
  }

  // Step 3: Find contacts that need to be updated (no longer associated with any active deal)
  const contactsToDeactivate: string[] = [];
  for (const crmId of affectedContactCrmIds) {
    if (!contactsWithActiveDeals.has(crmId)) {
      contactsToDeactivate.push(crmId);
    }
  }

  if (contactsToDeactivate.length === 0) {
    console.log(`[Update Deal Contacts] All affected contacts still have active deals`);
    return { contactsUpdated: 0 };
  }

  console.log(
    `[Update Deal Contacts] ${contactsToDeactivate.length} contacts no longer have active deals`
  );

  // Step 4: Update is_deal_associated = false for these contacts
  const BATCH_SIZE = 500;
  let totalUpdated = 0;

  for (let i = 0; i < contactsToDeactivate.length; i += BATCH_SIZE) {
    const batch = contactsToDeactivate.slice(i, i + BATCH_SIZE);

    // Note: is_deal_associated column added via migration - use any cast until types are regenerated
    const { error: updateError, data } = await (
      supabase
        .from('leads')
        .update({
          is_deal_associated: false,
          updated_at: new Date().toISOString(),
        } as any)
        .eq('workspace_id', workspaceId)
        .in('crm_id', batch) as any
    ).select('id');

    if (updateError) {
      console.error(`[Update Deal Contacts] Error updating contacts:`, updateError);
    } else {
      totalUpdated += (data as any[])?.length || 0;
    }
  }

  console.log(
    `[Update Deal Contacts] Updated ${totalUpdated} contacts to is_deal_associated = false`
  );

  return { contactsUpdated: totalUpdated };
}

/**
 * Refresh is_deal_associated flag for all contacts in a workspace
 *
 * This is a more comprehensive function that can be used during initial setup
 * or to fix any inconsistencies.
 */
export async function refreshAllDealAssociatedContacts(
  workspaceId: string
): Promise<UpdateDealAssociatedContactsResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  console.log(`[Refresh Deal Contacts] Starting full refresh for workspace ${workspaceId}`);

  // Step 1: Get all contact CRM IDs associated with active deals
  const { data: activeDeals, error: activeError } = await supabase
    .from('deals')
    .select('associated_contact_ids')
    .eq('workspace_id', workspaceId)
    .eq('is_active_sync', true);

  if (activeError) {
    console.error(`[Refresh Deal Contacts] Error fetching active deals:`, activeError);
    return { contactsUpdated: 0 };
  }

  const contactsWithActiveDeals = new Set<string>();
  for (const deal of activeDeals || []) {
    const contactIds = (deal.associated_contact_ids as string[] | null) || [];
    for (const crmId of contactIds) {
      contactsWithActiveDeals.add(crmId);
    }
  }

  console.log(
    `[Refresh Deal Contacts] Found ${contactsWithActiveDeals.size} contacts with active deals`
  );

  // Step 2: Set is_deal_associated = true for contacts with active deals
  if (contactsWithActiveDeals.size > 0) {
    const contactCrmIds = Array.from(contactsWithActiveDeals);
    const BATCH_SIZE = 500;

    for (let i = 0; i < contactCrmIds.length; i += BATCH_SIZE) {
      const batch = contactCrmIds.slice(i, i + BATCH_SIZE);

      // Note: is_deal_associated column added via migration - use any cast until types are regenerated
      await (
        supabase.from('leads').update({
          is_deal_associated: true,
          updated_at: new Date().toISOString(),
        } as any) as any
      )
        .eq('workspace_id', workspaceId)
        .in('crm_id', batch);
    }
  }

  // Step 3: Set is_deal_associated = false for contacts WITHOUT active deals
  // Note: is_deal_associated column added via migration - use any cast until types are regenerated
  let resetCount = 0;
  if (contactsWithActiveDeals.size > 0) {
    const { error: resetError, data } = await (
      supabase
        .from('leads')
        .update({
          is_deal_associated: false,
          updated_at: new Date().toISOString(),
        } as any)
        .eq('workspace_id', workspaceId) as any
    )
      .eq('is_deal_associated', true)
      .not(
        'crm_id',
        'in',
        `(${Array.from(contactsWithActiveDeals)
          .map((id) => `'${id}'`)
          .join(',')})`
      )
      .select('id');

    if (resetError) {
      console.error(`[Refresh Deal Contacts] Error resetting contacts:`, resetError);
    } else {
      resetCount = (data as any[])?.length || 0;
    }
  }

  console.log(`[Refresh Deal Contacts] Refresh complete. Reset ${resetCount} contacts.`);

  return { contactsUpdated: contactsWithActiveDeals.size + resetCount };
}
