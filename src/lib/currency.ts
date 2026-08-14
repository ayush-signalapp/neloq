/**
 * Shared frontend currency formatting utilities.
 *
 * Uses Indian notation for INR (K/L/Cr) and western notation for
 * other currencies (K/M/B).
 */

const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  AUD: 'A$',
  CAD: 'C$',
  SGD: 'S$',
  AED: 'AED ',
};

function getCurrencySymbol(code: string): string {
  return CURRENCY_SYMBOLS[code] || `${code} `;
}

export function formatCurrency(value: number | null | undefined, currencyCode?: string): string {
  if (!value || value === 0) return '';

  const code = (currencyCode || 'INR').toUpperCase();

  if (code === 'INR') {
    return formatIndianNotation(value);
  }

  return formatWesternNotation(value, code);
}

/**
 * Currency formatter variant that returns a visible zero value.
 * Useful in UI surfaces that should not collapse "0" to empty text.
 */
export function formatCurrencyWithZero(
  value: number | null | undefined,
  currencyCode?: string
): string {
  if (value === 0) {
    const code = (currencyCode || 'INR').toUpperCase();
    return `${getCurrencySymbol(code)}0`;
  }

  return formatCurrency(value, currencyCode);
}

function formatIndianNotation(value: number): string {
  const absValue = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const symbol = '₹';

  if (absValue >= 10_000_000) {
    const crores = absValue / 10_000_000;
    return `${sign}${symbol}${crores.toFixed(1)}Cr`;
  }

  if (absValue >= 100_000) {
    const lakhs = absValue / 100_000;
    return `${sign}${symbol}${lakhs.toFixed(1)}L`;
  }

  if (absValue >= 1_000) {
    const thousands = absValue / 1_000;
    return `${sign}${symbol}${thousands.toFixed(1)}K`;
  }

  return `${sign}${symbol}${absValue.toLocaleString('en-IN')}`;
}

function formatWesternNotation(value: number, currencyCode: string): string {
  const absValue = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const symbol = getCurrencySymbol(currencyCode);

  if (absValue >= 1_000_000_000) {
    const billions = absValue / 1_000_000_000;
    return `${sign}${symbol}${billions.toFixed(1)}B`;
  }

  if (absValue >= 1_000_000) {
    const millions = absValue / 1_000_000;
    return `${sign}${symbol}${millions.toFixed(1)}M`;
  }

  if (absValue >= 1_000) {
    const thousands = absValue / 1_000;
    return `${sign}${symbol}${thousands.toFixed(1)}K`;
  }

  return `${sign}${symbol}${absValue.toLocaleString('en-US')}`;
}

/**
 * @deprecated Use formatCurrency(value, currencyCode) instead.
 */
export function formatIndianCurrency(value: number | null | undefined): string {
  return formatCurrency(value, 'INR');
}

export function formatMetricWithRevenue(
  count: number,
  revenue?: number | null,
  currencyCode?: string
): string {
  const revenueStr = formatCurrency(revenue, currencyCode);
  if (revenueStr) {
    return `${count} (${revenueStr})`;
  }
  return String(count);
}
