-- Normalize stored activity operators in active_agent_rules to canonical values.
-- Canonical contract:
--   eq  = equal to
--   gte = greater than or equal
--   lt  = less than

UPDATE active_agent_rules
SET activity_operator = CASE
  WHEN lower(activity_operator) IN ('gt', 'gte', 'greater_than', 'greater_than_or_equal') THEN 'gte'
  WHEN lower(activity_operator) IN ('lt', 'lte', 'less_than', 'less_than_or_equal') THEN 'lt'
  WHEN lower(activity_operator) IN ('eq', 'equals', 'is') THEN 'eq'
  ELSE activity_operator
END
WHERE activity_operator IS NOT NULL
  AND lower(activity_operator) IN (
    'gt', 'gte', 'greater_than', 'greater_than_or_equal',
    'lt', 'lte', 'less_than', 'less_than_or_equal',
    'eq', 'equals', 'is'
  );
