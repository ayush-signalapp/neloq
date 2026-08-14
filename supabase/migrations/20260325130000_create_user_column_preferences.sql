-- User column preferences for Findings table
-- Stores per-user, per-view column order and visibility as JSONB array.
-- Shape: [{ key: string, visible: boolean }]
-- Order = array position. Missing keys = default position + visible.
--
-- user_id stores the Supabase auth UUID (auth.uid()), NOT users.id.
-- This matches the existing RLS pattern used across the codebase.

CREATE TABLE user_column_preferences (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  view_key text NOT NULL DEFAULT 'findings',
  columns jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id, view_key)
);

ALTER TABLE user_column_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own prefs" ON user_column_preferences
  FOR SELECT USING (user_id = auth.uid());

CREATE POLICY "Users can insert own prefs" ON user_column_preferences
  FOR INSERT WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users can update own prefs" ON user_column_preferences
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Auto-update updated_at (uses existing project trigger function)
CREATE TRIGGER update_user_column_preferences_updated_at
  BEFORE UPDATE ON user_column_preferences
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
