/**
 * Tests for formatCurrency utility
 *
 * Covers:
 * 1. INR formatting (Lakhs/Crores) - default and explicit
 * 2. USD formatting (K/M/B)
 * 3. EUR/GBP formatting
 * 4. Unknown currency codes
 * 5. Edge cases: null, undefined, 0, negative values
 * 6. formatIndianCurrency backward compat wrapper
 * 7. formatMetricWithRevenue composite formatter
 */

import { describe, expect, it } from 'vitest';
import { formatCurrency, formatIndianCurrency, formatMetricWithRevenue } from './formatCurrency';

// =============================================================================
// formatCurrency - Core Formatter
// =============================================================================

describe('formatCurrency', () => {
  describe('null/zero/undefined handling', () => {
    it('returns empty string for null', () => {
      expect(formatCurrency(null)).toBe('');
    });

    it('returns empty string for undefined', () => {
      expect(formatCurrency(undefined)).toBe('');
    });

    it('returns empty string for 0', () => {
      expect(formatCurrency(0)).toBe('');
    });

    it('returns empty string for null with currency code', () => {
      expect(formatCurrency(null, 'USD')).toBe('');
    });
  });

  describe('INR - Indian notation (default)', () => {
    it('defaults to INR when no currency code is provided', () => {
      expect(formatCurrency(500000)).toBe('₹5.0L');
    });

    it('formats small values with ₹ symbol', () => {
      expect(formatCurrency(500, 'INR')).toBe('₹500');
    });

    it('formats thousands with K suffix', () => {
      expect(formatCurrency(5000, 'INR')).toBe('₹5.0K');
      expect(formatCurrency(45000, 'INR')).toBe('₹45.0K');
    });

    it('formats lakhs (100K) with L suffix', () => {
      expect(formatCurrency(100000, 'INR')).toBe('₹1.0L');
      expect(formatCurrency(500000, 'INR')).toBe('₹5.0L');
      expect(formatCurrency(2500000, 'INR')).toBe('₹25.0L');
    });

    it('formats crores (10M) with Cr suffix', () => {
      expect(formatCurrency(10000000, 'INR')).toBe('₹1.0Cr');
      expect(formatCurrency(50000000, 'INR')).toBe('₹5.0Cr');
      expect(formatCurrency(150000000, 'INR')).toBe('₹15.0Cr');
    });

    it('handles negative values', () => {
      expect(formatCurrency(-500000, 'INR')).toBe('-₹5.0L');
      expect(formatCurrency(-10000000, 'INR')).toBe('-₹1.0Cr');
    });

    it('is case insensitive for currency code', () => {
      expect(formatCurrency(500000, 'inr')).toBe('₹5.0L');
    });
  });

  describe('USD - Western notation', () => {
    it('formats small values with $ symbol', () => {
      expect(formatCurrency(500, 'USD')).toBe('$500');
    });

    it('formats thousands with K suffix', () => {
      expect(formatCurrency(5000, 'USD')).toBe('$5.0K');
      expect(formatCurrency(45000, 'USD')).toBe('$45.0K');
    });

    it('formats millions with M suffix', () => {
      expect(formatCurrency(1000000, 'USD')).toBe('$1.0M');
      expect(formatCurrency(5500000, 'USD')).toBe('$5.5M');
    });

    it('formats billions with B suffix', () => {
      expect(formatCurrency(1000000000, 'USD')).toBe('$1.0B');
      expect(formatCurrency(2500000000, 'USD')).toBe('$2.5B');
    });

    it('handles negative values', () => {
      expect(formatCurrency(-1000000, 'USD')).toBe('-$1.0M');
    });
  });

  describe('EUR - Western notation', () => {
    it('uses € symbol', () => {
      expect(formatCurrency(5000, 'EUR')).toBe('€5.0K');
      expect(formatCurrency(1000000, 'EUR')).toBe('€1.0M');
    });
  });

  describe('GBP - Western notation', () => {
    it('uses £ symbol', () => {
      expect(formatCurrency(5000, 'GBP')).toBe('£5.0K');
      expect(formatCurrency(1000000, 'GBP')).toBe('£1.0M');
    });
  });

  describe('JPY - Western notation', () => {
    it('uses ¥ symbol', () => {
      expect(formatCurrency(5000, 'JPY')).toBe('¥5.0K');
    });
  });

  describe('AUD/CAD/SGD - Western notation with prefixed symbols', () => {
    it('uses A$ for AUD', () => {
      expect(formatCurrency(5000, 'AUD')).toBe('A$5.0K');
    });

    it('uses C$ for CAD', () => {
      expect(formatCurrency(5000, 'CAD')).toBe('C$5.0K');
    });

    it('uses S$ for SGD', () => {
      expect(formatCurrency(5000, 'SGD')).toBe('S$5.0K');
    });
  });

  describe('Unknown currency codes', () => {
    it('uses code as prefix for unknown currencies', () => {
      expect(formatCurrency(5000, 'BRL')).toBe('BRL 5.0K');
      expect(formatCurrency(1000000, 'CHF')).toBe('CHF 1.0M');
    });
  });
});

// =============================================================================
// formatIndianCurrency - Backward Compat Wrapper
// =============================================================================

describe('formatIndianCurrency (deprecated wrapper)', () => {
  it('formats with INR notation', () => {
    expect(formatIndianCurrency(500000)).toBe('₹5.0L');
  });

  it('returns empty string for null', () => {
    expect(formatIndianCurrency(null)).toBe('');
  });

  it('returns empty string for undefined', () => {
    expect(formatIndianCurrency(undefined)).toBe('');
  });
});

// =============================================================================
// formatMetricWithRevenue - Composite Formatter
// =============================================================================

describe('formatMetricWithRevenue', () => {
  it('returns count with revenue in parentheses', () => {
    expect(formatMetricWithRevenue(4, 2300000, 'USD')).toBe('4 ($2.3M)');
  });

  it('returns just count when revenue is null', () => {
    expect(formatMetricWithRevenue(4, null)).toBe('4');
  });

  it('returns just count when revenue is 0', () => {
    expect(formatMetricWithRevenue(4, 0)).toBe('4');
  });

  it('returns just count when revenue is undefined', () => {
    expect(formatMetricWithRevenue(4)).toBe('4');
  });

  it('uses INR by default when no currency code', () => {
    expect(formatMetricWithRevenue(3, 500000)).toBe('3 (₹5.0L)');
  });

  it('respects currency code parameter', () => {
    expect(formatMetricWithRevenue(2, 1000000, 'EUR')).toBe('2 (€1.0M)');
  });
});
