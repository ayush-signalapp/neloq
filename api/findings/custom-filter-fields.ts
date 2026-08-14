/* eslint-disable @typescript-eslint/no-explicit-any */
import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { CRM_TO_FILTER_TYPE } from '../_lib/findings/filter-types.js';

/**
 * GET /api/findings/custom-filter-fields
 *
 * Returns the workspace's imported custom attributes available for filtering
 * in the Findings advanced filter builder. Only fields with is_scope_filterable = true
 * in crm_attributes are returned.
 *
 * Response shape:
 * { fields: Array<{ key, attribute_schema_key, label, description, group, type, entity_type, options }> }
 */
/** Secondary/tertiary owner canonical field pattern */
const SECONDARY_OWNER_RE = /^(deal|lead)_owner_[2-9]$/;

async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);
  const supabase = createRlsClient(auth.authToken);

  try {
    // Fetch custom attributes — purpose=column uses is_findings_visible, default uses is_scope_filterable
    const purpose = (req.query.purpose as string) || 'filter';
    const filterColumn = purpose === 'column' ? 'is_findings_visible' : 'is_scope_filterable';

    const { data, error } = await (supabase as any)
      .from('crm_attributes')
      .select(
        'attribute_schema_key, attribute_label, attribute_description, data_type, resource_type, options'
      )
      .eq('workspace_id', auth.workspaceId)
      .eq(filterColumn, true);

    if (error) throw error;

    // ── Owner field enrichment ──────────────────────────────────────
    // Detect which filterable fields are secondary owner mappings,
    // so we can override their group/label/type/options.

    const { data: ownerMappings } = await (supabase as any)
      .from('workspace_field_mappings')
      .select('canonical_field, crm_property, display_label, entity_type')
      .eq('workspace_id', auth.workspaceId);

    // Build lookup: "deal:hs_all_owner_ids" → { label, entityType }
    const ownerFieldMap = new Map<string, { label: string; entityType: string }>();
    for (const m of ownerMappings || []) {
      if (SECONDARY_OWNER_RE.test(m.canonical_field)) {
        const et = m.entity_type === 'lead' ? 'lead' : 'deal';
        ownerFieldMap.set(`${et}:${m.crm_property}`, {
          label: m.display_label || 'Secondary Owner',
          entityType: et,
        });
      }
    }

    // Fetch workspace users for owner dropdown options (only if needed)
    let userOptions: Array<{ label: string; value: string }> | null = null;
    if (ownerFieldMap.size > 0) {
      const { data: users } = await (supabase as any)
        .from('users')
        .select('crm_id, full_name')
        .eq('workspace_id', auth.workspaceId)
        .not('crm_id', 'is', null)
        .order('full_name');

      userOptions = (users || []).map((u: any) => ({
        label: u.full_name || u.crm_id,
        value: u.crm_id,
      }));
    }

    // ── Map crm_attributes → filter field definitions ───────────────

    const fields = (data || []).map((a: any) => {
      const entityType = a.resource_type === 'contact' ? 'lead' : a.resource_type;

      // Check if this field is a secondary owner mapping
      const ownerKey = `${entityType}:${a.attribute_schema_key}`;
      const ownerMeta = ownerFieldMap.get(ownerKey);

      if (ownerMeta) {
        // Remove from map to handle deduplication — owner representation wins
        ownerFieldMap.delete(ownerKey);
        return {
          key: `custom.${entityType}.${a.attribute_schema_key}`,
          attribute_schema_key: a.attribute_schema_key,
          label: ownerMeta.label,
          description: null,
          group: 'Owner',
          type: 'enum',
          entity_type: entityType,
          options: userOptions,
        };
      }

      // Non-owner custom field — standard logic
      const options = Array.isArray(a.options) ? a.options.filter((o: any) => !o.hidden) : null;

      return {
        key: `custom.${entityType}.${a.attribute_schema_key}`,
        attribute_schema_key: a.attribute_schema_key,
        label: a.attribute_label,
        description: a.attribute_description,
        group: entityType === 'deal' ? 'Deal Custom Fields' : 'Lead Custom Fields',
        type: CRM_TO_FILTER_TYPE[a.data_type] || 'text',
        entity_type: entityType,
        options: options && options.length > 0 ? options : null,
      };
    });

    return res.status(200).json({ fields });
  } catch (error) {
    console.error('[custom-filter-fields] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
