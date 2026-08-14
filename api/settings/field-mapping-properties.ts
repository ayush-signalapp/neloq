/* eslint-disable @typescript-eslint/no-explicit-any */
import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

/**
 * GET /api/settings/field-mapping-properties?entity_type=deal|lead
 * Returns ALL CRM properties from the crm_attributes catalog.
 * Populated during onboarding or via manual refresh (POST /api/settings/field-mapping-refresh).
 * No live HubSpot API call — reads from the local DB catalog.
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);
  const entityType = req.query.entity_type as string;

  if (!entityType || !['deal', 'lead'].includes(entityType)) {
    return res.status(400).json({ error: 'entity_type must be deal or lead' });
  }

  const resourceType = entityType === 'lead' ? 'contact' : 'deal';
  const supabase = createRlsClient(auth.authToken);

  try {
    // Try full select with Phase 3B columns (is_findings_visible, is_llm_context, referenced_object_type, is_custom)
    const { data: allProperties, error } = await (supabase
      .from('crm_attributes' as any)
      .select(
        'attribute_schema_key, attribute_label, data_type, attribute_description, referenced_object_type, is_custom, is_findings_visible, is_llm_context, is_filterable, is_onboarding_visible'
      )
      .eq('workspace_id', auth.workspaceId)
      .eq('resource_type', resourceType)
      .order('attribute_label', { ascending: true }) as any);

    if (error) {
      // If Phase 3B columns don't exist yet, fall back to base columns
      console.warn('[field-mapping-properties] Full select failed, falling back:', error.message);
      const { data: baseProperties, error: baseError } = await (supabase
        .from('crm_attributes' as any)
        .select(
          'attribute_schema_key, attribute_label, data_type, attribute_description, is_filterable, is_onboarding_visible'
        )
        .eq('workspace_id', auth.workspaceId)
        .eq('resource_type', resourceType)
        .order('attribute_label', { ascending: true }) as any);

      if (baseError) throw baseError;

      type BaseRow = {
        attribute_schema_key: string;
        attribute_label: string;
        data_type: string;
        attribute_description: string | null;
        is_filterable: boolean;
        is_onboarding_visible: boolean;
      };

      return res.status(200).json({
        properties: ((baseProperties || []) as BaseRow[]).map((p) => ({
          name: p.attribute_schema_key,
          label: p.attribute_label,
          type: p.data_type,
          referencedObjectType: null,
          description: p.attribute_description,
          is_custom: !p.is_filterable && !p.is_onboarding_visible,
          is_imported: false,
          is_findings_visible: false,
          is_llm_context: false,
        })),
      });
    }

    type CrmAttrRow = {
      attribute_schema_key: string;
      attribute_label: string;
      data_type: string;
      attribute_description: string | null;
      referenced_object_type: string | null;
      is_custom: boolean | null;
      is_findings_visible: boolean;
      is_llm_context: boolean;
      is_filterable: boolean;
      is_onboarding_visible: boolean;
    };

    return res.status(200).json({
      properties: ((allProperties || []) as CrmAttrRow[]).map((p) => ({
        name: p.attribute_schema_key,
        label: p.attribute_label,
        type: p.data_type,
        referencedObjectType: p.referenced_object_type,
        description: p.attribute_description,
        is_custom: p.is_custom ?? (!p.is_filterable && !p.is_onboarding_visible),
        is_imported: p.is_findings_visible || p.is_llm_context,
        is_findings_visible: p.is_findings_visible ?? false,
        is_llm_context: p.is_llm_context ?? false,
      })),
    });
  } catch (err) {
    console.error('[field-mapping-properties] Error:', err);
    return res.status(500).json({ error: 'Failed to fetch property catalog' });
  }
}

export default withApiHandler({ methods: ['GET'], auth: 'required' }, handler);
