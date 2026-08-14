-- Phase 3B-1: Expand crm_attributes for custom field management
-- and add custom_properties JSONB to deals/leads

-- 1. Add new columns to crm_attributes
ALTER TABLE crm_attributes
ADD COLUMN IF NOT EXISTS attribute_description TEXT,
ADD COLUMN IF NOT EXISTS is_findings_visible BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS is_llm_context BOOLEAN DEFAULT false;

-- 2. Add crm_attribute_id FK to workspace_field_mappings (NULLABLE)
-- Sync pipeline uses crm_property TEXT directly for performance.
-- This FK is for UI integrity only.
ALTER TABLE workspace_field_mappings
ADD COLUMN IF NOT EXISTS crm_attribute_id UUID REFERENCES crm_attributes(id);

-- 3. Add custom_properties JSONB to deals and leads
ALTER TABLE deals
ADD COLUMN IF NOT EXISTS custom_properties JSONB DEFAULT '{}';

ALTER TABLE leads
ADD COLUMN IF NOT EXISTS custom_properties JSONB DEFAULT '{}';

-- 4. Best-effort backfill crm_attribute_id for existing workspace_field_mappings
-- Maps entity_type 'deal' → resource_type 'deal', entity_type 'lead' → resource_type 'contact'
-- Rows where crm_property doesn't exist in crm_attributes will remain NULL
UPDATE workspace_field_mappings wfm
SET crm_attribute_id = ca.id
FROM crm_attributes ca
WHERE ca.workspace_id = wfm.workspace_id
  AND ca.attribute_schema_key = wfm.crm_property
  AND (
    (wfm.entity_type = 'deal' AND ca.resource_type = 'deal')
    OR (wfm.entity_type = 'lead' AND ca.resource_type = 'contact')
  );

-- 5. Comments for documentation
COMMENT ON COLUMN crm_attributes.attribute_description IS
  'CRM property description as defined in HubSpot. Gives agents semantic context about the field.';
COMMENT ON COLUMN crm_attributes.is_findings_visible IS
  'Show this custom field in findings table column customization.';
COMMENT ON COLUMN crm_attributes.is_llm_context IS
  'Include this custom field data in LLM agent analysis context.';
COMMENT ON COLUMN workspace_field_mappings.crm_attribute_id IS
  'FK to crm_attributes. Nullable — sync pipeline uses crm_property TEXT directly. This FK is for UI integrity only.';
