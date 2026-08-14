-- Migration: CRM Sync State
-- Date: 2026-02-05
-- Purpose: Track last_synced_at per workspace/entity/pipeline for cohort-level staleness

CREATE TABLE IF NOT EXISTS crm_sync_state (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('deal', 'lead')),
  pipeline_id TEXT, -- null for leads, 'all' or specific pipeline for deals
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_sync_state_unique
ON crm_sync_state(workspace_id, entity_type, COALESCE(pipeline_id, '__null__'));
CREATE INDEX IF NOT EXISTS idx_crm_sync_state_workspace
ON crm_sync_state(workspace_id, entity_type);
COMMENT ON TABLE crm_sync_state IS
  'Tracks last sync time per workspace/entity/pipeline for cohort-level staleness checks';
COMMENT ON COLUMN crm_sync_state.pipeline_id IS
  'Null for leads; for deals use specific pipeline id or "all"';
-- Trigger for updated_at
DROP TRIGGER IF EXISTS update_crm_sync_state_updated_at ON crm_sync_state;
CREATE TRIGGER update_crm_sync_state_updated_at
  BEFORE UPDATE ON crm_sync_state
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();
