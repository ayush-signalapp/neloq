-- ============================================
-- Migration: Rename agent_rules and Create resurrection_rule_sets
-- ============================================
-- This migration:
-- 1. Renames agent_rules → active_agent_rules (for Iris/Atlas active monitoring)
-- 2. Creates resurrection_rule_sets table (for Phoenix/Ember resurrection agents)
-- ============================================

-- ============================================
-- PART 1: Rename agent_rules → active_agent_rules
-- ============================================

-- Rename the table
ALTER TABLE agent_rules RENAME TO active_agent_rules;
-- Rename foreign key constraints
ALTER TABLE active_agent_rules
    RENAME CONSTRAINT agent_rules_agent_id_fkey TO active_agent_rules_agent_id_fkey;
ALTER TABLE active_agent_rules
    RENAME CONSTRAINT agent_rules_workspace_id_fkey TO active_agent_rules_workspace_id_fkey;
-- ============================================
-- PART 2: Create resurrection_rule_sets table
-- ============================================

CREATE TABLE IF NOT EXISTS resurrection_rule_sets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    agent_configuration_id UUID NOT NULL REFERENCES agent_configurations(id) ON DELETE CASCADE,

    -- Rule set metadata
    name TEXT NOT NULL,
    is_preset BOOLEAN DEFAULT false,
    preset_id TEXT,                    -- e.g., 'budget-timing-recovery'
    is_modified BOOLEAN DEFAULT false, -- True if preset was customized from defaults
    enabled BOOLEAN DEFAULT true,

    -- Full configuration (JSONB)
    -- Stores ResurrectionRuleSetConfig: semanticFilters, attributeFilters, exclusions
    config JSONB NOT NULL,

    -- Timestamps
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
-- Indexes for efficient queries
CREATE INDEX idx_resurrection_rule_sets_workspace
    ON resurrection_rule_sets(workspace_id);
CREATE INDEX idx_resurrection_rule_sets_agent
    ON resurrection_rule_sets(agent_configuration_id);
CREATE INDEX idx_resurrection_rule_sets_enabled
    ON resurrection_rule_sets(workspace_id, enabled) WHERE enabled = true;
-- Unique constraint: only one instance of each preset per agent configuration
CREATE UNIQUE INDEX idx_resurrection_rule_sets_preset_unique
    ON resurrection_rule_sets(agent_configuration_id, preset_id)
    WHERE preset_id IS NOT NULL;
-- Trigger for auto-updating updated_at timestamp
CREATE TRIGGER update_resurrection_rule_sets_updated_at
    BEFORE UPDATE ON resurrection_rule_sets
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();
