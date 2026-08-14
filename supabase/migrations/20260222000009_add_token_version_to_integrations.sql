ALTER TABLE public.integrations ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;;
