/**
 * Custom Field Context for LLM Prompts
 *
 * Loads custom field values + metadata for LLM prompt inclusion.
 * Reads custom_properties JSONB from deals/leads, cross-references
 * crm_attributes where is_llm_context=true to get labels + descriptions.
 *
 * Used by Atlas, Iris, Phoenix, and Ember agents to include workspace-configured
 * custom fields in their LLM analysis context.
 */

import { createServiceRoleClient } from '../supabase/client.js';

/**
 * Build a formatted text block of custom fields marked for LLM analysis.
 *
 * @param workspaceId - Workspace to scope the query
 * @param entityType - 'deal' or 'lead'
 * @param customProperties - The custom_properties JSONB from the deal/lead row
 * @returns Formatted markdown block, or null if no relevant custom fields
 */
export async function getCustomFieldContext(
  workspaceId: string,
  entityType: 'deal' | 'lead',
  customProperties: Record<string, unknown> | null | undefined
): Promise<string | null> {
  // Early exit — no custom properties stored on this entity
  if (!customProperties || Object.keys(customProperties).length === 0) {
    return null;
  }

  const resourceType = entityType === 'lead' ? 'contact' : 'deal';

  try {
    const supabase = createServiceRoleClient();

    // Single DB query: load all is_llm_context fields for this workspace+entity type
    const { data: llmFields, error } = await (supabase
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .from('crm_attributes' as any)
      .select('attribute_schema_key, attribute_label, attribute_description')
      .eq('workspace_id', workspaceId)
      .eq('resource_type', resourceType)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .eq('is_llm_context', true) as any);

    if (error || !llmFields || llmFields.length === 0) {
      return null;
    }

    // Cross-reference: only include fields present in custom_properties with non-null values
    const lines: string[] = [];
    for (const field of llmFields as Array<{
      attribute_schema_key: string;
      attribute_label: string;
      attribute_description: string | null;
    }>) {
      const value = customProperties[field.attribute_schema_key];
      if (value == null || value === '') continue;

      const description = field.attribute_description ? ` (${field.attribute_description})` : '';
      lines.push(`- ${field.attribute_label}${description}: ${String(value)}`);
    }

    if (lines.length === 0) return null;

    return `## Additional Context Fields\n${lines.join('\n')}`;
  } catch {
    // Graceful degradation if is_llm_context column doesn't exist yet (pre-migration)
    return null;
  }
}
