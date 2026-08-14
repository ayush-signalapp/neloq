-- Harden CRM OAuth token storage: prevent client roles from selecting token columns.
-- NOTE: Server code should use service role for reading/writing tokens; frontend must never read them.

do $$
begin
  if to_regclass('public.integrations') is null then
    raise notice 'Skipping hardening: public.integrations does not exist';
    return;
  end if;

  revoke select (access_token, refresh_token) on table public.integrations from anon, authenticated;

  -- Keep non-sensitive metadata readable (adjust to your needs).
  grant select (id, workspace_id, provider, category, remote_id, is_active, expires_at, updated_at)
    on table public.integrations to anon, authenticated;
end $$;
