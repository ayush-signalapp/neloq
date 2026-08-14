-- Migration: Cohort Snapshots System
--
-- This migration creates the schema for pre-computed cohort snapshots
-- used in the Trigger Phoenix/Ember Run wizard for cohort selection.
--
-- Key features:
-- - Dynamic segments from CRM stages/statuses (not hardcoded)
-- - Pre-computed AI recommendations with priority queue
-- - Resumable snapshot generation with job tracking
-- - Rate limit handling support

-- ============================================================================
-- STEP 1: Drop unused exploration_snapshots table
-- ============================================================================

DROP TABLE IF EXISTS exploration_snapshots;
-- ============================================================================
-- STEP 2: Create cohort_snapshots table
-- ============================================================================

CREATE TABLE IF NOT EXISTS cohort_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

  -- Snapshot type
  entity_type TEXT NOT NULL CHECK (entity_type IN ('deal', 'lead')),

  -- Axis configuration
  y_axis TEXT NOT NULL CHECK (y_axis IN ('stages', 'values', 'employee_count')),
  x_axis TEXT NOT NULL CHECK (x_axis IN ('created_date', 'last_interaction')),
  group_by TEXT NOT NULL CHECK (group_by IN ('months', 'quarters', 'years')),
  date_range TEXT NOT NULL CHECK (date_range IN ('3', '4', '5', '6', '7', '8', '10', '12')),
  pipeline_id TEXT, -- NULL for leads, 'all' or specific pipeline ID for deals

  -- Aggregated counts: JSONB array of { period, segment, count, total_value }
  -- Segments are actual CRM stages/statuses + "Other" for unmapped
  counts JSONB NOT NULL DEFAULT '[]',

  -- Preview records: JSONB object keyed by "segment|period"
  -- Each entry contains array of up to 10 preview records
  preview_records JSONB NOT NULL DEFAULT '{}',

  -- Segment metadata: stores the actual CRM stages/statuses used
  -- { segments: [{ id: string, label: string, color: string }] }
  segment_metadata JSONB NOT NULL DEFAULT '{"segments": []}',

  -- Metadata for ACV tier calculation (deals only)
  -- { p25: number, p50: number, p75: number }
  value_percentiles JSONB,

  -- Generation tracking for resumability
  generation_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (generation_status IN ('pending', 'in_progress', 'completed', 'failed')),
  generation_error TEXT,

  -- Timestamps
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Unique constraint: only one snapshot per configuration per workspace
-- (no date in constraint since we only keep latest)
CREATE UNIQUE INDEX IF NOT EXISTS idx_cohort_snapshots_unique_config
ON cohort_snapshots(workspace_id, entity_type, y_axis, x_axis, group_by, date_range, COALESCE(pipeline_id, '__null__'));
-- Index for fast lookups by workspace and entity type
CREATE INDEX IF NOT EXISTS idx_cohort_snapshots_workspace_entity
ON cohort_snapshots(workspace_id, entity_type);
-- Index for finding snapshots by generation status (for resumability)
CREATE INDEX IF NOT EXISTS idx_cohort_snapshots_generation_status
ON cohort_snapshots(workspace_id, generation_status);
-- ============================================================================
-- STEP 3: Create cohort_recommendations table
-- ============================================================================

CREATE TABLE IF NOT EXISTS cohort_recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

  -- Agent type (phoenix = deal resurrection, ember = lead resurrection)
  agent_type TEXT NOT NULL CHECK (agent_type IN ('phoenix', 'ember')),

  -- Priority queue of recommended cohorts (ordered by score, highest first)
  -- Array of:
  -- {
  --   segment: string,
  --   segmentLabel: string,
  --   period: string,
  --   pipelineId?: string,
  --   pipelineLabel?: string,
  --   count: number,
  --   totalValue: number,
  --   score: number,
  --   reasoningBullets: string[]
  -- }
  recommendation_queue JSONB NOT NULL DEFAULT '[]',

  -- Current recommendation index (advances when a run starts/completes)
  current_index INTEGER NOT NULL DEFAULT 0,

  -- Suggested rule sets for current recommendation
  -- Array of { ruleSetId: string, matchScore: number, matchReason: string }
  suggested_rule_sets JSONB NOT NULL DEFAULT '[]',

  -- Metadata
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Only one recommendation record per workspace per agent type
  UNIQUE (workspace_id, agent_type)
);
-- Index for fast lookups
CREATE INDEX IF NOT EXISTS idx_cohort_recommendations_workspace
ON cohort_recommendations(workspace_id, agent_type);
-- ============================================================================
-- STEP 4: Create cohort_snapshot_jobs table (for resumability)
-- ============================================================================

