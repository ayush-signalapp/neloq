-- Auto-calculate llm_cost_usd from llm_token_usage
--
-- Pricing (January 2026):
-- Gemini 3 Flash: $0.50/1M input, $3.00/1M output
-- Claude Haiku 4.5: $1.00/1M input, $5.00/1M output

-- Create function to calculate LLM cost
CREATE OR REPLACE FUNCTION calculate_llm_cost(token_usage JSONB)
RETURNS NUMERIC AS $$
DECLARE
  total_cost NUMERIC := 0;
  gemini_input INTEGER;
  gemini_output INTEGER;
  anthropic_input INTEGER;
  anthropic_output INTEGER;
BEGIN
  IF token_usage IS NULL THEN
    RETURN NULL;
  END IF;

  -- Gemini pricing: $0.50/1M input, $3.00/1M output
  IF token_usage ? 'gemini' THEN
    gemini_input := COALESCE((token_usage->'gemini'->>'input_tokens')::INTEGER, 0);
    gemini_output := COALESCE((token_usage->'gemini'->>'output_tokens')::INTEGER, 0);
    total_cost := total_cost + (gemini_input / 1000000.0 * 0.50);
    total_cost := total_cost + (gemini_output / 1000000.0 * 3.00);
  END IF;

  -- Anthropic (Claude) pricing: $1.00/1M input, $5.00/1M output
  IF token_usage ? 'anthropic' THEN
    anthropic_input := COALESCE((token_usage->'anthropic'->>'input_tokens')::INTEGER, 0);
    anthropic_output := COALESCE((token_usage->'anthropic'->>'output_tokens')::INTEGER, 0);
    total_cost := total_cost + (anthropic_input / 1000000.0 * 1.00);
    total_cost := total_cost + (anthropic_output / 1000000.0 * 5.00);
  END IF;

  IF total_cost = 0 THEN
    RETURN NULL;
  END IF;

  -- Round to 6 decimal places
  RETURN ROUND(total_cost, 6);
END;
$$ LANGUAGE plpgsql IMMUTABLE;
-- Create trigger function to auto-update llm_cost_usd
CREATE OR REPLACE FUNCTION update_llm_cost_on_token_usage_change()
RETURNS TRIGGER AS $$
BEGIN
  -- Only calculate if llm_token_usage changed
  IF NEW.llm_token_usage IS DISTINCT FROM OLD.llm_token_usage THEN
    NEW.llm_cost_usd := calculate_llm_cost(NEW.llm_token_usage);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
-- Drop existing trigger if exists
DROP TRIGGER IF EXISTS trigger_update_llm_cost ON agent_runs;
-- Create trigger on agent_runs table
CREATE TRIGGER trigger_update_llm_cost
  BEFORE INSERT OR UPDATE ON agent_runs
  FOR EACH ROW
  EXECUTE FUNCTION update_llm_cost_on_token_usage_change();
-- Backfill existing records that have llm_token_usage but no llm_cost_usd
UPDATE agent_runs
SET llm_cost_usd = calculate_llm_cost(llm_token_usage)
WHERE llm_token_usage IS NOT NULL
  AND llm_cost_usd IS NULL;
