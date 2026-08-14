alter table public.workspace_settings
  add column if not exists initial_sync_invocation_token_hash text;
comment on column public.workspace_settings.initial_sync_invocation_token_hash
  is 'SHA-256 hash of one-time initial sync worker invocation token used to authorize internal worker events.';
