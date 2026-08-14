ALTER TABLE workspace_settings
ADD COLUMN IF NOT EXISTS onboarding_email_sent_at TIMESTAMPTZ;

COMMENT ON COLUMN workspace_settings.onboarding_email_sent_at IS
    'Timestamp when the onboarding agents completion email was sent to the workspace owner';;
