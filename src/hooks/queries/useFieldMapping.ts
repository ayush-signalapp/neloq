import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { apiGet, apiPut, apiPost } from '@/lib/api';

// ============================================================================
// Types
// ============================================================================

export interface CoreMapping {
  id: string;
  canonical_field: string;
  crm_property: string;
  display_label: string | null;
  crm_attribute_id: string | null;
}

export interface ImportedCustomField {
  id: string;
  attribute_schema_key: string;
  attribute_label: string;
  data_type: string;
  attribute_description: string | null;
  is_findings_visible: boolean;
  is_llm_context: boolean;
  is_scope_filterable?: boolean;
}

export interface FieldMappingResponse {
  core_mappings: CoreMapping[];
  custom_fields: ImportedCustomField[];
}

export interface AvailableProperty {
  name: string;
  label: string;
  type: string;
  referencedObjectType: string | null;
  description: string | null;
  is_custom: boolean;
  is_imported: boolean;
  is_findings_visible: boolean;
  is_llm_context: boolean;
}

export interface AvailablePropertiesResponse {
  properties: AvailableProperty[];
}

export interface AvailablePropertiesError {
  error: 'token_expired' | 'no_integration' | 'hubspot_api_error';
  message: string;
}

export interface SaveFieldMappingPayload {
  entity_type: 'deal' | 'lead';
  core_mappings?: Array<{
    canonical_field: string;
    crm_property: string;
    display_label: string;
    crm_attribute_id?: string | null;
  }>;
  custom_fields?: Array<{
    id?: string;
    attribute_schema_key: string;
    attribute_label: string;
    attribute_description?: string | null;
    data_type?: string;
    is_findings_visible: boolean;
    is_llm_context: boolean;
    is_new?: boolean;
  }>;
  removed_custom_field_ids?: string[];
}

// ============================================================================
// Hooks
// ============================================================================

/**
 * Fetch current field mappings for an entity type (deal or lead).
 * Returns core mappings + imported custom fields.
 */
export function useFieldMappings(entityType: 'deal' | 'lead') {
  return useQuery({
    queryKey: queryKeys.settings.fieldMapping(entityType),
    queryFn: () =>
      apiGet<FieldMappingResponse>(`/api/settings/field-mapping?entity_type=${entityType}`),
    staleTime: 2 * 60 * 1000, // 2 minutes
  });
}

/**
 * Fetch all available CRM properties from local catalog (crm_attributes table).
 * Populated during onboarding or via manual refresh.
 *
 * Only enabled when explicitly requested (modal is open).
 */
export function useAvailableProperties(entityType: 'deal' | 'lead', enabled: boolean = false) {
  return useQuery({
    queryKey: queryKeys.settings.fieldMappingProperties(entityType),
    queryFn: () =>
      apiGet<AvailablePropertiesResponse>(
        `/api/settings/field-mapping-properties?entity_type=${entityType}`
      ),
    staleTime: 5 * 60 * 1000, // 5 minutes — HubSpot properties don't change often
    enabled,
  });
}

/**
 * Save updated field mappings (core + custom field flags).
 * Invalidates field mapping queries on success.
 */
export function useSaveFieldMappings() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: SaveFieldMappingPayload) =>
      apiPut<{ success: boolean }>('/api/settings/field-mapping', payload),
    onSuccess: (_data, variables) => {
      // Invalidate the specific entity type's mapping cache
      queryClient.invalidateQueries({
        queryKey: queryKeys.settings.fieldMapping(variables.entity_type),
      });
      // Also invalidate available properties to refresh import status
      queryClient.invalidateQueries({
        queryKey: queryKeys.settings.fieldMappingProperties(variables.entity_type),
      });
    },
  });
}

/**
 * Refresh the CRM property catalog from HubSpot.
 * Re-fetches all properties and upserts into crm_attributes.
 * Invalidates available properties cache on success.
 */
export function useRefreshPropertyCatalog() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (entityType: 'deal' | 'lead') =>
      apiPost<{ success: boolean; properties_synced: number }>(
        `/api/settings/field-mapping-refresh?entity_type=${entityType}`
      ),
    onSuccess: (_data, entityType) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.settings.fieldMappingProperties(entityType),
      });
    },
  });
}

/**
 * Get field mapping summary counts for both entity types.
 * Used in the Settings Integrations tab to show "N fields mapped · M custom imported".
 */
export function useFieldMappingSummary() {
  const dealQuery = useFieldMappings('deal');
  const leadQuery = useFieldMappings('lead');

  return {
    deal: {
      coreMappings: dealQuery.data?.core_mappings?.length ?? 0,
      customImported: dealQuery.data?.custom_fields?.length ?? 0,
      isLoading: dealQuery.isLoading,
    },
    lead: {
      coreMappings: leadQuery.data?.core_mappings?.length ?? 0,
      customImported: leadQuery.data?.custom_fields?.length ?? 0,
      isLoading: leadQuery.isLoading,
    },
    isLoading: dealQuery.isLoading || leadQuery.isLoading,
  };
}
