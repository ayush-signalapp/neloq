-- Migration: Cleanup Redundant Findings Columns
-- Date: 2026-02-08
-- Purpose: Drop redundant columns that have been replaced by newer columns
--
-- Redundant columns:
--   - signal_type: Replaced by current_signal (added in 20260203 migration)
--   - signal_category: Replaced by current_signal_category (added in 20260203 migration)
--   - explanation: Replaced by ai_summary (data was backfilled in 20260203 migration)

-- ============================================
-- Drop redundant columns
-- ============================================

ALTER TABLE findings DROP COLUMN IF EXISTS signal_type;
ALTER TABLE findings DROP COLUMN IF EXISTS signal_category;
ALTER TABLE findings DROP COLUMN IF EXISTS explanation;
