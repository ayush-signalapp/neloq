-- Migration: Reporting Architecture
-- Description: Create tables for outcome tracking, resurrection cohorts, and findings enrichment
-- Date: 2026-01-30

-- ============================================================================
-- STEP 1: NEW TABLE - resurrection_cohorts
-- Persists cohort selection from the Trigger Run wizard
-- ============================================================================

CREATE TABLE resurrection_cohorts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    agent_run_id UUID REFERENCES agent_runs(id) ON DELETE SET NULL,

    -- Identification
    agent_type TEXT NOT NULL CHECK (agent_type IN ('deal_resurrection', 'lead_resurrection')),
    cohort_name TEXT NOT NULL,
    segment TEXT NOT NULL,
    period TEXT NOT NULL,

    -- Wizard criteria (preserved for reproducibility)
    filter_criteria JSONB NOT NULL DEFAULT '{}',

    -- Stats at creation
    initial_count INTEGER DEFAULT 0,
    initial_total_value DECIMAL(15,2) DEFAULT 0,

    -- Rule sets used
    rule_set_ids UUID[],

    created_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE resurrection_cohorts IS 'Persists cohort selection from the resurrection Trigger Run wizard';
COMMENT ON COLUMN resurrection_cohorts.cohort_name IS 'Display name e.g. "Closed Lost | Q4 2025"';
COMMENT ON COLUMN resurrection_cohorts.segment IS 'Segment portion e.g. "Closed Lost"';
COMMENT ON COLUMN resurrection_cohorts.period IS 'Period portion e.g. "Q4 2025"';
COMMENT ON COLUMN resurrection_cohorts.filter_criteria IS 'Full wizard filter criteria: { stages, date_range, pipeline, y_axis, etc. }';
CREATE INDEX idx_resurrection_cohorts_lookup
ON resurrection_cohorts(workspace_id, agent_type, created_at DESC);
CREATE INDEX idx_resurrection_cohorts_run
ON resurrection_cohorts(agent_run_id) WHERE agent_run_id IS NOT NULL;
-- ============================================================================
-- STEP 2: NEW TABLE - monthly_outcome_snapshots
-- Pre-computed monthly aggregates for Atlas/Iris active monitoring
-- All counts are UNIQUE entity counts (not finding counts)
-- ============================================================================

CREATE TABLE monthly_outcome_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

    -- Identification
    agent_type TEXT NOT NULL CHECK (agent_type IN ('active_deal_guardian', 'active_lead_monitor')),
    month_year TEXT NOT NULL,
    month_start DATE NOT NULL,

    -- Entity counts (unique deals/leads, NOT finding counts)
    flagged INTEGER DEFAULT 0,
    notified INTEGER DEFAULT 0,
    dismissed INTEGER DEFAULT 0,
    progressed INTEGER DEFAULT 0,
    won INTEGER DEFAULT 0,
    still_flagged INTEGER DEFAULT 0,
    no_activity INTEGER DEFAULT 0,

    -- Value metrics
    total_value_flagged DECIMAL(15,2) DEFAULT 0,
    total_value_won DECIMAL(15,2) DEFAULT 0,

    -- Status
    is_current_month BOOLEAN DEFAULT false,
    last_computed_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),

    CONSTRAINT unique_monthly_snapshot UNIQUE (workspace_id, agent_type, month_start)
);
COMMENT ON TABLE monthly_outcome_snapshots IS 'Pre-computed monthly aggregates for Atlas/Iris. Counts are unique entities, not findings.';
COMMENT ON COLUMN monthly_outcome_snapshots.month_year IS 'Human-readable month e.g. "January 2026"';
COMMENT ON COLUMN monthly_outcome_snapshots.month_start IS 'First day of month for querying e.g. 2026-01-01';
COMMENT ON COLUMN monthly_outcome_snapshots.flagged IS 'Unique entities flagged this month';
COMMENT ON COLUMN monthly_outcome_snapshots.dismissed IS 'Unique entities where ALL findings were dismissed';
COMMENT ON COLUMN monthly_outcome_snapshots.progressed IS 'Unique entities that moved forward in pipeline since flagging';
COMMENT ON COLUMN monthly_outcome_snapshots.still_flagged IS 'Unique entities with at least 1 active finding';
COMMENT ON COLUMN monthly_outcome_snapshots.no_activity IS 'Unique entities with no CRM activity since first flag';
CREATE INDEX idx_monthly_snapshots_lookup
ON monthly_outcome_snapshots(workspace_id, agent_type, month_start DESC);
-- ============================================================================
-- STEP 3: NEW TABLE - resurrection_outcome_snapshots
-- Per-run outcome metrics for Phoenix/Ember resurrection runs
-- ============================================================================

