-- Migration Zero: Bootstrap foundational tables
-- ================================================
-- These tables were created before the migration system was adopted.
-- This file ensures Supabase branches can replay the full schema from scratch.
-- Must run BEFORE 20260120000000_agent_architecture.sql.
--
-- Tables bootstrapped (14):
--   workspaces, users, integrations, deals, leads,
--   agent_configurations, agent_rules, activities, activity_types,
--   teams, workspace_settings, workspace_usage, crm_attributes,
--   segments (deprecated, dropped in 20260206000000)
--
-- Also creates:
--   - Extensions: uuid-ossp, pgcrypto
--   - Enum types: user_role, user_status
--   - A compatibility view: workspace_users (used by early RLS policies,
--     later replaced by is_workspace_member() in migration 20260222000004)

-- ============================================================================
-- EXTENSIONS
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;

-- ============================================================================
-- ENUM TYPES
-- ============================================================================
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('admin', 'manager', 'rep', 'observer', 'super_admin');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE user_status AS ENUM ('active', 'invited', 'shadow', 'disabled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- 1. workspaces (no FK dependencies)
-- ============================================================================
CREATE TABLE workspaces (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    record_limit INTEGER DEFAULT 50000,
    currency VARCHAR(3) NOT NULL DEFAULT 'INR',
    timezone TEXT DEFAULT 'Asia/Kolkata',
    utc_offset TEXT,
    active_agent_limit INTEGER DEFAULT 5000,
    resurrection_limit INTEGER DEFAULT 2000
);

-- ============================================================================
-- 2. users (FK → workspaces, self-ref manager_id)
-- ============================================================================
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    auth_user_id UUID,
    crm_id TEXT,
    email TEXT NOT NULL,
    full_name TEXT,
    avatar_url TEXT,
    role user_role DEFAULT 'rep',
    status user_status DEFAULT 'shadow',
    team_name TEXT,
    manager_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    last_active_at TIMESTAMPTZ,
    primary_team_id TEXT,
    secondary_team_ids TEXT[],
    shadow_metadata JSONB DEFAULT '{}'::jsonb,
    team TEXT,
    daily_briefing_enabled BOOLEAN NOT NULL DEFAULT true,
    daily_briefing_time TEXT NOT NULL DEFAULT '09:00',
    weekly_summary_enabled BOOLEAN NOT NULL DEFAULT true,
    daily_briefing_last_sent_at TIMESTAMPTZ
);

-- users unique constraints
-- NOTE: users_workspace_email_unique is NOT created here.
-- Migration 20260206000003 adds it as a case-insensitive unique index.
-- NOTE: users_auth_user_id_unique is NOT created here.
-- Migration 20260206000002 adds it explicitly (with dedup logic).
CREATE UNIQUE INDEX users_crm_id_key ON users (workspace_id, crm_id);

-- users check constraints
ALTER TABLE users ADD CONSTRAINT users_daily_briefing_time_format_check
    CHECK (daily_briefing_time ~ '^([01][0-9]|2[0-3]):([0-5][0-9])$');

-- users indexes
CREATE INDEX idx_users_role ON users (role);
CREATE INDEX idx_users_team ON users (workspace_id, team) WHERE team IS NOT NULL;

-- ============================================================================
-- 3. integrations (FK → workspaces)
-- ============================================================================
CREATE TABLE integrations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id),
    provider TEXT NOT NULL,
    category TEXT,
    remote_id TEXT,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    expires_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ DEFAULT now(),
    is_active BOOLEAN NOT NULL DEFAULT true,
    token_version INTEGER NOT NULL DEFAULT 0
);

-- integrations unique constraints
ALTER TABLE integrations ADD CONSTRAINT unique_workspace_integration UNIQUE (workspace_id);
ALTER TABLE integrations ADD CONSTRAINT integrations_workspace_provider_key UNIQUE (workspace_id, provider);
ALTER TABLE integrations ADD CONSTRAINT integrations_workspace_id_provider_remote_id_key UNIQUE (workspace_id, provider, remote_id);

