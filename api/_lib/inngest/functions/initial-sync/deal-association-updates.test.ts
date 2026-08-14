import { describe, expect, it } from 'vitest';
import { updateExistingDealAssociations } from './deal-association-updates.js';
import type { DealAssociationSupabase } from './deal-association-updates.js';

type DealRow = {
  id: string;
  workspace_id: string;
  crm_id: string;
  associated_contact_ids?: string[];
};

function createSupabaseMock(
  seedDeals: DealRow[],
  options: { selectError?: string; failUpdateForDealId?: string } = {}
) {
  const deals = seedDeals.map((deal) => ({ ...deal }));

  return {
    deals,
    from(table: string) {
      if (table !== 'deals') {
        throw new Error(`Unexpected table in test: ${table}`);
      }

      return {
        select: () => ({
          eq: (_column: string, workspaceId: string) => ({
            in: (_inColumn: string, crmIds: string[]) => {
              if (options.selectError) {
                return Promise.resolve({ data: null, error: { message: options.selectError } });
              }

              const data = deals
                .filter((deal) => deal.workspace_id === workspaceId && crmIds.includes(deal.crm_id))
                .map((deal) => ({ id: deal.id, crm_id: deal.crm_id }));

              return Promise.resolve({ data, error: null });
            },
          }),
        }),
        update: (payload: { associated_contact_ids: string[] }) => ({
          eq: (_column: string, dealId: string) => {
            if (options.failUpdateForDealId === dealId) {
              return Promise.resolve({ error: { message: `forced update failure for ${dealId}` } });
            }

            const index = deals.findIndex((deal) => deal.id === dealId);
            if (index >= 0) {
              deals[index] = { ...deals[index], ...payload };
            }
            return Promise.resolve({ error: null });
          },
        }),
      };
    },
  };
}

describe('updateExistingDealAssociations', () => {
  it('updates existing deals and skips missing CRM IDs without inserting rows', async () => {
    const supabase = createSupabaseMock([
      { id: 'd1', workspace_id: 'ws-1', crm_id: 'crm-a' },
      { id: 'd2', workspace_id: 'ws-1', crm_id: 'crm-b' },
    ]);

    const result = await updateExistingDealAssociations(
      supabase as DealAssociationSupabase,
      'ws-1',
      [
        ['crm-a', ['c-1', 'c-2']],
        ['crm-missing', ['c-3']],
      ]
    );

    expect(result).toEqual({ updatedCount: 1, skippedCount: 1 });
    expect(supabase.deals).toHaveLength(2);
    expect(supabase.deals.find((deal) => deal.crm_id === 'crm-a')?.associated_contact_ids).toEqual([
      'c-1',
      'c-2',
    ]);
    expect(
      supabase.deals.find((deal) => deal.crm_id === 'crm-b')?.associated_contact_ids
    ).toBeUndefined();
  });

  it('throws when loading existing deals fails', async () => {
    const supabase = createSupabaseMock([], { selectError: 'db read failed' });

    await expect(
      updateExistingDealAssociations(supabase as DealAssociationSupabase, 'ws-1', [
        ['crm-a', ['c-1']],
      ])
    ).rejects.toThrow('db read failed');
  });

  it('throws when updating an existing deal fails', async () => {
    const supabase = createSupabaseMock([{ id: 'd1', workspace_id: 'ws-1', crm_id: 'crm-a' }], {
      failUpdateForDealId: 'd1',
    });

    await expect(
      updateExistingDealAssociations(supabase as DealAssociationSupabase, 'ws-1', [
        ['crm-a', ['c-1']],
      ])
    ).rejects.toThrow('forced update failure for d1');
  });
});
