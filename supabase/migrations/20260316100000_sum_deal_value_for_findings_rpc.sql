-- RPC to compute total deal value for an agent configuration's active findings.
-- Uses a subquery to get distinct deal IDs first, avoiding double-counting
-- deals that have multiple findings.
-- This replaces client-side .in('id', dealIds) calls that fail when
-- dealIds array exceeds PostgREST's URL length limit (~6800+ UUIDs).

CREATE OR REPLACE FUNCTION public.sum_deal_value_for_findings(
  p_workspace_id UUID,
  p_agent_configuration_id UUID
) RETURNS NUMERIC
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
  SELECT COALESCE(SUM(d.amount), 0)
  FROM public.deals d
  WHERE d.id IN (
    SELECT DISTINCT f.deal_id
    FROM public.findings f
    WHERE f.workspace_id = p_workspace_id
      AND f.agent_configuration_id = p_agent_configuration_id
      AND f.status = 'active'
      AND f.deal_id IS NOT NULL
  );
$$;
