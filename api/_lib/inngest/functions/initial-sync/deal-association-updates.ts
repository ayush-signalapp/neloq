/**
 * Deal association update helpers used by initial-sync/fetch-deal-contacts.
 *
 * Intentionally update-only:
 * - Never creates missing deal rows
 * - Only updates existing deals matched by (workspace_id, crm_id)
 */

export interface DealAssociationUpdateResult {
  updatedCount: number;
  skippedCount: number;
}

export interface DealAssociationSupabase {
  from(table: 'deals'): {
    select(columns: string): {
      eq(
        column: string,
        value: string
      ): {
        in(
          column: string,
          values: string[]
        ): PromiseLike<{
          data: Array<{ id: string; crm_id: string }> | null;
          error: { message: string } | null;
        }>;
      };
    };
    update(values: { associated_contact_ids: string[] }): {
      eq(column: string, value: string): PromiseLike<{ error: { message: string } | null }>;
    };
  };
}

export async function updateExistingDealAssociations(
  supabase: DealAssociationSupabase,
  workspaceId: string,
  entries: Array<[string, string[]]>
): Promise<DealAssociationUpdateResult> {
  if (entries.length === 0) {
    return { updatedCount: 0, skippedCount: 0 };
  }

  const crmIds = entries.map(([crmId]) => crmId);
  const { data: existingDeals, error: existingDealsError } = await supabase
    .from('deals')
    .select('id, crm_id')
    .eq('workspace_id', workspaceId)
    .in('crm_id', crmIds);

  if (existingDealsError) {
    throw new Error(
      `[fetch-deal-contacts] Failed loading existing deals: ${existingDealsError.message}`
    );
  }

  const idByCrmId = new Map<string, string>(
    (existingDeals || []).map((deal: { id: string; crm_id: string }) => [deal.crm_id, deal.id])
  );

  let updatedCount = 0;
  let skippedCount = 0;

  for (const [dealCrmId, contactIds] of entries) {
    const dealId = idByCrmId.get(dealCrmId);
    if (!dealId) {
      skippedCount++;
      continue;
    }

    const { error: updateError } = await supabase
      .from('deals')
      .update({
        associated_contact_ids: contactIds,
      })
      .eq('id', dealId);

    if (updateError) {
      throw new Error(
        `[fetch-deal-contacts] Failed updating association for deal CRM ID ${dealCrmId}: ${updateError.message}`
      );
    }

    updatedCount++;
  }

  return { updatedCount, skippedCount };
}
