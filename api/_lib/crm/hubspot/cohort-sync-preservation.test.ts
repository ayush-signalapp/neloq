import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  createWorkspaceScopedClientMock,
  getHubSpotCompatClientMock,
  searchDealsWithPropertiesMock,
  searchContactsWithPropertiesMock,
  batchGetDealContactAssociationsMock,
  batchReadContactsRawMock,
} = vi.hoisted(() => ({
  createWorkspaceScopedClientMock: vi.fn(),
  getHubSpotCompatClientMock: vi.fn(),
  searchDealsWithPropertiesMock: vi.fn(),
  searchContactsWithPropertiesMock: vi.fn(),
  batchGetDealContactAssociationsMock: vi.fn(),
  batchReadContactsRawMock: vi.fn(),
}));

vi.mock('../../supabase/client.js', () => ({
  createWorkspaceScopedClient: createWorkspaceScopedClientMock,
}));

vi.mock('./compat-client.js', () => ({
  getHubSpotCompatClient: getHubSpotCompatClientMock,
}));

import {
  syncDealCohortFromHubSpot,
  syncLeadCohortFromHubSpot,
  syncDealContactsForCohort,
} from './cohort-sync.js';

type TableName = 'integrations' | 'deals' | 'leads' | 'crm_sync_state' | 'workspace_field_mappings';

type Row = Record<string, any>;

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function createInMemorySupabase(seed: Partial<Record<TableName, Row[]>> = {}) {
  const tables: Record<TableName, Row[]> = {
    integrations: deepClone(seed.integrations || []),
    deals: deepClone(seed.deals || []),
    leads: deepClone(seed.leads || []),
    crm_sync_state: deepClone(seed.crm_sync_state || []),
    workspace_field_mappings: deepClone(seed.workspace_field_mappings || []),
  };

  function buildQuery(table: TableName) {
    const state: {
      selectColumns?: string;
      filters: Array<(row: Row) => boolean>;
      updateValues?: Row;
    } = {
      filters: [],
    };

    const runSelect = () => {
      let rows = tables[table].filter((row) => state.filters.every((predicate) => predicate(row)));

      if (state.selectColumns && state.selectColumns !== '*') {
        const cols = state.selectColumns
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);
        rows = rows.map((row) => {
          const selected: Row = {};
          for (const col of cols) {
            selected[col] = row[col];
          }
          return selected;
        });
      }

      return deepClone(rows);
    };

    const runUpdate = () => {
      const matchingRows = tables[table].filter((row) =>
        state.filters.every((predicate) => predicate(row))
      );
      for (const row of matchingRows) {
        Object.assign(row, state.updateValues);
      }
      return deepClone(matchingRows);
    };

    const query: any = {
      select(columns: string) {
        state.selectColumns = columns;
        return query;
      },
      eq(column: string, value: any) {
        state.filters.push((row: Row) => row[column] === value);
        return query;
      },
      in(column: string, values: any[]) {
        state.filters.push((row: Row) => values.includes(row[column]));
        return query;
      },
      range(_from: number, _to: number) {
        // fetchAllRows uses .range() for pagination — return all matching rows in one page
        return query;
      },
      maybeSingle() {
        const rows = runSelect();
        return Promise.resolve({ data: rows[0] ?? null, error: null });
      },
      single() {
        const rows = runSelect();
        if (rows.length === 0) {
          return Promise.resolve({ data: null, error: { message: 'No rows found' } });
        }
        return Promise.resolve({ data: rows[0], error: null });
      },
      upsert(values: Row | Row[], options?: { onConflict?: string }) {
        const rows = Array.isArray(values) ? values : [values];
        const conflictColumns = (options?.onConflict || 'id')
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);

        for (const row of rows) {
          const existingIndex = tables[table].findIndex((existingRow) =>
            conflictColumns.every((column) => existingRow[column] === row[column])
          );

          if (existingIndex >= 0) {
            tables[table][existingIndex] = { ...tables[table][existingIndex], ...deepClone(row) };
          } else {
            tables[table].push(deepClone(row));
          }
        }

        return Promise.resolve({ error: null });
      },
      update(values: Row) {
        state.updateValues = values;
        return query;
      },
      then(
        resolve: (value: { data: Row[]; error: null }) => unknown,
        reject?: (reason: any) => unknown
      ) {
        const executor = async () => {
          if (state.updateValues) {
            return { data: runUpdate(), error: null as null };
          }
          return { data: runSelect(), error: null as null };
        };

        return executor().then(resolve, reject);
      },
    };

    return query;
  }

  return {
    tables,
    client: {
      from(table: string) {
        return buildQuery(table as TableName);
      },
    },
  };
}

