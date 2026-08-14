-- COALESCE upsert for activities table
--
-- Used by initial sync to preserve dual-linkage (lead_id + deal_id) when
-- activities are discovered from separate contact and deal association loops.
-- Standard upsert overwrites all columns; this preserves existing non-null
-- lead_id/deal_id values when the incoming row has NULL for that column.
--
-- SECURITY DEFINER: runs with table owner privileges so RLS is bypassed.
-- Callers must validate workspace_id before invoking.

CREATE OR REPLACE FUNCTION upsert_activities_with_coalesce(p_activities jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  affected integer;
BEGIN
  INSERT INTO activities (
    workspace_id, lead_id, deal_id, activity_category,
    activity_schema_key, activity_type_id, activity_timestamp,
    activity_direction, activity_notes, integration_name, metadata
  )
  SELECT
    (x->>'workspace_id')::uuid,
    (x->>'lead_id')::uuid,
    (x->>'deal_id')::uuid,
    x->>'activity_category',
    x->>'activity_schema_key',
    (x->>'activity_type_id')::uuid,
    (x->>'activity_timestamp')::timestamptz,
    x->>'activity_direction',
    x->>'activity_notes',
    x->>'integration_name',
    COALESCE(x->'metadata', '{}'::jsonb)
  FROM jsonb_array_elements(p_activities) AS x
  ON CONFLICT (workspace_id, activity_schema_key)
  DO UPDATE SET
    lead_id = COALESCE(EXCLUDED.lead_id, activities.lead_id),
    deal_id = COALESCE(EXCLUDED.deal_id, activities.deal_id),
    activity_category = EXCLUDED.activity_category,
    activity_type_id = COALESCE(EXCLUDED.activity_type_id, activities.activity_type_id),
    activity_timestamp = EXCLUDED.activity_timestamp,
    activity_direction = EXCLUDED.activity_direction,
    activity_notes = EXCLUDED.activity_notes,
    integration_name = EXCLUDED.integration_name,
    metadata = EXCLUDED.metadata;

  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$$;
