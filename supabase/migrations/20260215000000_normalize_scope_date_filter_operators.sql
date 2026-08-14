-- Normalize legacy scope date_filters to canonical symbolic operators.
-- Converts missing/GTE operators to last_n_days and ensures duration_days is set.

UPDATE agent_configurations
SET configuration = jsonb_set(
  configuration,
  '{scope,date_filters}',
  (
    SELECT jsonb_agg(
      CASE
        WHEN (elem->>'operator') IS NULL OR UPPER(elem->>'operator') = 'GTE'
          THEN jsonb_strip_nulls(
            (elem - 'operator' - 'value' - 'value_end')
            || jsonb_build_object(
              'operator', 'last_n_days',
              'duration_days', COALESCE(NULLIF(elem->>'duration_days', '')::int, 30)
            )
          )
        ELSE elem
      END
      ORDER BY ord
    )
    FROM jsonb_array_elements(COALESCE(configuration #> '{scope,date_filters}', '[]'::jsonb))
      WITH ORDINALITY AS t(elem, ord)
  ),
  true
)
WHERE configuration ? 'scope'
  AND jsonb_typeof(configuration #> '{scope,date_filters}') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(configuration #> '{scope,date_filters}') AS e
    WHERE (e->>'operator') IS NULL OR UPPER(e->>'operator') = 'GTE'
  );
