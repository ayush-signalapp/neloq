-- Migration: Add last_nightly_sync_at column to workspace_settings
-- Description: Tracks when the last nightly sync ran for each workspace
-- Date: 2026-02-05

-- Add last_nightly_sync_at column to workspace_settings
ALTER TABLE workspace_settings
ADD COLUMN IF NOT EXISTS last_nightly_sync_at TIMESTAMPTZ;
COMMENT ON COLUMN workspace_settings.last_nightly_sync_at IS
    'Timestamp of the last nightly sync run for this workspace';