CREATE TABLE resurrection_outcome_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    resurrection_cohort_id UUID NOT NULL REFERENCES resurrection_cohorts(id) ON DELETE CASCADE,
    agent_run_id UUID REFERENCES agent_runs(id) ON DELETE SET NULL,

    -- Denormalized for efficient queries
    agent_type TEXT NOT NULL CHECK (agent_type IN ('deal_resurrection', 'lead_resurrection')),
    cohort_name TEXT NOT NULL,
    run_date TIMESTAMPTZ NOT NULL,

    -- Metrics (unique entity counts)
    analyzed_count INTEGER DEFAULT 0,
    opportunities INTEGER DEFAULT 0,
    notified INTEGER DEFAULT 0,
    dismissed INTEGER DEFAULT 0,
    engaged INTEGER DEFAULT 0,
    reopened INTEGER DEFAULT 0,
    won INTEGER DEFAULT 0,

    -- Value metrics
    total_value_analyzed DECIMAL(15,2) DEFAULT 0,
    total_value_won DECIMAL(15,2) DEFAULT 0,

    -- Run status
    status TEXT DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
    progress_percent INTEGER DEFAULT 0,
    last_computed_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE resurrection_outcome_snapshots IS 'Per-run outcome metrics for Phoenix/Ember. Counts are unique entities.';
COMMENT ON COLUMN resurrection_outcome_snapshots.engaged IS 'Unique entities with new CRM activity after flagging';
COMMENT ON COLUMN resurrection_outcome_snapshots.reopened IS 'Unique deals that moved from closed to active stage';
CREATE INDEX idx_resurrection_outcomes_lookup
ON resurrection_outcome_snapshots(workspace_id, agent_type, run_date DESC);
CREATE INDEX idx_resurrection_outcomes_cohort
ON resurrection_outcome_snapshots(resurrection_cohort_id);
-- ============================================================================
-- STEP 4: MODIFY findings TABLE
-- Add columns for outcome tracking and cohort linking
-- ============================================================================

-- Link resurrection findings to their cohort
ALTER TABLE findings ADD COLUMN IF NOT EXISTS
    resurrection_cohort_id UUID REFERENCES resurrection_cohorts(id) ON DELETE SET NULL;
-- Fast monthly grouping (set on insert by Atlas/Iris)
ALTER TABLE findings ADD COLUMN IF NOT EXISTS
    flagged_month_start DATE;
-- Snapshot of entity at flag time (for outcome detection)
-- Stores: { stage, amount, status, last_activity_at, pipeline }
ALTER TABLE findings ADD COLUMN IF NOT EXISTS
    entity_snapshot_at_flag JSONB;
COMMENT ON COLUMN findings.resurrection_cohort_id IS 'Links resurrection findings to their cohort (NULL for active monitoring findings)';
COMMENT ON COLUMN findings.flagged_month_start IS 'First day of month when finding was created, for fast monthly grouping';
COMMENT ON COLUMN findings.entity_snapshot_at_flag IS 'Snapshot of deal/lead state at flag time for outcome comparison';
-- Indexes for outcome queries
CREATE INDEX IF NOT EXISTS idx_findings_month
ON findings(workspace_id, flagged_month_start)
WHERE flagged_month_start IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_findings_cohort
ON findings(resurrection_cohort_id)
WHERE resurrection_cohort_id IS NOT NULL;
-- ============================================================================
-- STEP 5: MODIFY agent_runs TABLE
-- Link runs to resurrection cohorts
-- ============================================================================

ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS
    resurrection_cohort_id UUID REFERENCES resurrection_cohorts(id) ON DELETE SET NULL;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS
    cohort_name TEXT;
COMMENT ON COLUMN agent_runs.resurrection_cohort_id IS 'Links resurrection runs to their cohort';
COMMENT ON COLUMN agent_runs.cohort_name IS 'Denormalized cohort name for quick display';
CREATE INDEX IF NOT EXISTS idx_agent_runs_cohort
ON agent_runs(resurrection_cohort_id)
WHERE resurrection_cohort_id IS NOT NULL;
-- ============================================================================
-- STEP 6: BACKFILL flagged_month_start for existing findings
-- Set from created_at for any existing findings
-- ============================================================================

UPDATE findings
SET flagged_month_start = DATE_TRUNC('month', created_at)::DATE
WHERE flagged_month_start IS NULL
  AND created_at IS NOT NULL;
