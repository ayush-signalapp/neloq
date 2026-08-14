-- Migration: Atlas Agent (Deal Guardian) Support
-- Description: Add columns for deal health scoring, close date tracking, and amount changes
-- Date: 2026-01-26

-- ============================================================================
-- STEP 1: ADD COLUMNS TO DEALS TABLE FOR HEALTH SCORING
-- ============================================================================

-- Add health_score for deal health tracking (0-100)
ALTER TABLE deals ADD COLUMN IF NOT EXISTS health_score INTEGER;
-- Add tracking columns for property changes
ALTER TABLE deals ADD COLUMN IF NOT EXISTS amount_changed_at TIMESTAMPTZ;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS close_date_changed_at TIMESTAMPTZ;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS close_date_push_count INTEGER DEFAULT 0;
-- Add is_active_sync to track actively monitored deals
ALTER TABLE deals ADD COLUMN IF NOT EXISTS is_active_sync BOOLEAN DEFAULT false;
-- ============================================================================
-- STEP 2: ADD INDEXES FOR EFFICIENT QUERIES
-- ============================================================================

-- Index for finding active deals
CREATE INDEX IF NOT EXISTS idx_deals_active_sync
ON deals (workspace_id, is_active_sync)
WHERE is_active_sync = true;
-- Index for finding deals by pipeline and stage
CREATE INDEX IF NOT EXISTS idx_deals_pipeline_stage
ON deals (workspace_id, pipeline, stage)
WHERE is_active_sync = true;
-- Index for health score filtering
CREATE INDEX IF NOT EXISTS idx_deals_health_score
ON deals (workspace_id, health_score)
WHERE health_score IS NOT NULL;
-- ============================================================================
-- STEP 3: ADD RECOMMENDED_ACTION TO FINDINGS (if not exists)
-- ============================================================================

ALTER TABLE findings ADD COLUMN IF NOT EXISTS recommended_action TEXT;
-- ============================================================================
-- STEP 4: ADD COMMENTS FOR DOCUMENTATION
-- ============================================================================

COMMENT ON COLUMN deals.health_score IS 'AI-computed deal health score (0-100): 80-100=Healthy, 60-79=Needs Attention, 40-59=At Risk, 0-39=Critical';
COMMENT ON COLUMN deals.amount_changed_at IS 'Timestamp when deal amount was last changed';
COMMENT ON COLUMN deals.close_date_changed_at IS 'Timestamp when expected close date was last changed';
COMMENT ON COLUMN deals.close_date_push_count IS 'Number of times the close date has been pushed out';
COMMENT ON COLUMN deals.is_active_sync IS 'Whether this deal is actively being monitored by Atlas agent';
COMMENT ON COLUMN findings.recommended_action IS 'AI-suggested action to address the finding';
