-- Add view_state JSONB column for persisting filter/sort preferences
-- alongside existing column config in user_column_preferences.
-- Shape: { signals?, teams?, pipelines?, outcomes?, month?, cohortId?,
--          advancedFilters?, sortField?, sortDirection? }

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_column_preferences' AND column_name = 'view_state'
  ) THEN
    ALTER TABLE user_column_preferences ADD COLUMN view_state jsonb DEFAULT NULL;
  END IF;
END $$;

COMMENT ON COLUMN user_column_preferences.view_state IS
  'Persisted filter/sort preferences for the findings view. Shape: { signals?, teams?, pipelines?, outcomes?, month?, cohortId?, advancedFilters?, sortField?, sortDirection? }. NULL means no saved view — use defaults.';
