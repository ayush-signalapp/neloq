-- Migration: Replace segment_tags and is_active_sync with explicit boolean flags
-- Description: Introduces is_active_lead and is_deal_associated for cleaner contact categorization
-- Date: 2026-01-31

-- ============================================================================
-- STEP 1: ADD NEW COLUMNS TO LEADS TABLE
-- ============================================================================

-- is_active_lead: Contact qualifies for Iris "Active Leads" scope
ALTER TABLE leads ADD COLUMN IF NOT EXISTS is_active_lead BOOLEAN DEFAULT false;
-- is_deal_associated: Contact is associated with at least one active deal
ALTER TABLE leads ADD COLUMN IF NOT EXISTS is_deal_associated BOOLEAN DEFAULT false;
COMMENT ON COLUMN leads.is_active_lead IS 'Contact is in Iris Active Leads scope (matches agent_configurations filters)';
COMMENT ON COLUMN leads.is_deal_associated IS 'Contact is associated with at least one active deal (for Atlas context)';
-- ============================================================================
-- STEP 2: CREATE INDEXES FOR EFFICIENT QUERYING
-- ============================================================================

-- Index for Iris queries (Active Leads only)
CREATE INDEX IF NOT EXISTS idx_leads_active_lead
ON leads(workspace_id)
WHERE is_active_lead = true;
-- Index for Atlas deal-associated contact queries
CREATE INDEX IF NOT EXISTS idx_leads_deal_associated
ON leads(workspace_id)
WHERE is_deal_associated = true;
-- Index for nightly sync (either active lead OR deal-associated)
CREATE INDEX IF NOT EXISTS idx_leads_any_active
ON leads(workspace_id)
WHERE is_active_lead = true OR is_deal_associated = true;
-- ============================================================================
-- STEP 3: DROP DEPRECATED COLUMNS FROM LEADS TABLE
-- ============================================================================

-- Drop segment_tags column
ALTER TABLE leads DROP COLUMN IF EXISTS segment_tags;
-- Drop is_active_sync column (replaced by is_active_lead OR is_deal_associated)
ALTER TABLE leads DROP COLUMN IF EXISTS is_active_sync;
-- Drop the old indexes that referenced these columns
DROP INDEX IF EXISTS idx_leads_segment_tags;
DROP INDEX IF EXISTS idx_leads_active_sync;
-- ============================================================================
-- STEP 4: DROP DEPRECATED COLUMNS FROM DEALS TABLE
-- ============================================================================

-- Drop segment_tags column from deals
ALTER TABLE deals DROP COLUMN IF EXISTS segment_tags;
-- Drop the old index
DROP INDEX IF EXISTS idx_deals_segment_tags;
-- Note: Deals table keeps is_active_sync since it's a single flag for deal lifecycle
-- (deal is either in active monitoring scope or not)

-- ============================================================================
-- STEP 5: ADD COMMENT FOR DEALS is_active_sync CLARIFICATION
-- ============================================================================

COMMENT ON COLUMN deals.is_active_sync IS 'Deal is in Atlas Active Deal Guardian scope (matches pipeline/stage filters)';
