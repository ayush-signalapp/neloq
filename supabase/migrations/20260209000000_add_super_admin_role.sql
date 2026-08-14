-- Add super_admin role for workspace-level elevated permissions.
-- NOTE: Keep this migration limited to enum alteration only.
-- Postgres requires committing a transaction before new enum values are used
-- in DML statements.

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'super_admin';
