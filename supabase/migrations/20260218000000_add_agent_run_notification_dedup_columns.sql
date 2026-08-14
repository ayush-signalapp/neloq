-- Track one-time notification delivery markers for retryable email jobs
ALTER TABLE public.agent_runs
  ADD COLUMN IF NOT EXISTS completed_notification_email_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS failed_notification_email_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS failed_notification_team_alert_sent_at TIMESTAMPTZ;
COMMENT ON COLUMN public.agent_runs.completed_notification_email_sent_at IS
  'Timestamp when resurrection run completed email was sent to the triggering user';
COMMENT ON COLUMN public.agent_runs.failed_notification_email_sent_at IS
  'Timestamp when resurrection run failed email was sent to the triggering user';
COMMENT ON COLUMN public.agent_runs.failed_notification_team_alert_sent_at IS
  'Timestamp when resurrection run failed team alert email was sent to internal issues inbox';
