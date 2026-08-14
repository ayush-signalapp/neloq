import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createWorkspaceScopedClientMock, getHubSpotCompatClientMock } = vi.hoisted(() => ({
  createWorkspaceScopedClientMock: vi.fn(),
  getHubSpotCompatClientMock: vi.fn(),
}));

vi.mock('../../../supabase/client.js', () => ({
  createWorkspaceScopedClient: createWorkspaceScopedClientMock,
}));

vi.mock('../../../crm/hubspot/compat-client.js', () => ({
  getHubSpotCompatClient: getHubSpotCompatClientMock,
}));

import { syncDealContactAssociations } from './sync-deal-contact-associations.js';

function createSupabaseMock(activeDeals: Array<{ id: string; crm_id: string }>) {
  const dealUpdates: Array<{ dealId: string; payload: Record<string, unknown> }> = [];

  // fetchAllRows chains .select().eq().eq().range() and awaits the result.
  // The final .range() must return a thenable with { data, error }.
  const selectBuilder: any = {
    eq: vi.fn(),
    range: vi.fn(),
  };
  selectBuilder.eq.mockReturnValue(selectBuilder);
  selectBuilder.range.mockImplementation(() => ({
    then: (resolve: any) => resolve({ data: activeDeals, error: null }),
  }));

  return {
    dealUpdates,
    client: {
      from: vi.fn((table: string) => {
        if (table !== 'deals') {
          throw new Error(`Unexpected table access in test: ${table}`);
        }

        return {
          select: vi.fn(() => selectBuilder),
          update: vi.fn((payload: Record<string, unknown>) => ({
            eq: vi.fn((column: string, value: string) => {
              if (column !== 'id') {
                throw new Error(`Unexpected update filter column in test: ${column}`);
              }
              dealUpdates.push({ dealId: value, payload });
              return { error: null };
            }),
          })),
        };
      }),
    },
  };
}

describe('syncDealContactAssociations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('throws on association batch fetch failure instead of writing empty fallback', async () => {
    const { client, dealUpdates } = createSupabaseMock([
      { id: 'deal-1', crm_id: 'crm-1' },
      { id: 'deal-2', crm_id: 'crm-2' },
    ]);

    createWorkspaceScopedClientMock.mockResolvedValue(client);
    getHubSpotCompatClientMock.mockResolvedValue({
      batchGetDealContactAssociations: vi.fn().mockRejectedValue(new Error('batch failed hard')),
    });

    await expect(syncDealContactAssociations('ws-1', ['crm-1', 'crm-2'])).rejects.toThrow(
      'batch failed hard'
    );
    expect(dealUpdates).toHaveLength(0);
  });

  it('writes explicit empty arrays only when batch fetch succeeds with no associations', async () => {
    const { client, dealUpdates } = createSupabaseMock([
      { id: 'deal-1', crm_id: 'crm-1' },
      { id: 'deal-2', crm_id: 'crm-2' },
    ]);

    createWorkspaceScopedClientMock.mockResolvedValue(client);
    getHubSpotCompatClientMock.mockResolvedValue({
      batchGetDealContactAssociations: vi.fn().mockResolvedValue({ results: [] }),
    });

    const result = await syncDealContactAssociations('ws-1', ['crm-1', 'crm-2']);

    expect(result.dealsUpdated).toBe(2);
    expect(result.totalAssociations).toBe(0);
    expect(dealUpdates).toHaveLength(2);
    expect(dealUpdates.map((u) => u.payload.associated_contact_ids)).toEqual([[], []]);
    expect(dealUpdates.map((u) => u.dealId)).toEqual(['deal-1', 'deal-2']);
  });
});
