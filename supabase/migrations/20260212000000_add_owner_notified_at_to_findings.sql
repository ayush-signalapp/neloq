-- Add owner_notified_at column to track when finding owners were notified via email
-- This enables accurate 'notified' count in outcome tracking instead of hardcoding = flagged

ALTER TABLE findings
  ADD COLUMN IF NOT EXISTS owner_notified_at TIMESTAMPTZ DEFAULT NULL;
COMMENT ON COLUMN findings.owner_notified_at IS
  'Timestamp when the owner was notified about this finding via bulk email';
-- Partial index for efficient counting of notified entities in outcome detection
CREATE INDEX IF NOT EXISTS idx_findings_owner_notified_at
  ON findings (workspace_id, flagged_month_start)
  WHERE owner_notified_at IS NOT NULL;
