-- Migration: Resurrection Snapshot Increment Function
-- Date: 2026-02-05
-- Purpose: Provide atomic increments for resurrection_outcome_snapshots

CREATE OR REPLACE FUNCTION increment_resurrection_snapshot_counters(
    p_agent_run_id UUID,
    p_analyzed INTEGER DEFAULT 0,
    p_opportunities INTEGER DEFAULT 0
)
RETURNS void AS $$
BEGIN
    UPDATE resurrection_outcome_snapshots
    SET
        analyzed_count = analyzed_count + p_analyzed,
        opportunities = opportunities + p_opportunities,
        updated_at = now()
    WHERE agent_run_id = p_agent_run_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
