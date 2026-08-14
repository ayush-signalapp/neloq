-- Create workspace_field_mappings table
-- Stores per-workspace CRM field mappings (canonical concept -> CRM property name).
-- Replaces hardcoded field constants in field-mappings.ts and types.ts.
-- Phase 2 of the February 2026 Custom Fields plan.

CREATE TABLE IF NOT EXISTS workspace_field_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

  -- What this mapping represents
  canonical_field TEXT NOT NULL,
  crm_property TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  field_type TEXT NOT NULL DEFAULT 'core'
    CHECK (field_type IN ('core', 'custom_display')),

  -- Display
  display_label TEXT,
  is_visible BOOLEAN DEFAULT true,
  column_order INTEGER,

  -- Multi-provider support
  provider TEXT NOT NULL DEFAULT 'hubspot',
  provider_property_metadata JSONB,

  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- One mapping per canonical concept per entity type per workspace
  UNIQUE(workspace_id, canonical_field, entity_type)
);

CREATE INDEX IF NOT EXISTS idx_workspace_field_mappings_workspace
  ON workspace_field_mappings(workspace_id);

CREATE INDEX IF NOT EXISTS idx_workspace_field_mappings_lookup
  ON workspace_field_mappings(workspace_id, entity_type, field_type);

-- RLS (matches project convention: is_workspace_member for select, service_role for all)
do $$
begin
  if to_regclass('public.workspace_field_mappings') is not null then
    alter table public.workspace_field_mappings enable row level security;

    drop policy if exists "rls_workspace_field_mappings_select_workspace" on public.workspace_field_mappings;
    create policy "rls_workspace_field_mappings_select_workspace"
      on public.workspace_field_mappings for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_workspace_field_mappings_service_role_all" on public.workspace_field_mappings;
    create policy "rls_workspace_field_mappings_service_role_all"
      on public.workspace_field_mappings for all
      to service_role
      using (true)
      with check (true);
  end if;
end $$;

-- Grants
grant select on table public.workspace_field_mappings to authenticated;

-- Comments
COMMENT ON TABLE workspace_field_mappings IS
  'Per-workspace CRM field mappings. Maps canonical field concepts to CRM-specific property names.';
COMMENT ON COLUMN workspace_field_mappings.canonical_field IS
  'Canonical field identifier, e.g. deal_value, deal_owner, close_date, lead_owner';
COMMENT ON COLUMN workspace_field_mappings.crm_property IS
  'CRM-specific property name, e.g. amount, hubspot_owner_id, closedate';
COMMENT ON COLUMN workspace_field_mappings.field_type IS
  'core = system-required mapping (value, owner, etc.); custom_display = user-imported for display';
COMMENT ON COLUMN workspace_field_mappings.provider_property_metadata IS
  'Full property definition from CRM provider (type, label, options, groupName). Populated on import.';

-- Seed default core mappings for all existing workspaces
INSERT INTO workspace_field_mappings
  (workspace_id, canonical_field, crm_property, entity_type, field_type, display_label, provider)
SELECT w.id, m.canonical_field, m.crm_property, m.entity_type, 'core', m.display_label, 'hubspot'
FROM workspaces w
CROSS JOIN (VALUES
  ('deal_value',    'amount',              'deal', 'Deal Value'),
  ('deal_owner',    'hubspot_owner_id',    'deal', 'Deal Owner'),
  ('deal_name',     'dealname',            'deal', 'Deal Name'),
  ('close_date',    'closedate',           'deal', 'Close Date'),
  ('deal_stage',    'dealstage',           'deal', 'Deal Stage'),
  ('deal_pipeline', 'pipeline',            'deal', 'Pipeline'),
  ('lead_owner',    'hubspot_owner_id',    'lead', 'Lead Owner'),
  ('lead_status',   'hs_lead_status',      'lead', 'Lead Status'),
  ('lead_source',   'hs_analytics_source', 'lead', 'Lead Source')
) AS m(canonical_field, crm_property, entity_type, display_label)
ON CONFLICT (workspace_id, canonical_field, entity_type) DO NOTHING;