CREATE TABLE IF NOT EXISTS cohort_snapshot_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

  -- Job status
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'failed', 'cancelled')),

  -- Progress tracking
  total_permutations INTEGER NOT NULL DEFAULT 0,
  completed_permutations INTEGER NOT NULL DEFAULT 0,

  -- Track which permutations are done (for resumability)
  -- Array of completed permutation keys: "entity_type|y_axis|x_axis|group_by|date_range|pipeline_id"
  completed_keys JSONB NOT NULL DEFAULT '[]',

  -- Error tracking
  last_error TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,

  -- Trigger source
  trigger TEXT NOT NULL CHECK (trigger IN ('initial_sync', 'weekly_refresh', 'manual', 'post_run', 'retry')),

  -- Timestamps
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Index for finding jobs by workspace and status
CREATE INDEX IF NOT EXISTS idx_cohort_snapshot_jobs_workspace_status
ON cohort_snapshot_jobs(workspace_id, status);
-- Index for finding recent jobs
CREATE INDEX IF NOT EXISTS idx_cohort_snapshot_jobs_created
ON cohort_snapshot_jobs(workspace_id, created_at DESC);
-- ============================================================================
-- STEP 5: Add RLS policies
-- ============================================================================

-- Enable RLS on all new tables
ALTER TABLE cohort_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE cohort_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE cohort_snapshot_jobs ENABLE ROW LEVEL SECURITY;
-- cohort_snapshots policies
CREATE POLICY "Users can view cohort_snapshots in their workspace"
ON cohort_snapshots FOR SELECT
USING (
  workspace_id IN (
    SELECT workspace_id FROM users WHERE auth_user_id = auth.uid()
  )
);
CREATE POLICY "Service role can manage cohort_snapshots"
ON cohort_snapshots FOR ALL
USING (auth.role() = 'service_role');
-- cohort_recommendations policies
CREATE POLICY "Users can view cohort_recommendations in their workspace"
ON cohort_recommendations FOR SELECT
USING (
  workspace_id IN (
    SELECT workspace_id FROM users WHERE auth_user_id = auth.uid()
  )
);
CREATE POLICY "Service role can manage cohort_recommendations"
ON cohort_recommendations FOR ALL
USING (auth.role() = 'service_role');
-- cohort_snapshot_jobs policies
CREATE POLICY "Users can view cohort_snapshot_jobs in their workspace"
ON cohort_snapshot_jobs FOR SELECT
USING (
  workspace_id IN (
    SELECT workspace_id FROM users WHERE auth_user_id = auth.uid()
  )
);
CREATE POLICY "Service role can manage cohort_snapshot_jobs"
ON cohort_snapshot_jobs FOR ALL
USING (auth.role() = 'service_role');
-- ============================================================================
-- STEP 6: Create helper function for updated_at trigger
-- ============================================================================

-- Function to auto-update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
-- Apply updated_at trigger to cohort_snapshots
DROP TRIGGER IF EXISTS update_cohort_snapshots_updated_at ON cohort_snapshots;
CREATE TRIGGER update_cohort_snapshots_updated_at
  BEFORE UPDATE ON cohort_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();
-- Apply updated_at trigger to cohort_recommendations
DROP TRIGGER IF EXISTS update_cohort_recommendations_updated_at ON cohort_recommendations;
CREATE TRIGGER update_cohort_recommendations_updated_at
  BEFORE UPDATE ON cohort_recommendations
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();
-- Apply updated_at trigger to cohort_snapshot_jobs
DROP TRIGGER IF EXISTS update_cohort_snapshot_jobs_updated_at ON cohort_snapshot_jobs;
CREATE TRIGGER update_cohort_snapshot_jobs_updated_at
  BEFORE UPDATE ON cohort_snapshot_jobs
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();
-- ============================================================================
-- COMMENTS
-- ============================================================================

COMMENT ON TABLE cohort_snapshots IS 'Pre-computed cohort data for the Trigger Run wizard. Each row represents one permutation of entity_type, y_axis, x_axis, group_by, date_range, and pipeline_id.';
COMMENT ON TABLE cohort_recommendations IS 'AI-generated recommendations for which cohort to resurrect next. Contains a priority queue that advances when a run starts.';
COMMENT ON TABLE cohort_snapshot_jobs IS 'Tracks snapshot generation jobs for resumability. Allows picking up from where we left off if rate limited or failed.';
COMMENT ON COLUMN cohort_snapshots.counts IS 'JSONB array of { period, segment, segmentLabel, count, totalValue } for chart rendering';
COMMENT ON COLUMN cohort_snapshots.preview_records IS 'JSONB object keyed by "segment|period" containing arrays of up to 10 preview records each';
COMMENT ON COLUMN cohort_snapshots.segment_metadata IS 'Stores the actual CRM stages/statuses with their colors for dynamic legend rendering';
COMMENT ON COLUMN cohort_recommendations.recommendation_queue IS 'Priority-ordered array of cohort recommendations. Index 0 is highest priority.';
COMMENT ON COLUMN cohort_recommendations.current_index IS 'Points to current recommendation in queue. Advances when a resurrection run starts.';
