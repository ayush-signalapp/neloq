-- Extend entity lookup RPCs to return native columns needed for
-- configurable table columns. These values are injected into
-- customProperties by enrichAndTransform with a 'native.' prefix.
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
  pipeline text,
  close_date timestamptz,
  created_at timestamptz,
  stage_changed_at timestamptz,
  last_activity_at timestamptz,
  next_task_at timestamptz,
  close_date_push_count integer,
  owner_id text,
  crm_record_url text,
  custom_properties jsonb
)
LANGUAGE sql STABLE SECURITY INVOKER
AS $$
  SELECT d.id, d.deal_name, d.amount, d.stage, d.pipeline,
         d.close_date, d.created_at, d.stage_changed_at,
         d.last_activity_at, d.next_task_at, d.close_date_push_count,
         d.owner_id, d.crm_record_url, d.custom_properties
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
  phone text,
  status text,
  source text,
  lifecyclestage text,
  assigned_at timestamptz,
  created_at timestamptz,
  last_activity_at timestamptz,
  next_task_at timestamptz,
  owner_id text,
  crm_record_url text,
  custom_properties jsonb
)
LANGUAGE sql STABLE SECURITY INVOKER
AS $$
  SELECT l.id, l.first_name, l.last_name, l.company_name, l.email,
         l.phone, l.status, l.source, l.lifecyclestage,
         l.assigned_at, l.created_at, l.last_activity_at, l.next_task_at,
         l.owner_id, l.crm_record_url, l.custom_properties
  FROM leads l
  WHERE l.workspace_id = p_workspace_id
    AND l.id = ANY(p_ids);
$$;
