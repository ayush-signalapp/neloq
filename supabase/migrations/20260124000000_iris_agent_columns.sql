-- Migration: Iris Agent (Lead Monitor) Support
-- Description: Add columns for per-activity LLM analysis and enhanced lead signals
-- Date: 2026-01-24

-- ============================================================================
-- STEP 1: ADD COLUMNS TO ACTIVITIES TABLE
-- ============================================================================

-- Add semantic_tags for per-activity LLM tagging
ALTER TABLE activities ADD COLUMN IF NOT EXISTS semantic_tags JSONB DEFAULT '[]';
-- Add analyzed_at to track when LLM analyzed this activity
ALTER TABLE activities ADD COLUMN IF NOT EXISTS analyzed_at TIMESTAMPTZ;
-- Index for finding unanalyzed activities efficiently
CREATE INDEX IF NOT EXISTS idx_activities_unanalyzed
ON activities (lead_id, analyzed_at)
WHERE analyzed_at IS NULL AND activity_notes IS NOT NULL;
-- Index for finding unanalyzed deal activities
CREATE INDEX IF NOT EXISTS idx_activities_deal_unanalyzed
ON activities (deal_id, analyzed_at)
WHERE analyzed_at IS NULL AND activity_notes IS NOT NULL;
-- ============================================================================
-- STEP 2: ADD COLUMNS TO LEADS TABLE
-- ============================================================================

-- Add ai_summary for LLM-generated lead summaries
ALTER TABLE leads ADD COLUMN IF NOT EXISTS ai_summary TEXT;
-- Add sentiment_updated_at to track when sentiment was last computed
ALTER TABLE leads ADD COLUMN IF NOT EXISTS sentiment_updated_at TIMESTAMPTZ;
-- ============================================================================
-- STEP 3: ADD COLUMNS TO DEALS TABLE (for parity)
-- ============================================================================

-- Add ai_summary for LLM-generated deal summaries
ALTER TABLE deals ADD COLUMN IF NOT EXISTS ai_summary TEXT;
-- Add sentiment_updated_at to track when sentiment was last computed
ALTER TABLE deals ADD COLUMN IF NOT EXISTS sentiment_updated_at TIMESTAMPTZ;
-- ============================================================================
-- STEP 4: ADD run_type TO agent_runs (if not exists)
-- ============================================================================

-- Add initial_sync as a valid run_type
DO $$
BEGIN
    -- Check if the constraint exists and if initial_sync is not included
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'agent_runs_run_type_check'
        AND table_name = 'agent_runs'
    ) THEN
        -- Drop existing constraint
        ALTER TABLE agent_runs DROP CONSTRAINT IF EXISTS agent_runs_run_type_check;
    END IF;

    -- Add updated constraint with initial_sync
    ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_run_type_check
    CHECK (run_type IN ('scheduled', 'event_triggered', 'manual', 'initial_sync', 'daily_sync', 'activity_triggered'));
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
-- ============================================================================
-- STEP 5: COMMENTS FOR DOCUMENTATION
-- ============================================================================

COMMENT ON COLUMN activities.semantic_tags IS 'LLM-detected semantic tags for this activity (e.g., competitor_mentioned, urgency_detected)';
COMMENT ON COLUMN activities.analyzed_at IS 'Timestamp when this activity was analyzed by LLM';
COMMENT ON COLUMN leads.ai_summary IS 'AI-generated summary of lead engagement and signals';
COMMENT ON COLUMN leads.sentiment_updated_at IS 'When sentiment_label was last updated by analysis';
COMMENT ON COLUMN deals.ai_summary IS 'AI-generated summary of deal health and signals';
COMMENT ON COLUMN deals.sentiment_updated_at IS 'When sentiment_label was last updated by analysis';
