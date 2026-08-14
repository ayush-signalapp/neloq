-- Migration: Agent Architecture Tables
-- Description: Drop unused tables and create new agent system tables
-- Date: 2026-01-20

-- ============================================================================
-- STEP 1: DROP EXISTING TABLES (cleanup)
-- ============================================================================

-- Drop tables that are being replaced by the new agent architecture
DROP TABLE IF EXISTS risks CASCADE;
DROP TABLE IF EXISTS account_decision_traces CASCADE;
DROP TABLE IF EXISTS signals CASCADE;
-- ============================================================================
-- STEP 2: CREATE NEW TABLES
-- ============================================================================

-- -----------------------------------------------------------------------------
-- 2.1 findings - Core agent output (replaces risks)
-- -----------------------------------------------------------------------------
CREATE TABLE findings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

    -- Entity reference (either deal or lead)
    deal_id UUID REFERENCES deals(id) ON DELETE CASCADE,
    lead_id UUID REFERENCES leads(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('deal', 'lead')),

    -- Agent reference
    agent_configuration_id UUID NOT NULL REFERENCES agent_configurations(id) ON DELETE CASCADE,
    agent_run_id UUID,  -- Will reference agent_runs once created

    -- Signal classification
    signal_type TEXT NOT NULL CHECK (signal_type IN ('at_risk', 'stalled', 'resurface', 'opportunity')),
    signal_category TEXT NOT NULL,  -- 'Ghosting', 'Competitor Mention', 'Stalled Pipeline', etc.

    -- Confidence & Explainability
    confidence_score DECIMAL(3,2) CHECK (confidence_score >= 0 AND confidence_score <= 1),
    confidence_tier TEXT DEFAULT 'high' CHECK (confidence_tier IN ('high', 'medium', 'low')),
    explanation TEXT NOT NULL,
    reasoning_chain JSONB,  -- Step-by-step audit trail
    contributing_factors JSONB,  -- Weighted factors that led to this finding

    -- Confirmation flow (for medium-confidence findings)
    requires_confirmation BOOLEAN DEFAULT false,
    confirmed_at TIMESTAMPTZ,
    confirmed_by UUID REFERENCES users(id),
    confirmation_result TEXT CHECK (confirmation_result IN ('confirmed', 'dismissed', 'adjusted')),

    -- Status tracking
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'dismissed', 'resolved', 'archived')),
    value_at_stake DECIMAL(15,2),  -- Monetary value of deal/lead at risk

    -- Timestamps
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),

    -- Constraints
    CONSTRAINT check_entity_reference CHECK (
        (deal_id IS NOT NULL AND lead_id IS NULL AND entity_type = 'deal') OR
        (deal_id IS NULL AND lead_id IS NOT NULL AND entity_type = 'lead')
    )
);
-- Indexes for findings
CREATE INDEX idx_findings_workspace ON findings(workspace_id);
CREATE INDEX idx_findings_deal ON findings(deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX idx_findings_lead ON findings(lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX idx_findings_status ON findings(workspace_id, status);
CREATE INDEX idx_findings_confidence ON findings(workspace_id, confidence_tier);
CREATE INDEX idx_findings_created ON findings(workspace_id, created_at DESC);
-- -----------------------------------------------------------------------------
-- 2.2 agent_runs - Execution tracking
-- -----------------------------------------------------------------------------
CREATE TABLE agent_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    agent_configuration_id UUID NOT NULL REFERENCES agent_configurations(id) ON DELETE CASCADE,

    -- Run metadata
    run_type TEXT NOT NULL CHECK (run_type IN ('scheduled', 'event_triggered', 'manual')),
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled')),

    -- Progress tracking
    records_processed INTEGER DEFAULT 0,
    records_total INTEGER,
    findings_created INTEGER DEFAULT 0,

    -- Performance
    duration_ms INTEGER,

    -- External references
    inngest_run_id TEXT,  -- Link to Inngest execution

    -- Error handling
    error_message TEXT,
    error_details JSONB,

    -- Timestamps
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now()
);
-- Add foreign key from findings to agent_runs
ALTER TABLE findings
ADD CONSTRAINT fk_findings_agent_run
FOREIGN KEY (agent_run_id) REFERENCES agent_runs(id) ON DELETE SET NULL;
-- Indexes for agent_runs
CREATE INDEX idx_agent_runs_workspace ON agent_runs(workspace_id);
CREATE INDEX idx_agent_runs_status ON agent_runs(workspace_id, status);
CREATE INDEX idx_agent_runs_created ON agent_runs(workspace_id, created_at DESC);
-- -----------------------------------------------------------------------------
-- 2.3 decision_traces - Full audit trail + learning foundation
-- -----------------------------------------------------------------------------
CREATE TABLE decision_traces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    agent_run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,

    -- Entity reference
    entity_type TEXT NOT NULL CHECK (entity_type IN ('deal', 'lead')),
    entity_id UUID NOT NULL,  -- References either deals.id or leads.id

    -- Input Snapshot (L1 Signals at decision time)
    input_snapshot JSONB NOT NULL,  -- { days_in_stage: 21, activity_gap: 12, ... }

    -- Reasoning
    rules_evaluated JSONB,  -- [{ rule_id, result, explanation }]
    chain_of_thought TEXT,  -- Natural language reasoning (for L2 decisions)
    confidence_calculation JSONB,  -- How confidence score was derived

    -- Output
    decision TEXT NOT NULL CHECK (decision IN ('flagged', 'not_flagged', 'skipped')),
    finding_id UUID REFERENCES findings(id) ON DELETE SET NULL,  -- If flagged

    -- Learning (populated after user interaction)
    user_feedback INTEGER CHECK (user_feedback IN (-1, 0, 1)),  -- -1=reject, 0=ignore, 1=accept
    user_edits JSONB,  -- What the user changed
    feedback_at TIMESTAMPTZ,

    -- Timestamps
    created_at TIMESTAMPTZ DEFAULT now()
);
-- Indexes for decision_traces
CREATE INDEX idx_decision_traces_workspace ON decision_traces(workspace_id);
CREATE INDEX idx_decision_traces_run ON decision_traces(agent_run_id);
CREATE INDEX idx_decision_traces_entity ON decision_traces(entity_type, entity_id);
CREATE INDEX idx_decision_traces_feedback ON decision_traces(workspace_id, user_feedback)
    WHERE user_feedback IS NOT NULL;
