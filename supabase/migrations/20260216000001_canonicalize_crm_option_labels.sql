-- Canonicalize crm_attributes.options entries to use `label` instead of `attribute_label`.
-- This migration rewrites option objects in-place for all array-based options.

UPDATE crm_attributes AS ca
SET options = normalized.options
FROM (
  SELECT
    id,
    jsonb_agg(
      CASE
        WHEN jsonb_typeof(entry.option_item) = 'object' THEN
          (
            CASE
              WHEN entry.option_item ? 'label' THEN entry.option_item
              ELSE jsonb_set(
                entry.option_item,
                '{label}',
                to_jsonb(
                  COALESCE(
                    entry.option_item->>'attribute_label',
                    entry.option_item->>'value',
                    ''
                  )
                ),
                true
              )
            END
          ) - 'attribute_label'
        ELSE entry.option_item
      END
      ORDER BY entry.ordinality
    ) AS options
  FROM crm_attributes,
       LATERAL jsonb_array_elements(options) WITH ORDINALITY AS entry(option_item, ordinality)
  WHERE options IS NOT NULL
    AND jsonb_typeof(options) = 'array'
  GROUP BY id
) AS normalized
WHERE ca.id = normalized.id;
