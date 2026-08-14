export interface HubSpotStageFlags {
  isClosed: boolean;
  isWon: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value !== 'string') return null;

  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return null;
}

function parseNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parse HubSpot pipeline-stage metadata flags safely.
 *
 * HubSpot commonly returns these under `stage.metadata` as strings, but
 * we guard against missing metadata or variant primitive types.
 */
export function parseHubSpotStageFlags(stage: unknown): HubSpotStageFlags {
  const stageRecord = asRecord(stage);
  const metadata = asRecord(stageRecord?.metadata);

  const isClosedRaw =
    metadata?.isClosed ?? metadata?.is_closed ?? stageRecord?.isClosed ?? stageRecord?.is_closed;
  const isClosed = parseBoolean(isClosedRaw) ?? false;

  const probabilityRaw = metadata?.probability ?? stageRecord?.probability;
  const probability = parseNumber(probabilityRaw);
  const isWon = probability === 1;

  return { isClosed, isWon };
}
