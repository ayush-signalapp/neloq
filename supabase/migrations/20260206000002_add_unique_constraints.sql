-- Migration: Add unique constraints to prevent duplicate rows
-- Tables affected: workspace_settings, users, workspaces
--
-- This migration:
-- 1. Removes duplicate rows (keeps the oldest one by created_at or first inserted)
-- 2. Adds unique constraints to prevent future duplicates

-- =============================================================================
-- STEP 1: Clean up duplicate workspace_settings rows
-- =============================================================================

-- Delete duplicate workspace_settings, keeping the one with the earliest updated_at
-- (or arbitrary if updated_at is the same)
DELETE FROM workspace_settings ws1
WHERE EXISTS (
  SELECT 1 FROM workspace_settings ws2
  WHERE ws2.workspace_id = ws1.workspace_id
  AND ws2.ctid < ws1.ctid  -- ctid is the physical row location, earlier = first inserted
);
-- Add unique constraint on workspace_id
ALTER TABLE workspace_settings
  ADD CONSTRAINT workspace_settings_workspace_id_unique UNIQUE (workspace_id);
COMMENT ON CONSTRAINT workspace_settings_workspace_id_unique ON workspace_settings IS
  'Ensures only one settings row per workspace';
-- =============================================================================
-- STEP 2: Clean up duplicate users rows (by auth_user_id)
-- =============================================================================

-- Delete duplicate users with same auth_user_id (non-null), keeping the earliest
DELETE FROM users u1
WHERE u1.auth_user_id IS NOT NULL
AND EXISTS (
  SELECT 1 FROM users u2
  WHERE u2.auth_user_id = u1.auth_user_id
  AND u2.ctid < u1.ctid
);
-- Add unique constraint on auth_user_id (partial - only for non-null values)
-- This allows multiple users with NULL auth_user_id (shadow/invited users)
CREATE UNIQUE INDEX users_auth_user_id_unique
  ON users (auth_user_id)
  WHERE auth_user_id IS NOT NULL;
COMMENT ON INDEX users_auth_user_id_unique IS
  'Ensures one user record per authenticated user (auth_user_id), allowing multiple shadow/invited users with NULL auth_user_id';
-- =============================================================================
-- STEP 3: Verify workspaces table has unique constraint on id (should be PK)
-- =============================================================================

-- workspaces.id should already be the primary key, but let's verify
-- If there are somehow duplicates, this will clean them up
DELETE FROM workspaces w1
WHERE EXISTS (
  SELECT 1 FROM workspaces w2
  WHERE w2.id = w1.id
  AND w2.ctid < w1.ctid
);
-- Note: id is already the primary key, so no need to add unique constraint
-- If it wasn't, we'd add: ALTER TABLE workspaces ADD CONSTRAINT workspaces_id_unique UNIQUE (id);;
