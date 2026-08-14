-- =============================================================================
-- Migration: Add is_superseded column and update unique constraint on cohort_snapshots
--
-- Supports snapshot lifecycle:
-- - is_superseded: marks snapshots that should no longer be shown in the chart UI
--   (e.g., after a full re-generation replaces them with new rows)
-- - snapshot_date added to unique constraint for versioning flexibility
-- - Active snapshots are updated in-place during monthly refresh (sliding window)
-- - Chart UI and recommendations filter WHERE is_superseded = false
-- =============================================================================

-- Step 1: Add is_superseded column (default false for existing rows)
ALTER TABLE cohort_snapshots
ADD COLUMN IF NOT EXISTS is_superseded BOOLEAN NOT NULL DEFAULT false;
-- Step 2: Drop the old unique index
DROP INDEX IF EXISTS idx_cohort_snapshots_unique_config;
-- Step 3: Create new unique index including snapshot_date
-- This allows multiple snapshot versions to coexist for the same permutation
CREATE UNIQUE INDEX idx_cohort_snapshots_unique_config
ON cohort_snapshots(workspace_id, entity_type, y_axis, x_axis, group_by, date_range, pipeline_id, snapshot_date)
NULLS NOT DISTINCT;
-- Step 4: Index for filtering non-superseded snapshots (chart UI queries)
CREATE INDEX IF NOT EXISTS idx_cohort_snapshots_active
ON cohort_snapshots(workspace_id, is_superseded)
WHERE is_superseded = false;
COMMENT ON COLUMN cohort_snapshots.is_superseded IS 'True when this snapshot should no longer be shown in charts/recommendations. Set after full re-generation replaces snapshots. Monthly refresh updates active snapshots in-place.';
