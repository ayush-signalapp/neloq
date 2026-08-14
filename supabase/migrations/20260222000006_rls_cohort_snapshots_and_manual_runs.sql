-- RLS + grants for cohort snapshots + recommendations, and admin-gated manual run writes.
-- Goal: allow authenticated users to read only their workspace's cohort snapshot UI data,
-- and allow admins to trigger manual runs while keeping background jobs on service_role.

do $$
begin
  -- ===========================================================================
  -- Cohort snapshot UI tables
  -- ===========================================================================
  if to_regclass('public.cohort_snapshot_jobs') is not null then
    alter table public.cohort_snapshot_jobs enable row level security;

    drop policy if exists "rls_cohort_snapshot_jobs_select_workspace" on public.cohort_snapshot_jobs;
    create policy "rls_cohort_snapshot_jobs_select_workspace"
      on public.cohort_snapshot_jobs for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_cohort_snapshot_jobs_service_role_all" on public.cohort_snapshot_jobs;
    create policy "rls_cohort_snapshot_jobs_service_role_all"
      on public.cohort_snapshot_jobs for all
      to service_role
      using (true)
      with check (true);
  end if;

  if to_regclass('public.cohort_snapshots') is not null then
    alter table public.cohort_snapshots enable row level security;

    drop policy if exists "rls_cohort_snapshots_select_workspace" on public.cohort_snapshots;
    create policy "rls_cohort_snapshots_select_workspace"
      on public.cohort_snapshots for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_cohort_snapshots_service_role_all" on public.cohort_snapshots;
    create policy "rls_cohort_snapshots_service_role_all"
      on public.cohort_snapshots for all
      to service_role
      using (true)
      with check (true);
  end if;

  if to_regclass('public.cohort_recommendations') is not null then
    alter table public.cohort_recommendations enable row level security;

    drop policy if exists "rls_cohort_recommendations_select_workspace" on public.cohort_recommendations;
    create policy "rls_cohort_recommendations_select_workspace"
      on public.cohort_recommendations for select
      to authenticated
      using (public.is_workspace_member(workspace_id));

    drop policy if exists "rls_cohort_recommendations_update_admin" on public.cohort_recommendations;
    create policy "rls_cohort_recommendations_update_admin"
      on public.cohort_recommendations for update
      to authenticated
      using (public.is_workspace_admin(workspace_id))
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_cohort_recommendations_service_role_all" on public.cohort_recommendations;
    create policy "rls_cohort_recommendations_service_role_all"
      on public.cohort_recommendations for all
      to service_role
      using (true)
      with check (true);
  end if;

  -- ===========================================================================
  -- Manual run writes: admin-gated inserts into run tracking tables
  -- ===========================================================================
  if to_regclass('public.agent_runs') is not null then
    alter table public.agent_runs enable row level security;

    drop policy if exists "rls_agent_runs_insert_admin" on public.agent_runs;
    create policy "rls_agent_runs_insert_admin"
      on public.agent_runs for insert
      to authenticated
      with check (public.is_workspace_admin(workspace_id));
  end if;

  if to_regclass('public.resurrection_cohorts') is not null then
    alter table public.resurrection_cohorts enable row level security;

    drop policy if exists "rls_resurrection_cohorts_insert_admin" on public.resurrection_cohorts;
    create policy "rls_resurrection_cohorts_insert_admin"
      on public.resurrection_cohorts for insert
      to authenticated
      with check (public.is_workspace_admin(workspace_id));

    drop policy if exists "rls_resurrection_cohorts_update_admin" on public.resurrection_cohorts;
    create policy "rls_resurrection_cohorts_update_admin"
      on public.resurrection_cohorts for update
      to authenticated
      using (public.is_workspace_admin(workspace_id))
      with check (public.is_workspace_admin(workspace_id));
  end if;
end $$;
-- Grants (RLS still applies; these just enable PostgREST access for authenticated clients).
grant select on table public.cohort_snapshot_jobs to authenticated;
grant select on table public.cohort_snapshots to authenticated;
grant select, update on table public.cohort_recommendations to authenticated;
grant select, insert on table public.agent_runs to authenticated;
-- resurrection_cohorts was previously service_role-only; allow admin-gated DML via RLS.
grant select, insert, update on table public.resurrection_cohorts to authenticated;
