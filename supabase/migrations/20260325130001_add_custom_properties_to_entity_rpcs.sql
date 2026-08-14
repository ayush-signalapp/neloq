-- Add custom_properties to entity lookup RPCs
-- Required for displaying custom attribute columns in the Findings table.
-- These RPCs are called by enrichAndTransform in query-filtered.ts.
--
-- Must DROP first because CREATE OR REPLACE cannot change return types.

DROP FUNCTION IF EXISTS get_deals_by_ids(uuid, uuid[]);
DROP FUNCTION IF EXISTS get_leads_by_ids(uuid, uuid[]);

CREATE FUNCTION get_deals_by_ids(p_workspace_id uuid, p_ids uuid[])
RETURNS TABLE (
  id uuid,
  deal_name text,
  amount numeric,
  stage text,
  owner_id text,
  crm_record_url text,
  custom_properties jsonb
)
LANGUAGE sql STABLE SECURITY INVOKER
AS $$
  SELECT d.id, d.deal_name, d.amount, d.stage, d.owner_id, d.crm_record_url,
         d.custom_properties
  FROM deals d
  WHERE d.workspace_id = p_workspace_id
    AND d.id = ANY(p_ids);
$$;

CREATE FUNCTION get_leads_by_ids(p_workspace_id uuid, p_ids uuid[])
RETURNS TABLE (
  id uuid,
  first_name text,
  last_name text,
  company_name text,
  email text,
  status text,
  owner_id text,
  crm_record_url text,
  custom_properties jsonb
)
LANGUAGE sql STABLE SECURITY INVOKER
AS $$
  SELECT l.id, l.first_name, l.last_name, l.company_name, l.email,
         l.status, l.owner_id, l.crm_record_url,
         l.custom_properties
  FROM leads l
  WHERE l.workspace_id = p_workspace_id
    AND l.id = ANY(p_ids);
$$;
