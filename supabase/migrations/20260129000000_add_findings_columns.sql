-- Migration: Add missing findings columns
-- Description: Add headline and supporting_data columns to findings table
-- Date: 2026-01-29

-- ============================================================================
-- STEP 1: ADD HEADLINE COLUMN
-- ============================================================================

-- Add headline for short summary of the finding
ALTER TABLE findings ADD COLUMN IF NOT EXISTS headline TEXT;
-- ============================================================================
-- STEP 2: ADD SUPPORTING_DATA COLUMN
-- ============================================================================

-- Add supporting_data for additional context (activity_id, tags, etc.)
ALTER TABLE findings ADD COLUMN IF NOT EXISTS supporting_data JSONB;
-- ============================================================================
-- STEP 3: ADD COMMENTS FOR DOCUMENTATION
-- ============================================================================

COMMENT ON COLUMN findings.headline IS 'Short headline summarizing the finding';
COMMENT ON COLUMN findings.supporting_data IS 'Additional supporting data including activity IDs, tags, and other context';
