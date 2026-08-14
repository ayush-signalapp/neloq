-- Migration: Findings & Decision Traces Architecture Refactor
-- Date: 2026-02-03
-- Purpose:
--   1. Extend decision_traces for comprehensive audit logging
--   2. Add new columns to findings for deduplication and outcome tracking
--   3. Remove AI columns from deals/leads (move to findings)
--   4. Drop redundant columns from findings

-- ============================================
-- PHASE 1: Extend decision_traces table
-- ============================================

-- Trace type classification
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS trace_type TEXT
  DEFAULT 'llm_analysis'
  CHECK (trace_type IN ('llm_analysis', 'rule_trigger'));
-- LLM Output (verbatim from analysis)
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS sentiment_label TEXT;
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS narrative_summary TEXT;
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS semantic_tags JSONB DEFAULT '[]';
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS finding_category TEXT;
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS finding_explanation TEXT;
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS llm_confidence_score DECIMAL(3,2);
-- Rule Trigger Output
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS triggered_rules JSONB;
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS rule_explanation TEXT;
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS rule_based_risk_type TEXT;
-- Context
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS activities_analyzed_ids UUID[];
ALTER TABLE decision_traces ADD COLUMN IF NOT EXISTS entity_snapshot JSONB;
-- ============================================
-- PHASE 2: Add new columns to findings
-- ============================================

-- Finding type for deduplication strategy
ALTER TABLE findings ADD COLUMN IF NOT EXISTS finding_type TEXT
  DEFAULT 'active_monitoring'
  CHECK (finding_type IN ('active_monitoring', 'resurrection'));
-- Current synthesized state (updated on each new trace)
ALTER TABLE findings ADD COLUMN IF NOT EXISTS current_signal TEXT;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS current_signal_category TEXT;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS ai_summary TEXT;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS semantic_tags JSONB DEFAULT '[]';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS priority_tags TEXT[] DEFAULT '{}';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS sentiment_label TEXT;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS rule_based_risk_type TEXT;
-- Trace linkage
ALTER TABLE findings ADD COLUMN IF NOT EXISTS trace_ids UUID[] DEFAULT '{}';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS trace_count INTEGER DEFAULT 1;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS first_flagged_at TIMESTAMPTZ;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS last_flagged_at TIMESTAMPTZ;
-- Outcome tracking
ALTER TABLE findings ADD COLUMN IF NOT EXISTS outcome TEXT DEFAULT 'pending'
  CHECK (outcome IN ('pending', 'progressed', 'won', 'no_change', 'lost'));
ALTER TABLE findings ADD COLUMN IF NOT EXISTS outcome_detected_at TIMESTAMPTZ;
-- ============================================
-- PHASE 3: Create unique constraints for deduplication
-- ============================================

-- One finding per record per month (active monitoring)
CREATE UNIQUE INDEX IF NOT EXISTS idx_findings_active_monitoring_unique
ON findings(workspace_id, COALESCE(deal_id, lead_id), flagged_month_start)
WHERE finding_type = 'active_monitoring' AND flagged_month_start IS NOT NULL;
-- One finding per record per cohort (resurrection)
CREATE UNIQUE INDEX IF NOT EXISTS idx_findings_resurrection_unique
ON findings(workspace_id, COALESCE(deal_id, lead_id), resurrection_cohort_id)
WHERE finding_type = 'resurrection' AND resurrection_cohort_id IS NOT NULL;
-- ============================================
-- PHASE 4: Backfill existing findings
-- ============================================

-- Set finding_type for existing findings
UPDATE findings
SET finding_type = CASE
  WHEN resurrection_cohort_id IS NOT NULL THEN 'resurrection'
  ELSE 'active_monitoring'
END
WHERE finding_type IS NULL OR finding_type = 'active_monitoring';
-- Set first_flagged_at and last_flagged_at from created_at
UPDATE findings
SET
  first_flagged_at = COALESCE(first_flagged_at, created_at),
  last_flagged_at = COALESCE(last_flagged_at, updated_at, created_at)
