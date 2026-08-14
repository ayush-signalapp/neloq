-- Migration: Drop Confirmation Flow Columns
-- Date: 2026-02-08
-- Purpose: Remove unused confirmation flow columns from findings table
--
-- These columns were part of a planned confirmation flow for medium-confidence
-- findings that was never implemented in the frontend. Removing to simplify schema.

-- ============================================
-- Drop confirmation flow columns from findings
-- ============================================

ALTER TABLE findings DROP COLUMN IF EXISTS requires_confirmation;
ALTER TABLE findings DROP COLUMN IF EXISTS confirmed_at;
ALTER TABLE findings DROP COLUMN IF EXISTS confirmed_by;
ALTER TABLE findings DROP COLUMN IF EXISTS confirmation_result;
