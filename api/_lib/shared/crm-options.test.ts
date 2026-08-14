import { describe, expect, it } from 'vitest';
import { toCanonicalCrmOption, toCanonicalCrmOptions } from './crm-options.js';

describe('toCanonicalCrmOption', () => {
  it('normalizes legacy attribute_label to label', () => {
    const option = toCanonicalCrmOption({
      value: '123',
      attribute_label: 'Qualified',
      pipeline_id: 'p1',
    });

    expect(option).toEqual({
      value: '123',
      label: 'Qualified',
      pipeline_id: 'p1',
    });
  });

  it('keeps existing label as canonical', () => {
    const option = toCanonicalCrmOption({
      value: '456',
      label: 'Open',
      attribute_label: 'ShouldNotWin',
    });

    expect(option.label).toBe('Open');
    expect('attribute_label' in option).toBe(false);
  });
});

describe('toCanonicalCrmOptions', () => {
  it('returns only options with non-empty value', () => {
    const options = toCanonicalCrmOptions([
      { value: 'a', label: 'A' },
      { value: '', label: 'Empty' },
      { id: 'b', attribute_label: 'B' },
      null,
    ]);

    expect(options).toEqual([
      { value: 'a', label: 'A' },
      { id: 'b', value: 'b', label: 'B' },
    ]);
  });
});