-- ============================================================================
-- 4. deals (FK → workspaces)
-- ============================================================================
CREATE TABLE deals (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    crm_id TEXT NOT NULL,
    deal_name TEXT,
    amount NUMERIC(15,2),
    stage TEXT,
    pipeline TEXT,
    close_date TIMESTAMPTZ,
    owner_id TEXT,
    created_at TIMESTAMPTZ,
    stage_changed_at TIMESTAMPTZ,
    last_activity_at TIMESTAMPTZ,
    last_human_activity_at TIMESTAMPTZ,
    next_task_at TIMESTAMPTZ,
    associated_contact_ids JSONB DEFAULT '[]'::jsonb,
    is_active_sync BOOLEAN DEFAULT false,
    amount_changed_at TIMESTAMPTZ,
    close_date_changed_at TIMESTAMPTZ,
    close_date_push_count INTEGER DEFAULT 0,
    pipeline_changed_at TIMESTAMPTZ,
    crm_record_url TEXT,
    last_modified_at TIMESTAMPTZ,
    segment_tags JSONB DEFAULT '[]'::jsonb
);

-- deals unique constraints
ALTER TABLE deals ADD CONSTRAINT deals_crm_id_workspace_id_key UNIQUE (crm_id, workspace_id);

-- deals indexes
CREATE INDEX idx_deals_workspace ON deals (workspace_id);
CREATE INDEX idx_deals_stage ON deals (workspace_id, stage);
CREATE INDEX idx_deals_active_sync ON deals (workspace_id, is_active_sync) WHERE is_active_sync = true;
CREATE INDEX idx_deals_last_human ON deals (workspace_id, last_human_activity_at);
CREATE INDEX idx_deals_owner_id ON deals (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX idx_deals_pipeline_stage ON deals (workspace_id, pipeline, stage) WHERE is_active_sync = true;

-- ============================================================================
-- 5. leads (FK → workspaces)
-- ============================================================================
CREATE TABLE leads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    crm_id TEXT NOT NULL,
    first_name TEXT,
    last_name TEXT,
    email TEXT,
    phone TEXT,
    company_name TEXT,
    status TEXT,
    source TEXT,
    owner_id TEXT,
    employee_count TEXT,
    created_at TIMESTAMPTZ,
    assigned_at TIMESTAMPTZ,
    stage_changed_at TIMESTAMPTZ,
    last_activity_at TIMESTAMPTZ,
    last_human_activity_at TIMESTAMPTZ,
    next_task_at TIMESTAMPTZ,
    last_marketing_activity_at TIMESTAMPTZ,
    full_name TEXT,
    is_active_lead BOOLEAN DEFAULT false,
    is_deal_associated BOOLEAN DEFAULT false,
    lifecyclestage TEXT,
    crm_record_url TEXT,
    last_modified_at TIMESTAMPTZ,
    segment_tags JSONB DEFAULT '[]'::jsonb
);

-- leads unique constraints
ALTER TABLE leads ADD CONSTRAINT leads_crm_id_workspace_id_key UNIQUE (crm_id, workspace_id);

