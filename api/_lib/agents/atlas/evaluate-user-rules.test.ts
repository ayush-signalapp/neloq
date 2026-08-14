import { describe, expect, it } from 'vitest';
import { evaluateUserRulesForDeal } from './evaluate-user-rules.js';

function createSupabaseRulesMock(rules: any[]) {
  const result = { data: rules, error: null };
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
  };

  return {
    from: () => builder,
  };
}

// Canonical DB values are 'gte' | 'lt' | 'eq'. The 'gt' variant is accepted
// here only to test backward-compatible evaluation of legacy rows.
function buildActivityRule(operator: 'gte' | 'lt' | 'eq' | 'gt') {
  return {
    id: 'rule-1',
    workspace_id: 'ws-1',
    agent_id: 'agent-1',
    pipeline_id: 'pipeline-1',
    target_status_or_stage: 'appointmentscheduled',
    rule_type: 'stalled',
    time_in_stage_value: null,
    time_in_stage_unit: null,
    activity_count: 4,
    activity_operator: operator,
    activity_scope: 'all_human',
    activity_type_filters: null,
    activity_window_basis: null,
    activity_window_value: null,
    activity_window_unit: null,
    check_future_task: null,
    overdue_task_value: null,
    overdue_task_unit: null,
  };
}

const baseSignals = {
  human_activity_count_since_stage_change: 4,
  email_count_since_stage_change: 0,
  call_count_since_stage_change: 0,
  meeting_count_since_stage_change: 0,
  note_count_since_stage_change: 0,
  task_count_since_stage_change: 0,
  has_future_task: false,
  overdue_task_days: null,
} as any;

describe('Atlas evaluate-user-rules activity operators', () => {
  it('treats gte as inclusive and triggers at threshold boundary', async () => {
    const supabase = createSupabaseRulesMock([buildActivityRule('gte')]);

    const result = await evaluateUserRulesForDeal(
      supabase as any,
      'ws-1',
      'agent-1',
      'pipeline-1',
      'appointmentscheduled',
      baseSignals
    );

    expect(result.riskType).toBe('stalled');
    expect(result.triggeredRules).toHaveLength(1);
    expect(result.explanation).toContain('>=');
  });

  it('keeps strict gt behavior for legacy rows', async () => {
    const supabase = createSupabaseRulesMock([buildActivityRule('gt')]);

    const result = await evaluateUserRulesForDeal(
      supabase as any,
      'ws-1',
      'agent-1',
      'pipeline-1',
      'appointmentscheduled',
      baseSignals
    );

    expect(result.riskType).toBeNull();
    expect(result.triggeredRules).toHaveLength(0);
  });
});
