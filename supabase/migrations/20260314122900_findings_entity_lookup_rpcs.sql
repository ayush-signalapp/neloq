-- ============================================================================
-- Findings Entity Lookup RPCs
--
-- Replace GET-based .in() queries with POST-based RPCs to avoid URL length
-- overflow when looking up 700+ entity IDs from the findings page.
--
-- Supabase's PostgREST translates .in('id', [...]) into GET query parameters.
-- With 725 UUIDs this generates a ~28KB URL, exceeding gateway limits (~8-16KB).
-- RPCs send the array in the POST body — no URL length constraint.
--
-- All functions use SECURITY INVOKER so RLS policies on the underlying
-- tables are enforced for the calling user.
-- ============================================================================

-- Deals lookup by IDs
CREATE OR REPLACE FUNCTION get_deals_by_ids(
  p_workspace_id uuid,
  p_ids uuid[]
)
RETURNS TABLE (
  id uuid,
  deal_name text,
  amount numeric,
  stage text,
  owner_id text,
  crm_record_url text
)
LANGUAGE sql STABLE SECURITY INVOKER
AS $$
  SELECT d.id, d.deal_name, d.amount, d.stage, d.owner_id, d.crm_record_url
  FROM deals d
  WHERE d.workspace_id = p_workspace_id
    AND d.id = ANY(p_ids);
$$;

-- Leads lookup by IDs
CREATE OR REPLACE FUNCTION get_leads_by_ids(
  p_workspace_id uuid,
  p_ids uuid[]
)
RETURNS TABLE (
  id uuid,
  first_name text,
  last_name text,
  company_name text,
  email text,
  status text,
  owner_id text,
  crm_record_url text
)
LANGUAGE sql STABLE SECURITY INVOKER
AS $$
  SELECT l.id, l.first_name, l.last_name, l.company_name, l.email,
         l.status, l.owner_id, l.crm_record_url
  FROM leads l
  WHERE l.workspace_id = p_workspace_id
    AND l.id = ANY(p_ids);
$$;

-- Users/owners lookup by CRM IDs
CREATE OR REPLACE FUNCTION get_users_by_crm_ids(
  p_workspace_id uuid,
  p_crm_ids text[]
)
RETURNS TABLE (
  crm_id text,
  full_name text,
  primary_team_id text
)
LANGUAGE sql STABLE SECURITY INVOKER
AS $$
  SELECT u.crm_id, u.full_name, u.primary_team_id
  FROM users u
  WHERE u.workspace_id = p_workspace_id
    AND u.crm_id = ANY(p_crm_ids);
$$;
