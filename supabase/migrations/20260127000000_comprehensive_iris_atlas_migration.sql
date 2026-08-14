-- ============================================
-- COMPREHENSIVE MIGRATION FOR IRIS & ATLAS
-- Run this in Supabase SQL Editor
-- ============================================

-- 1. LEADS TABLE ADDITIONS
-- ============================================

-- Rule-based risk type (separate from LLM-computed)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS rule_based_risk_type TEXT;
COMMENT ON COLUMN leads.rule_based_risk_type IS 'Risk type computed from user-defined static rules (at_risk, stalled, healthy)';
-- Ensure all required columns exist (some may already exist from prior migrations)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS sentiment_label TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS sentiment_updated_at TIMESTAMPTZ;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS ai_summary TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS semantic_tags JSONB DEFAULT '[]';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS is_active_sync BOOLEAN DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS stage_changed_at TIMESTAMPTZ;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS last_human_activity_at TIMESTAMPTZ;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS next_task_at TIMESTAMPTZ;
-- Index for active lead queries
CREATE INDEX IF NOT EXISTS idx_leads_active_sync
ON leads(workspace_id, is_active_sync)
WHERE is_active_sync = true;
-- Index for segment tag filtering
CREATE INDEX IF NOT EXISTS idx_leads_segment_tags
ON leads USING GIN(segment_tags);
-- 2. DEALS TABLE ADDITIONS
-- ============================================

-- Rule-based risk type
ALTER TABLE deals ADD COLUMN IF NOT EXISTS rule_based_risk_type TEXT;
COMMENT ON COLUMN deals.rule_based_risk_type IS 'Risk type computed from user-defined static rules (at_risk, stalled, healthy)';
-- Ensure all required columns exist
ALTER TABLE deals ADD COLUMN IF NOT EXISTS sentiment_label TEXT;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS sentiment_updated_at TIMESTAMPTZ;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS ai_summary TEXT;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS semantic_tags JSONB DEFAULT '[]';
ALTER TABLE deals ADD COLUMN IF NOT EXISTS is_active_sync BOOLEAN DEFAULT false;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS health_score INTEGER;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS stage_changed_at TIMESTAMPTZ;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS last_human_activity_at TIMESTAMPTZ;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS next_task_at TIMESTAMPTZ;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS amount_changed_at TIMESTAMPTZ;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS close_date_changed_at TIMESTAMPTZ;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS close_date_push_count INTEGER DEFAULT 0;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS pipeline_changed_at TIMESTAMPTZ;
COMMENT ON COLUMN deals.health_score IS 'AI-computed deal health score (0-100) - DEFERRED, not currently populated';
COMMENT ON COLUMN deals.pipeline_changed_at IS 'Timestamp when deal moved to a different pipeline';
-- Indexes for active deal queries
CREATE INDEX IF NOT EXISTS idx_deals_active_sync
ON deals(workspace_id, is_active_sync)
WHERE is_active_sync = true;
CREATE INDEX IF NOT EXISTS idx_deals_pipeline_stage
ON deals(workspace_id, pipeline, stage)
WHERE is_active_sync = true;
CREATE INDEX IF NOT EXISTS idx_deals_segment_tags
ON deals USING GIN(segment_tags);
-- 3. ACTIVITIES TABLE ADDITIONS
-- ============================================