-- leads indexes
CREATE INDEX idx_leads_workspace ON leads (workspace_id);
CREATE INDEX idx_leads_stage ON leads (workspace_id, status);
CREATE INDEX idx_leads_last_activity ON leads (workspace_id, last_activity_at);
CREATE INDEX idx_leads_owner_id ON leads (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX idx_leads_active_lead ON leads (workspace_id) WHERE is_active_lead = true;
CREATE INDEX idx_leads_deal_associated ON leads (workspace_id) WHERE is_deal_associated = true;
CREATE INDEX idx_leads_any_active ON leads (workspace_id) WHERE is_active_lead = true OR is_deal_associated = true;

-- ============================================================================
-- 6. agent_configurations (FK → workspaces)
-- ============================================================================
CREATE TABLE agent_configurations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    agent_type TEXT NOT NULL,
    pipeline_id TEXT,
    stage_id TEXT,
    configuration JSONB DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT now(),
    signals_to_watch JSONB DEFAULT '[]'::jsonb,
    top_insight_text TEXT,
    top_insight_priority TEXT,
    last_insight_computed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- agent_configurations unique constraints
ALTER TABLE agent_configurations ADD CONSTRAINT unique_agent_pipeline_config
    UNIQUE (workspace_id, agent_type, pipeline_id);

-- agent_configurations check constraints
ALTER TABLE agent_configurations ADD CONSTRAINT agent_configurations_top_insight_priority_check
    CHECK (top_insight_priority IS NULL OR top_insight_priority = ANY (ARRAY['high', 'medium', 'low']));

-- ============================================================================
-- 6b. agent_rules (FK → workspaces, agent_configurations)
-- ============================================================================
-- Renamed to active_agent_rules by migration 20260128000000.
CREATE TABLE agent_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    agent_id UUID REFERENCES agent_configurations(id) ON DELETE CASCADE,
    rule_type TEXT NOT NULL,
    target_status_or_stage TEXT NOT NULL,
    pipeline_id TEXT,
    time_in_stage_value INTEGER,
    time_in_stage_unit TEXT DEFAULT 'days',
    activity_count INTEGER,
    activity_operator TEXT,
    activity_scope TEXT DEFAULT 'all_human',
    activity_type_filters TEXT[],
    activity_window_basis TEXT DEFAULT 'since_last_stage_change',
    activity_window_value INTEGER,
    activity_window_unit TEXT,
    check_future_task BOOLEAN DEFAULT false,
    overdue_task_value INTEGER,
    overdue_task_unit TEXT DEFAULT 'days',
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- agent_rules check constraints (uses original values; fixed by migration 20260311000001)
ALTER TABLE agent_rules ADD CONSTRAINT agent_rules_activity_operator_check
    CHECK (activity_operator = ANY (ARRAY['eq'::text, 'gt'::text, 'lt'::text]));

-- agent_rules indexes
CREATE INDEX idx_agent_rules_workspace ON agent_rules(workspace_id);
CREATE INDEX idx_agent_rules_agent ON agent_rules(agent_id);

-- ============================================================================
-- 7. activity_types (FK → workspaces)
-- ============================================================================
CREATE TABLE activity_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id),
    activity_schema_key TEXT NOT NULL,
    label TEXT NOT NULL,
    is_human BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT now(),
    activity_category TEXT,
    integration_name TEXT,
    data_type TEXT,
    options JSONB,
    is_filterable BOOLEAN NOT NULL DEFAULT false
);

-- activity_types unique constraints
ALTER TABLE activity_types ADD CONSTRAINT activity_types_workspace_key_unique
    UNIQUE (workspace_id, activity_schema_key);

-- ============================================================================
-- 8. activities (FK → workspaces, deals, leads, activity_types)
-- ============================================================================
CREATE TABLE activities (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    lead_id UUID REFERENCES leads(id) ON DELETE CASCADE,
    deal_id UUID REFERENCES deals(id) ON DELETE CASCADE,
    activity_category TEXT NOT NULL,
    activity_direction TEXT,
    activity_notes TEXT,
    activity_timestamp TIMESTAMPTZ NOT NULL,
    metadata JSONB DEFAULT '{}'::jsonb,
    integration_name TEXT,
    activity_schema_key TEXT,
    activity_type_id UUID REFERENCES activity_types(id) ON DELETE SET NULL,
    semantic_tags JSONB DEFAULT '[]'::jsonb,
    analyzed_at TIMESTAMPTZ
);

-- activities unique constraints
CREATE UNIQUE INDEX activities_workspace_schema_key_unique
    ON activities (workspace_id, activity_schema_key);

-- activities indexes
CREATE INDEX idx_activities_deal ON activities (deal_id);
CREATE INDEX idx_activities_lead ON activities (lead_id);
CREATE INDEX idx_activities_activity_type ON activities (activity_type_id);
CREATE INDEX idx_activities_type_id ON activities (activity_type_id);
CREATE INDEX idx_activities_occurred ON activities (activity_timestamp);
CREATE INDEX idx_activities_deal_unanalyzed ON activities (deal_id, analyzed_at)
    WHERE analyzed_at IS NULL AND activity_notes IS NOT NULL;
CREATE INDEX idx_activities_unanalyzed ON activities (lead_id, analyzed_at)
    WHERE analyzed_at IS NULL AND activity_notes IS NOT NULL;

