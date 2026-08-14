// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getDefaultInsight, assembleInsights, resolveRunState } from './agent-states.js';

describe('resolveRunState', () => {
  it('returns "running" when any config has a running status', () => {
    const configs = [{ id: 'c1' }, { id: 'c2' }];
    const map = new Map<string, { status: string; created_at: string }>([
      ['c1', { status: 'completed', created_at: '2025-01-01T00:00:00Z' }],
      ['c2', { status: 'running', created_at: '2025-01-02T00:00:00Z' }],
    ]);

    expect(resolveRunState(configs, map)).toBe('running');
  });

  it('returns "pending" when any config is pending and none are running', () => {
    const configs = [{ id: 'c1' }, { id: 'c2' }];
    const map = new Map<string, { status: string; created_at: string }>([
      ['c1', { status: 'completed', created_at: '2025-01-01T00:00:00Z' }],
      ['c2', { status: 'pending', created_at: '2025-01-02T00:00:00Z' }],
    ]);

    expect(resolveRunState(configs, map)).toBe('pending');
  });

  it('returns "failed" when the most recent run has failed status', () => {
    const configs = [{ id: 'c1' }, { id: 'c2' }];
    const map = new Map<string, { status: string; created_at: string }>([
      ['c1', { status: 'completed', created_at: '2025-01-01T00:00:00Z' }],
      ['c2', { status: 'failed', created_at: '2025-01-03T00:00:00Z' }],
    ]);

    expect(resolveRunState(configs, map)).toBe('failed');
  });

  it('returns "idle" when all configs have completed status', () => {
    const configs = [{ id: 'c1' }, { id: 'c2' }];
    const map = new Map<string, { status: string; created_at: string }>([
      ['c1', { status: 'completed', created_at: '2025-01-01T00:00:00Z' }],
      ['c2', { status: 'completed', created_at: '2025-01-02T00:00:00Z' }],
    ]);

    expect(resolveRunState(configs, map)).toBe('idle');
  });

  it('returns "idle" when the run state map is empty', () => {
    const configs = [{ id: 'c1' }, { id: 'c2' }];
    const map = new Map<string, { status: string; created_at: string }>();

    expect(resolveRunState(configs, map)).toBe('idle');
  });

  it('returns "idle" when configs array is empty', () => {
    const map = new Map<string, { status: string; created_at: string }>([
      ['c1', { status: 'failed', created_at: '2025-01-01T00:00:00Z' }],
    ]);

    expect(resolveRunState([], map)).toBe('idle');
  });

  it('running takes priority over pending and failed', () => {
    const configs = [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }];
    const map = new Map<string, { status: string; created_at: string }>([
      ['c1', { status: 'failed', created_at: '2025-01-01T00:00:00Z' }],
      ['c2', { status: 'pending', created_at: '2025-01-02T00:00:00Z' }],
      ['c3', { status: 'running', created_at: '2025-01-03T00:00:00Z' }],
    ]);

    expect(resolveRunState(configs, map)).toBe('running');
  });

  it('pending takes priority over failed', () => {
    const configs = [{ id: 'c1' }, { id: 'c2' }];
    const map = new Map<string, { status: string; created_at: string }>([
      ['c1', { status: 'failed', created_at: '2025-01-03T00:00:00Z' }],
      ['c2', { status: 'pending', created_at: '2025-01-01T00:00:00Z' }],
    ]);

    expect(resolveRunState(configs, map)).toBe('pending');
  });

  it('does not return "failed" if the failed run is not the most recent', () => {
    const configs = [{ id: 'c1' }, { id: 'c2' }];
    const map = new Map<string, { status: string; created_at: string }>([
      ['c1', { status: 'failed', created_at: '2025-01-01T00:00:00Z' }],
      ['c2', { status: 'completed', created_at: '2025-01-05T00:00:00Z' }],
    ]);

    // The most recent run (c2) is completed, so idle
    expect(resolveRunState(configs, map)).toBe('idle');
  });
});

describe('getDefaultInsight', () => {
  it('returns pipeline-healthy message for deal_guardian with 0 findings', () => {
    expect(getDefaultInsight('active_deal_guardian', 0)).toBe(
      'No active deal findings - pipeline looks healthy'
    );
  });

  it('returns engagement-healthy message for lead_monitor with 0 findings', () => {
    expect(getDefaultInsight('active_lead_monitor', 0)).toBe(
      'No active lead findings - engagement looks healthy'
    );
  });

  it('returns no-opportunities message for deal_resurrection with 0 findings', () => {
    expect(getDefaultInsight('deal_resurrection', 0)).toContain(
      'No resurrection opportunities detected yet'
    );
    expect(getDefaultInsight('deal_resurrection', 0)).toContain('closed deals');
  });

  it('returns no-opportunities message for lead_resurrection with 0 findings', () => {
    expect(getDefaultInsight('lead_resurrection', 0)).toContain(
      'No resurrection opportunities detected yet'
    );
    expect(getDefaultInsight('lead_resurrection', 0)).toContain('cold leads');
  });

  it('returns generic message for unknown agent type with 0 findings', () => {
    expect(getDefaultInsight('unknown_type', 0)).toBe('No insights available');
  });

  it('returns plural findings count when > 1', () => {
    expect(getDefaultInsight('active_deal_guardian', 5)).toBe('5 active findings to review');
  });

  it('returns singular finding count when exactly 1', () => {
    expect(getDefaultInsight('active_deal_guardian', 1)).toBe('1 active finding to review');
  });
});

