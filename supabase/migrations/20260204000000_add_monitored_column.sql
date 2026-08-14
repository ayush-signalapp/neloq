-- Migration: Add monitored column to outcome snapshots
-- Description: Add column to track unique entities analyzed (not just flagged) for active monitoring
-- Date: 2026-02-04

-- ============================================================================
-- STEP 1: Add monitored column to monthly_outcome_snapshots
-- Tracks unique entities that were analyzed by the agent (regardless of flag decision)
-- ============================================================================

ALTER TABLE monthly_outcome_snapshots
ADD COLUMN IF NOT EXISTS monitored INTEGER DEFAULT 0;
COMMENT ON COLUMN monthly_outcome_snapshots.monitored IS
    'Unique entities analyzed by the agent this month (from decision_traces). Includes both flagged and not flagged.';
-- ============================================================================
-- STEP 2: Add no_activity column to resurrection_outcome_snapshots
-- Tracks opportunities with no engagement after notification
-- ============================================================================

ALTER TABLE resurrection_outcome_snapshots
ADD COLUMN IF NOT EXISTS no_activity INTEGER DEFAULT 0;
COMMENT ON COLUMN resurrection_outcome_snapshots.no_activity IS
    'Unique entities with no CRM activity after being surfaced as opportunities';