-- Ensure analysis columns exist
ALTER TABLE activities ADD COLUMN IF NOT EXISTS semantic_tags JSONB DEFAULT '[]';
ALTER TABLE activities ADD COLUMN IF NOT EXISTS analyzed_at TIMESTAMPTZ;
-- Remove sentiment_score column (per user decision - not needed per activity)
ALTER TABLE activities DROP COLUMN IF EXISTS sentiment_score;
-- Add activity_type_id FK for dynamic is_human lookup
ALTER TABLE activities ADD COLUMN IF NOT EXISTS activity_type_id UUID REFERENCES activity_types(id);
COMMENT ON COLUMN activities.activity_type_id IS 'FK to activity_types. If NULL, is_human defaults to false (e.g., system activities like stage_change)';
-- Index for activity_type lookup
CREATE INDEX IF NOT EXISTS idx_activities_activity_type
ON activities(activity_type_id);
-- Index for unanalyzed activities (lead)
CREATE INDEX IF NOT EXISTS idx_activities_unanalyzed
ON activities(lead_id, analyzed_at)
WHERE analyzed_at IS NULL AND activity_notes IS NOT NULL;
-- Index for unanalyzed activities (deal)
CREATE INDEX IF NOT EXISTS idx_activities_deal_unanalyzed
ON activities(deal_id, analyzed_at)
WHERE analyzed_at IS NULL AND activity_notes IS NOT NULL;
-- Create a VIEW for activities with computed is_human
-- This view joins activities with activity_types to get the current is_human value
CREATE OR REPLACE VIEW activities_with_is_human AS
SELECT
  a.*,
  COALESCE(at.is_human, false) AS is_human_computed
FROM activities a
LEFT JOIN activity_types at ON a.activity_type_id = at.id;
COMMENT ON VIEW activities_with_is_human IS 'View that computes is_human dynamically from activity_types. Use this when you need current is_human status.';
-- 4. AGENT_RUNS TABLE ADDITIONS (LLM Cost Tracking + Pipeline Separation)
-- ============================================

-- LLM cost tracking columns
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS llm_input_tokens INTEGER DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS llm_output_tokens INTEGER DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS llm_cost_usd NUMERIC(10, 6) DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS llm_provider TEXT;
-- Pipeline separation for Atlas agent runs
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS pipeline_id TEXT;
COMMENT ON COLUMN agent_runs.llm_input_tokens IS 'Total input tokens consumed during this run';
COMMENT ON COLUMN agent_runs.llm_output_tokens IS 'Total output tokens generated during this run';
COMMENT ON COLUMN agent_runs.llm_cost_usd IS 'Estimated cost in USD for this run';
COMMENT ON COLUMN agent_runs.llm_provider IS 'LLM provider used (claude, gemini)';
COMMENT ON COLUMN agent_runs.pipeline_id IS 'Pipeline ID for Atlas agent runs (one run per pipeline)';
-- Index for pipeline-level run queries
CREATE INDEX IF NOT EXISTS idx_agent_runs_pipeline
ON agent_runs(workspace_id, pipeline_id, started_at DESC)
WHERE pipeline_id IS NOT NULL;
-- 5. FINDINGS TABLE ADDITIONS
-- ============================================

ALTER TABLE findings ADD COLUMN IF NOT EXISTS recommended_action TEXT;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS rule_source TEXT DEFAULT 'llm';
COMMENT ON COLUMN findings.rule_source IS 'Source of finding: llm (AI-detected) or rules (static rule violation)';
-- 6. RPC FUNCTION FOR PROGRESS TRACKING
-- ============================================

-- Drop existing function first to allow recreation
DROP FUNCTION IF EXISTS increment_agent_run_progress(UUID, INTEGER, INTEGER);
CREATE FUNCTION increment_agent_run_progress(
  p_run_id UUID,
  p_records INTEGER,
  p_findings INTEGER
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE agent_runs
  SET
    records_processed = COALESCE(records_processed, 0) + p_records,
    findings_created = COALESCE(findings_created, 0) + p_findings
  WHERE id = p_run_id;
END;
$$;
-- 7. VERIFY MIGRATION
-- ============================================

-- Check leads columns
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'leads'
AND column_name IN ('rule_based_risk_type', 'sentiment_label', 'ai_summary', 'semantic_tags', 'is_active_sync', 'stage_changed_at');
-- Check deals columns
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'deals'
AND column_name IN ('rule_based_risk_type', 'ai_summary', 'health_score', 'pipeline_changed_at', 'is_active_sync');
-- Check activities columns
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'activities'
AND column_name IN ('activity_type_id', 'semantic_tags', 'analyzed_at');
-- Check agent_runs columns
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'agent_runs'
AND column_name IN ('llm_input_tokens', 'llm_output_tokens', 'llm_cost_usd', 'llm_provider', 'pipeline_id');
-- Check findings columns
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'findings'
AND column_name IN ('recommended_action', 'rule_source');
