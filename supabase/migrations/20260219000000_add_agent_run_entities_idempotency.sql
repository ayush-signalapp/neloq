-- Migration: Agent run entity idempotency tracking
-- Date: 2026-02-19
-- Purpose:
--   1. Prevent duplicate per-entity processing on retries/redelivery
--   2. Provide explicit processing state for Atlas/Iris fan-out workers

CREATE TABLE IF NOT EXISTS agent_run_entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('deal', 'lead')),
  entity_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'processed', 'failed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_run_entities_unique
  ON agent_run_entities(agent_run_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_agent_run_entities_run_status
  ON agent_run_entities(agent_run_id, status);
COMMENT ON TABLE agent_run_entities IS
  'Idempotency guard for per-entity fan-out workers (Atlas/Iris).';
COMMENT ON COLUMN agent_run_entities.status IS
  'processing while worker is active, processed when complete, failed on terminal worker failure.';
