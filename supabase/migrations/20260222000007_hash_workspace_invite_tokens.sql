-- Store workspace invite tokens as hashes (prefer hash-at-rest).
-- Backfills existing rows and drops the plaintext column.

do $$
begin
  if to_regclass('public.workspace_invites') is null then
    return;
  end if;

  -- Ensure we can compute SHA-256 in SQL for backfill.
  create extension if not exists pgcrypto with schema extensions;

  -- New hashed column.
  alter table public.workspace_invites
    add column if not exists invite_token_hash text;

  -- Backfill from the legacy plaintext column if it still exists.
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'workspace_invites'
      and column_name = 'invite_token'
  ) then
    update public.workspace_invites
      set invite_token_hash = encode(extensions.digest(convert_to(invite_token, 'utf8'), 'sha256'::text), 'hex')
      where invite_token_hash is null;
  end if;

  -- Enforce presence (app writes hashes for new invites).
  alter table public.workspace_invites
    alter column invite_token_hash set not null;
end $$;
-- Fast lookup + collision resistance.
create unique index if not exists workspace_invites_invite_token_hash_key
  on public.workspace_invites(invite_token_hash);
-- Drop legacy index on plaintext tokens (if present).
drop index if exists public.idx_workspace_invites_token;
-- Finally remove the plaintext token column.
alter table public.workspace_invites
  drop column if exists invite_token;
