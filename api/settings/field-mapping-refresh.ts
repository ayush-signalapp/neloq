import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';
import { getCRMClient } from '../_lib/crm/compat.js';
import type { PropertyDefinition, Pipeline } from '../_lib/crm/types.js';
import type { Json } from '../_lib/types/database.js';
import { toCanonicalCrmOptions } from '../_lib/shared/crm-options.js';

/**
 * POST /api/settings/field-mapping-refresh?entity_type=deal|lead
 * Re-fetches ALL properties from HubSpot and upserts into crm_attributes.
 * Token refresh is handled internally by getCRMClient.
 *
 * Only updates label, description, type, and options.
 * Does NOT overwrite user-managed flags (is_findings_visible, is_llm_context,
 * is_filterable, is_onboarding_visible) — those columns are omitted from the
 * upsert payload so Postgres leaves them unchanged on conflict.
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);
  const entityType = req.query.entity_type as string;

  if (!entityType || !['deal', 'lead'].includes(entityType)) {
    return res.status(400).json({ error: 'entity_type must be deal or lead' });
  }

  const resourceType = entityType === 'lead' ? 'contact' : 'deal';
  const supabase = createServiceRoleClient();

  try {
    // getCRMClient handles token refresh internally
    const crm = await getCRMClient(auth.workspaceId);
    const properties: PropertyDefinition[] =
      entityType === 'deal' ? await crm.fetchDealProperties() : await crm.fetchContactProperties();

    // Batch upsert all properties in chunks of 50.
    const CHUNK_SIZE = 50;
    for (let i = 0; i < properties.length; i += CHUNK_SIZE) {
      const chunk = properties.slice(i, i + CHUNK_SIZE);
      const rows = chunk.map((prop) => ({
        workspace_id: auth.workspaceId,
        integration_name: 'hubspot',
        resource_type: resourceType,
        attribute_schema_key: prop.name,
        attribute_label: prop.label || prop.name,
        attribute_description: prop.description || null,
        data_type: prop.type,
        referenced_object_type: prop.referencedObjectType || null,
        is_custom: prop.is_custom ?? false,
        options: prop.options ? toCanonicalCrmOptions(prop.options) : null,
      }));

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabase.from('crm_attributes' as any).upsert(rows, {
        onConflict: 'workspace_id,integration_name,resource_type,attribute_schema_key',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any);
    }

    // Re-enrich pipeline/stage options from the Pipelines API.
    // HubSpot's Properties API doesn't return options for dealstage/pipeline —
    // those come from the separate Pipelines API (/crm/v3/pipelines/deals).
    // Without this, the upsert above overwrites enriched options with null.
    // Wrapped in try/catch so pipeline enrichment failures don't fail the property sync.
    if (entityType === 'deal') {
      try {
        const pipelines: Pipeline[] = await crm.fetchPipelines();
        const pipelineResults = Array.isArray(pipelines) ? pipelines : [];

        const allPipelines = pipelineResults.map((p) => ({
          label: p.name,
          value: p.id,
          displayOrder: p.display_order ?? 0,
        }));

        const allStages = pipelineResults.flatMap((p) =>
          (Array.isArray(p.stages) ? p.stages : []).map((s) => ({
            label: s.name,
            value: s.id,
            pipeline_id: p.id,
            pipeline_label: p.name,
            is_closed: s.is_closed ?? false,
          }))
        );

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase.from('crm_attributes' as any) as any)
          .update({ options: allPipelines as unknown as Json })
          .eq('workspace_id', auth.workspaceId)
          .eq('attribute_schema_key', 'pipeline')
          .eq('resource_type', 'deal');

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase.from('crm_attributes' as any) as any)
          .update({ options: allStages as unknown as Json })
          .eq('workspace_id', auth.workspaceId)
          .eq('attribute_schema_key', 'dealstage')
          .eq('resource_type', 'deal');
      } catch (pipelineErr) {
        console.warn(
          '[field-mapping-refresh] Pipeline enrichment failed (properties still synced):',
          pipelineErr instanceof Error ? pipelineErr.message : pipelineErr
        );
      }
    }

    return res.status(200).json({
      success: true,
      properties_synced: properties.length,
    });
  } catch (err) {
    console.error('[field-mapping-refresh] Error:', err);
    const message = err instanceof Error ? err.message : String(err);

    if (message.includes('token') || message.includes('401') || message.includes('unauthorized')) {
      return res.status(400).json({
        error: 'token_expired',
        message: 'Your HubSpot token has expired. Please reconnect HubSpot.',
      });
    }

    return res.status(502).json({
      error: 'hubspot_api_error',
      message: 'Failed to refresh properties from HubSpot.',
    });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
