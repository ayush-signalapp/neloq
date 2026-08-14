-- Migration: Add triggered_by_user_id to agent_runs
-- Date: 2026-02-08

ALTER TABLE agent_runs
ADD COLUMN IF NOT EXISTS triggered_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_agent_runs_triggered_by
ON agent_runs(triggered_by_user_id)
WHERE triggered_by_user_id IS NOT NULL;
