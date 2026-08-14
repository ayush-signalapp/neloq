-- Migration: Inbox Backend Columns
-- Purpose: Add columns needed for the Inbox tab backend
-- - Agent insights (top insight for summary panel)
-- - AI summary bullets for resurrection runs
-- - Team field for users (for team filtering)

-- =============================================================================
-- 1. Agent Configuration: Add insight columns
-- =============================================================================

-- Top insight text (AI-generated insight for summary panel)
ALTER TABLE agent_configurations
ADD COLUMN IF NOT EXISTS top_insight_text TEXT;
-- Top insight priority (high/medium/low)
ALTER TABLE agent_configurations
ADD COLUMN IF NOT EXISTS top_insight_priority TEXT
CHECK (top_insight_priority IS NULL OR top_insight_priority IN ('high', 'medium', 'low'));
-- When the insight was last computed
ALTER TABLE agent_configurations
ADD COLUMN IF NOT EXISTS last_insight_computed_at TIMESTAMPTZ;
-- =============================================================================
-- 2. Resurrection Outcome Snapshots: Add AI summary bullets
-- =============================================================================

-- AI-generated summary bullets for resurrection run cards
ALTER TABLE resurrection_outcome_snapshots
ADD COLUMN IF NOT EXISTS ai_summary_bullets JSONB DEFAULT '[]'::jsonb;
-- =============================================================================
-- 3. Users: Add team field
-- =============================================================================

-- Team name for filtering (Enterprise, SMB, Mid-Market, etc.)
ALTER TABLE users
ADD COLUMN IF NOT EXISTS team TEXT;
-- Index for team filtering
CREATE INDEX IF NOT EXISTS idx_users_team
ON users(workspace_id, team)
WHERE team IS NOT NULL;
-- =============================================================================
-- 4. Findings: Ensure we can get team info via owner lookup
-- =============================================================================

-- Add index for efficient owner lookups on deals
CREATE INDEX IF NOT EXISTS idx_deals_owner_id
ON deals(owner_id)
WHERE owner_id IS NOT NULL;
-- Add index for efficient owner lookups on leads
CREATE INDEX IF NOT EXISTS idx_leads_owner_id
ON leads(owner_id)
WHERE owner_id IS NOT NULL;
-- =============================================================================
-- Comments
-- =============================================================================

COMMENT ON COLUMN agent_configurations.top_insight_text IS
'AI-generated insight text displayed on agent summary panel';
COMMENT ON COLUMN agent_configurations.top_insight_priority IS
'Priority level of the insight: high, medium, or low';
COMMENT ON COLUMN agent_configurations.last_insight_computed_at IS
'Timestamp when the insight was last computed/updated';
COMMENT ON COLUMN resurrection_outcome_snapshots.ai_summary_bullets IS
'JSON array of AI-generated summary bullet points for the run';
COMMENT ON COLUMN users.team IS
'Team name for grouping (Enterprise, SMB, Mid-Market, etc.)';
