-- Migration: Add created_at to agent_configurations
-- Date: 2026-02-08

ALTER TABLE agent_configurations
ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now();
UPDATE agent_configurations
SET created_at = COALESCE(created_at, updated_at, now())
WHERE created_at IS NULL;
