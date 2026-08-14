import { describe, expect, it } from 'vitest';
import { toScopeFieldList, validateScopeFieldsAgainstAllowlist } from './calculate-counts.js';

describe('calculate-counts scope validation helpers', () => {
  it('extracts normalized scope field keys from filters', () => {
    const dateFields = toScopeFieldList(
      [{ property: ' lastmodifieddate ' }, { property: 'createdate' }, { property: '' }],
      'property'
    );
    const customFields = toScopeFieldList(
      [{ field: ' hs_lead_status ' }, { field: 'hubspot_owner_id' }, { field: '' }],
      'field'
    );

    expect(dateFields).toEqual(['lastmodifieddate', 'createdate']);
    expect(customFields).toEqual(['hs_lead_status', 'hubspot_owner_id']);
  });

  it('accepts scope payloads whose fields are in allowlist', () => {
    expect(() => {
      validateScopeFieldsAgainstAllowlist(
        {
          date_filters: [{ property: 'lastmodifieddate' }],
          custom_filters: [{ field: 'hs_lead_status', operator: 'is_any_of', value: ['NEW'] }],
        },
        new Set(['lastmodifieddate', 'hs_lead_status']),
        'lead'
      );
    }).not.toThrow();
  });

  it('rejects scope payloads with unknown field keys', () => {
    expect(() => {
      validateScopeFieldsAgainstAllowlist(
        {
          date_filters: [{ property: 'notes_last_updated' }],
          custom_filters: [{ field: 'unknown_custom_field', operator: 'eq', value: 'x' }],
        },
        new Set(['lastmodifieddate', 'hs_lead_status']),
        'lead'
      );
    }).toThrow(/invalid lead scope fields/i);
  });
});
