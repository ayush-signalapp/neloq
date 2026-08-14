import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import {
  FindingsFilterPayloadSchema,
  validateFilterFields,
} from '../_lib/findings/filter-schema.js';
import { queryFindingsFiltered, FilterTooBroadError } from '../_lib/findings/query-filtered.js';
import {
  CRM_TO_FILTER_TYPE,
  type FindingsFilterPayload,
  type CustomFieldsMap,
} from '../_lib/findings/filter-types.js';

/**
 * POST /api/findings/query
 *
 * Returns paginated findings with attribute-based filtering.
 * See filter-types.ts for the full payload specification.
 *
 * Replaces GET /api/findings/list for advanced use cases.
 * The existing GET endpoint remains for backward compatibility.
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    // Validate request body with Zod
    const parseResult = FindingsFilterPayloadSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        error: 'Invalid filter payload',
        details: parseResult.error.flatten().fieldErrors,
      });
    }

    const payload = parseResult.data;

    // Whitelist-validate filter field names (security: prevent arbitrary column access)
    // Cast is safe: Zod already validated the shape; the inferred type
    // marks properties optional due to z.object() internals, but they
    // are guaranteed present after successful parsing.
    const typedPayload = payload as FindingsFilterPayload;

    // Load workspace's custom filterable attributes for dynamic validation
    let customFieldsMap: CustomFieldsMap | undefined;
    if (typedPayload.advancedFilters) {
      const supabase = createRlsClient(auth.authToken);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: customAttrs } = await (supabase as any)
        .from('crm_attributes')
        .select('attribute_schema_key, resource_type, data_type')
        .eq('workspace_id', auth.workspaceId)
        .eq('is_findings_visible', true);

      if (customAttrs?.length) {
        customFieldsMap = new Map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          customAttrs.map((a: any) => [
            `custom.${a.resource_type === 'contact' ? 'lead' : a.resource_type}.${a.attribute_schema_key}`,
            {
              dataType: a.data_type,
              filterType: CRM_TO_FILTER_TYPE[a.data_type] || ('text' as const),
            },
          ])
        );
      }

      const fieldError = validateFilterFields(typedPayload.advancedFilters, customFieldsMap);
      if (fieldError) {
        return res.status(400).json({ error: fieldError });
      }
    }

    const result = await queryFindingsFiltered({
      authToken: auth.authToken,
      workspaceId: auth.workspaceId,
      customFieldsMap,
      ...typedPayload,
    });

    return res.status(200).json(result);
  } catch (err) {
    // Handle "filter too broad" as a 400 (not 500)
    if (err instanceof FilterTooBroadError) {
      return res.status(400).json({ error: err.message });
    }

    console.error('[findings/query] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
