-- Migration: Nightly Sync Support
-- Description: Add last_nightly_sync_at column for incremental data sync tracking
-- Date: 2026-01-25

-- ============================================================================
-- STEP 1: ADD COLUMN TO WORKSPACE_SETTINGS
-- ============================================================================

-- Add last_nightly_sync_at to track when nightly sync last completed
ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS last_nightly_sync_at TIMESTAMPTZ;
-- ============================================================================
-- STEP 2: ADD run_type VALUES FOR NIGHTLY SYNC
-- ============================================================================

-- Update agent_runs run_type constraint to include nightly_sync
DO $$
BEGIN
    -- Check if the constraint exists
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'agent_runs_run_type_check'
        AND table_name = 'agent_runs'
    ) THEN
        -- Drop existing constraint
        ALTER TABLE agent_runs DROP CONSTRAINT IF EXISTS agent_runs_run_type_check;
    END IF;

    -- Add updated constraint with nightly_sync
    ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_run_type_check
    CHECK (run_type IN ('scheduled', 'event_triggered', 'manual', 'initial_sync', 'daily_sync', 'activity_triggered', 'nightly_sync'));
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
-- ============================================================================
-- STEP 3: COMMENTS FOR DOCUMENTATION
-- ============================================================================

COMMENT ON COLUMN workspace_settings.last_nightly_sync_at IS 'Timestamp of last completed nightly incremental data sync';
