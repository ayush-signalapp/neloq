-- Migration: Drop unused workspace_guidelines table
-- This table was designed for learned rules but was never populated (0 rows)

-- Drop indexes first
DROP INDEX IF EXISTS idx_workspace_guidelines_workspace;
DROP INDEX IF EXISTS idx_workspace_guidelines_active;
DROP INDEX IF EXISTS idx_workspace_guidelines_type;
-- Drop the table (this will also drop related RLS policies and triggers)
DROP TABLE IF EXISTS workspace_guidelines;
