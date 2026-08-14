import {
  isHubSpotArrayOperator,
  isHubSpotNoValueOperator,
  toHubSpotOperator,
} from './operators/index.js';

export interface HubSpotFilterEntry {
  propertyName: string;
  operator: string;
  value?: string;
  values?: string[];
}

export interface HubSpotCustomFilterInput {
  field?: string;
  property?: string;
  operator: string;
  value: unknown;
}

export interface BuildHubSpotCustomFilterEntriesOptions {
  contextLabel?: string;
  warnedKeys?: Set<string>;
  warn?: (message: string, metadata?: Record<string, unknown>) => void;
  parseCsvArrayValues?: boolean;
  resolveField?: (filter: HubSpotCustomFilterInput) => string | null;
  skipInvalid?: boolean;
}

function defaultResolveField(filter: HubSpotCustomFilterInput): string | null {
  const candidate =
    typeof filter.field === 'string'
      ? filter.field
      : typeof filter.property === 'string'
        ? filter.property
        : '';
  const normalized = candidate.trim();
  return normalized.length > 0 ? normalized : null;
}

function parseArrayFilterValue(value: unknown, parseCsvArrayValues: boolean): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => String(v)).filter(Boolean);
  }

  if (typeof value === 'string') {
    if (parseCsvArrayValues) {
      return value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
    }
    return [value];
  }

  if (value === null || value === undefined) {
    return [];
  }

  return [String(value)];
}

function stringifyMetadata(metadata?: Record<string, unknown>): string {
  if (!metadata) return '';
  try {
    return ` ${JSON.stringify(metadata)}`;
  } catch {
    return '';
  }
}

function emitWarning(
  key: string,
  message: string,
  metadata: Record<string, unknown> | undefined,
  options: Required<Pick<BuildHubSpotCustomFilterEntriesOptions, 'warn'>> &
    Pick<BuildHubSpotCustomFilterEntriesOptions, 'warnedKeys'>
) {
  if (options.warnedKeys && options.warnedKeys.has(key)) {
    return;
  }

  if (options.warnedKeys) {
    options.warnedKeys.add(key);
  }

  options.warn(message, metadata);
}

function failOrWarn(
  key: string,
  message: string,
  metadata: Record<string, unknown> | undefined,
  options: Required<Pick<BuildHubSpotCustomFilterEntriesOptions, 'skipInvalid' | 'warn'>> &
    Pick<BuildHubSpotCustomFilterEntriesOptions, 'warnedKeys'>
): boolean {
  if (!options.skipInvalid) {
    throw new Error(`${message}${stringifyMetadata(metadata)}`);
  }

  emitWarning(key, message, metadata, options);
  return true;
}

export function buildHubSpotCustomFilterEntries(
  customFilters: HubSpotCustomFilterInput[] = [],
  options: BuildHubSpotCustomFilterEntriesOptions = {}
): HubSpotFilterEntry[] {
  const contextLabel = options.contextLabel || 'hubspot-filters';
  const parseCsvArrayValues = options.parseCsvArrayValues === true;
  const resolveField = options.resolveField || defaultResolveField;
  const warn =
    options.warn ||
    ((message: string, metadata?: Record<string, unknown>) => {
      if (metadata) {
        console.warn(message, metadata);
        return;
      }
      console.warn(message);
    });
  const skipInvalid = options.skipInvalid !== false;
  const warnedKeys = options.warnedKeys;
  const entries: HubSpotFilterEntry[] = [];

  customFilters.forEach((filter, index) => {
    const field = resolveField(filter);
    if (!field) {
      const key = `${contextLabel}:missing-field:${index}`;
      const message = `[${contextLabel}] Skipping custom filter with missing field/property`;
      if (failOrWarn(key, message, { filter }, { skipInvalid, warn, warnedKeys })) return;
    }

    const hubspotOperator = toHubSpotOperator(filter.operator);

    if (hubspotOperator === 'BETWEEN') {
      const range = filter.value as { min?: unknown; max?: unknown };
      if (range?.min === undefined || range?.max === undefined) {
        const key = `${contextLabel}:invalid-between:${field}:${index}`;
        const message = `[${contextLabel}] Skipping BETWEEN custom filter due to missing min/max`;
        if (
          failOrWarn(
            key,
            message,
            { field, value: filter.value },
            { skipInvalid, warn, warnedKeys }
          )
        )
          return;
      }

      entries.push({ propertyName: field!, operator: 'GTE', value: String(range.min) });
      entries.push({ propertyName: field!, operator: 'LTE', value: String(range.max) });
      return;
    }

    if (isHubSpotArrayOperator(filter.operator)) {
      const values = parseArrayFilterValue(filter.value, parseCsvArrayValues);
      if (values.length === 0) {
        const key = `${contextLabel}:empty-array:${field}:${index}`;
        const message = `[${contextLabel}] Skipping custom filter with empty array value`;
        if (
          failOrWarn(
            key,
            message,
            { field, operator: filter.operator },
            { skipInvalid, warn, warnedKeys }
          )
        )
          return;
      }

      entries.push({ propertyName: field!, operator: hubspotOperator, values });
      return;
    }

    if (isHubSpotNoValueOperator(filter.operator)) {
      entries.push({ propertyName: field!, operator: hubspotOperator });
      return;
    }

    if (filter.value === null || filter.value === undefined) {
      const key = `${contextLabel}:missing-value:${field}:${index}`;
      const message = `[${contextLabel}] Skipping custom filter with missing value`;
      if (
        failOrWarn(
          key,
          message,
          { field, operator: filter.operator },
          { skipInvalid, warn, warnedKeys }
        )
      )
        return;
    }

    entries.push({
      propertyName: field!,
      operator: hubspotOperator,
      value: String(filter.value),
    });
  });

  return entries;
}
