-- Phase 8: Add is_scope_filterable flag for custom attribute scope filtering
-- Controls which imported custom fields appear in the scope configuration filter builder
-- (InlinePipelineScope / ActiveLeadLogicCard → LogicFilterBuilder)
ALTER TABLE crm_attributes ADD COLUMN IF NOT EXISTS is_scope_filterable BOOLEAN DEFAULT false;
