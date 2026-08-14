-- Migration: Fix users email constraint for upsert compatibility
--
-- The previous migration created a functional index with LOWER(email),
-- but PostgreSQL's ON CONFLICT requires an exact column match.
-- This migration replaces it with a regular unique constraint.

-- =============================================================================
-- STEP 1: Drop the functional index
-- =============================================================================

DROP INDEX IF EXISTS users_workspace_email_unique;
-- =============================================================================
-- STEP 2: Normalize existing emails to lowercase (for consistency)
-- =============================================================================

UPDATE users SET email = LOWER(email) WHERE email != LOWER(email);
-- =============================================================================
-- STEP 3: Add regular unique constraint on (workspace_id, email)
-- =============================================================================

ALTER TABLE users
  ADD CONSTRAINT users_workspace_email_unique UNIQUE (workspace_id, email);
COMMENT ON CONSTRAINT users_workspace_email_unique ON users IS
  'Ensures one user record per email within a workspace. Required for upsert in fetch-metadata.ts. Emails should be stored lowercase.';
