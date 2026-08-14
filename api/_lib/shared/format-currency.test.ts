import { describe, expect, it } from 'vitest';
import { formatCurrencyCompact } from './format-currency.js';

describe('formatCurrencyCompact', () => {
  it('returns empty string for nullish/zero values', () => {
    expect(formatCurrencyCompact(null)).toBe('');
    expect(formatCurrencyCompact(undefined)).toBe('');
    expect(formatCurrencyCompact(0)).toBe('');
  });

  it('formats INR values with Indian notation', () => {
    expect(formatCurrencyCompact(500, 'INR')).toBe('₹500');
    expect(formatCurrencyCompact(5000, 'INR')).toBe('₹5.0K');
    expect(formatCurrencyCompact(500000, 'INR')).toBe('₹5.0L');
    expect(formatCurrencyCompact(50000000, 'INR')).toBe('₹5.0Cr');
  });

  it('formats western currencies with compact suffixes', () => {
    expect(formatCurrencyCompact(500, 'USD')).toBe('$500');
    expect(formatCurrencyCompact(5000, 'USD')).toBe('$5.0K');
    expect(formatCurrencyCompact(1_500_000, 'EUR')).toBe('€1.5M');
    expect(formatCurrencyCompact(2_500_000_000, 'GBP')).toBe('£2.5B');
  });

  it('falls back to currency code for unknown currencies', () => {
    expect(formatCurrencyCompact(5000, 'BRL')).toBe('BRL 5.0K');
  });

  it('handles negative values', () => {
    expect(formatCurrencyCompact(-500000, 'INR')).toBe('-₹5.0L');
    expect(formatCurrencyCompact(-1000000, 'USD')).toBe('-$1.0M');
  });
});
