import { describe, expect, it } from 'vitest';
import {
  deriveRunEntityClaimState,
  isRunEntityProcessingLeaseExpired,
} from './run-entity-idempotency.js';

describe('deriveRunEntityClaimState', () => {
  it('returns already_processed when row is processed', () => {
    expect(
      deriveRunEntityClaimState({
        status: 'processed',
        processed_at: '2026-02-19T00:00:00Z',
        updated_at: '2026-02-19T00:00:00Z',
      })
    ).toBe('already_processed');
  });

  it('returns already_processed when processed_at exists even if status is unexpected', () => {
    expect(
      deriveRunEntityClaimState({
        status: 'processing',
        processed_at: '2026-02-19T00:00:00Z',
        updated_at: '2026-02-19T00:00:00Z',
      })
    ).toBe('already_processed');
  });

  it('returns retryable_failed for failed rows', () => {
    expect(
      deriveRunEntityClaimState({
        status: 'failed',
        processed_at: null,
        updated_at: '2026-02-19T00:00:00Z',
      })
    ).toBe('retryable_failed');
  });

  it('returns already_claimed for in-progress rows', () => {
    expect(
      deriveRunEntityClaimState({
        status: 'processing',
        processed_at: null,
        updated_at: '2026-02-19T00:00:00Z',
      })
    ).toBe('already_claimed');
  });
});

describe('isRunEntityProcessingLeaseExpired', () => {
  it('expires stale rows', () => {
    const nowMs = new Date('2026-02-19T12:20:00Z').getTime();
    expect(isRunEntityProcessingLeaseExpired('2026-02-19T12:00:00Z', nowMs)).toBe(true);
  });

  it('keeps fresh rows active', () => {
    const nowMs = new Date('2026-02-19T12:19:00Z').getTime();
    expect(isRunEntityProcessingLeaseExpired('2026-02-19T12:00:00Z', nowMs)).toBe(false);
  });
});
