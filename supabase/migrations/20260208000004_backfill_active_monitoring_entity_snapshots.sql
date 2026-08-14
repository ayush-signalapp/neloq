-- Migration: Backfill active monitoring entity_snapshot_at_flag
-- Date: 2026-02-08
-- Purpose:
--   1) Populate findings.entity_snapshot_at_flag for existing active_monitoring findings
--   2) Use earliest available decision_traces.entity_snapshot as baseline
--   3) Never overwrite existing non-null snapshots

-- Pass 1: Preferred linkage via decision_traces.finding_id
WITH first_trace_by_finding_id AS (
  SELECT DISTINCT ON (dt.finding_id)
    dt.finding_id,
    dt.entity_snapshot
  FROM decision_traces dt
  JOIN findings f ON f.id = dt.finding_id
  WHERE f.finding_type = 'active_monitoring'
    AND f.entity_snapshot_at_flag IS NULL
    AND dt.entity_snapshot IS NOT NULL
  ORDER BY dt.finding_id, dt.created_at ASC
)
UPDATE findings f
SET entity_snapshot_at_flag = src.entity_snapshot
FROM first_trace_by_finding_id src
WHERE f.id = src.finding_id
  AND f.entity_snapshot_at_flag IS NULL;
-- Pass 2: Fallback linkage via findings.trace_ids (for any legacy rows
-- where decision_traces.finding_id was not set reliably).
WITH first_trace_by_trace_ids AS (
  SELECT DISTINCT ON (f.id)
    f.id AS finding_id,
    dt.entity_snapshot
  FROM findings f
  JOIN decision_traces dt ON dt.id = ANY(f.trace_ids)
  WHERE f.finding_type = 'active_monitoring'
    AND f.entity_snapshot_at_flag IS NULL
    AND dt.entity_snapshot IS NOT NULL
  ORDER BY f.id, dt.created_at ASC
)
UPDATE findings f
SET entity_snapshot_at_flag = src.entity_snapshot
FROM first_trace_by_trace_ids src
WHERE f.id = src.finding_id
  AND f.entity_snapshot_at_flag IS NULL;
