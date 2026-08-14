import { describe, expect, it } from 'vitest';
import {
  NIGHTLY_HUBSPOT_SYNC_CONCURRENCY_KEY,
  NIGHTLY_SYNC_MIN_INTERVAL_MS,
  shouldSkipWorkspaceSync,
  minutesSinceLastSync,
} from './guards.js';

describe('Nightly sync guards', () => {
  it('uses per-workspace concurrency key', () => {
    expect(NIGHTLY_HUBSPOT_SYNC_CONCURRENCY_KEY).toBe('event.data.workspaceId');
  });

  it('skips when last sync is within suppression window', () => {
    const nowMs = new Date('2026-02-19T12:30:00Z').getTime();
    const lastSyncAt = new Date(nowMs - (NIGHTLY_SYNC_MIN_INTERVAL_MS - 1000)).toISOString();
    expect(shouldSkipWorkspaceSync(lastSyncAt, nowMs)).toBe(true);
  });

  it('does not skip when last sync is outside suppression window', () => {
    const nowMs = new Date('2026-02-19T12:30:00Z').getTime();
    const lastSyncAt = new Date(nowMs - (NIGHTLY_SYNC_MIN_INTERVAL_MS + 1000)).toISOString();
    expect(shouldSkipWorkspaceSync(lastSyncAt, nowMs)).toBe(false);
  });

  it('does not skip when timestamp is invalid', () => {
    expect(shouldSkipWorkspaceSync('not-a-date', Date.now())).toBe(false);
  });

  it('reports elapsed minutes when timestamp is valid', () => {
    const nowMs = new Date('2026-02-19T13:00:00Z').getTime();
    expect(minutesSinceLastSync('2026-02-19T12:45:00Z', nowMs)).toBe(15);
  });
});