describe('assembleInsights', () => {
  it('returns the stored insight text from the highest priority config', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text: 'Low priority insight',
        top_insight_priority: 'low',
        configuration: { is_active: true },
      },
      {
        id: 'c2',
        top_insight_text: 'High priority insight',
        top_insight_priority: 'high',
        configuration: { is_active: true },
      },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 5);
    // Multi-pipeline: concatenates both, highest priority first
    expect(result.text).toContain('High priority insight');
    expect(result.priority).toBe('high');
  });

  it('falls back to default insight when no config has top_insight_text', () => {
    const configs = [
      { id: 'c1', top_insight_text: null, top_insight_priority: null, configuration: {} },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 0);
    expect(result.text).toBe('No active deal findings - pipeline looks healthy');
    expect(result.priority).toBe('low');
  });

  it('handles undefined priority as low', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text: 'Some insight',
        top_insight_priority: undefined,
        configuration: { is_active: true },
      },
      {
        id: 'c2',
        top_insight_text: 'Better insight',
        top_insight_priority: 'medium',
        configuration: { is_active: true },
      },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 3);
    // Multi-pipeline: medium comes first, then low
    expect(result.text).toContain('Better insight');
    expect(result.priority).toBe('medium');
  });

  it('uses default insight with findings count when configs have no text', () => {
    const configs = [
      { id: 'c1', configuration: {} },
      { id: 'c2', configuration: {} },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 7);
    expect(result.text).toBe('7 active findings to review');
  });

  it('returns single insight text as-is for single-config agents', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text: 'Lead engagement insight',
        top_insight_priority: 'medium',
        configuration: { is_active: true },
      },
    ];

    const result = assembleInsights(configs, 'active_lead_monitor', 3);
    expect(result.text).toBe('Lead engagement insight');
    expect(result.priority).toBe('medium');
  });

  it('skips configs without text even if they have higher priority', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text: null,
        top_insight_priority: 'high',
        configuration: { is_active: true },
      },
      {
        id: 'c2',
        top_insight_text: 'Has text',
        top_insight_priority: 'low',
        configuration: { is_active: true },
      },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 3);
    expect(result.text).toBe('Has text');
    expect(result.priority).toBe('low');
  });

  // --- New test cases for assembleInsights improvements ---

  it('filters out disabled configs (is_active: false)', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text: 'Stale insight from disabled pipeline',
        top_insight_priority: 'high',
        configuration: { is_active: false },
      },
      {
        id: 'c2',
        top_insight_text: 'Fresh insight from active pipeline',
        top_insight_priority: 'medium',
        configuration: { is_active: true },
      },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 5);
    expect(result.text).toBe('Fresh insight from active pipeline');
    expect(result.priority).toBe('medium');
    // The disabled config's high-priority insight should NOT win
    expect(result.text).not.toContain('Stale insight');
  });

  it('falls back to default when all configs are disabled', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text: 'Disabled insight',
        top_insight_priority: 'high',
        configuration: { is_active: false },
      },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 3);
    expect(result.text).toBe('3 active findings to review');
    expect(result.priority).toBe('low');
  });

  it('uses recency as tiebreak when priorities are equal', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text: 'Older insight',
        top_insight_priority: 'medium',
        last_insight_computed_at: '2025-01-01T00:00:00Z',
        configuration: { is_active: true },
      },
      {
        id: 'c2',
        top_insight_text: 'Newer insight',
        top_insight_priority: 'medium',
        last_insight_computed_at: '2025-01-05T00:00:00Z',
        configuration: { is_active: true },
      },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 3);
    // Both are medium priority, but newer comes first in multi-pipeline concatenation
    expect(result.text.startsWith('Newer insight')).toBe(true);
  });

  it('concatenates multi-pipeline insights with double newline separator', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text:
          'Sales Pipeline\nCompetitor activity detected\n\u2022 Acme Corp showing interest',
        top_insight_priority: 'high',
        last_insight_computed_at: '2025-01-05T00:00:00Z',
        configuration: { is_active: true },
      },
      {
        id: 'c2',
        top_insight_text:
          'Renewal Pipeline\nPipeline velocity slowed\n\u2022 BigCo renewal stalled',
        top_insight_priority: 'medium',
        last_insight_computed_at: '2025-01-04T00:00:00Z',
        configuration: { is_active: true },
      },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 10);
    expect(result.text).toContain('Sales Pipeline');
    expect(result.text).toContain('Renewal Pipeline');
    expect(result.text).toContain('\n\n');
    expect(result.priority).toBe('high');
  });

  it('handles null last_insight_computed_at gracefully', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text: 'No timestamp insight',
        top_insight_priority: 'medium',
        last_insight_computed_at: null,
        configuration: { is_active: true },
      },
      {
        id: 'c2',
        top_insight_text: 'Has timestamp insight',
        top_insight_priority: 'medium',
        last_insight_computed_at: '2025-01-05T00:00:00Z',
        configuration: { is_active: true },
      },
    ];

    const result = assembleInsights(configs, 'active_deal_guardian', 3);
    // The one with a timestamp should sort first (non-null > null = epoch 0)
    expect(result.text.startsWith('Has timestamp insight')).toBe(true);
  });

  it('treats configs without configuration field as active', () => {
    const configs = [
      {
        id: 'c1',
        top_insight_text: 'Legacy config insight',
        top_insight_priority: 'medium',
      },
    ];

    const result = assembleInsights(configs, 'active_lead_monitor', 3);
    // No configuration field means is_active !== false, so it's included
    expect(result.text).toBe('Legacy config insight');
  });
});
