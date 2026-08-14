-- Migration: Resurrection Cohort Selections + Run Chunks
-- Date: 2026-02-05
-- Purpose:
--   - Store cohort snapshot selections for Phoenix/Ember runs
--   - Track run month for resurrection outcome snapshots
--   - Add idempotency tracking for resurrection chunk processing

-- ============================================
-- STEP 1: Add cohort snapshot selection fields
-- ============================================

ALTER TABLE resurrection_cohorts
ADD COLUMN IF NOT EXISTS cohort_snapshot_ids UUID[] DEFAULT '{}';
ALTER TABLE resurrection_cohorts
ADD COLUMN IF NOT EXISTS cohort_selections JSONB DEFAULT '[]'::jsonb;
COMMENT ON COLUMN resurrection_cohorts.cohort_snapshot_ids IS
  'Array of cohort_snapshot IDs used for this run (supports future multi-select)';
COMMENT ON COLUMN resurrection_cohorts.cohort_selections IS
  'Selection metadata per snapshot: segment_id/label, period_label, period_start/end, pipeline_id, etc.';
-- ============================================
-- STEP 2: Track run month for outcome snapshots
-- ============================================

ALTER TABLE resurrection_outcome_snapshots
ADD COLUMN IF NOT EXISTS run_month DATE;
COMMENT ON COLUMN resurrection_outcome_snapshots.run_month IS
  'Month bucket for the run (first day of month), used for unique snapshot per cohort per month';
-- Backfill run_month for existing rows
UPDATE resurrection_outcome_snapshots
SET run_month = DATE_TRUNC('month', run_date)::DATE
WHERE run_month IS NULL AND run_date IS NOT NULL;
-- Unique index per cohort per month
CREATE UNIQUE INDEX IF NOT EXISTS idx_resurrection_outcomes_cohort_month
ON resurrection_outcome_snapshots(workspace_id, resurrection_cohort_id, run_month)
WHERE run_month IS NOT NULL;
-- ============================================
-- STEP 3: Idempotency tracking for chunk processing
-- ============================================

CREATE TABLE IF NOT EXISTS resurrection_run_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  processed_at TIMESTAMPTZ DEFAULT now(),
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_resurrection_run_chunks_unique
ON resurrection_run_chunks(agent_run_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_resurrection_run_chunks_run
ON resurrection_run_chunks(agent_run_id);
COMMENT ON TABLE resurrection_run_chunks IS
  'Idempotency tracking for resurrection chunk processing';
COMMENT ON COLUMN resurrection_run_chunks.chunk_index IS
  'Zero-based chunk index processed for the run';
COMMENT ON COLUMN resurrection_run_chunks.total_chunks IS
  'Total chunks expected for the run (for completeness checks)';
