-- ============================================================================
-- Add user-level notification preferences
-- ============================================================================
-- Why:
-- - Notification preferences should be per-user, not workspace-wide.
-- - Keep workspace_settings.general_settings only as a legacy fallback source.
-- ============================================================================

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS daily_briefing_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS daily_briefing_time text NOT NULL DEFAULT '09:00',
  ADD COLUMN IF NOT EXISTS weekly_summary_enabled boolean NOT NULL DEFAULT true;
-- Enforce HH:MM 24-hour format for daily briefing time.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_daily_briefing_time_format_check'
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_daily_briefing_time_format_check
      CHECK (daily_briefing_time ~ '^([01][0-9]|2[0-3]):([0-5][0-9])$');
  END IF;
END$$;
-- Backfill from legacy workspace_settings.general_settings where available.
UPDATE public.users u
SET
  daily_briefing_enabled = COALESCE(
    (ws.general_settings ->> 'daily_briefing_enabled')::boolean,
    u.daily_briefing_enabled
  ),
  daily_briefing_time = COALESCE(
    NULLIF(ws.general_settings ->> 'daily_briefing_time', ''),
    u.daily_briefing_time
  ),
  weekly_summary_enabled = COALESCE(
    (ws.general_settings ->> 'weekly_summary_enabled')::boolean,
    u.weekly_summary_enabled
  )
FROM public.workspace_settings ws
WHERE ws.workspace_id = u.workspace_id;
