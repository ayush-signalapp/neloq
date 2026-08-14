ALTER TABLE public.active_agent_rules DROP CONSTRAINT agent_rules_activity_operator_check;;
UPDATE public.active_agent_rules SET activity_operator = 'gte' WHERE activity_operator = 'gt';;
ALTER TABLE public.active_agent_rules ADD CONSTRAINT agent_rules_activity_operator_check CHECK (activity_operator = ANY (ARRAY['eq'::text, 'gte'::text, 'lt'::text]));;
