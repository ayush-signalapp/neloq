-- Fix: Add p_token_usage parameter to increment_agent_run_progress
--
-- The fan-out workers (analyze-deal, analyze-lead) pass a 4th p_token_usage
-- argument, but the function only accepts 3 params. PostgREST rejects the
-- call due to signature mismatch, causing records_processed to stay at 0.
-- This breaks the initial-sync completion polling and downstream email
-- notifications.
--
-- The fix adds the optional p_token_usage jsonb parameter and merges it
-- into the existing llm_token_usage column using jsonb concatenation.
--
-- We drop the old 3-param overload first to avoid PostgREST ambiguity,
-- then create the replacement with the optional 4th param (DEFAULT NULL).

DROP FUNCTION IF EXISTS public.increment_agent_run_progress(uuid, integer, integer);

CREATE OR REPLACE FUNCTION public.increment_agent_run_progress(
  p_run_id uuid,
  p_records integer,
  p_findings integer,
  p_token_usage jsonb DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE agent_runs
  SET
    records_processed = COALESCE(records_processed, 0) + p_records,
    findings_created  = COALESCE(findings_created, 0) + p_findings,
    llm_token_usage   = CASE
      WHEN p_token_usage IS NOT NULL AND p_token_usage != '{}'::jsonb
      THEN COALESCE(llm_token_usage, '{}'::jsonb) || p_token_usage
      ELSE llm_token_usage
    END
  WHERE id = p_run_id;
END;
$function$;
