import { describe, expect, it } from 'vitest';
import { toCanonicalCrmOptions } from '@/lib/crm-options';

describe('toCanonicalCrmOptions', () => {
  it('returns canonical label/value options', () => {
    const options = toCanonicalCrmOptions([
      { value: 's1', attribute_label: 'Stage 1', pipeline_id: 'p1' },
      { value: 's2', label: 'Stage 2', attribute_label: 'Legacy' },
    ]);

    expect(options).toEqual([
      { value: 's1', label: 'Stage 1', pipeline_id: 'p1' },
      { value: 's2', label: 'Stage 2' },
    ]);
  });
});
