import { describe, expect, it } from 'vitest';
import { formatCurrency, formatCurrencyWithZero, formatMetricWithRevenue } from './currency';

describe('currency utils', () => {
  it('formats non-zero values with currency-aware notation', () => {
    expect(formatCurrency(500_000, 'INR')).toBe('₹5.0L');
    expect(formatCurrency(1_500_000, 'USD')).toBe('$1.5M');
  });

  it('returns empty string for nullish/zero values in formatCurrency', () => {
    expect(formatCurrency(null, 'USD')).toBe('');
    expect(formatCurrency(undefined, 'INR')).toBe('');
    expect(formatCurrency(0, 'EUR')).toBe('');
  });

  it('returns visible zero in formatCurrencyWithZero', () => {
    expect(formatCurrencyWithZero(0, 'INR')).toBe('₹0');
    expect(formatCurrencyWithZero(0, 'USD')).toBe('$0');
    expect(formatCurrencyWithZero(0, 'BRL')).toBe('BRL 0');
  });

  it('formats metric text with optional revenue suffix', () => {
    expect(formatMetricWithRevenue(4, 2_300_000, 'USD')).toBe('4 ($2.3M)');
    expect(formatMetricWithRevenue(4, 0, 'USD')).toBe('4');
  });
});
