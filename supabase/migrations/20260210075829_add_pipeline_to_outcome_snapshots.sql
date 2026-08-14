-- Migration: Add per-pipeline outcome tracking to monthly_outcome_snapshots
-- Date: 2026-02-17
--
-- Adds pipeline_id and pipeline_name columns for per-pipeline breakdowns.
-- Existing rows retain pipeline_id = NULL, which means "all pipelines" aggregate.
-- Iris (active_lead_monitor) always uses NULL pipeline_id.

-- ============================================================================
-- STEP 1: Add new columns
-- ============================================================================

ALTER TABLE monthly_outcome_snapshots
ADD COLUMN IF NOT EXISTS pipeline_id TEXT;

ALTER TABLE monthly_outcome_snapshots
ADD COLUMN IF NOT EXISTS pipeline_name TEXT;

COMMENT ON COLUMN monthly_outcome_snapshots.pipeline_id IS
    'CRM pipeline ID. NULL means aggregate across all pipelines (used for Iris and the "All Pipelines" view).';
COMMENT ON COLUMN monthly_outcome_snapshots.pipeline_name IS
    'Denormalized pipeline display name for API convenience.';

-- ============================================================================
-- STEP 2: Replace unique constraint with expression-based index
-- ============================================================================

-- Drop old named constraint (PostgreSQL NULL != NULL means old constraint
-- would allow duplicate aggregate rows once per-pipeline rows exist)
ALTER TABLE monthly_outcome_snapshots
DROP CONSTRAINT IF EXISTS unique_monthly_snapshot;

-- New unique index using COALESCE to treat NULL pipeline_id as a single group
CREATE UNIQUE INDEX IF NOT EXISTS unique_monthly_snapshot_with_pipeline
ON monthly_outcome_snapshots (
    workspace_id,
    agent_type,
    month_start,
    COALESCE(pipeline_id, '__ALL__')
);

-- ============================================================================
-- STEP 3: Update lookup index to include pipeline_id
-- ============================================================================

DROP INDEX IF EXISTS idx_monthly_snapshots_lookup;

CREATE INDEX idx_monthly_snapshots_lookup
ON monthly_outcome_snapshots(workspace_id, agent_type, month_start DESC, pipeline_id);;
