-- Phase 8: Postgres RPC for filtering entities by custom_properties JSONB column
-- Called from query-filtered.ts to resolve entity IDs matching custom attribute filters.
--
-- Design decisions:
--   - neq/not_in include IS NULL guard (NULL != value = NULL in Postgres, not TRUE)
--   - in/not_in use per-value format(%L) quoting (safe against commas in enum values)
--   - between validates value is a 2-element JSON array
--   - Empty p_filters rejected (prevents returning all workspace entities)
--   - Property keys validated against ^[a-z0-9_]+$ (HubSpot schema key format)
--   - Values are safely quoted via format(%L) — Postgres literal quoting with escaping
--   - LIMIT 5001 matches MAX_ENTITY_IDS_PER_FILTER + 1 in TypeScript layer

CREATE OR REPLACE FUNCTION filter_entities_by_custom_properties(
  p_workspace_id UUID,
  p_entity_type TEXT,
  p_filters JSONB
)
RETURNS TABLE(entity_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table TEXT;
  v_sql TEXT;
  v_filter JSONB;
  v_key TEXT;
  v_operator TEXT;
  v_value TEXT;
  v_data_type TEXT;
  v_values TEXT[];
  v_i INT := 0;
  v_in_clause TEXT;
  v_escaped_like TEXT;
BEGIN
  -- Validate entity type
  IF p_entity_type NOT IN ('deal', 'lead') THEN
    RAISE EXCEPTION 'Invalid entity_type: %. Must be deal or lead.', p_entity_type;
  END IF;

  -- Reject empty filters (callers must have at least one condition)
  IF p_filters IS NULL OR jsonb_array_length(p_filters) = 0 THEN
    RAISE EXCEPTION 'p_filters must contain at least one filter condition';
  END IF;

  IF p_entity_type = 'deal' THEN
    v_table := 'deals';
  ELSE
    v_table := 'leads';
  END IF;

  -- Use $1 for workspace_id (the only positional param)
  v_sql := format('SELECT id AS entity_id FROM %I WHERE workspace_id = $1', v_table);

  FOR v_filter IN SELECT * FROM jsonb_array_elements(p_filters)
  LOOP
    v_key := v_filter->>'key';
    v_operator := v_filter->>'operator';
    v_value := v_filter->>'value';
    v_data_type := COALESCE(v_filter->>'data_type', 'string');

    -- Validate key: only lowercase alphanumeric + underscore (HubSpot property name format)
    IF v_key !~ '^[a-z0-9_]+$' THEN
      RAISE EXCEPTION 'Invalid property key: %', v_key;
    END IF;

    v_i := v_i + 1;

    -- Values are inlined via format(%L) which provides safe SQL literal quoting.
    -- This is equivalent to parameterized queries for security — %L escapes
    -- single quotes, backslashes, and NULL values correctly.

    -- ========== NUMERIC TYPE ==========
    CASE v_data_type
      WHEN 'number' THEN
        CASE v_operator
          WHEN 'eq' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::numeric = %L::numeric', v_key, v_value);
          WHEN 'neq' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL OR (custom_properties->>%L)::numeric != %L::numeric)', v_key, v_key, v_value);
          WHEN 'gt' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::numeric > %L::numeric', v_key, v_value);
          WHEN 'gte' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::numeric >= %L::numeric', v_key, v_value);
          WHEN 'lt' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::numeric < %L::numeric', v_key, v_value);
          WHEN 'lte' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::numeric <= %L::numeric', v_key, v_value);
          WHEN 'between' THEN
            IF jsonb_typeof(v_filter->'value') != 'array' OR jsonb_array_length(v_filter->'value') < 2 THEN
              RAISE EXCEPTION 'between operator requires a 2-element array value for key: %', v_key;
            END IF;
            v_sql := v_sql || format(' AND (custom_properties->>%L)::numeric >= %L::numeric', v_key, v_filter->'value'->>0);
            v_sql := v_sql || format(' AND (custom_properties->>%L)::numeric <= %L::numeric', v_key, v_filter->'value'->>1);
          WHEN 'is_empty' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL)', v_key);
          WHEN 'is_not_empty' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NOT NULL)', v_key);
          ELSE
            RAISE EXCEPTION 'Unsupported operator for number: %', v_operator;
        END CASE;

      -- ========== DATE TYPE ==========
      WHEN 'date', 'datetime' THEN
        CASE v_operator
          WHEN 'eq' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::date = %L::date', v_key, v_value);
          WHEN 'gt' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::date > %L::date', v_key, v_value);
          WHEN 'gte' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::date >= %L::date', v_key, v_value);
          WHEN 'lt' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::date < %L::date', v_key, v_value);
          WHEN 'lte' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L)::date <= %L::date', v_key, v_value);
          WHEN 'between' THEN
            IF jsonb_typeof(v_filter->'value') != 'array' OR jsonb_array_length(v_filter->'value') < 2 THEN
              RAISE EXCEPTION 'between operator requires a 2-element array value for key: %', v_key;
            END IF;
            v_sql := v_sql || format(' AND (custom_properties->>%L)::date >= %L::date', v_key, v_filter->'value'->>0);
            v_sql := v_sql || format(' AND (custom_properties->>%L)::date <= %L::date', v_key, v_filter->'value'->>1);
          WHEN 'is_empty' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL)', v_key);
          WHEN 'is_not_empty' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NOT NULL)', v_key);
          ELSE
            RAISE EXCEPTION 'Unsupported operator for date: %', v_operator;
        END CASE;

      -- ========== ENUMERATION TYPE ==========
      WHEN 'enumeration' THEN
        CASE v_operator
          WHEN 'eq' THEN
            v_sql := v_sql || format(' AND custom_properties->>%L = %L', v_key, v_value);
          WHEN 'neq' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL OR custom_properties->>%L != %L)', v_key, v_key, v_value);
          WHEN 'in' THEN
            -- Build IN clause with per-value %L quoting (safe for values containing commas)
            SELECT array_agg(elem::TEXT) INTO v_values FROM jsonb_array_elements_text(v_filter->'value') AS elem;
            v_in_clause := '';
            FOR v_i IN 1..array_length(v_values, 1)
            LOOP
              IF v_i > 1 THEN v_in_clause := v_in_clause || ', '; END IF;
              v_in_clause := v_in_clause || format('%L', v_values[v_i]);
            END LOOP;
            v_sql := v_sql || format(' AND custom_properties->>%L IN (%s)', v_key, v_in_clause);
          WHEN 'not_in' THEN
            SELECT array_agg(elem::TEXT) INTO v_values FROM jsonb_array_elements_text(v_filter->'value') AS elem;
            v_in_clause := '';
            FOR v_i IN 1..array_length(v_values, 1)
            LOOP
              IF v_i > 1 THEN v_in_clause := v_in_clause || ', '; END IF;
              v_in_clause := v_in_clause || format('%L', v_values[v_i]);
            END LOOP;
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL OR custom_properties->>%L NOT IN (%s))', v_key, v_key, v_in_clause);
          WHEN 'is_empty' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL)', v_key);
          WHEN 'is_not_empty' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NOT NULL)', v_key);
          ELSE
            RAISE EXCEPTION 'Unsupported operator for enumeration: %', v_operator;
        END CASE;

      -- ========== TEXT/STRING/BOOLEAN TYPE ==========
      ELSE
        CASE v_operator
          WHEN 'eq' THEN
            v_sql := v_sql || format(' AND custom_properties->>%L = %L', v_key, v_value);
          WHEN 'neq' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL OR custom_properties->>%L != %L)', v_key, v_key, v_value);
          WHEN 'contains' THEN
            -- Escape LIKE metacharacters (%, _, \) before wrapping with wildcards
            v_escaped_like := replace(replace(replace(v_value, '\', '\\'), '%', '\%'), '_', '\_');
            v_sql := v_sql || format(' AND custom_properties->>%L ILIKE %L', v_key, '%' || v_escaped_like || '%');
          WHEN 'not_contains' THEN
            v_escaped_like := replace(replace(replace(v_value, '\', '\\'), '%', '\%'), '_', '\_');
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL OR custom_properties->>%L NOT ILIKE %L)', v_key, v_key, '%' || v_escaped_like || '%');
          WHEN 'in' THEN
            SELECT array_agg(elem::TEXT) INTO v_values FROM jsonb_array_elements_text(v_filter->'value') AS elem;
            v_in_clause := '';
            FOR v_i IN 1..array_length(v_values, 1)
            LOOP
              IF v_i > 1 THEN v_in_clause := v_in_clause || ', '; END IF;
              v_in_clause := v_in_clause || format('%L', v_values[v_i]);
            END LOOP;
            v_sql := v_sql || format(' AND custom_properties->>%L IN (%s)', v_key, v_in_clause);
          WHEN 'not_in' THEN
            SELECT array_agg(elem::TEXT) INTO v_values FROM jsonb_array_elements_text(v_filter->'value') AS elem;
            v_in_clause := '';
            FOR v_i IN 1..array_length(v_values, 1)
            LOOP
              IF v_i > 1 THEN v_in_clause := v_in_clause || ', '; END IF;
              v_in_clause := v_in_clause || format('%L', v_values[v_i]);
            END LOOP;
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL OR custom_properties->>%L NOT IN (%s))', v_key, v_key, v_in_clause);
          WHEN 'is_empty' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NULL)', v_key);
          WHEN 'is_not_empty' THEN
            v_sql := v_sql || format(' AND (custom_properties->>%L IS NOT NULL)', v_key);
          ELSE
            RAISE EXCEPTION 'Unsupported operator for text: %', v_operator;
        END CASE;
    END CASE;
  END LOOP;

  -- Safety limit (matches MAX_ENTITY_IDS_PER_FILTER + 1 in query-filtered.ts)
  v_sql := v_sql || ' LIMIT 5001';

  RETURN QUERY EXECUTE v_sql USING p_workspace_id;
END;
$$;
