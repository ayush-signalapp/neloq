export const NIGHTLY_HUBSPOT_SYNC_CONCURRENCY_KEY = 'event.data.workspaceId';

// Duplicate-event suppression window. Normal cadence is once per day per workspace.
// This guards against accidental rapid re-dispatches after a successful sync.
export const NIGHTLY_SYNC_MIN_INTERVAL_MS = 30 * 60 * 1000;

export function shouldSkipWorkspaceSync(
  lastSyncAt: string | null | undefined,
  nowMs: number = Date.now(),
  minIntervalMs: number = NIGHTLY_SYNC_MIN_INTERVAL_MS
): boolean {
  if (!lastSyncAt) return false;

  const lastSyncMs = new Date(lastSyncAt).getTime();
  if (Number.isNaN(lastSyncMs)) return false;

  return nowMs - lastSyncMs < minIntervalMs;
}

export function minutesSinceLastSync(
  lastSyncAt: string,
  nowMs: number = Date.now()
): number | null {
  const lastSyncMs = new Date(lastSyncAt).getTime();
  if (Number.isNaN(lastSyncMs)) return null;
  return Math.floor((nowMs - lastSyncMs) / (60 * 1000));
}
