/* eslint-disable @typescript-eslint/no-explicit-any */
import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient, createServiceRoleClient } from '../_lib/supabase/client.js';

/**
 * GET /api/settings/field-mapping?entity_type=deal|lead
 * Returns current core mappings + imported custom fields for the entity type.
 *
 * PUT /api/settings/field-mapping
 * Saves updated core mappings + custom field import flags.
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  if (req.method === 'GET') {
    return handleGet(req, res, auth);
  } else if (req.method === 'PUT') {
    return handlePut(req, res, auth);
  } else {
    return res.status(405).json({ error: 'Method not allowed' });
  }
}

export default withApiHandler({ methods: ['GET', 'PUT'], auth: 'required' }, handler);

// ============================================================================
// GET — current field mappings + imported custom fields
// ============================================================================

async function handleGet(
  req: VercelRequest,
  res: VercelResponse,
  auth: { workspaceId: string; user: { id: string; email: string }; authToken: string }
) {
  const entityType = req.query.entity_type as string;
  if (!entityType || !['deal', 'lead'].includes(entityType)) {
    return res.status(400).json({ error: 'entity_type must be deal or lead' });
  }

  // Translate entity_type → resource_type for crm_attributes
  const resourceType = entityType === 'lead' ? 'contact' : 'deal';
  const supabase = createRlsClient(auth.authToken);

  try {
    // Core mappings from workspace_field_mappings
    const { data: coreMappings, error: mappingsError } = await (supabase
      .from('workspace_field_mappings' as any)
      .select('id, canonical_field, crm_property, display_label')
      .eq('workspace_id', auth.workspaceId)
      .eq('entity_type', entityType) as any);

    if (mappingsError) throw mappingsError;

    // Custom imported fields from crm_attributes
    // Note: is_findings_visible and is_llm_context columns require the Phase 3B migration.
    // If the migration hasn't been applied yet, this query may fail — that's OK, return empty.
    let customFields: unknown[] = [];
    try {
      const { data: customData, error: customError } = await (supabase
        .from('crm_attributes' as any)
        .select(
          'id, attribute_schema_key, attribute_label, data_type, attribute_description, is_findings_visible, is_llm_context, is_scope_filterable'
        )
        .eq('workspace_id', auth.workspaceId)
        .eq('resource_type', resourceType)
        .or(
          'is_findings_visible.eq.true,is_llm_context.eq.true,is_scope_filterable.eq.true'
        ) as any);

      if (!customError && customData) {
        customFields = customData;
      }
    } catch {
      // Migration not yet applied — custom field columns don't exist
    }

    return res.status(200).json({
      core_mappings: coreMappings || [],
      custom_fields: customFields || [],
    });
  } catch (err) {
    console.error('[field-mapping] GET error:', err);
    return res.status(500).json({ error: 'Failed to fetch field mappings' });
  }
}

// ============================================================================
// PUT — save field mappings + custom field flags
// ============================================================================

interface CoreMappingPayload {
  canonical_field: string;
  crm_property: string;
  display_label: string;
  crm_attribute_id?: string | null;
}

interface CustomFieldPayload {
  id?: string;
  attribute_schema_key: string;
  attribute_label: string;
  attribute_description?: string | null;
  data_type?: string;
  is_findings_visible: boolean;
  is_llm_context: boolean;
  is_scope_filterable: boolean;
  is_new?: boolean;
}

async function handlePut(
  req: VercelRequest,
  res: VercelResponse,
  auth: { workspaceId: string; user: { id: string; email: string }; authToken: string }
) {
  const { entity_type, core_mappings, custom_fields, removed_custom_field_ids } = req.body as {
    entity_type: string;
    core_mappings?: CoreMappingPayload[];
    custom_fields?: CustomFieldPayload[];
    removed_custom_field_ids?: string[];
  };

  if (!entity_type || !['deal', 'lead'].includes(entity_type)) {
    return res.status(400).json({ error: 'entity_type must be deal or lead' });
  }

  const resourceType = entity_type === 'lead' ? 'contact' : 'deal';

  // Use service client for writes that span multiple tables
  const supabase = createServiceRoleClient();

  // Secondary/tertiary owner canonical field pattern (deal_owner_2, lead_owner_3, etc.)
  const SECONDARY_OWNER_RE = /^(deal|lead)_owner_[2-9]$/;

  try {
    // ── Step 2a: Snapshot existing secondary owner rows before upsert ──
    const ownerPrefix = entity_type === 'lead' ? 'lead_owner' : 'deal_owner';
    const { data: existingOwnerRows } = await (supabase
      .from('workspace_field_mappings' as any)
      .select('canonical_field, crm_property')
      .eq('workspace_id', auth.workspaceId)
      .eq('entity_type', entity_type)
      .like('canonical_field', `${ownerPrefix}_%`) as any);

    const existingSecondaryOwners = (existingOwnerRows || []).filter(
      (r: { canonical_field: string }) => SECONDARY_OWNER_RE.test(r.canonical_field)
    );

    // Upsert core mappings
    if (core_mappings?.length) {
      for (const mapping of core_mappings) {
        const upsertData: Record<string, unknown> = {
          workspace_id: auth.workspaceId,
          canonical_field: mapping.canonical_field,
          entity_type,
          crm_property: mapping.crm_property,
          display_label: mapping.display_label,
          field_type: 'core',
          provider: 'hubspot',
        };

        if (mapping.crm_attribute_id) {
          upsertData.crm_attribute_id = mapping.crm_attribute_id;
        }

        await (supabase.from('workspace_field_mappings' as any).upsert(upsertData, {
          onConflict: 'workspace_id,canonical_field,entity_type',
        }) as any);
      }
    }

    // ── Step 1: Auto-enable filtering for secondary/tertiary owner fields ──
    const newOwnerCrmProperties = new Set<string>();
    for (const mapping of core_mappings || []) {
      if (SECONDARY_OWNER_RE.test(mapping.canonical_field)) {
        newOwnerCrmProperties.add(mapping.crm_property);
      }
    }

    for (const crmProperty of newOwnerCrmProperties) {
      await (supabase
        .from('crm_attributes' as any)
        .update({ is_findings_visible: true, is_scope_filterable: true })
        .eq('workspace_id', auth.workspaceId)
        .eq('attribute_schema_key', crmProperty)
        .eq('resource_type', resourceType) as any);
    }

    // ── Step 2b: Reset flags on removed secondary owner CRM properties ──
    const customFieldFilterableKeys = new Set(
      (custom_fields || []).filter((f) => f.is_scope_filterable).map((f) => f.attribute_schema_key)
    );

    for (const existing of existingSecondaryOwners) {
      const prop = (existing as { crm_property: string }).crm_property;
      if (!newOwnerCrmProperties.has(prop) && !customFieldFilterableKeys.has(prop)) {
        await (supabase
          .from('crm_attributes' as any)
          .update({ is_findings_visible: false, is_scope_filterable: false })
          .eq('workspace_id', auth.workspaceId)
          .eq('attribute_schema_key', prop)
          .eq('resource_type', resourceType) as any);
      }
    }

    // ── Step 2c: Delete stale secondary owner rows from workspace_field_mappings ──
    const newOwnerCanonicals = new Set(
      (core_mappings || [])
        .filter((m) => SECONDARY_OWNER_RE.test(m.canonical_field))
        .map((m) => m.canonical_field)
    );

    const staleCanonicals = existingSecondaryOwners
      .filter((r: { canonical_field: string }) => !newOwnerCanonicals.has(r.canonical_field))
      .map((r: { canonical_field: string }) => r.canonical_field);

    if (staleCanonicals.length > 0) {
      await (supabase
        .from('workspace_field_mappings' as any)
        .delete()
        .eq('workspace_id', auth.workspaceId)
        .eq('entity_type', entity_type)
        .in('canonical_field', staleCanonicals) as any);
    }

    // Update custom field flags on crm_attributes
    if (custom_fields?.length) {
      for (const field of custom_fields) {
        if (field.is_new) {
          // New import: create crm_attributes row with flags
          await (supabase.from('crm_attributes' as any).upsert(
            {
              workspace_id: auth.workspaceId,
              integration_name: 'hubspot',
              resource_type: resourceType,
              attribute_schema_key: field.attribute_schema_key,
              attribute_label: field.attribute_label,
              attribute_description: field.attribute_description || null,
              data_type: field.data_type || 'string',
              is_filterable: false,
              is_onboarding_visible: false,
              is_findings_visible: true, // All imported custom fields are visible in findings
              is_llm_context: field.is_llm_context ?? false,
              is_scope_filterable: field.is_scope_filterable ?? false,
            },
            {
              onConflict: 'workspace_id,integration_name,resource_type,attribute_schema_key',
            }
          ) as any);
        } else if (field.id) {
          // Existing: update flags
          await (supabase
            .from('crm_attributes' as any)
            .update({
              is_findings_visible: true, // Always true for imported custom fields
              is_llm_context: field.is_llm_context ?? false,
              is_scope_filterable: field.is_scope_filterable ?? false,
            })
            .eq('id', field.id) as any);
        }
      }
    }

    // Reset flags for removed custom fields
    if (removed_custom_field_ids?.length) {
      await (supabase
        .from('crm_attributes' as any)
        .update({ is_findings_visible: false, is_llm_context: false, is_scope_filterable: false })
        .in('id', removed_custom_field_ids) as any);
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[field-mapping] PUT error:', err);
    return res.status(500).json({ error: 'Failed to save field mappings' });
  }
}
