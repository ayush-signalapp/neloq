-- ============================================================================
-- Migration: Fix crm_sync_state unique constraint for upsert compatibility
-- ============================================================================
--
-- Problem:
-- The existing unique index uses COALESCE(pipeline_id, '__null__'), which is a
-- functional index. Postgres ON CONFLICT targets plain column sets/constraints.
--
-- Solution:
-- Replace with a regular unique index using NULLS NOT DISTINCT so NULL pipeline
-- values (lead sync rows) are still treated as the same key.
-- ============================================================================

DROP INDEX IF EXISTS idx_crm_sync_state_unique;
CREATE UNIQUE INDEX idx_crm_sync_state_unique
ON crm_sync_state (workspace_id, entity_type, pipeline_id)
NULLS NOT DISTINCT;
