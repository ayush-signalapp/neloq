-- Migration: Add unique constraint on users(workspace_id, email)
--
-- This constraint is required for the upsert in fetch-metadata.ts to work correctly.
-- Without it, the upsert would insert duplicate rows instead of updating.

-- =============================================================================
-- STEP 1: Clean up duplicate users by (workspace_id, email)
-- =============================================================================

-- Delete duplicate users with same workspace_id + email, keeping the earliest
DELETE FROM users u1
WHERE EXISTS (
  SELECT 1 FROM users u2
  WHERE u2.workspace_id = u1.workspace_id
  AND LOWER(u2.email) = LOWER(u1.email)
  AND u2.ctid < u1.ctid
);
-- =============================================================================
-- STEP 2: Add unique constraint on (workspace_id, email)
-- =============================================================================

-- Use a unique index with LOWER(email) to make it case-insensitive
CREATE UNIQUE INDEX users_workspace_email_unique
  ON users (workspace_id, LOWER(email));
COMMENT ON INDEX users_workspace_email_unique IS
  'Ensures one user record per email within a workspace (case-insensitive). Required for upsert in fetch-metadata.ts';
