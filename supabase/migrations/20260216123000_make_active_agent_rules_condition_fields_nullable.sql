-- Align active_agent_rules storage contract with runtime behavior.
-- These condition fields are optional per rule and should be nullable.

ALTER TABLE public.active_agent_rules
  ALTER COLUMN time_in_stage_value DROP NOT NULL,
  ALTER COLUMN activity_count DROP NOT NULL,
  ALTER COLUMN activity_operator DROP NOT NULL;
-- Remove defaults so absent conditions persist as NULL explicitly.
ALTER TABLE public.active_agent_rules
  ALTER COLUMN time_in_stage_value DROP DEFAULT,
  ALTER COLUMN activity_count DROP DEFAULT,
  ALTER COLUMN activity_operator DROP DEFAULT;
