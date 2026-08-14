-- Migration: Drop unused segments table
-- This table was never used in production and has 0 rows

-- Drop indexes first
DROP INDEX IF EXISTS idx_segments_is_archived;
-- Drop the table (this will also drop related RLS policies and foreign key constraints)
DROP TABLE IF EXISTS segments;
