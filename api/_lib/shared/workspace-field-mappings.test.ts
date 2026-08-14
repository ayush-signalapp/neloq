// @vitest-environment node

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createSupabaseMock } from '../test-helpers/index.js';

vi.mock('../supabase/client.js', () => ({
  createWorkspaceScopedClient: vi.fn(),
}));

import { createWorkspaceScopedClient } from '../supabase/client.js';
import {
  getWorkspaceFieldMappings,
  resolveField,
  buildPropertyList,
  DEFAULTS,
  type FieldMapping,
} from './workspace-field-mappings.js';

// ---------------------------------------------------------------------------
// Tests: resolveField (pure, no mocks)
// ---------------------------------------------------------------------------

describe('resolveField', () => {
  const mappings: FieldMapping[] = [
    {
      canonical_field: 'deal_value',
      crm_property: 'amount',
      entity_type: 'deal',
      field_type: 'core',
      display_label: 'Deal Value',
      provider: 'hubspot',
      provider_property_metadata: null,
      crm_attribute_id: null,
    },
    {
      canonical_field: 'deal_owner',
      crm_property: 'hubspot_owner_id',
      entity_type: 'deal',
      field_type: 'core',
      display_label: 'Deal Owner',
      provider: 'hubspot',
      provider_property_metadata: null,
      crm_attribute_id: null,
    },
  ];

  it('returns crm_property for known canonical field', () => {
    expect(resolveField(mappings, 'deal_value')).toBe('amount');
    expect(resolveField(mappings, 'deal_owner')).toBe('hubspot_owner_id');
  });

  it('returns null for unknown canonical field', () => {
    expect(resolveField(mappings, 'nonexistent')).toBeNull();
  });

  it('returns null for empty mappings', () => {
    expect(resolveField([], 'deal_value')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Tests: buildPropertyList (pure, no mocks)
// ---------------------------------------------------------------------------

describe('buildPropertyList', () => {
  const mappings: FieldMapping[] = [
    {
      canonical_field: 'deal_value',
      crm_property: 'amount',
      entity_type: 'deal',
      field_type: 'core',
      display_label: null,
      provider: 'hubspot',
      provider_property_metadata: null,
      crm_attribute_id: null,
    },
    {
      canonical_field: 'deal_owner',
      crm_property: 'hubspot_owner_id',
      entity_type: 'deal',
      field_type: 'core',
      display_label: null,
      provider: 'hubspot',
      provider_property_metadata: null,
      crm_attribute_id: null,
    },
  ];

  it('merges mapped properties with system properties', () => {
    const result = buildPropertyList(mappings, ['hs_object_id', 'createdate']);
    expect(result).toContain('amount');
    expect(result).toContain('hubspot_owner_id');
    expect(result).toContain('hs_object_id');
    expect(result).toContain('createdate');
  });

  it('deduplicates when system and mapped overlap', () => {
    const result = buildPropertyList(mappings, ['amount', 'hs_object_id']);
    const amountCount = result.filter((p) => p === 'amount').length;
    expect(amountCount).toBe(1);
  });

  it('returns only system properties when mappings are empty', () => {
    const result = buildPropertyList([], ['hs_object_id']);
    expect(result).toEqual(['hs_object_id']);
  });
});

// ---------------------------------------------------------------------------
// Tests: DEFAULTS (verify structure)
// ---------------------------------------------------------------------------

describe('DEFAULTS', () => {
  it('has 6 deal core defaults', () => {
    expect(DEFAULTS.deal).toHaveLength(6);
  });

  it('has 3 lead core defaults', () => {
    expect(DEFAULTS.lead).toHaveLength(3);
  });

  it('deal defaults include deal_value -> amount', () => {
    expect(resolveField(DEFAULTS.deal, 'deal_value')).toBe('amount');
  });

  it('deal defaults include deal_owner -> hubspot_owner_id', () => {
    expect(resolveField(DEFAULTS.deal, 'deal_owner')).toBe('hubspot_owner_id');
  });

  it('lead defaults include lead_owner -> hubspot_owner_id', () => {
    expect(resolveField(DEFAULTS.lead, 'lead_owner')).toBe('hubspot_owner_id');
  });
});

// ---------------------------------------------------------------------------
// Tests: getWorkspaceFieldMappings (mocked DB)
// ---------------------------------------------------------------------------

describe('getWorkspaceFieldMappings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns DB mappings when available', async () => {
    const dbRows = [
      {
        canonical_field: 'deal_value',
        crm_property: 'arr_value',
        entity_type: 'deal',
        field_type: 'core',
        display_label: 'ARR',
        provider: 'hubspot',
        provider_property_metadata: null,
        crm_attribute_id: null,
      },
    ];

    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(
      createSupabaseMock({
        tableQueues: {
          workspace_field_mappings: [{ data: dbRows }],
        },
      }) as any
    );

    const result = await getWorkspaceFieldMappings('ws-1', 'deal');
    expect(result).toEqual(dbRows);
  });

  it('falls back to deal defaults when DB returns empty', async () => {
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(
      createSupabaseMock({
        tableQueues: {
          workspace_field_mappings: [{ data: [] }],
        },
      }) as any
    );

    const result = await getWorkspaceFieldMappings('ws-1', 'deal');
    expect(result).toEqual(DEFAULTS.deal);
  });

  it('falls back to lead defaults when DB returns empty', async () => {
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(
      createSupabaseMock({
        tableQueues: {
          workspace_field_mappings: [{ data: [] }],
        },
      }) as any
    );

    const result = await getWorkspaceFieldMappings('ws-1', 'lead');
    expect(result).toEqual(DEFAULTS.lead);
  });

  it('falls back to defaults on DB error', async () => {
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(
      createSupabaseMock({
        tableQueues: {
          workspace_field_mappings: [{ data: null, error: { message: 'connection error' } }],
        },
      }) as any
    );

    const result = await getWorkspaceFieldMappings('ws-1', 'deal');
    expect(result).toEqual(DEFAULTS.deal);
  });

  it('falls back to defaults when DB returns null data', async () => {
    vi.mocked(createWorkspaceScopedClient).mockResolvedValue(
      createSupabaseMock({
        tableQueues: {
          workspace_field_mappings: [{ data: null }],
        },
      }) as any
    );

    const result = await getWorkspaceFieldMappings('ws-1', 'deal');
    expect(result).toEqual(DEFAULTS.deal);
  });
});
