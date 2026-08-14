-- Add referenced_object_type to crm_attributes
-- Stores the CRM-side reference type (e.g., 'OWNER' for HubSpot owner properties).
-- Used to filter owner-only dropdowns in field mapping UI.
ALTER TABLE crm_attributes
  ADD COLUMN IF NOT EXISTS referenced_object_type TEXT;

-- Add is_custom to crm_attributes
-- Stores whether the property is user-defined (custom) vs provider-defined (standard).
-- Populated from HubSpot's hubspotDefined field during onboarding/refresh.
ALTER TABLE crm_attributes
  ADD COLUMN IF NOT EXISTS is_custom BOOLEAN DEFAULT false;

-- Index for efficient owner property lookups
CREATE INDEX IF NOT EXISTS idx_crm_attributes_ref_object_type
  ON crm_attributes (workspace_id, resource_type, referenced_object_type)
  WHERE referenced_object_type IS NOT NULL;
