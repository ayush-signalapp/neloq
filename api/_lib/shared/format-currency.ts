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

export function formatCurrencyCompact(
  value: number | null | undefined,
  currencyCode?: string
): string {
  if (!value || value === 0) return '';

  const code = (currencyCode || 'INR').toUpperCase();

  if (code === 'INR') {
    return formatIndianNotation(value);
  }

  return formatWesternNotation(value, code);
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
  const symbol = CURRENCY_SYMBOLS[currencyCode] || `${currencyCode} `;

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
