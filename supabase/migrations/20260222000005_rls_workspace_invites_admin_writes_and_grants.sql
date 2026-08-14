-- Follow-up RLS hardening:
-- - Make authenticated API routes use RLS clients safely for team management + rule set edits
-- - Re-grant SELECT on some tables that were service_role-only but are now read by the UI
-- - Tighten users UPDATE policies to prevent privilege escalation via direct PostgREST access

do $$
begin
  -- ===========================================================================
  -- users: prevent self escalation by requiring immutable security-sensitive fields
  -- ===========================================================================
  if to_regclass('public.users') is not null then
    alter table public.users enable row level security;

    -- Replace overly-broad self-update policy: allow profile/settings updates but disallow
    -- changes to identity + tenancy + privilege fields.
    drop policy if exists "rls_users_update_self" on public.users;
    drop policy if exists "rls_users_update_self_profile" on public.users;
    create policy "rls_users_update_self_profile"
      on public.users for update
      to authenticated
      using (auth_user_id = auth.uid())
      with check (
        auth_user_id = auth.uid()
        and workspace_id = (select u.workspace_id from public.users u where u.id = id)
        and email = (select u.email from public.users u where u.id = id)
        and auth_user_id = (select u.auth_user_id from public.users u where u.id = id)
        and role = (select u.role from public.users u where u.id = id)
        and status = (select u.status from public.users u where u.id = id)
        and crm_id = (select u.crm_id from public.users u where u.id = id)
      );

    -- Admins can update limited fields (e.g. role/status) for users in their workspace,
    -- but cannot change identity/tenancy fields.
    drop policy if exists "rls_users_update_admin" on public.users;
    create policy "rls_users_update_admin"
      on public.users for update
      to authenticated
      using (public.is_workspace_admin(workspace_id))
      with check (
        public.is_workspace_admin(workspace_id)
        and workspace_id = (select u.workspace_id from public.users u where u.id = id)
        and email = (select u.email from public.users u where u.id = id)
        and auth_user_id = (select u.auth_user_id from public.users u where u.id = id)
        and crm_id = (select u.crm_id from public.users u where u.id = id)
      );
  end if;

  -- ===========================================================================
  -- workspace_invites: allow workspace read; allow admins to create/cancel invites
  -- ===========================================================================
  if to_regclass('public.workspace_invites') is not null then
    alter table public.workspace_invites enable row level security;

    drop policy if exists "rls_workspace_invites_select_workspace" on public.workspace_invites;
    create policy "rls_workspace_invites_select_workspace"
      on public.workspace_invites for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_workspace_invites_insert_admin" on public.workspace_invites;
    create policy "rls_workspace_invites_insert_admin"
      on public.workspace_invites for insert
      to authenticated
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_workspace_invites_delete_admin" on public.workspace_invites;
    create policy "rls_workspace_invites_delete_admin"
      on public.workspace_invites for delete
      to authenticated
      using (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_workspace_invites_service_role_all" on public.workspace_invites;
    create policy "rls_workspace_invites_service_role_all"
      on public.workspace_invites for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- ===========================================================================
  -- resurrection_rule_sets: allow admins to write; allow members to read
  -- ===========================================================================
  if to_regclass('public.resurrection_rule_sets') is not null then
    alter table public.resurrection_rule_sets enable row level security;

    drop policy if exists "rls_resurrection_rule_sets_insert_admin" on public.resurrection_rule_sets;
    create policy "rls_resurrection_rule_sets_insert_admin"
      on public.resurrection_rule_sets for insert
      to authenticated
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_resurrection_rule_sets_update_admin" on public.resurrection_rule_sets;
    create policy "rls_resurrection_rule_sets_update_admin"
      on public.resurrection_rule_sets for update
      to authenticated
      using (public.is_workspace_admin(workspace_id))
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_resurrection_rule_sets_delete_admin" on public.resurrection_rule_sets;
    create policy "rls_resurrection_rule_sets_delete_admin"
      on public.resurrection_rule_sets for delete
      to authenticated
      using (public.is_workspace_admin(workspace_id));
  end if;
end $$;
-- ===========================================================================
-- Grants: some tables were made service_role-only earlier, but are now read by the UI.
-- RLS still applies; these grants only enable PostgREST access.
-- ===========================================================================

-- Team/invite + team/index
grant select, insert, delete on table public.workspace_invites to authenticated;
-- Resurrection UI reads these, and rule-set editing needs DML.
grant select on table public.crm_sync_state to authenticated;
grant select on table public.monthly_outcome_snapshots to authenticated;
grant select on table public.resurrection_cohorts to authenticated;
grant select on table public.resurrection_outcome_snapshots to authenticated;
grant select, insert, update, delete on table public.resurrection_rule_sets to authenticated;
