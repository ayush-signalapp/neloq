import { describe, expect, it } from 'vitest';
import { transformContactToLead, transformEngagement, transformHubSpotDeal } from './utils.js';
import type { FieldMapping } from '../../../shared/workspace-field-mappings.js';

// Helper to create a FieldMapping for tests
function mapping(canonical: string, crm: string, entity: 'deal' | 'lead'): FieldMapping {
  return {
    canonical_field: canonical,
    crm_property: crm,
    entity_type: entity,
    field_type: 'core',
    display_label: null,
    provider: 'hubspot',
    provider_property_metadata: null,
    crm_attribute_id: null,
  };
}

describe('initial-sync utils transformations', () => {
  it('maps HubSpot contact lastmodifieddate into leads.last_modified_at', () => {
    const lead = transformContactToLead(
      {
        id: '123',
        properties: {
          firstname: 'Ayush',
          lastname: 'Sharma',
          lastmodifieddate: '2026-02-13T10:00:00.000Z',
        },
      },
      'workspace-1'
    );

    expect(lead.last_modified_at).toBe('2026-02-13T10:00:00.000Z');
  });

  it('maps HubSpot deal hs_lastmodifieddate into deals.last_modified_at', () => {
    const deal = transformHubSpotDeal(
      {
        id: '456',
        properties: {
          dealname: 'Test Deal',
          hs_lastmodifieddate: '2026-02-13T11:00:00.000Z',
        },
      },
      'workspace-1'
    );

    expect(deal.last_modified_at).toBe('2026-02-13T11:00:00.000Z');
  });

  it('uses hs_timestamp for task metadata due_date', () => {
    const activity = transformEngagement(
      {
        id: 'task-1',
        properties: {
          hs_task_subject: 'Follow up',
          hs_task_status: 'NOT_STARTED',
          hs_timestamp: '1700000000000',
        },
      },
      'tasks',
      'workspace-1',
      'lead-1',
      null
    );

    expect(activity.metadata?.due_date).toBe('2023-11-14T22:13:20.000Z');
    expect(activity.metadata?.is_completed).toBe(false);
  });
});

describe('transformHubSpotDeal with field mappings', () => {
  const baseDeal = {
    id: 'deal-1',
    properties: {
      dealname: 'Test Deal',
      amount: '50000',
      pipeline: 'sales',
      dealstage: 'negotiation',
      hubspot_owner_id: 'owner-1',
      closedate: '2026-06-01',
      createdate: '2026-01-01',
      hs_lastmodifieddate: '2026-03-01',
      arr_value: '120000',
      custom_owner: 'owner-2',
      custom_close: '2026-12-31',
    },
  };

  it('uses hardcoded defaults when no mappings provided', () => {
    const result = transformHubSpotDeal(baseDeal as any, 'ws-1');
    expect(result.amount).toBe(50000);
    expect(result.owner_id).toBe('owner-1');
    expect(result.close_date).toBe('2026-06-01');
  });

  it('uses default mappings and produces same output as no mappings', () => {
    const defaults = [
      mapping('deal_value', 'amount', 'deal'),
      mapping('deal_owner', 'hubspot_owner_id', 'deal'),
      mapping('close_date', 'closedate', 'deal'),
    ];
    const result = transformHubSpotDeal(baseDeal as any, 'ws-1', true, null, defaults);
    expect(result.amount).toBe(50000);
    expect(result.owner_id).toBe('owner-1');
    expect(result.close_date).toBe('2026-06-01');
  });

  it('uses custom deal_value mapping', () => {
    const mappings = [mapping('deal_value', 'arr_value', 'deal')];
    const result = transformHubSpotDeal(baseDeal as any, 'ws-1', true, null, mappings);
    expect(result.amount).toBe(120000);
  });

  it('uses custom deal_owner mapping', () => {
    const mappings = [mapping('deal_owner', 'custom_owner', 'deal')];
    const result = transformHubSpotDeal(baseDeal as any, 'ws-1', true, null, mappings);
    expect(result.owner_id).toBe('owner-2');
  });

  it('uses custom close_date mapping', () => {
    const mappings = [mapping('close_date', 'custom_close', 'deal')];
    const result = transformHubSpotDeal(baseDeal as any, 'ws-1', true, null, mappings);
    expect(result.close_date).toBe('2026-12-31');
  });

  it('returns null when mapped property is missing from HubSpot data', () => {
    const mappings = [mapping('deal_value', 'nonexistent_field', 'deal')];
    const result = transformHubSpotDeal(baseDeal as any, 'ws-1', true, null, mappings);
    expect(result.amount).toBeNull();
  });

  it('falls back to default when mapping array is empty', () => {
    const result = transformHubSpotDeal(baseDeal as any, 'ws-1', true, null, []);
    // Empty mappings → resolveField returns null → falls back to hardcoded defaults
    expect(result.amount).toBe(50000);
    expect(result.owner_id).toBe('owner-1');
  });
});

describe('transformContactToLead with field mappings', () => {
  const baseContact = {
    id: 'contact-1',
    properties: {
      firstname: 'Jane',
      lastname: 'Doe',
      email: 'jane@example.com',
      phone: '555-1234',
      company: 'Acme',
      numemployees: '100',
      hubspot_owner_id: 'owner-1',
      hs_lead_status: 'NEW',
      lifecyclestage: 'lead',
      hs_object_source_label: 'ORGANIC_SEARCH',
      createdate: '2026-01-01',
      lastmodifieddate: '2026-03-01',
      custom_owner: 'owner-2',
      custom_source: 'REFERRAL',
    },
  };

  it('uses hardcoded defaults when no mappings provided', () => {
    const result = transformContactToLead(baseContact as any, 'ws-1');
    expect(result.owner_id).toBe('owner-1');
    expect(result.source).toBe('ORGANIC_SEARCH');
  });

  it('uses custom lead_owner mapping', () => {
    const mappings = [mapping('lead_owner', 'custom_owner', 'lead')];
    const result = transformContactToLead(baseContact as any, 'ws-1', {}, null, mappings);
    expect(result.owner_id).toBe('owner-2');
  });

  it('uses custom lead_source mapping', () => {
    const mappings = [mapping('lead_source', 'custom_source', 'lead')];
    const result = transformContactToLead(baseContact as any, 'ws-1', {}, null, mappings);
    expect(result.source).toBe('REFERRAL');
  });

  it('returns null when mapped property is missing from HubSpot data', () => {
    const mappings = [mapping('lead_owner', 'nonexistent', 'lead')];
    const result = transformContactToLead(baseContact as any, 'ws-1', {}, null, mappings);
    expect(result.owner_id).toBeNull();
  });

  it('structural fields are unchanged regardless of mappings', () => {
    const mappings = [mapping('lead_owner', 'custom_owner', 'lead')];
    const result = transformContactToLead(baseContact as any, 'ws-1', {}, null, mappings);
    // These should always use hardcoded property names
    expect(result.first_name).toBe('Jane');
    expect(result.last_name).toBe('Doe');
    expect(result.email).toBe('jane@example.com');
    expect(result.company_name).toBe('Acme');
    expect(result.status).toBe('NEW');
    expect(result.lifecyclestage).toBe('lead');
  });
});
