-- Migration: Convert LLM Token Columns to JSON for Multi-Provider Support
-- Description: Migrate llm_input_tokens and llm_output_tokens from INTEGER to JSONB
--              to support tracking usage from multiple LLM providers (gemini, anthropic)
-- Date: 2026-01-29

-- ============================================================================
-- STEP 1: BACKUP EXISTING DATA INTO NEW JSON COLUMN
-- ============================================================================

-- Add the new JSON column for token usage
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS llm_token_usage JSONB DEFAULT '{}';
-- Migrate existing data: If there's existing integer data with a provider,
-- convert it to the new JSON format
UPDATE agent_runs
SET llm_token_usage = jsonb_build_object(
  COALESCE(llm_provider, 'gemini'),
  jsonb_build_object(
    'input_tokens', COALESCE(llm_input_tokens, 0),
    'output_tokens', COALESCE(llm_output_tokens, 0)
  )
)
WHERE llm_input_tokens IS NOT NULL OR llm_output_tokens IS NOT NULL;
-- ============================================================================
-- STEP 2: DROP OLD INTEGER COLUMNS
-- ============================================================================

-- Drop the old integer columns
ALTER TABLE agent_runs DROP COLUMN IF EXISTS llm_input_tokens;
ALTER TABLE agent_runs DROP COLUMN IF EXISTS llm_output_tokens;
ALTER TABLE agent_runs DROP COLUMN IF EXISTS llm_provider;
-- ============================================================================
-- STEP 3: ADD COMMENTS FOR DOCUMENTATION
-- ============================================================================

COMMENT ON COLUMN agent_runs.llm_token_usage IS 'Token usage per LLM provider. Format: { "gemini": { "input_tokens": N, "output_tokens": M }, "anthropic": { "input_tokens": N, "output_tokens": M } }';
