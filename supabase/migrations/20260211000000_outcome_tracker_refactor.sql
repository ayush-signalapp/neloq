-- =============================================================================
-- Outcome Tracker Refactor Migration
--
-- 1. Add lifecyclestage column to leads table
-- 2. Add engaged column to monthly_outcome_snapshots table
-- =============================================================================

-- Add lifecyclestage to leads (standard HubSpot CRM field, was fetched but never persisted)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS lifecyclestage TEXT;
-- Add engaged outcome count to monthly_outcome_snapshots
-- (resurrection_outcome_snapshots already has this column)
ALTER TABLE monthly_outcome_snapshots ADD COLUMN IF NOT EXISTS engaged INTEGER DEFAULT 0;