CREATE INDEX idx_decision_traces_created ON decision_traces(workspace_id, created_at DESC);
-- -----------------------------------------------------------------------------
-- 2.4 feedback_log - Learning input from users
-- -----------------------------------------------------------------------------
CREATE TABLE feedback_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

    -- Reference to finding
    finding_id UUID REFERENCES findings(id) ON DELETE CASCADE,
    decision_trace_id UUID REFERENCES decision_traces(id) ON DELETE SET NULL,

    -- Feedback details
    feedback_type TEXT NOT NULL CHECK (feedback_type IN (
        'finding_helpful',
        'finding_not_helpful',
        'false_positive',
        'false_negative',
        'confirmation',
        'threshold_adjustment',
        'rule_suggestion'
    )),
    feedback_data JSONB,  -- Additional structured feedback
    context_snapshot JSONB,  -- State when feedback was given

    -- Processing status
    processed BOOLEAN DEFAULT false,
    processed_at TIMESTAMPTZ,

    -- User reference
    user_id UUID REFERENCES users(id),

    -- Timestamps
    created_at TIMESTAMPTZ DEFAULT now()
);
-- Indexes for feedback_log
CREATE INDEX idx_feedback_log_workspace ON feedback_log(workspace_id);
CREATE INDEX idx_feedback_log_finding ON feedback_log(finding_id);
CREATE INDEX idx_feedback_log_unprocessed ON feedback_log(workspace_id, processed)
    WHERE processed = false;
CREATE INDEX idx_feedback_log_created ON feedback_log(workspace_id, created_at DESC);
-- -----------------------------------------------------------------------------
-- 2.5 workspace_guidelines - Learned rules per tenant
-- -----------------------------------------------------------------------------
CREATE TABLE workspace_guidelines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

    -- Rule definition
    rule_type TEXT NOT NULL CHECK (rule_type IN (
        'threshold_adjustment',
        'exclusion',
        'inclusion',
        'style_preference',
        'custom'
    )),
    rule_content TEXT NOT NULL,  -- Natural language rule description
    rule_config JSONB,  -- Structured rule configuration

    -- Provenance
    source_traces UUID[],  -- Decision traces that led to this rule
    source_feedback UUID[],  -- Feedback log entries that led to this rule

    -- Confidence & usage
    confidence DECIMAL(3,2) CHECK (confidence >= 0 AND confidence <= 1),
    applied_count INTEGER DEFAULT 0,
    last_applied_at TIMESTAMPTZ,

    -- Status
    is_active BOOLEAN DEFAULT true,
    is_auto_generated BOOLEAN DEFAULT true,  -- false if manually created

    -- Timestamps
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
-- Indexes for workspace_guidelines
CREATE INDEX idx_workspace_guidelines_workspace ON workspace_guidelines(workspace_id);
CREATE INDEX idx_workspace_guidelines_active ON workspace_guidelines(workspace_id, is_active)
    WHERE is_active = true;
CREATE INDEX idx_workspace_guidelines_type ON workspace_guidelines(workspace_id, rule_type);
-- ============================================================================
-- STEP 3: ROW LEVEL SECURITY (RLS)
-- ============================================================================

