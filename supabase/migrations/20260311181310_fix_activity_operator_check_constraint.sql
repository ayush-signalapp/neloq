-- Fix CHECK constraint on active_agent_rules.activity_operator.
--
-- The original constraint allowed ('eq', 'gt', 'lt'), but migration
-- 20260211140500 canonicalized the stored values to ('eq', 'gte', 'lt').
-- The constraint was never updated to match, causing inserts with the
-- canonical 'gte' value to be rejected.

-- Step 1: Drop the old constraint
ALTER TABLE public.active_agent_rules
  DROP CONSTRAINT agent_rules_activity_operator_check;

-- Step 2: Fix any lingering 'gt' values BEFORE adding the new constraint
UPDATE public.active_agent_rules
SET activity_operator = 'gte'
WHERE activity_operator = 'gt';

-- Step 3: Add the corrected constraint
ALTER TABLE public.active_agent_rules
  ADD CONSTRAINT agent_rules_activity_operator_check
  CHECK (activity_operator = ANY (ARRAY['eq'::text, 'gte'::text, 'lt'::text]));;
