-- ============================================================================
-- Migration: Fix cohort_snapshots unique constraint for upsert compatibility
-- ============================================================================
--
-- Problem: The original unique index used COALESCE(pipeline_id, '__null__')
-- which creates a functional index. Supabase/PostgreSQL upsert's onConflict
-- clause cannot target functional indexes, causing all upserts to fail silently.
--
-- Solution: Replace the functional index with a regular unique constraint that
-- uses NULLS NOT DISTINCT to treat NULL values as equal (PostgreSQL 15+).
-- ============================================================================

-- Step 1: Drop the old functional index
DROP INDEX IF EXISTS idx_cohort_snapshots_unique_config;
-- Step 2: Create a new unique index with NULLS NOT DISTINCT
-- This allows the upsert onConflict clause to work properly while still
-- ensuring uniqueness even when pipeline_id is NULL (for lead snapshots)
CREATE UNIQUE INDEX idx_cohort_snapshots_unique_config
ON cohort_snapshots(workspace_id, entity_type, y_axis, x_axis, group_by, date_range, pipeline_id)
NULLS NOT DISTINCT;
-- Verification query (commented out, for manual testing)
-- SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_cohort_snapshots_unique_config';;