-- Enable RLS on all new tables
ALTER TABLE findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE decision_traces ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_guidelines ENABLE ROW LEVEL SECURITY;
-- RLS Policies for findings
CREATE POLICY "Users can view findings in their workspace" ON findings
    FOR SELECT USING (
        workspace_id IN (
            SELECT workspace_id FROM workspace_users WHERE user_id = auth.uid()
        )
    );
CREATE POLICY "System can insert findings" ON findings
    FOR INSERT WITH CHECK (true);
CREATE POLICY "Users can update findings in their workspace" ON findings
    FOR UPDATE USING (
        workspace_id IN (
            SELECT workspace_id FROM workspace_users WHERE user_id = auth.uid()
        )
    );
-- RLS Policies for agent_runs
CREATE POLICY "Users can view agent_runs in their workspace" ON agent_runs
    FOR SELECT USING (
        workspace_id IN (
            SELECT workspace_id FROM workspace_users WHERE user_id = auth.uid()
        )
    );
CREATE POLICY "System can manage agent_runs" ON agent_runs
    FOR ALL WITH CHECK (true);
-- RLS Policies for decision_traces
CREATE POLICY "Users can view decision_traces in their workspace" ON decision_traces
    FOR SELECT USING (
        workspace_id IN (
            SELECT workspace_id FROM workspace_users WHERE user_id = auth.uid()
        )
    );
CREATE POLICY "System can insert decision_traces" ON decision_traces
    FOR INSERT WITH CHECK (true);
CREATE POLICY "Users can update decision_traces feedback" ON decision_traces
    FOR UPDATE USING (
        workspace_id IN (
            SELECT workspace_id FROM workspace_users WHERE user_id = auth.uid()
        )
    );
-- RLS Policies for feedback_log
CREATE POLICY "Users can view feedback in their workspace" ON feedback_log
    FOR SELECT USING (
        workspace_id IN (
            SELECT workspace_id FROM workspace_users WHERE user_id = auth.uid()
        )
    );
CREATE POLICY "Users can insert feedback in their workspace" ON feedback_log
    FOR INSERT WITH CHECK (
        workspace_id IN (
            SELECT workspace_id FROM workspace_users WHERE user_id = auth.uid()
        )
    );
-- RLS Policies for workspace_guidelines
CREATE POLICY "Users can view guidelines in their workspace" ON workspace_guidelines
    FOR SELECT USING (
        workspace_id IN (
            SELECT workspace_id FROM workspace_users WHERE user_id = auth.uid()
        )
    );
CREATE POLICY "System can manage guidelines" ON workspace_guidelines
    FOR ALL WITH CHECK (true);
-- ============================================================================
-- STEP 4: TRIGGERS FOR updated_at
-- ============================================================================

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ language 'plpgsql';
-- Trigger for findings
CREATE TRIGGER update_findings_updated_at
    BEFORE UPDATE ON findings
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();
-- Trigger for workspace_guidelines
CREATE TRIGGER update_workspace_guidelines_updated_at
    BEFORE UPDATE ON workspace_guidelines
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();
-- ============================================================================
-- STEP 5: COMMENTS FOR DOCUMENTATION
-- ============================================================================

COMMENT ON TABLE findings IS 'Core agent output - risk signals, opportunities, and recommendations';
COMMENT ON TABLE agent_runs IS 'Tracks execution of agent processing runs';
COMMENT ON TABLE decision_traces IS 'Full audit trail of agent decisions for debugging and learning';
COMMENT ON TABLE feedback_log IS 'User feedback on findings for continuous improvement';
COMMENT ON TABLE workspace_guidelines IS 'Learned rules per workspace from user feedback';
COMMENT ON COLUMN findings.confidence_tier IS 'high (>=0.75): auto-surface, medium (0.50-0.74): needs review, low (<0.50): hidden';
COMMENT ON COLUMN decision_traces.input_snapshot IS 'L1 signals at decision time for reproducibility';
COMMENT ON COLUMN decision_traces.user_feedback IS '-1=rejected, 0=ignored, 1=accepted';
COMMENT ON COLUMN workspace_guidelines.source_traces IS 'Decision traces that led to this learned rule';
-- ============================================================================
-- STEP 6: HELPER FUNCTIONS
-- ============================================================================

-- Function to atomically increment agent run progress
CREATE OR REPLACE FUNCTION increment_agent_run_progress(
    p_run_id UUID,
    p_records INTEGER DEFAULT 0,
    p_findings INTEGER DEFAULT 0
)
RETURNS void AS $$
BEGIN
    UPDATE agent_runs
    SET
        records_processed = records_processed + p_records,
        findings_created = findings_created + p_findings
    WHERE id = p_run_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
