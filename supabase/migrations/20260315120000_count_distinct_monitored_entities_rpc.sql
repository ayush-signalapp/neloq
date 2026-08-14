-- Migration: Add RPC to count distinct monitored entities from decision_traces
-- This replaces an unbounded SELECT that fetches all entity_id rows into memory
-- with a server-side COUNT DISTINCT, avoiding PostgREST row limits and reducing
-- data transfer for large workspaces.

CREATE OR REPLACE FUNCTION count_distinct_monitored_entities(
  p_workspace_id UUID,
  p_run_ids UUID[]
) RETURNS BIGINT
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
  SELECT COUNT(DISTINCT entity_id)
  FROM decision_traces
  WHERE workspace_id = p_workspace_id
    AND agent_run_id = ANY(p_run_ids);
$$;
