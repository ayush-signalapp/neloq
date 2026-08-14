// @vitest-environment node

/**
 * Tests for outcome data refresh constants and mapping logic.
 *
 * The SCHEMA_KEY_TO_ENGAGEMENT_TYPE mapping is critical — if an activity schema
 * key maps to the wrong HubSpot engagement type, outcome tracking silently
 * misses human activities when refreshing stale data.
 */

import { describe, expect, it, vi } from 'vitest';

// Mock inngest and its transitive dependencies to prevent import-time errors
vi.mock('../../../inngest.js', () => ({
  inngest: { createFunction: vi.fn(() => vi.fn()) },
}));
vi.mock('../../../supabase/client.js', () => ({
  createWorkspaceScopedClient: vi.fn(),
}));

import {
  SCHEMA_KEY_TO_ENGAGEMENT_TYPE,
  BATCH_SIZE,
  SEARCH_PAGE_SIZE,
  SEARCH_MAX_PAGES,
  SEARCH_DELAY_MS,
} from './outcome-data-refresh.js';

// =============================================================================
// Tests
// =============================================================================

describe('SCHEMA_KEY_TO_ENGAGEMENT_TYPE', () => {
  it('maps all standard CRM activity types', () => {
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['EMAIL']).toBe('emails');
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['CALL']).toBe('calls');
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['MEETING']).toBe('meetings');
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['NOTE']).toBe('notes');
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['TASK']).toBe('tasks');
  });

  it('maps messaging types to communications', () => {
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['SMS']).toBe('communications');
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['WHATS_APP']).toBe('communications');
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['LINKEDIN_MESSAGE']).toBe('communications');
  });

  it('returns undefined for unknown schema keys', () => {
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['UNKNOWN']).toBeUndefined();
    expect(SCHEMA_KEY_TO_ENGAGEMENT_TYPE['email']).toBeUndefined(); // case-sensitive
  });

  it('covers exactly 8 schema keys', () => {
    expect(Object.keys(SCHEMA_KEY_TO_ENGAGEMENT_TYPE)).toHaveLength(8);
  });

  it('maps to exactly 6 unique engagement types', () => {
    const uniqueTypes = new Set(Object.values(SCHEMA_KEY_TO_ENGAGEMENT_TYPE));
    expect(uniqueTypes.size).toBe(6);
    expect(uniqueTypes).toContain('emails');
    expect(uniqueTypes).toContain('calls');
    expect(uniqueTypes).toContain('meetings');
    expect(uniqueTypes).toContain('notes');
    expect(uniqueTypes).toContain('tasks');
    expect(uniqueTypes).toContain('communications');
  });
});

describe('Outcome data refresh constants', () => {
  it('BATCH_SIZE is reasonable for HubSpot API', () => {
    expect(BATCH_SIZE).toBe(100);
    expect(BATCH_SIZE).toBeLessThanOrEqual(200); // HubSpot max per batch
  });

  it('SEARCH_PAGE_SIZE aligns with HubSpot Search API limit', () => {
    expect(SEARCH_PAGE_SIZE).toBe(100);
  });

  it('SEARCH_MAX_PAGES safety cap limits total results', () => {
    expect(SEARCH_MAX_PAGES).toBe(5);
    // Total max results = SEARCH_PAGE_SIZE * SEARCH_MAX_PAGES = 500
    expect(SEARCH_PAGE_SIZE * SEARCH_MAX_PAGES).toBe(500);
  });

  it('SEARCH_DELAY_MS respects HubSpot rate limits', () => {
    // HubSpot Search API: 5 req/s → 200ms minimum between requests
    expect(SEARCH_DELAY_MS).toBeGreaterThanOrEqual(200);
  });
});
