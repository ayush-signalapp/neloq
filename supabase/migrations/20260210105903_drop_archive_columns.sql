-- Drop archive-related columns from all tables.
-- The disconnect flow now fully deletes data instead of archiving it,
-- so these columns are no longer needed.

-- Drop indexes first
DROP INDEX IF EXISTS idx_deals_workspace_archived;
DROP INDEX IF EXISTS idx_leads_workspace_archived;
DROP INDEX IF EXISTS idx_activities_workspace_archived;
DROP INDEX IF EXISTS idx_findings_workspace_archived;
DROP INDEX IF EXISTS idx_agent_runs_workspace_archived;
DROP INDEX IF EXISTS idx_decision_traces_workspace_archived;
DROP INDEX IF EXISTS idx_feedback_log_workspace_archived;

-- Drop columns from deals
ALTER TABLE deals DROP COLUMN IF EXISTS is_archived;
ALTER TABLE deals DROP COLUMN IF EXISTS archived_at;
ALTER TABLE deals DROP COLUMN IF EXISTS source_integration_id;

-- Drop columns from leads
ALTER TABLE leads DROP COLUMN IF EXISTS is_archived;
ALTER TABLE leads DROP COLUMN IF EXISTS archived_at;
ALTER TABLE leads DROP COLUMN IF EXISTS source_integration_id;

-- The activities_with_is_human view uses a.* which depends on activities columns.
-- Drop and recreate the view around the column removal.
DROP VIEW IF EXISTS activities_with_is_human;

-- Drop columns from activities
ALTER TABLE activities DROP COLUMN IF EXISTS is_archived;
ALTER TABLE activities DROP COLUMN IF EXISTS archived_at;

-- Recreate the view (identical to original definition)
CREATE OR REPLACE VIEW activities_with_is_human AS
SELECT
  a.*,
  COALESCE(at.is_human, false) AS is_human_computed
FROM activities a
LEFT JOIN activity_types at ON a.activity_type_id = at.id;

COMMENT ON VIEW activities_with_is_human IS 'View that computes is_human dynamically from activity_types. Use this when you need current is_human status.';

-- Drop columns from findings
ALTER TABLE findings DROP COLUMN IF EXISTS is_archived;
ALTER TABLE findings DROP COLUMN IF EXISTS archived_at;
ALTER TABLE findings DROP COLUMN IF EXISTS source_integration_id;

-- Drop columns from agent_runs
ALTER TABLE agent_runs DROP COLUMN IF EXISTS is_archived;
ALTER TABLE agent_runs DROP COLUMN IF EXISTS archived_at;

-- Drop columns from decision_traces
ALTER TABLE decision_traces DROP COLUMN IF EXISTS is_archived;
ALTER TABLE decision_traces DROP COLUMN IF EXISTS archived_at;

-- Drop columns from feedback_log
ALTER TABLE feedback_log DROP COLUMN IF EXISTS is_archived;
ALTER TABLE feedback_log DROP COLUMN IF EXISTS archived_at;;
