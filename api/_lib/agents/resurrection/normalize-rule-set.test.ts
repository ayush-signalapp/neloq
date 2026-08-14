// @vitest-environment node

/**
 * Tests for normalize-rule-set.ts
 *
 * Covers:
 * 1. normalizeRuleSetConfig — main normalization function
 * 2. normalizeActivityField — activity type alias resolution
 * 3. normalizeTimeframe — timeframe alias resolution
 * 4. Operator normalization delegation to shared module
 */

import { describe, expect, it } from 'vitest';
import { normalizeRuleSetConfig } from './normalize-rule-set.js';

// =============================================================================
// normalizeRuleSetConfig
// =============================================================================

describe('normalizeRuleSetConfig', () => {
  it('returns null/undefined input unchanged', () => {
    expect(normalizeRuleSetConfig(null)).toBeNull();
    expect(normalizeRuleSetConfig(undefined)).toBeUndefined();
  });

  it('normalizes attribute filter operators', () => {
    const config = {
      attributeFilters: {
        rules: [
          { id: '1', field: 'amount', operator: 'gt', value: '10000' },
          { id: '2', field: 'stage', operator: 'eq', value: 'closedlost' },
        ],
        activityRules: [],
      },
      exclusions: { attributeRules: [] },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.attributeFilters.rules[0].operator).toBe('greater_than');
    expect(result.attributeFilters.rules[1].operator).toBe('equals');
  });

  it('normalizes exclusion rule operators', () => {
    const config = {
      attributeFilters: { rules: [], activityRules: [] },
      exclusions: {
        attributeRules: [{ id: '1', field: 'status', operator: 'neq', value: 'active' }],
      },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.exclusions.attributeRules[0].operator).toBe('not_equals');
  });

  it('normalizes activity field aliases', () => {
    const config = {
      attributeFilters: {
        rules: [],
        activityRules: [
          { id: '1', activityField: 'email', operator: 'gt', count: 5, timeframe: 'overall' },
          { id: '2', activityField: 'call', operator: 'gt', count: 2, timeframe: 'last_30_days' },
          {
            id: '3',
            activityField: 'meeting',
            operator: 'gt',
            count: 1,
            timeframe: 'last_90_days',
          },
          {
            id: '4',
            activityField: 'all human touchpoints',
            operator: 'gt',
            count: 3,
            timeframe: 'overall',
          },
        ],
      },
      exclusions: { attributeRules: [] },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.attributeFilters.activityRules[0].activityField).toBe('emails');
    expect(result.attributeFilters.activityRules[1].activityField).toBe('calls');
    expect(result.attributeFilters.activityRules[2].activityField).toBe('meetings');
    expect(result.attributeFilters.activityRules[3].activityField).toBe('all_human_touchpoints');
  });

  it('normalizes already-normalized activity fields (idempotent)', () => {
    const config = {
      attributeFilters: {
        rules: [],
        activityRules: [
          { id: '1', activityField: 'emails', operator: 'gt', count: 5, timeframe: 'overall' },
          { id: '2', activityField: 'total', operator: 'gt', count: 1, timeframe: 'overall' },
        ],
      },
      exclusions: { attributeRules: [] },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.attributeFilters.activityRules[0].activityField).toBe('emails');
    expect(result.attributeFilters.activityRules[1].activityField).toBe('total');
  });

  it('normalizes timeframe aliases', () => {
    const config = {
      attributeFilters: {
        rules: [],
        activityRules: [
          {
            id: '1',
            activityField: 'total',
            operator: 'gt',
            count: 1,
            timeframe: 'since_creation',
          },
        ],
      },
      exclusions: { attributeRules: [] },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.attributeFilters.activityRules[0].timeframe).toBe('overall');
  });

  it('normalizes activity rule operators', () => {
    const config = {
      attributeFilters: {
        rules: [],
        activityRules: [
          { id: '1', activityField: 'emails', operator: 'gt', count: 5, timeframe: 'overall' },
        ],
      },
      exclusions: { attributeRules: [] },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.attributeFilters.activityRules[0].operator).toBe('greater_than');
  });

  it('preserves fieldSchemaKey from rule or falls back to field', () => {
    const config = {
      attributeFilters: {
        rules: [
          { id: '1', field: 'amount', operator: 'gt', value: '100', fieldSchemaKey: 'deal_amount' },
          { id: '2', field: 'stage', operator: 'eq', value: 'won' },
        ],
        activityRules: [],
      },
      exclusions: { attributeRules: [] },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.attributeFilters.rules[0].fieldSchemaKey).toBe('deal_amount');
    expect(result.attributeFilters.rules[1].fieldSchemaKey).toBe('stage');
  });

  it('handles missing attributeFilters.rules gracefully', () => {
    const config = {
      attributeFilters: {
        // Missing 'rules' key
        activityRules: [],
      },
      exclusions: { attributeRules: [] },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.attributeFilters.rules).toEqual([]);
  });

  it('handles missing attributeFilters.activityRules gracefully', () => {
    const config = {
      attributeFilters: {
        rules: [],
        // Missing 'activityRules' key
      },
      exclusions: { attributeRules: [] },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.attributeFilters.activityRules).toEqual([]);
  });

  it('handles missing exclusions.attributeRules gracefully', () => {
    const config = {
      attributeFilters: { rules: [], activityRules: [] },
      exclusions: {
        // Missing 'attributeRules' key
      },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.exclusions.attributeRules).toEqual([]);
  });

  it('preserves other config properties', () => {
    const config = {
      name: 'My Rule Set',
      sectionLogic: 'AND',
      semanticFilters: { lossReasons: ['Budget'] },
      attributeFilters: { rules: [], activityRules: [] },
      exclusions: { attributeRules: [], lossReasons: ['Acquired'] },
    };

    const result = normalizeRuleSetConfig(config);
    expect(result.name).toBe('My Rule Set');
    expect(result.sectionLogic).toBe('AND');
    expect(result.semanticFilters.lossReasons).toEqual(['Budget']);
    expect(result.exclusions.lossReasons).toEqual(['Acquired']);
  });
});
