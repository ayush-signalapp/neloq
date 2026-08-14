/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Workspace Field Mappings
 *
 * Loads per-workspace CRM field mappings from DB, with fallback to hardcoded defaults.
 * Used by sync pipeline, agent analysis, and findings queries to resolve which CRM
 * properties map to canonical concepts like "deal value" or "deal owner".
 *
 * Phase 2: read-only access with fallback
 * Phase 3: consumed by sync transforms for dynamic field resolution
 * Phase 5: extended with custom_display field type
 */

import { createWorkspaceScopedClient } from '../supabase/client.js';

// ============================================================================
// TYPES
// ============================================================================

export type FieldMapping = {
  canonical_field: string;
  crm_property: string;
  entity_type: string;
  field_type: string;
  display_label: string | null;
  provider: string;
  provider_property_metadata: Record<string, unknown> | null;
  crm_attribute_id: string | null;
};

// ============================================================================
// HARDCODED DEFAULTS (fallback when DB has no mappings)
// ============================================================================

const DEAL_CORE_DEFAULTS: FieldMapping[] = [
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
  {
    canonical_field: 'deal_name',
    crm_property: 'dealname',
    entity_type: 'deal',
    field_type: 'core',
    display_label: 'Deal Name',
    provider: 'hubspot',
    provider_property_metadata: null,
    crm_attribute_id: null,
  },
  {
    canonical_field: 'close_date',
    crm_property: 'closedate',
    entity_type: 'deal',
    field_type: 'core',
    display_label: 'Close Date',
    provider: 'hubspot',
    provider_property_metadata: null,
    crm_attribute_id: null,
  },
  {
    canonical_field: 'deal_stage',
    crm_property: 'dealstage',
    entity_type: 'deal',
    field_type: 'core',
    display_label: 'Deal Stage',
    provider: 'hubspot',
    provider_property_metadata: null,
    crm_attribute_id: null,
  },
  {
    canonical_field: 'deal_pipeline',
    crm_property: 'pipeline',
    entity_type: 'deal',
    field_type: 'core',
    display_label: 'Pipeline',
    provider: 'hubspot',
    provider_property_metadata: null,
    crm_attribute_id: null,
  },
];

const LEAD_CORE_DEFAULTS: FieldMapping[] = [
  {
    canonical_field: 'lead_owner',
    crm_property: 'hubspot_owner_id',
    entity_type: 'lead',
    field_type: 'core',
    display_label: 'Lead Owner',
    provider: 'hubspot',
    provider_property_metadata: null,
    crm_attribute_id: null,
  },
  {
    canonical_field: 'lead_status',
    crm_property: 'hs_lead_status',
    entity_type: 'lead',
    field_type: 'core',
    display_label: 'Lead Status',
    provider: 'hubspot',
    provider_property_metadata: null,
    crm_attribute_id: null,
  },
  {
    canonical_field: 'lead_source',
    crm_property: 'hs_object_source_label',
    entity_type: 'lead',
    field_type: 'core',
    display_label: 'Lead Source',
    provider: 'hubspot',
    provider_property_metadata: null,
    crm_attribute_id: null,
  },
];

/** @internal Exported for testing */
export const DEFAULTS = { deal: DEAL_CORE_DEFAULTS, lead: LEAD_CORE_DEFAULTS } as const;

// ============================================================================
// LOAD FROM DB
// ============================================================================

/**
 * Load field mappings for a workspace from DB, with fallback to hardcoded defaults.
 *
 * Returns all mappings (core + custom_display) for the given entity type.
 * If the workspace has no mappings in the DB, returns the hardcoded defaults
 * so the system continues to function identically to pre-Phase 2 behavior.
 */
export async function getWorkspaceFieldMappings(
  workspaceId: string,
  entityType: 'deal' | 'lead'
): Promise<FieldMapping[]> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  // Note: cast to any until database types are regenerated with this table
  const { data, error } = await (supabase
    .from('workspace_field_mappings' as any)
    .select(
      'canonical_field, crm_property, entity_type, field_type, display_label, provider, provider_property_metadata, crm_attribute_id'
    )
    .eq('workspace_id', workspaceId)
    .eq('entity_type', entityType) as any);

  if (error) {
    console.warn(
      `[workspace-field-mappings] Error loading mappings for ${workspaceId}/${entityType}, using defaults:`,
      error.message
    );
    return DEFAULTS[entityType];
  }

  if (!data || data.length === 0) {
    return DEFAULTS[entityType];
  }

  return data as FieldMapping[];
}

// ============================================================================
// PURE HELPERS
// ============================================================================

/**
 * Resolve a canonical field to the CRM property name for a workspace.
 *
 * @example
 * resolveField(mappings, 'deal_value') // → 'amount' (default) or 'arr_value' (customized)
 */
export function resolveField(mappings: FieldMapping[], canonicalField: string): string | null {
  const mapping = mappings.find((m) => m.canonical_field === canonicalField);
  return mapping?.crm_property ?? null;
}

/**
 * Build the list of CRM properties to request from the provider API.
 *
 * Merges crm_property values from mappings with system properties
 * that are always needed (e.g. hs_object_id, createdate, hs_lastmodifieddate).
 * Deduplicates the result.
 */
export function buildPropertyList(
  mappings: FieldMapping[],
  systemProperties: string[],
  importedFieldKeys: string[] = [],
  scopeFilterKeys: string[] = []
): string[] {
  const mapped = mappings.map((m) => m.crm_property);
  const combined = new Set([
    ...systemProperties,
    ...mapped,
    ...importedFieldKeys,
    ...scopeFilterKeys,
  ]);
  return Array.from(combined);
}

/**
 * Extract HubSpot property keys from scope custom_filters that aren't in the
 * system properties list. These need to be included in the fetch property list
 * so HubSpot can evaluate them server-side and so they're available locally.
 */
export function extractScopeFilterKeys(
  customFilters: Array<{ field: string }> | undefined,
  systemProperties: readonly string[]
): string[] {
  if (!customFilters?.length) return [];
  const systemSet = new Set(systemProperties);
  return customFilters.map((f) => f.field).filter((f) => !systemSet.has(f));
}

// ============================================================================
// IMPORTED CUSTOM FIELDS
// ============================================================================

/**
 * Returns the list of custom property keys that should be fetched from HubSpot
 * and stored in deals.custom_properties / leads.custom_properties.
 *
 * These are crm_attributes rows where is_findings_visible or is_llm_context is true.
 */
export async function getImportedFieldKeys(
  workspaceId: string,
  resourceType: 'deal' | 'contact'
): Promise<string[]> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  const { data, error } = await (supabase
    .from('crm_attributes' as any)
    .select('attribute_schema_key')
    .eq('workspace_id', workspaceId)
    .eq('resource_type', resourceType)
    .or('is_findings_visible.eq.true,is_llm_context.eq.true') as any);

  if (error) {
    console.warn(
      `[workspace-field-mappings] Error loading imported fields for ${workspaceId}/${resourceType}:`,
      error.message
    );
    return [];
  }

  return (data || []).map((a: { attribute_schema_key: string }) => a.attribute_schema_key);
}