describe('cohort-sync preservation behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getHubSpotCompatClientMock.mockResolvedValue({
      searchDealsWithProperties: searchDealsWithPropertiesMock,
      searchContactsWithProperties: searchContactsWithPropertiesMock,
      batchGetDealContactAssociations: batchGetDealContactAssociationsMock,
      batchReadContactsRaw: batchReadContactsRawMock,
    });
  });

  it('preserves deals.is_active_sync and crm_record_url for existing rows during resurrection deal sync', async () => {
    const existingUrl = 'https://app.hubspot.com/contacts/123/record/0-3/deal-1';
    const supabase = createInMemorySupabase({
      integrations: [{ workspace_id: 'ws-1', provider: 'hubspot', remote_id: null }],
      deals: [
        {
          id: 'deal-db-1',
          workspace_id: 'ws-1',
          crm_id: 'deal-1',
          is_active_sync: true,
          crm_record_url: existingUrl,
          deal_name: 'Old Name',
        },
      ],
    });

    createWorkspaceScopedClientMock.mockResolvedValue(supabase.client);
    searchDealsWithPropertiesMock.mockResolvedValue({
      results: [{ id: 'deal-1', properties: { dealname: 'Updated Name' } }],
      paging: null,
    });

    await syncDealCohortFromHubSpot('ws-1', { segment: '', period: '' } as any);

    const updatedDeal = supabase.tables.deals.find((deal) => deal.crm_id === 'deal-1');
    expect(updatedDeal?.is_active_sync).toBe(true);
    expect(updatedDeal?.crm_record_url).toBe(existingUrl);
    expect(updatedDeal?.deal_name).toBe('Updated Name');
  });

  it('preserves lead flags and crm_record_url for existing rows during resurrection lead sync', async () => {
    const existingUrl = 'https://app.hubspot.com/contacts/123/record/0-1/contact-1';
    const supabase = createInMemorySupabase({
      integrations: [{ workspace_id: 'ws-1', provider: 'hubspot', remote_id: null }],
      leads: [
        {
          id: 'lead-db-1',
          workspace_id: 'ws-1',
          crm_id: 'contact-1',
          is_active_lead: true,
          is_deal_associated: true,
          crm_record_url: existingUrl,
          status: 'OPEN',
        },
      ],
    });

    createWorkspaceScopedClientMock.mockResolvedValue(supabase.client);
    searchContactsWithPropertiesMock.mockResolvedValue({
      results: [{ id: 'contact-1', properties: { hs_lead_status: 'WORKING' } }],
      paging: null,
    });

    await syncLeadCohortFromHubSpot('ws-1', { segment: '', period: '' } as any);

    const updatedLead = supabase.tables.leads.find((lead) => lead.crm_id === 'contact-1');
    expect(updatedLead?.is_active_lead).toBe(true);
    expect(updatedLead?.is_deal_associated).toBe(true);
    expect(updatedLead?.crm_record_url).toBe(existingUrl);
    expect(updatedLead?.status).toBe('WORKING');
  });

  it('keeps default resurrection flags for new rows', async () => {
    const supabase = createInMemorySupabase({
      integrations: [{ workspace_id: 'ws-1', provider: 'hubspot', remote_id: null }],
    });

    createWorkspaceScopedClientMock.mockResolvedValue(supabase.client);
    searchDealsWithPropertiesMock.mockResolvedValue({
      results: [{ id: 'deal-new', properties: { dealname: 'New Deal' } }],
      paging: null,
    });
    searchContactsWithPropertiesMock.mockResolvedValue({
      results: [{ id: 'contact-new', properties: { hs_lead_status: 'NEW' } }],
      paging: null,
    });

    await syncDealCohortFromHubSpot('ws-1', { segment: '', period: '' } as any);
    await syncLeadCohortFromHubSpot('ws-1', { segment: '', period: '' } as any);

    const newDeal = supabase.tables.deals.find((deal) => deal.crm_id === 'deal-new');
    const newLead = supabase.tables.leads.find((lead) => lead.crm_id === 'contact-new');

    expect(newDeal?.is_active_sync).toBe(false);
    expect(newLead?.is_active_lead).toBe(false);
    expect(newLead?.is_deal_associated).toBe(false);
  });

  it('preserves existing lead flags and crm_record_url in resurrection deal-contact sync', async () => {
    const existingUrl = 'https://app.hubspot.com/contacts/123/record/0-1/contact-1';
    const supabase = createInMemorySupabase({
      integrations: [{ workspace_id: 'ws-1', provider: 'hubspot', remote_id: null }],
      deals: [{ id: 'deal-db-1', workspace_id: 'ws-1', crm_id: 'deal-1' }],
      leads: [
        {
          id: 'lead-db-1',
          workspace_id: 'ws-1',
          crm_id: 'contact-1',
          is_active_lead: true,
          is_deal_associated: true,
          crm_record_url: existingUrl,
        },
      ],
    });

    createWorkspaceScopedClientMock.mockResolvedValue(supabase.client);
    batchGetDealContactAssociationsMock.mockResolvedValue({
      results: [{ from: { id: 'deal-1' }, to: [{ toObjectId: 'contact-1' }] }],
    });
    batchReadContactsRawMock.mockResolvedValue({
      results: [{ id: 'contact-1', properties: { firstname: 'Updated' } }],
    });

    const result = await syncDealContactsForCohort('ws-1', ['deal-db-1']);

    const updatedLead = supabase.tables.leads.find((lead) => lead.crm_id === 'contact-1');
    expect(updatedLead?.is_active_lead).toBe(true);
    expect(updatedLead?.is_deal_associated).toBe(true);
    expect(updatedLead?.crm_record_url).toBe(existingUrl);
    expect(result.contactIds).toContain('lead-db-1');
  });
});
