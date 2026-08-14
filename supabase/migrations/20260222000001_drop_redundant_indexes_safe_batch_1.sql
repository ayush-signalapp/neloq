-- Safe index cleanup batch 1 (public schema)
-- Derived from docs/db-audit/index-only-migration-shortlist-2026-02-13.md

DROP INDEX IF EXISTS public.idx_cohort_snapshot_cells_temp_workspace_job;
DROP INDEX IF EXISTS public.idx_feedback_log_workspace;
