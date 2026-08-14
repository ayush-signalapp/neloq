-- Restrict access to activities_with_is_human view (server-only)
-- Reason: Supabase flags the view as "Unrestricted" when anon/authenticated have privileges.
-- This view is only used by server-side code in this repo, so we lock it down to service_role.

DO $$
BEGIN
  IF to_regclass('public.activities_with_is_human') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.activities_with_is_human FROM anon, authenticated, PUBLIC';
    EXECUTE 'GRANT SELECT ON TABLE public.activities_with_is_human TO service_role';
  END IF;
END $$;
