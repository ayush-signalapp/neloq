import { describe, expect, it } from 'vitest';
import {
  getOperatorLabel,
  getOperatorsForDataType,
  normalizeOperator,
  operatorRequiresValue,
  parseCommaSeparatedValues,
} from '@/lib/operators';

describe('operators', () => {
  it('normalizes legacy operator aliases', () => {
    expect(normalizeOperator('greater_than')).toBe('gt');
    expect(normalizeOperator('less_than_or_equal')).toBe('lte');
    expect(normalizeOperator('EQUALS')).toBe('eq');
    expect(normalizeOperator('in')).toBe('is_any_of');
    expect(normalizeOperator('>=')).toBe('gte');
  });

  it('returns labels for canonical and alias operators', () => {
    expect(getOperatorLabel('gt')).toBe('is greater than');
    expect(getOperatorLabel('greater_than')).toBe('is greater than');
    expect(getOperatorLabel('not_equals')).toBe('not equals');
    expect(getOperatorLabel('in')).toBe('is one of');
  });

  it('detects no-value operators through shared helper', () => {
    expect(operatorRequiresValue('is_unknown')).toBe(false);
    expect(operatorRequiresValue('last_30_days')).toBe(false);
    expect(operatorRequiresValue('current_month')).toBe(false);
    expect(operatorRequiresValue('eq')).toBe(true);
  });

  it('parses comma-separated values consistently', () => {
    expect(parseCommaSeparatedValues('New, Open,  In Progress ,,')).toEqual([
      'New',
      'Open',
      'In Progress',
    ]);
  });

  it('returns shared operator sets by data type', () => {
    expect(getOperatorsForDataType('enumeration').map((o) => o.value)).toEqual([
      'is_any_of',
      'is_none_of',
    ]);

    expect(getOperatorsForDataType('datetime').map((o) => o.value)).toEqual([
      'last_n_days',
      'current_month',
      'current_quarter',
      'is_before',
      'is_after',
    ]);

    expect(getOperatorsForDataType('number').map((o) => o.value)).toEqual([
      'gt',
      'gte',
      'lt',
      'lte',
      'eq',
      'neq',
    ]);

    expect(getOperatorsForDataType('string').map((o) => o.value)).toEqual([
      'eq',
      'neq',
      'contains',
      'does_not_contain',
    ]);
  });
});
