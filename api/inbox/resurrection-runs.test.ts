// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mapAgentRunStatusToUi, generateDefaultBullets } from './resurrection-runs.js';

describe('mapAgentRunStatusToUi', () => {
  it('maps "pending" to "running"', () => {
    expect(mapAgentRunStatusToUi('pending')).toBe('running');
  });

  it('maps "running" to "running"', () => {
    expect(mapAgentRunStatusToUi('running')).toBe('running');
  });

  it('maps "failed" to "failed"', () => {
    expect(mapAgentRunStatusToUi('failed')).toBe('failed');
  });

  it('maps "completed" to "completed"', () => {
    expect(mapAgentRunStatusToUi('completed')).toBe('completed');
  });

  it('maps undefined to "completed" (fallback)', () => {
    expect(mapAgentRunStatusToUi(undefined)).toBe('completed');
  });

  it('maps unknown string to "completed" (fallback)', () => {
    expect(mapAgentRunStatusToUi('cancelled')).toBe('completed');
  });
});

describe('generateDefaultBullets', () => {
  it('returns no-opportunities message when count is 0', () => {
    const result = generateDefaultBullets('deal_resurrection', 0, 0, 'Enterprise');
    expect(result).toEqual(['No opportunities found in this cohort']);
  });

  it('returns no-opportunities message for lead agent with 0 count', () => {
    const result = generateDefaultBullets('lead_resurrection', 0, 0, 'SMB');
    expect(result).toEqual(['No opportunities found in this cohort']);
  });

  it('includes deal count and formatted value for deal_resurrection with value > 0', () => {
    // 500000 / 100000 = 5.0
    const result = generateDefaultBullets('deal_resurrection', 3, 500000, '');
    expect(result).toHaveLength(1);
    expect(result[0]).toContain('3 deals');
    expect(result[0]).toContain('₹5.0L');
    expect(result[0]).toContain('re-engagement');
  });

  it('uses no-value fallback for deal_resurrection when totalValue is 0', () => {
    const result = generateDefaultBullets('deal_resurrection', 2, 0, '');
    expect(result).toHaveLength(1);
    expect(result[0]).toContain('2 closed deals');
    expect(result[0]).toContain('potential re-engagement');
  });

  it('returns cold-leads message for lead_resurrection', () => {
    const result = generateDefaultBullets('lead_resurrection', 4, 0, '');
    expect(result).toHaveLength(1);
    expect(result[0]).toContain('4 cold leads');
    expect(result[0]).toContain('renewed interest');
  });

  it('adds segment analysis bullet when segment is non-empty', () => {
    const result = generateDefaultBullets('deal_resurrection', 3, 500000, 'Enterprise');
    expect(result).toHaveLength(2);
    expect(result[1]).toContain('enterprise'); // lowercased
    expect(result[1]).toContain('revival signals');
  });

  it('omits segment bullet when segment is empty', () => {
    const result = generateDefaultBullets('deal_resurrection', 3, 500000, '');
    expect(result).toHaveLength(1);
  });

  it('formats large values correctly', () => {
    // 12345678 / 100000 = 123.5
    const result = generateDefaultBullets('deal_resurrection', 1, 12345678, '');
    expect(result[0]).toContain('₹123.5L');
  });

  it('formats small values correctly', () => {
    // 50000 / 100000 = 0.5
    const result = generateDefaultBullets('deal_resurrection', 1, 50000, '');
    expect(result[0]).toContain('₹0.5L');
  });
});