WHERE first_flagged_at IS NULL;
-- Copy explanation to ai_summary for existing findings that don't have one
UPDATE findings
SET ai_summary = explanation
WHERE ai_summary IS NULL AND explanation IS NOT NULL;
-- ============================================
-- PHASE 5: Drop redundant columns from findings
-- ============================================

-- headline - not used in UI
ALTER TABLE findings DROP COLUMN IF EXISTS headline;
-- reasoning_chain - redundant with decision_traces.chain_of_thought
ALTER TABLE findings DROP COLUMN IF EXISTS reasoning_chain;
-- contributing_factors - redundant with decision_traces audit data
ALTER TABLE findings DROP COLUMN IF EXISTS contributing_factors;
-- ============================================
-- PHASE 6: Remove AI columns from deals
-- ============================================

ALTER TABLE deals DROP COLUMN IF EXISTS ai_summary;
ALTER TABLE deals DROP COLUMN IF EXISTS semantic_tags;
ALTER TABLE deals DROP COLUMN IF EXISTS priority_tags;
ALTER TABLE deals DROP COLUMN IF EXISTS sentiment_label;
ALTER TABLE deals DROP COLUMN IF EXISTS sentiment_updated_at;
ALTER TABLE deals DROP COLUMN IF EXISTS rule_based_risk_type;
ALTER TABLE deals DROP COLUMN IF EXISTS engagement_score;
ALTER TABLE deals DROP COLUMN IF EXISTS health_score;
-- ============================================
-- PHASE 7: Remove AI columns from leads
-- ============================================

ALTER TABLE leads DROP COLUMN IF EXISTS ai_summary;
ALTER TABLE leads DROP COLUMN IF EXISTS semantic_tags;
ALTER TABLE leads DROP COLUMN IF EXISTS priority_tags;
ALTER TABLE leads DROP COLUMN IF EXISTS sentiment_label;
ALTER TABLE leads DROP COLUMN IF EXISTS sentiment_updated_at;
ALTER TABLE leads DROP COLUMN IF EXISTS rule_based_risk_type;
ALTER TABLE leads DROP COLUMN IF EXISTS engagement_score;
-- ============================================
-- PHASE 8: Add helpful indexes
-- ============================================

-- Index for querying findings by entity and month
CREATE INDEX IF NOT EXISTS idx_findings_entity_month
ON findings(workspace_id, entity_type, flagged_month_start)
WHERE status = 'active';
-- Index for decision traces by entity
CREATE INDEX IF NOT EXISTS idx_decision_traces_entity
ON findings(workspace_id, entity_type, created_at DESC);
-- Index for outcome tracking queries
CREATE INDEX IF NOT EXISTS idx_findings_outcome
ON findings(workspace_id, outcome, outcome_detected_at)
WHERE outcome != 'pending';
-- ============================================
-- PHASE 9: Add comments for documentation
-- ============================================

COMMENT ON COLUMN decision_traces.trace_type IS 'Type of trace: llm_analysis (AI detected) or rule_trigger (user rule matched)';
COMMENT ON COLUMN decision_traces.narrative_summary IS 'LLM-generated summary of the entity state and activities';
COMMENT ON COLUMN decision_traces.entity_snapshot IS 'Snapshot of entity state at analysis time for audit purposes';
COMMENT ON COLUMN findings.finding_type IS 'active_monitoring (monthly dedup) or resurrection (cohort dedup)';
COMMENT ON COLUMN findings.current_signal IS 'Latest signal type: at_risk, stalled, resurface, opportunity';
COMMENT ON COLUMN findings.trace_ids IS 'Array of decision_trace IDs that contributed to this finding';
COMMENT ON COLUMN findings.trace_count IS 'Number of times this entity was flagged this month/cohort';
COMMENT ON COLUMN findings.outcome IS 'Tracked outcome: pending, progressed, won, no_change, lost';
