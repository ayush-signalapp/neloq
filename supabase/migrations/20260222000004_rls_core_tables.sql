-- RLS baseline for core multi-tenant tables.
-- Goal: allow authenticated users to read/write only within their workspace, and keep
-- service_role access for server-side jobs.

-- Helper: current workspace id for the authenticated user (based on public.users.auth_user_id).
create or replace function public.current_workspace_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select u.workspace_id
  from public.users u
  where u.auth_user_id = auth.uid()
  limit 1;
$$;
revoke all on function public.current_workspace_id() from public;
grant execute on function public.current_workspace_id() to authenticated;
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select u.role::text
  from public.users u
  where u.auth_user_id = auth.uid()
  limit 1;
$$;
revoke all on function public.current_user_role() from public;
grant execute on function public.current_user_role() to authenticated;
-- Convenience checks for policies.
create or replace function public.is_workspace_member(target_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select target_workspace_id is not null and target_workspace_id = public.current_workspace_id();
$$;
revoke all on function public.is_workspace_member(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to authenticated;
create or replace function public.is_workspace_admin(target_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    target_workspace_id is not null
    and target_workspace_id = public.current_workspace_id()
    and public.current_user_role() in ('admin', 'super_admin');
$$;
revoke all on function public.is_workspace_admin(uuid) from public;
grant execute on function public.is_workspace_admin(uuid) to authenticated;
-- =============================================================================
-- Core tables
-- =============================================================================

do $$
begin
  -- users: allow workspace members to read; allow users to update their own profile fields.
  if to_regclass('public.users') is not null then
    alter table public.users enable row level security;

    drop policy if exists "rls_users_select_workspace" on public.users;
    create policy "rls_users_select_workspace"
      on public.users for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_users_update_self" on public.users;
    create policy "rls_users_update_self"
      on public.users for update
      to authenticated
      using (auth_user_id = auth.uid())
      with check (auth_user_id = auth.uid());

    drop policy if exists "rls_users_service_role_all" on public.users;
    create policy "rls_users_service_role_all"
      on public.users for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- workspaces: allow members to read their workspace; allow admins to update.
  if to_regclass('public.workspaces') is not null then
    alter table public.workspaces enable row level security;

    drop policy if exists "rls_workspaces_select_self" on public.workspaces;
    create policy "rls_workspaces_select_self"
      on public.workspaces for select
      to authenticated
      using (id = public.current_workspace_id());

    drop policy if exists "rls_workspaces_update_admin" on public.workspaces;
    create policy "rls_workspaces_update_admin"
      on public.workspaces for update
      to authenticated
      using (public.is_workspace_admin(id))
      with check (public.is_workspace_admin(id));

    drop policy if exists "rls_workspaces_service_role_all" on public.workspaces;
    create policy "rls_workspaces_service_role_all"
      on public.workspaces for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- workspace_settings: members can read; admins can update.
  if to_regclass('public.workspace_settings') is not null then
    alter table public.workspace_settings enable row level security;

    drop policy if exists "rls_workspace_settings_select_workspace" on public.workspace_settings;
    create policy "rls_workspace_settings_select_workspace"
      on public.workspace_settings for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_workspace_settings_update_admin" on public.workspace_settings;
    create policy "rls_workspace_settings_update_admin"
      on public.workspace_settings for update
      to authenticated
      using (public.is_workspace_admin(workspace_id))
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_workspace_settings_service_role_all" on public.workspace_settings;
    create policy "rls_workspace_settings_service_role_all"
      on public.workspace_settings for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- integrations: members can read metadata; admins can update metadata. Tokens are separately protected by column grants.
  if to_regclass('public.integrations') is not null then
    alter table public.integrations enable row level security;

    drop policy if exists "rls_integrations_select_workspace" on public.integrations;
    create policy "rls_integrations_select_workspace"
      on public.integrations for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_integrations_update_admin" on public.integrations;
    create policy "rls_integrations_update_admin"
      on public.integrations for update
      to authenticated
      using (public.is_workspace_admin(workspace_id))
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_integrations_service_role_all" on public.integrations;
    create policy "rls_integrations_service_role_all"
      on public.integrations for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- agent_configurations: members can read; admins can update.
  if to_regclass('public.agent_configurations') is not null then
    alter table public.agent_configurations enable row level security;

    drop policy if exists "rls_agent_configurations_select_workspace" on public.agent_configurations;
    create policy "rls_agent_configurations_select_workspace"
      on public.agent_configurations for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_agent_configurations_update_admin" on public.agent_configurations;
    create policy "rls_agent_configurations_update_admin"
      on public.agent_configurations for update
      to authenticated
      using (public.is_workspace_admin(workspace_id))
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_agent_configurations_service_role_all" on public.agent_configurations;
    create policy "rls_agent_configurations_service_role_all"
      on public.agent_configurations for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- teams: members can read; admins can update.
  if to_regclass('public.teams') is not null then
    alter table public.teams enable row level security;

    drop policy if exists "rls_teams_select_workspace" on public.teams;
    create policy "rls_teams_select_workspace"
      on public.teams for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_teams_update_admin" on public.teams;
    create policy "rls_teams_update_admin"
      on public.teams for all
      to authenticated
      using (public.is_workspace_admin(workspace_id))
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_teams_service_role_all" on public.teams;
    create policy "rls_teams_service_role_all"
      on public.teams for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- activity_types: members can read; admins can update.
  if to_regclass('public.activity_types') is not null then
    alter table public.activity_types enable row level security;

    drop policy if exists "rls_activity_types_select_workspace" on public.activity_types;
    create policy "rls_activity_types_select_workspace"
      on public.activity_types for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_activity_types_update_admin" on public.activity_types;
    create policy "rls_activity_types_update_admin"
      on public.activity_types for all
      to authenticated
      using (public.is_workspace_admin(workspace_id))
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_activity_types_service_role_all" on public.activity_types;
    create policy "rls_activity_types_service_role_all"
      on public.activity_types for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- crm_attributes: members can read; service_role manages.
  if to_regclass('public.crm_attributes') is not null then
    alter table public.crm_attributes enable row level security;

    drop policy if exists "rls_crm_attributes_select_workspace" on public.crm_attributes;
    create policy "rls_crm_attributes_select_workspace"
      on public.crm_attributes for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_crm_attributes_service_role_all" on public.crm_attributes;
    create policy "rls_crm_attributes_service_role_all"
      on public.crm_attributes for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- deals/leads/activities: members can read; service_role manages.
  if to_regclass('public.deals') is not null then
    alter table public.deals enable row level security;
    drop policy if exists "rls_deals_select_workspace" on public.deals;
    create policy "rls_deals_select_workspace"
      on public.deals for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
    drop policy if exists "rls_deals_service_role_all" on public.deals;
    create policy "rls_deals_service_role_all"
      on public.deals for all
      to service_role
      using (true)
      with check (true);
  end if;

  if to_regclass('public.leads') is not null then
    alter table public.leads enable row level security;
    drop policy if exists "rls_leads_select_workspace" on public.leads;
    create policy "rls_leads_select_workspace"
      on public.leads for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
    drop policy if exists "rls_leads_service_role_all" on public.leads;
    create policy "rls_leads_service_role_all"
      on public.leads for all
      to service_role
      using (true)
      with check (true);
  end if;

  if to_regclass('public.activities') is not null then
    alter table public.activities enable row level security;
    drop policy if exists "rls_activities_select_workspace" on public.activities;
    create policy "rls_activities_select_workspace"
      on public.activities for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
    drop policy if exists "rls_activities_service_role_all" on public.activities;
    create policy "rls_activities_service_role_all"
      on public.activities for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- Tables previously locked to service_role only but used by the UI: allow SELECT by workspace members.
  if to_regclass('public.crm_sync_state') is not null then
    alter table public.crm_sync_state enable row level security;
    drop policy if exists "rls_crm_sync_state_select_workspace" on public.crm_sync_state;
    create policy "rls_crm_sync_state_select_workspace"
      on public.crm_sync_state for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
  end if;

  if to_regclass('public.monthly_outcome_snapshots') is not null then
    -- already has service_role policy; add user read.
    alter table public.monthly_outcome_snapshots enable row level security;
    drop policy if exists "rls_monthly_outcomes_select_workspace" on public.monthly_outcome_snapshots;
    create policy "rls_monthly_outcomes_select_workspace"
      on public.monthly_outcome_snapshots for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
  end if;

  if to_regclass('public.resurrection_cohorts') is not null then
    alter table public.resurrection_cohorts enable row level security;
    drop policy if exists "rls_resurrection_cohorts_select_workspace" on public.resurrection_cohorts;
    create policy "rls_resurrection_cohorts_select_workspace"
      on public.resurrection_cohorts for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
  end if;

  if to_regclass('public.resurrection_rule_sets') is not null then
    alter table public.resurrection_rule_sets enable row level security;
    drop policy if exists "rls_resurrection_rule_sets_select_workspace" on public.resurrection_rule_sets;
    create policy "rls_resurrection_rule_sets_select_workspace"
      on public.resurrection_rule_sets for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
  end if;

  if to_regclass('public.resurrection_outcome_snapshots') is not null then
    alter table public.resurrection_outcome_snapshots enable row level security;
    drop policy if exists "rls_resurrection_outcomes_select_workspace" on public.resurrection_outcome_snapshots;
    create policy "rls_resurrection_outcomes_select_workspace"
      on public.resurrection_outcome_snapshots for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
  end if;

  -- Replace legacy RLS policies for core user-facing tables if present (avoid workspace_users dependency).
  if to_regclass('public.findings') is not null then
    alter table public.findings enable row level security;
    drop policy if exists "Users can view findings in their workspace" on public.findings;
    drop policy if exists "System can insert findings" on public.findings;
    drop policy if exists "Users can update findings in their workspace" on public.findings;
    create policy "rls_findings_select_workspace"
      on public.findings for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
    create policy "rls_findings_update_workspace"
      on public.findings for update
      to authenticated
      using (public.is_workspace_member(workspace_id))
      with check (public.is_workspace_member(workspace_id));
    drop policy if exists "rls_findings_service_role_all" on public.findings;
    create policy "rls_findings_service_role_all"
      on public.findings for all
      to service_role
      using (true)
      with check (true);
  end if;

  if to_regclass('public.agent_runs') is not null then
    alter table public.agent_runs enable row level security;
    drop policy if exists "Users can view agent_runs in their workspace" on public.agent_runs;
    drop policy if exists "System can manage agent_runs" on public.agent_runs;
    create policy "rls_agent_runs_select_workspace"
      on public.agent_runs for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
    drop policy if exists "rls_agent_runs_service_role_all" on public.agent_runs;
    create policy "rls_agent_runs_service_role_all"
      on public.agent_runs for all
      to service_role
      using (true)
      with check (true);
  end if;

  if to_regclass('public.decision_traces') is not null then
    alter table public.decision_traces enable row level security;
    drop policy if exists "Users can view decision_traces in their workspace" on public.decision_traces;
    drop policy if exists "System can insert decision_traces" on public.decision_traces;
    drop policy if exists "Users can update decision_traces feedback" on public.decision_traces;
    create policy "rls_decision_traces_select_workspace"
      on public.decision_traces for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
    create policy "rls_decision_traces_update_workspace"
      on public.decision_traces for update
      to authenticated
      using (public.is_workspace_member(workspace_id))
      with check (public.is_workspace_member(workspace_id));
    drop policy if exists "rls_decision_traces_service_role_all" on public.decision_traces;
    create policy "rls_decision_traces_service_role_all"
      on public.decision_traces for all
      to service_role
      using (true)
      with check (true);
  end if;

  if to_regclass('public.feedback_log') is not null then
    alter table public.feedback_log enable row level security;
    drop policy if exists "Users can view feedback in their workspace" on public.feedback_log;
    drop policy if exists "Users can insert feedback in their workspace" on public.feedback_log;
    create policy "rls_feedback_select_workspace"
      on public.feedback_log for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
    create policy "rls_feedback_insert_workspace"
      on public.feedback_log for insert
      to authenticated
      with check (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_feedback_service_role_all" on public.feedback_log;
    create policy "rls_feedback_service_role_all"
      on public.feedback_log for all
      to service_role
      using (true)
      with check (true);
  end if;

  if to_regclass('public.active_agent_rules') is not null then
    alter table public.active_agent_rules enable row level security;
    drop policy if exists "rls_active_agent_rules_select_workspace" on public.active_agent_rules;
    create policy "rls_active_agent_rules_select_workspace"
      on public.active_agent_rules for select
      to authenticated
      using (public.is_workspace_member(workspace_id));
    drop policy if exists "rls_active_agent_rules_service_role_all" on public.active_agent_rules;
    create policy "rls_active_agent_rules_service_role_all"
      on public.active_agent_rules for all
      to service_role
      using (true)
      with check (true);
  end if;
end $$;
