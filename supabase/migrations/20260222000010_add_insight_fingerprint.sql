ALTER TABLE agent_configurations ADD COLUMN IF NOT EXISTS insight_fingerprint TEXT;;
COMMENT ON COLUMN agent_configurations.insight_fingerprint IS 'Hash of findings state for staleness detection. Format: count|categories|topIds';;
