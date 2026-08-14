-- ============================================================================
-- Migration: Temp cell storage for cohort snapshot generation
--
-- Stores raw HubSpot cell fetch results per job/scope so Inngest step results
-- stay small and avoid step payload limits.
-- ============================================================================

CREATE TABLE IF NOT EXISTS cohort_snapshot_cells_temp (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES cohort_snapshot_jobs(id) ON DELETE CASCADE,

  entity_type TEXT NOT NULL CHECK (entity_type IN ('deal', 'lead')),
  x_axis TEXT NOT NULL CHECK (x_axis IN ('created_date', 'last_interaction')),
  y_axis TEXT NOT NULL CHECK (y_axis IN ('stages', 'values', 'employee_count')),
  pipeline_id TEXT,

  segment_id TEXT NOT NULL,
  segment_label TEXT NOT NULL,
  granularity TEXT NOT NULL CHECK (granularity IN ('month', 'quarter', 'year')),
  period_key TEXT NOT NULL,
  year INTEGER NOT NULL,
  month INTEGER,
  quarter INTEGER,

  total INTEGER NOT NULL,
  total_value NUMERIC NOT NULL DEFAULT 0,
  total_value_mode TEXT NOT NULL CHECK (total_value_mode IN ('exact', 'estimated')),
  preview_records JSONB NOT NULL DEFAULT '[]',
  metadata JSONB,
  fetched_at TIMESTAMPTZ NOT NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cohort_snapshot_cells_temp_workspace_job
ON cohort_snapshot_cells_temp(workspace_id, job_id);
CREATE INDEX IF NOT EXISTS idx_cohort_snapshot_cells_temp_job
ON cohort_snapshot_cells_temp(job_id);
CREATE INDEX IF NOT EXISTS idx_cohort_snapshot_cells_temp_scope
ON cohort_snapshot_cells_temp(workspace_id, job_id, entity_type, x_axis);
COMMENT ON TABLE cohort_snapshot_cells_temp IS 'Ephemeral cell fetch storage for cohort snapshot generation jobs.';
