-- Migration: Add Archive Columns for Disconnect Feature
-- Description: Add is_archived, archived_at, and source_integration_id columns
--              to support data retention when CRM is disconnected
-- Date: 2026-01-21

-- ============================================================================
-- STEP 1: ADD ARCHIVE COLUMNS TO CORE DATA TABLES
-- ============================================================================

-- -----------------------------------------------------------------------------
-- 1.1 deals - Synced deal records
-- -----------------------------------------------------------------------------
ALTER TABLE deals
ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS source_integration_id UUID;
-- Index for filtering archived records
CREATE INDEX IF NOT EXISTS idx_deals_is_archived ON deals(workspace_id, is_archived);
-- -----------------------------------------------------------------------------
-- 1.2 leads - Synced lead records
-- -----------------------------------------------------------------------------
ALTER TABLE leads
ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS source_integration_id UUID;
-- Index for filtering archived records
CREATE INDEX IF NOT EXISTS idx_leads_is_archived ON leads(workspace_id, is_archived);
-- -----------------------------------------------------------------------------
-- 1.3 activities - Activity history linked to deals/leads
-- -----------------------------------------------------------------------------
ALTER TABLE activities
ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
-- Index for filtering archived records
CREATE INDEX IF NOT EXISTS idx_activities_is_archived ON activities(workspace_id, is_archived);
-- -----------------------------------------------------------------------------
-- 1.4 findings - Agent-generated insights
-- -----------------------------------------------------------------------------
ALTER TABLE findings
ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS source_integration_id UUID;
-- Index for filtering archived records (compound with existing status index)
CREATE INDEX IF NOT EXISTS idx_findings_is_archived ON findings(workspace_id, is_archived);
-- -----------------------------------------------------------------------------
-- 1.5 agent_runs - Execution logs
-- -----------------------------------------------------------------------------
ALTER TABLE agent_runs
ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
-- Index for filtering archived records
CREATE INDEX IF NOT EXISTS idx_agent_runs_is_archived ON agent_runs(workspace_id, is_archived);
-- -----------------------------------------------------------------------------
-- 1.6 decision_traces - Full audit trail
-- -----------------------------------------------------------------------------
ALTER TABLE decision_traces
ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
-- Index for filtering archived records
CREATE INDEX IF NOT EXISTS idx_decision_traces_is_archived ON decision_traces(workspace_id, is_archived);
-- -----------------------------------------------------------------------------
-- 1.7 feedback_log - User feedback
-- -----------------------------------------------------------------------------
ALTER TABLE feedback_log
ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
-- Index for filtering archived records
CREATE INDEX IF NOT EXISTS idx_feedback_log_is_archived ON feedback_log(workspace_id, is_archived);
-- -----------------------------------------------------------------------------
-- 1.8 workspace_guidelines - Learned rules (already has is_active, add archived_at)
-- -----------------------------------------------------------------------------
ALTER TABLE workspace_guidelines
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
-- -----------------------------------------------------------------------------
-- 1.9 segments - User-created segments (may already have archived_at)
-- -----------------------------------------------------------------------------
ALTER TABLE segments
ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT false;
-- Index for filtering archived records
CREATE INDEX IF NOT EXISTS idx_segments_is_archived ON segments(workspace_id, is_archived);
-- ============================================================================
-- STEP 2: ADD COMMENTS FOR DOCUMENTATION
-- ============================================================================

COMMENT ON COLUMN deals.is_archived IS 'True when CRM is disconnected - record preserved for historical access';
COMMENT ON COLUMN deals.archived_at IS 'Timestamp when record was archived due to CRM disconnect';
COMMENT ON COLUMN deals.source_integration_id IS 'ID of the integration that originally synced this record';
COMMENT ON COLUMN leads.is_archived IS 'True when CRM is disconnected - record preserved for historical access';
COMMENT ON COLUMN leads.archived_at IS 'Timestamp when record was archived due to CRM disconnect';
COMMENT ON COLUMN leads.source_integration_id IS 'ID of the integration that originally synced this record';
COMMENT ON COLUMN activities.is_archived IS 'True when CRM is disconnected - record preserved for historical access';
COMMENT ON COLUMN activities.archived_at IS 'Timestamp when record was archived due to CRM disconnect';
COMMENT ON COLUMN findings.is_archived IS 'True when CRM is disconnected - finding preserved for historical access';
COMMENT ON COLUMN findings.archived_at IS 'Timestamp when finding was archived due to CRM disconnect';
COMMENT ON COLUMN findings.source_integration_id IS 'ID of the integration that was active when this finding was created';
COMMENT ON COLUMN agent_runs.is_archived IS 'True when CRM is disconnected - run history preserved';
COMMENT ON COLUMN agent_runs.archived_at IS 'Timestamp when run was archived due to CRM disconnect';
COMMENT ON COLUMN decision_traces.is_archived IS 'True when CRM is disconnected - trace preserved for audit';
COMMENT ON COLUMN decision_traces.archived_at IS 'Timestamp when trace was archived due to CRM disconnect';
COMMENT ON COLUMN feedback_log.is_archived IS 'True when CRM is disconnected - feedback preserved for learning';
COMMENT ON COLUMN feedback_log.archived_at IS 'Timestamp when feedback was archived due to CRM disconnect';
COMMENT ON COLUMN workspace_guidelines.archived_at IS 'Timestamp when guideline was archived due to CRM disconnect';
COMMENT ON COLUMN segments.is_archived IS 'True when CRM is disconnected - segment preserved but inactive';