-- Also add the second FK constraint that exists in production
ALTER TABLE activities ADD CONSTRAINT fk_activity_type
    FOREIGN KEY (activity_type_id) REFERENCES activity_types(id);

-- ============================================================================
-- 9. teams (FK → workspaces)
-- ============================================================================
CREATE TABLE teams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id),
    crm_id TEXT NOT NULL,
    name TEXT NOT NULL,
    parent_team_id TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- teams unique constraints
ALTER TABLE teams ADD CONSTRAINT teams_workspace_id_crm_id_key UNIQUE (workspace_id, crm_id);

-- ============================================================================
-- 10. workspace_settings (PK = workspace_id, FK → workspaces)
-- ============================================================================
CREATE TABLE workspace_settings (
    workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    competitor_keywords JSONB DEFAULT '[]'::jsonb,
    general_settings JSONB DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT now(),
    initial_sync_status TEXT DEFAULT 'not_started',
    initial_sync_job_id TEXT,
    initial_sync_started_at TIMESTAMPTZ,
    initial_sync_completed_at TIMESTAMPTZ,
    onboarding_cache JSONB,
    onboarding_step TEXT DEFAULT 'connect_crm',
    onboarding_selections JSONB,
    last_nightly_sync_at TIMESTAMPTZ,
    onboarding_email_sent_at TIMESTAMPTZ,
    initial_sync_invocation_token_hash TEXT
);

-- workspace_settings unique constraints
-- NOTE: workspace_settings_workspace_id_unique is NOT created here.
-- Migration 20260206000002 adds it explicitly (with dedup logic).

-- workspace_settings check constraints
ALTER TABLE workspace_settings ADD CONSTRAINT workspace_settings_onboarding_step_check
    CHECK (onboarding_step = ANY (ARRAY['connect_crm', 'import_scope', 'risk_calibration', 'completed']));

-- workspace_settings indexes
CREATE INDEX idx_workspace_settings_onboarding_step ON workspace_settings (onboarding_step);

-- ============================================================================
-- 11. workspace_usage (FK → workspaces)
-- ============================================================================
CREATE TABLE workspace_usage (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    active_agent_unique_records INTEGER DEFAULT 0,
    resurrection_run_records INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- workspace_usage unique constraints
ALTER TABLE workspace_usage ADD CONSTRAINT unique_workspace_period
    UNIQUE (workspace_id, period_start);

-- workspace_usage indexes
CREATE INDEX idx_workspace_usage_lookup ON workspace_usage (workspace_id, period_start DESC);

-- ============================================================================
-- 12. crm_attributes (FK → workspaces)
-- ============================================================================
CREATE TABLE crm_attributes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id),
    resource_type TEXT NOT NULL,
    attribute_schema_key TEXT NOT NULL,
    attribute_label TEXT NOT NULL,
    data_type TEXT NOT NULL,
    options JSONB,
    created_at TIMESTAMPTZ DEFAULT now(),
    integration_name TEXT NOT NULL DEFAULT 'hubspot',
    is_filterable BOOLEAN DEFAULT false,
    supported_operators JSONB,
    is_onboarding_visible BOOLEAN NOT NULL DEFAULT false,
    onboarding_operators JSONB
);

-- crm_attributes unique constraints
ALTER TABLE crm_attributes ADD CONSTRAINT crm_attributes_unique_composite
    UNIQUE (workspace_id, integration_name, resource_type, attribute_schema_key);

-- ============================================================================
-- 13. segments (FK → workspaces) — DEPRECATED, dropped in 20260206000000
-- ============================================================================
-- This table was never used in production (0 rows) and is dropped by a later
-- migration. It is included here only so that migration 20260121000000
-- (add_archive_columns) can ALTER it without error during branch replay.
CREATE TABLE segments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- ============================================================================
-- COMPATIBILITY VIEW: workspace_users
-- ============================================================================
-- The first migration (20260120000000_agent_architecture) creates RLS policies
-- that reference workspace_users. This view provides compatibility until
-- migration 20260222000004_rls_core_tables replaces those policies with
-- is_workspace_member().
CREATE OR REPLACE VIEW workspace_users AS
SELECT
    id AS user_id,
    workspace_id
FROM users;
