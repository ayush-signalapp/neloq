export interface CanonicalCrmOption {
  value: string;
  label: string;
  [key: string]: unknown;
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

export function toCanonicalCrmOption(option: unknown): CanonicalCrmOption {
  const source = option && typeof option === 'object' ? (option as Record<string, unknown>) : {};
  const value = asString(source.value ?? source.id);
  const label = asString(source.label) || asString(source.attribute_label) || value;
  const { attribute_label: _deprecatedLabel, ...rest } = source;
  return {
    ...rest,
    value,
    label,
  };
}

export function toCanonicalCrmOptions(options: unknown): CanonicalCrmOption[] {
  if (!Array.isArray(options)) return [];
  return options.map(toCanonicalCrmOption).filter((opt) => opt.value.length > 0);
}

export function getCanonicalOptionLabel(option: unknown): string {
  return toCanonicalCrmOption(option).label;
}
