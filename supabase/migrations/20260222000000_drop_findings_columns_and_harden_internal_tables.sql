-- Drop deprecated findings columns and harden access for internal tables.
-- Scope:
-- 1) Drop findings.recommended_action and findings.rule_source.
-- 2) Enable RLS + service_role-only access policies for internal tables that
--    should not be readable by anon/authenticated roles directly.

-- ============================================
-- 1) Findings column cleanup
-- ============================================
ALTER TABLE public.findings
  DROP COLUMN IF EXISTS recommended_action,
  DROP COLUMN IF EXISTS rule_source;
-- ============================================
-- 2) Internal table hardening
-- ============================================
-- These tables are backend-managed (API/Inngest via service role).
-- We enforce:
-- - RLS enabled
-- - explicit service_role policy
-- - no direct table grants for anon/authenticated

-- access_requests
ALTER TABLE public.access_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.access_requests FROM anon, authenticated;
GRANT ALL ON TABLE public.access_requests TO service_role;
DROP POLICY IF EXISTS "service_role_manage_access_requests" ON public.access_requests;
CREATE POLICY "service_role_manage_access_requests"
  ON public.access_requests
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- agent_run_entities
ALTER TABLE public.agent_run_entities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_run_entities FROM anon, authenticated;
GRANT ALL ON TABLE public.agent_run_entities TO service_role;
DROP POLICY IF EXISTS "service_role_manage_agent_run_entities" ON public.agent_run_entities;
CREATE POLICY "service_role_manage_agent_run_entities"
  ON public.agent_run_entities
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- cohort_snapshot_cells_temp
ALTER TABLE public.cohort_snapshot_cells_temp ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cohort_snapshot_cells_temp FROM anon, authenticated;
GRANT ALL ON TABLE public.cohort_snapshot_cells_temp TO service_role;
DROP POLICY IF EXISTS "service_role_manage_cohort_snapshot_cells_temp" ON public.cohort_snapshot_cells_temp;
CREATE POLICY "service_role_manage_cohort_snapshot_cells_temp"
  ON public.cohort_snapshot_cells_temp
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- crm_sync_state
ALTER TABLE public.crm_sync_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_sync_state FROM anon, authenticated;
GRANT ALL ON TABLE public.crm_sync_state TO service_role;
DROP POLICY IF EXISTS "service_role_manage_crm_sync_state" ON public.crm_sync_state;
CREATE POLICY "service_role_manage_crm_sync_state"
  ON public.crm_sync_state
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- monthly_outcome_snapshots
ALTER TABLE public.monthly_outcome_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.monthly_outcome_snapshots FROM anon, authenticated;
GRANT ALL ON TABLE public.monthly_outcome_snapshots TO service_role;
DROP POLICY IF EXISTS "service_role_manage_monthly_outcome_snapshots" ON public.monthly_outcome_snapshots;
CREATE POLICY "service_role_manage_monthly_outcome_snapshots"
  ON public.monthly_outcome_snapshots
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- resurrection_cohorts
ALTER TABLE public.resurrection_cohorts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.resurrection_cohorts FROM anon, authenticated;
GRANT ALL ON TABLE public.resurrection_cohorts TO service_role;
DROP POLICY IF EXISTS "service_role_manage_resurrection_cohorts" ON public.resurrection_cohorts;
CREATE POLICY "service_role_manage_resurrection_cohorts"
  ON public.resurrection_cohorts
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- resurrection_outcome_snapshots
ALTER TABLE public.resurrection_outcome_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.resurrection_outcome_snapshots FROM anon, authenticated;
GRANT ALL ON TABLE public.resurrection_outcome_snapshots TO service_role;
DROP POLICY IF EXISTS "service_role_manage_resurrection_outcome_snapshots" ON public.resurrection_outcome_snapshots;
CREATE POLICY "service_role_manage_resurrection_outcome_snapshots"
  ON public.resurrection_outcome_snapshots
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- resurrection_rule_sets
ALTER TABLE public.resurrection_rule_sets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.resurrection_rule_sets FROM anon, authenticated;
GRANT ALL ON TABLE public.resurrection_rule_sets TO service_role;
DROP POLICY IF EXISTS "service_role_manage_resurrection_rule_sets" ON public.resurrection_rule_sets;
CREATE POLICY "service_role_manage_resurrection_rule_sets"
  ON public.resurrection_rule_sets
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- resurrection_run_chunks
ALTER TABLE public.resurrection_run_chunks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.resurrection_run_chunks FROM anon, authenticated;
GRANT ALL ON TABLE public.resurrection_run_chunks TO service_role;
DROP POLICY IF EXISTS "service_role_manage_resurrection_run_chunks" ON public.resurrection_run_chunks;
CREATE POLICY "service_role_manage_resurrection_run_chunks"
  ON public.resurrection_run_chunks
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
-- signup_invites
ALTER TABLE public.signup_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.signup_invites FROM anon, authenticated;
GRANT ALL ON TABLE public.signup_invites TO service_role;
DROP POLICY IF EXISTS "service_role_manage_signup_invites" ON public.signup_invites;
CREATE POLICY "service_role_manage_signup_invites"
  ON public.signup_invites
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
