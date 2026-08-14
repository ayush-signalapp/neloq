ALTER TABLE public.integrations
  ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.integrations.token_version IS
  'Optimistic lock counter — incremented on each successful token rotation to detect concurrent refresh attempts.';;
