-- Settings Modal Backend Schema Migration
-- Adds workspace_usage table, workspace limits, and workspace_invites table

-- ============================================================================
-- 1. WORKSPACE USAGE TABLE (for Billing/Usage tracking)
-- ============================================================================
-- Tracks monthly usage metrics for billing purposes
-- Active agents count distinct records, resurrection counts all processed records

CREATE TABLE IF NOT EXISTS workspace_usage (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

    -- Period identification (monthly billing periods)
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,

    -- Active agent usage (Iris + Atlas)
    -- Counts UNIQUE deal/lead IDs processed (not repeat findings)
    active_agent_unique_records INTEGER DEFAULT 0,

    -- Resurrection usage (Phoenix + Ember)
    -- Counts total records processed across all runs (each run counts)
    resurrection_run_records INTEGER DEFAULT 0,

    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),

    -- Ensure one record per workspace per period
    CONSTRAINT unique_workspace_period UNIQUE (workspace_id, period_start)
);
COMMENT ON TABLE workspace_usage IS 'Monthly usage tracking for billing/quota management';
COMMENT ON COLUMN workspace_usage.active_agent_unique_records IS 'Distinct deal/lead IDs processed by Iris/Atlas this period';
COMMENT ON COLUMN workspace_usage.resurrection_run_records IS 'Total records processed by Phoenix/Ember runs this period';
-- Index for efficient lookup by workspace and period
CREATE INDEX IF NOT EXISTS idx_workspace_usage_lookup
ON workspace_usage(workspace_id, period_start DESC);
-- ============================================================================
-- 2. WORKSPACE LIMITS (add columns to workspaces table)
-- ============================================================================
-- Default limits for workspace usage

ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS
    active_agent_limit INTEGER DEFAULT 5000;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS
    resurrection_limit INTEGER DEFAULT 2000;
COMMENT ON COLUMN workspaces.active_agent_limit IS 'Max unique records for active agents (Iris/Atlas) per month';
COMMENT ON COLUMN workspaces.resurrection_limit IS 'Max resurrection run records per month';
-- ============================================================================
-- 3. WORKSPACE INVITES TABLE (for team invitations)
-- ============================================================================
-- Tracks pending invitations to workspace from admins to CRM/shadow users

CREATE TABLE IF NOT EXISTS workspace_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

    -- Invite token for email verification
    invite_token TEXT NOT NULL UNIQUE,

    -- Who sent the invite
    invited_by UUID REFERENCES users(id),
    invited_at TIMESTAMPTZ DEFAULT now(),

    -- Expiration (default 7 days from creation)
    expires_at TIMESTAMPTZ NOT NULL,

    -- Acceptance tracking
    accepted_at TIMESTAMPTZ,

    -- Only one active invite per user per workspace
    CONSTRAINT unique_active_invite UNIQUE (workspace_id, user_id)
);
COMMENT ON TABLE workspace_invites IS 'Tracks pending workspace invitations sent to CRM/shadow users';
-- Index for token lookup (only non-accepted invites)
CREATE INDEX IF NOT EXISTS idx_workspace_invites_token
ON workspace_invites(invite_token) WHERE accepted_at IS NULL;
-- Index for workspace/user lookup
CREATE INDEX IF NOT EXISTS idx_workspace_invites_lookup
ON workspace_invites(workspace_id, user_id);
-- ============================================================================
-- 4. RLS POLICIES
-- ============================================================================

-- Enable RLS on new tables
ALTER TABLE workspace_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_invites ENABLE ROW LEVEL SECURITY;
-- workspace_usage policies
CREATE POLICY "Users can view their workspace usage"
ON workspace_usage FOR SELECT
USING (
    workspace_id IN (
        SELECT workspace_id FROM users WHERE auth_user_id = auth.uid()
    )
);
CREATE POLICY "Service role can manage workspace usage"
ON workspace_usage FOR ALL
USING (auth.role() = 'service_role');
-- workspace_invites policies
CREATE POLICY "Users can view invites in their workspace"
ON workspace_invites FOR SELECT
USING (
    workspace_id IN (
        SELECT workspace_id FROM users WHERE auth_user_id = auth.uid()
    )
);
CREATE POLICY "Admins can create invites in their workspace"
ON workspace_invites FOR INSERT
WITH CHECK (
    workspace_id IN (
        SELECT workspace_id FROM users
        WHERE auth_user_id = auth.uid() AND role = 'admin'
    )
);
CREATE POLICY "Service role can manage workspace invites"
ON workspace_invites FOR ALL
USING (auth.role() = 'service_role');
