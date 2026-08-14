// @vitest-environment node

/**
 * Tests for pure helper functions in the outcome tracker.
 *
 * getRecentMonths() is the core scheduling function that determines which
 * months get recomputed. A bug here silently skips outcome tracking for
 * entire months or double-processes them.
 */

import { describe, expect, it, vi, afterEach } from 'vitest';

// Mock inngest and its transitive dependencies to prevent import-time errors
vi.mock('../../../inngest.js', () => ({
  inngest: { createFunction: vi.fn(() => vi.fn()) },
}));
vi.mock('../../../supabase/client.js', () => ({
  createWorkspaceScopedClient: vi.fn(),
}));

import { getRecentMonths } from './outcome-tracker.js';

// =============================================================================
// Tests
// =============================================================================

describe('getRecentMonths', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns correct number of months', () => {
    const months = getRecentMonths(6);
    expect(months).toHaveLength(6);
  });

  it('first month is current month and marked isCurrent=true', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 1, 15)); // Feb 15, 2026

    const months = getRecentMonths(3);
    expect(months[0].monthYear).toBe('February 2026');
    expect(months[0].monthStart).toBe('2026-02-01');
    expect(months[0].isCurrent).toBe(true);
  });

  it('subsequent months marked isCurrent=false', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 1, 15));

    const months = getRecentMonths(3);
    expect(months[1].isCurrent).toBe(false);
    expect(months[2].isCurrent).toBe(false);
  });

  it('generates correct months going backwards', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 10)); // March 10, 2026

    const months = getRecentMonths(4);
    expect(months.map((m) => m.monthYear)).toEqual([
      'March 2026',
      'February 2026',
      'January 2026',
      'December 2025',
    ]);
  });

  it('wraps across year boundary correctly', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5)); // Jan 5, 2026

    const months = getRecentMonths(3);
    expect(months[0].monthYear).toBe('January 2026');
    expect(months[1].monthYear).toBe('December 2025');
    expect(months[2].monthYear).toBe('November 2025');
  });

  it('produces correct monthStart format with zero-padded months', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 15)); // Jan 2026

    const months = getRecentMonths(2);
    expect(months[0].monthStart).toBe('2026-01-01');
    expect(months[1].monthStart).toBe('2025-12-01');
  });

  it('handles single month request', () => {
    const months = getRecentMonths(1);
    expect(months).toHaveLength(1);
    expect(months[0].isCurrent).toBe(true);
  });

  it('handles zero count', () => {
    expect(getRecentMonths(0)).toEqual([]);
  });

  it('pads single-digit months (e.g., September → 09)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2025, 8, 1)); // Sep 1, 2025

    const months = getRecentMonths(1);
    expect(months[0].monthStart).toBe('2025-09-01');
  });
});
