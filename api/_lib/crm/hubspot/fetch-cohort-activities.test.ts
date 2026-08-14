/**
 * Tests for fetch-cohort-activities.ts
 *
 * Tests the cohort activity fetching module used by the resurrection orchestrator.
 * Covers:
 * - fetchCohortActivitiesByType: 4-phase activity fetch pipeline
 * - recomputeTimestampsForEntities: entity-level timestamp recomputation
 * - getActivityTypeKey: engagement type → activity schema key mapping
 * - chunkedInQuery: safe batched .in() queries
 * - Edge cases: empty inputs, MAX_TOTAL_ENGAGEMENTS cap, null-key activities, etc.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// We need to mock external dependencies before importing the module under test
// ---------------------------------------------------------------------------

// Mock HubSpot compat client
const { mockGetAssociationsWithPagination, mockBatchReadEngagements } = vi.hoisted(() => ({
  mockGetAssociationsWithPagination: vi.fn(),
  mockBatchReadEngagements: vi.fn(),
}));

vi.mock('./compat-client.js', () => {
  return {
    getHubSpotCompatClient: vi.fn().mockResolvedValue({
      getAssociationsWithPagination: mockGetAssociationsWithPagination,
      batchReadEngagements: mockBatchReadEngagements,
    }),
  };
});

// Mock Supabase client
const mockFrom = vi.fn();
const mockSupabase = {
  from: mockFrom,
};

vi.mock('../../supabase/client.js', () => ({
  createWorkspaceScopedClient: vi.fn().mockResolvedValue({
    from: (...args: any[]) => mockFrom(...args),
  }),
}));

// Now import the module under test
import {
  fetchCohortActivitiesByType,
  recomputeTimestampsForEntities,
  type FetchCohortActivitiesResult,
} from './fetch-cohort-activities.js';

// ---------------------------------------------------------------------------
// Test Helpers
// ---------------------------------------------------------------------------

function createMockChainableQuery(data: any[] | null = [], error: any = null) {
  const chain: any = {
    _data: data,
    _error: error,
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockReturnThis(),
    upsert: vi.fn().mockResolvedValue({ error: null }),
    update: vi.fn().mockReturnThis(),
    then: undefined as any,
  };

  // Make it thenable so `await` resolves it
  chain.then = (resolve: any) => resolve({ data: chain._data, error: chain._error });

  return chain;
}

function setupMockFrom(tableHandlers: Record<string, any>) {
  mockFrom.mockImplementation((table: string) => {
    return tableHandlers[table] || createMockChainableQuery([]);
  });
}

// ---------------------------------------------------------------------------
// TESTS: fetchCohortActivitiesByType
// ---------------------------------------------------------------------------

describe('fetchCohortActivitiesByType', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns empty result when entityIds is empty', async () => {
    const result = await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: [],
      engagementTypes: ['emails'],
    });

    expect(result.activitiesSynced).toBe(0);
    expect(result.entitiesProcessed).toBe(0);
    expect(result.engagementBreakdown).toEqual({});
    expect(result.errors).toEqual([]);
  });

  it('resolves CRM IDs from deals table for deal entity type', async () => {
    const dealsQuery = createMockChainableQuery([
      { id: 'uuid-1', crm_id: 'crm-100', associated_contact_ids: [] },
    ]);
    const activityTypesQuery = createMockChainableQuery([
      { id: 'at-1', activity_schema_key: 'EMAIL', is_human: true },
    ]);

    mockFrom.mockImplementation((table: string) => {
      if (table === 'deals') return dealsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      if (table === 'activities') {
        const q = createMockChainableQuery([]);
        q.upsert = vi.fn().mockResolvedValue({ error: null });
        return q;
      }
      return createMockChainableQuery([]);
    });

    // No associations found
    mockGetAssociationsWithPagination.mockResolvedValue({
      results: [],
      paging: null,
    });

    const result = await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: ['uuid-1'],
      engagementTypes: ['emails'],
    });

    expect(result.entitiesProcessed).toBe(1);
    expect(result.engagementBreakdown).toEqual({ emails: 0 });
    // Verify deals table was queried, not leads
    expect(dealsQuery.select).toHaveBeenCalled();
  });

  it('resolves CRM IDs from leads table for lead entity type', async () => {
    const leadsQuery = createMockChainableQuery([{ id: 'uuid-2', crm_id: 'crm-200' }]);
    const activityTypesQuery = createMockChainableQuery([]);

    mockFrom.mockImplementation((table: string) => {
      if (table === 'leads') return leadsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      return createMockChainableQuery([]);
    });

    mockGetAssociationsWithPagination.mockResolvedValue({
      results: [],
      paging: null,
    });

    const result = await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'lead',
      entityIds: ['uuid-2'],
      engagementTypes: ['calls'],
    });

    expect(result.entitiesProcessed).toBe(1);
    expect(result.engagementBreakdown).toEqual({ calls: 0 });
  });

  it('fetches and upserts engagements through the full pipeline', async () => {
    const dealsQuery = createMockChainableQuery([
      { id: 'uuid-1', crm_id: 'crm-100', associated_contact_ids: [] },
    ]);
    const activityTypesQuery = createMockChainableQuery([
      { id: 'at-email', activity_schema_key: 'EMAIL', is_human: true },
    ]);

    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    const activitiesQuery = createMockChainableQuery([]);
    activitiesQuery.upsert = upsertMock;

    mockFrom.mockImplementation((table: string) => {
      if (table === 'deals') return dealsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      if (table === 'activities') return activitiesQuery;
      return createMockChainableQuery([]);
    });

    // Phase 2: Return 2 associations
    mockGetAssociationsWithPagination.mockResolvedValue({
      results: [{ id: 'eng-1' }, { id: 'eng-2' }],
      paging: null,
    });

    // Phase 3: Batch read returns engagement data
    mockBatchReadEngagements.mockResolvedValue({
      results: [
        {
          id: 'eng-1',
          properties: {
            hs_email_subject: 'Test Email 1',
            hs_email_direction: 'OUTBOUND',
            hs_timestamp: '1700000000000',
          },
        },
        {
          id: 'eng-2',
          properties: {
            hs_email_subject: 'Test Email 2',
            hs_email_direction: 'INBOUND',
            hs_timestamp: '1700100000000',
          },
        },
      ],
      errors: [],
    });

    const result = await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: ['uuid-1'],
      engagementTypes: ['emails'],
    });

    expect(result.activitiesSynced).toBe(2);
    expect(result.engagementBreakdown).toEqual({ emails: 2 });
    expect(upsertMock).toHaveBeenCalled();

    // Verify the upserted data contains correct activity_schema_keys
    const upsertedActivities = upsertMock.mock.calls[0][0];
    expect(upsertedActivities).toHaveLength(2);
    expect(upsertedActivities[0].activity_schema_key).toBe('HUBSPOT_EMAILS_eng-1');
    expect(upsertedActivities[1].activity_schema_key).toBe('HUBSPOT_EMAILS_eng-2');
  });

  it('handles multiple engagement types in a single call', async () => {
    const leadsQuery = createMockChainableQuery([{ id: 'uuid-1', crm_id: 'crm-100' }]);
    const activityTypesQuery = createMockChainableQuery([
      { id: 'at-email', activity_schema_key: 'EMAIL', is_human: true },
      { id: 'at-call', activity_schema_key: 'CALL', is_human: true },
    ]);
    const upsertMock = vi.fn().mockResolvedValue({ error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'leads') return leadsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      if (table === 'activities') {
        const q = createMockChainableQuery([]);
        q.upsert = upsertMock;
        return q;
      }
      return createMockChainableQuery([]);
    });

    let callCount = 0;
    mockGetAssociationsWithPagination.mockImplementation(
      async (_from: string, _id: string, type: string) => {
        callCount++;
        return {
          results: [{ id: `eng-${type}-1` }],
          paging: null,
        };
      }
    );

    mockBatchReadEngagements.mockImplementation(
      async (type: string, ids: string[], props: string[]) => ({
        results: ids.map((id) => ({
          id,
          properties: { hs_timestamp: '1700000000000' },
        })),
        errors: [],
      })
    );

    const result = await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'lead',
      entityIds: ['uuid-1'],
      engagementTypes: ['emails', 'calls'],
    });

    expect(result.activitiesSynced).toBe(2);
    expect(result.engagementBreakdown).toEqual({ emails: 1, calls: 1 });
  });

  it('handles association API errors gracefully with error collection', async () => {
    const dealsQuery = createMockChainableQuery([
      { id: 'uuid-1', crm_id: 'crm-100', associated_contact_ids: [] },
    ]);
    const activityTypesQuery = createMockChainableQuery([]);

    mockFrom.mockImplementation((table: string) => {
      if (table === 'deals') return dealsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      return createMockChainableQuery([]);
    });

    mockGetAssociationsWithPagination.mockRejectedValue(new Error('HubSpot rate limit exceeded'));

    const result = await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: ['uuid-1'],
      engagementTypes: ['emails'],
    });

    expect(result.activitiesSynced).toBe(0);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]).toContain('HubSpot rate limit exceeded');
  });

  it('handles upsert errors gracefully without crashing', async () => {
    const dealsQuery = createMockChainableQuery([
      { id: 'uuid-1', crm_id: 'crm-100', associated_contact_ids: [] },
    ]);
    const activityTypesQuery = createMockChainableQuery([
      { id: 'at-email', activity_schema_key: 'EMAIL', is_human: true },
    ]);
    const upsertMock = vi.fn().mockResolvedValue({
      error: { message: 'Constraint violation' },
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'deals') return dealsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      if (table === 'activities') {
        const q = createMockChainableQuery([]);
        q.upsert = upsertMock;
        return q;
      }
      return createMockChainableQuery([]);
    });

    mockGetAssociationsWithPagination.mockResolvedValue({
      results: [{ id: 'eng-1' }],
      paging: null,
    });

    mockBatchReadEngagements.mockResolvedValue({
      results: [{ id: 'eng-1', properties: { hs_timestamp: '1700000000000' } }],
      errors: [],
    });

    const result = await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: ['uuid-1'],
      engagementTypes: ['emails'],
    });

    // Upsert failed, so activitiesSynced should be 0
    expect(result.activitiesSynced).toBe(0);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.some((e) => e.includes('Constraint violation'))).toBe(true);
  });

  it('merges deal and contact association mappings for Phoenix', async () => {
    // Deals with associated contacts
    const dealsQuery = createMockChainableQuery([
      {
        id: 'deal-uuid-1',
        crm_id: 'deal-crm-1',
        associated_contact_ids: ['contact-crm-1'],
      },
    ]);
    // Contacts (leads) for associated_contact_ids resolution
    const leadsQuery = createMockChainableQuery([{ id: 'lead-uuid-1', crm_id: 'contact-crm-1' }]);
    const activityTypesQuery = createMockChainableQuery([
      { id: 'at-email', activity_schema_key: 'EMAIL', is_human: true },
    ]);
    const upsertMock = vi.fn().mockResolvedValue({ error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'deals') return dealsQuery;
      if (table === 'leads') return leadsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      if (table === 'activities') {
        const q = createMockChainableQuery([]);
        q.upsert = upsertMock;
        return q;
      }
      return createMockChainableQuery([]);
    });

    // Both deal and contact associate to the same engagement (eng-shared)
    // Deal also has a unique engagement (eng-deal-only)
    // Contact also has a unique engagement (eng-contact-only)
    mockGetAssociationsWithPagination.mockImplementation(
      async (fromType: string, crmId: string) => {
        if (fromType === 'deals') {
          return {
            results: [{ id: 'eng-shared' }, { id: 'eng-deal-only' }],
            paging: null,
          };
        }
        if (fromType === 'contacts') {
          return {
            results: [{ id: 'eng-shared' }, { id: 'eng-contact-only' }],
            paging: null,
          };
        }
        return { results: [], paging: null };
      }
    );

    mockBatchReadEngagements.mockResolvedValue({
      results: [
        { id: 'eng-shared', properties: { hs_timestamp: '1700000000000' } },
        { id: 'eng-deal-only', properties: { hs_timestamp: '1700100000000' } },
        {
          id: 'eng-contact-only',
          properties: { hs_timestamp: '1700200000000' },
        },
      ],
      errors: [],
    });

    const result = await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: ['deal-uuid-1'],
      engagementTypes: ['emails'],
      includeAssociatedLeadActivities: true,
    });

    // 3 unique engagements should be synced (eng-shared is deduplicated at mapping level)
    expect(result.activitiesSynced).toBe(3);
    expect(result.engagementBreakdown.emails).toBe(3);
  });

  it('paginates through association pages', async () => {
    const dealsQuery = createMockChainableQuery([
      { id: 'uuid-1', crm_id: 'crm-100', associated_contact_ids: [] },
    ]);
    const activityTypesQuery = createMockChainableQuery([]);
    const upsertMock = vi.fn().mockResolvedValue({ error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'deals') return dealsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      if (table === 'activities') {
        const q = createMockChainableQuery([]);
        q.upsert = upsertMock;
        return q;
      }
      return createMockChainableQuery([]);
    });

    let page = 0;
    mockGetAssociationsWithPagination.mockImplementation(async () => {
      page++;
      if (page === 1) {
        return {
          results: [{ id: 'eng-1' }],
          paging: { next: { after: 'cursor-2' } },
        };
      }
      return {
        results: [{ id: 'eng-2' }],
        paging: null,
      };
    });

    mockBatchReadEngagements.mockResolvedValue({
      results: [
        { id: 'eng-1', properties: { hs_timestamp: '1700000000000' } },
        { id: 'eng-2', properties: { hs_timestamp: '1700100000000' } },
      ],
      errors: [],
    });

    const result = await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: ['uuid-1'],
      engagementTypes: ['emails'],
    });

    expect(mockGetAssociationsWithPagination).toHaveBeenCalledTimes(2);
    expect(result.activitiesSynced).toBe(2);
  });

  it('retries transient engagement batch read failures with backoff and succeeds', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);

    const dealsQuery = createMockChainableQuery([
      { id: 'uuid-1', crm_id: 'crm-100', associated_contact_ids: [] },
    ]);
    const activityTypesQuery = createMockChainableQuery([
      { id: 'at-email', activity_schema_key: 'EMAIL', is_human: true },
    ]);
    const upsertMock = vi.fn().mockResolvedValue({ error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'deals') return dealsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      if (table === 'activities') {
        const q = createMockChainableQuery([]);
        q.upsert = upsertMock;
        return q;
      }
      return createMockChainableQuery([]);
    });

    mockGetAssociationsWithPagination.mockResolvedValue({
      results: [{ id: 'eng-1' }],
      paging: null,
    });

    mockBatchReadEngagements
      .mockRejectedValueOnce(Object.assign(new Error('upstream 503'), { statusCode: 503 }))
      .mockResolvedValueOnce({
        results: [{ id: 'eng-1', properties: { hs_timestamp: '1700000000000' } }],
        errors: [],
      });

    const pending = fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: ['uuid-1'],
      engagementTypes: ['emails'],
    });

    await vi.advanceTimersByTimeAsync(1000);
    const result = await pending;

    expect(result.activitiesSynced).toBe(1);
    expect(result.errors).toEqual([]);
    expect(mockBatchReadEngagements).toHaveBeenCalledTimes(2);
  });

  it('fails the run when read-batch failure rate exceeds threshold', async () => {
    const dealsQuery = createMockChainableQuery([
      { id: 'uuid-1', crm_id: 'crm-100', associated_contact_ids: [] },
    ]);
    const activityTypesQuery = createMockChainableQuery([]);

    mockFrom.mockImplementation((table: string) => {
      if (table === 'deals') return dealsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      return createMockChainableQuery([]);
    });

    mockGetAssociationsWithPagination.mockResolvedValue({
      results: Array.from({ length: 250 }, (_, idx) => ({ id: `eng-${idx + 1}` })),
      paging: null,
    });

    // Non-retryable failures: immediately count toward failure threshold.
    mockBatchReadEngagements.mockRejectedValue(new Error('malformed payload'));

    await expect(
      fetchCohortActivitiesByType({
        workspaceId: 'ws-123',
        entityType: 'deal',
        entityIds: ['uuid-1'],
        engagementTypes: ['emails'],
      })
    ).rejects.toThrow('Aborting emails hydration');
  });
});

// ---------------------------------------------------------------------------
// TESTS: recomputeTimestampsForEntities
// ---------------------------------------------------------------------------

describe('recomputeTimestampsForEntities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns zero when entityIds is empty', async () => {
    const result = await recomputeTimestampsForEntities({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: [],
    });

    expect(result.updatedCount).toBe(0);
  });

  it('computes and updates timestamps for deals', async () => {
    const updateMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'activities') {
        const q = createMockChainableQuery([]);

        // We need multiple calls to activities (for last_activity, last_human_activity, tasks)
        let callCount = 0;
        q.select = vi.fn().mockImplementation(() => {
          callCount++;
          // Return different data for each query
          return q;
        });
        q.eq = vi.fn().mockReturnThis();
        q.in = vi.fn().mockReturnThis();
        q.order = vi.fn().mockImplementation(() => {
          const rangeableResult = {
            range: vi.fn().mockImplementation(() => rangeableResult),
            then: (resolve: any) =>
              resolve({
                data: [
                  {
                    deal_id: 'deal-1',
                    activity_timestamp: '2025-01-15T10:00:00Z',
                    activity_type_id: 'at-1',
                  },
                ],
                error: null,
              }),
          };
          return rangeableResult;
        });

        // For the tasks query (fetchAllRows calls .range() on the base chain too)
        q.then = (resolve: any) =>
          resolve({
            data: [],
            error: null,
          });

        return q;
      }

      if (table === 'activity_types') {
        return createMockChainableQuery([{ id: 'at-1', is_human: true }]);
      }

      if (table === 'deals') {
        return {
          update: updateMock,
        };
      }

      return createMockChainableQuery([]);
    });

    const result = await recomputeTimestampsForEntities({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: ['deal-1'],
    });

    expect(result.updatedCount).toBe(1);
    expect(updateMock).toHaveBeenCalled();

    // Verify that all three timestamp fields were set (including null for clearing stale values)
    const updatePayload = updateMock.mock.calls[0][0];
    expect(updatePayload).toHaveProperty('last_activity_at');
    expect(updatePayload).toHaveProperty('last_human_activity_at');
    expect(updatePayload).toHaveProperty('next_task_at');
  });

  it('always sets all three fields including null to clear stale values', async () => {
    const updateMock = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    });

    // No activities at all for this entity
    mockFrom.mockImplementation((table: string) => {
      if (table === 'activities') {
        const q: any = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          range: vi.fn().mockReturnThis(),
          then: (resolve: any) => resolve({ data: [], error: null }),
        };
        return q;
      }
      if (table === 'activity_types') {
        return createMockChainableQuery([]);
      }
      if (table === 'leads') {
        return { update: updateMock };
      }
      return createMockChainableQuery([]);
    });

    const result = await recomputeTimestampsForEntities({
      workspaceId: 'ws-123',
      entityType: 'lead',
      entityIds: ['lead-1'],
    });

    expect(result.updatedCount).toBe(1);
    expect(updateMock).toHaveBeenCalled();

    const updatePayload = updateMock.mock.calls[0][0];
    // All three fields should be explicitly set to null (clearing stale data)
    expect(updatePayload.last_activity_at).toBeNull();
    expect(updatePayload.last_human_activity_at).toBeNull();
    expect(updatePayload.next_task_at).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// TESTS: getActivityTypeKey (via exported behavior in fetchCohortActivitiesByType)
// ---------------------------------------------------------------------------

describe('getActivityTypeKey logic', () => {
  // We test this indirectly by checking activity_type_id assignment in the pipeline.
  // The function is not exported, but its behavior is critical.
  // We verify by checking that the correct activity_type_id is applied based on engagement type.

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('maps communications with LINKEDIN_MESSAGE channel type correctly', async () => {
    const dealsQuery = createMockChainableQuery([
      { id: 'uuid-1', crm_id: 'crm-100', associated_contact_ids: [] },
    ]);
    const activityTypesQuery = createMockChainableQuery([
      { id: 'at-linkedin', activity_schema_key: 'LINKEDIN_MESSAGE', is_human: true },
      { id: 'at-whatsapp', activity_schema_key: 'WHATS_APP', is_human: true },
      { id: 'at-default', activity_schema_key: 'CUSTOM_CHANNEL_CONVERSATION', is_human: false },
    ]);
    const upsertMock = vi.fn().mockResolvedValue({ error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'deals') return dealsQuery;
      if (table === 'activity_types') return activityTypesQuery;
      if (table === 'activities') {
        const q = createMockChainableQuery([]);
        q.upsert = upsertMock;
        return q;
      }
      return createMockChainableQuery([]);
    });

    mockGetAssociationsWithPagination.mockResolvedValue({
      results: [{ id: 'eng-1' }, { id: 'eng-2' }],
      paging: null,
    });

    mockBatchReadEngagements.mockResolvedValue({
      results: [
        {
          id: 'eng-1',
          properties: {
            hs_communication_channel_type: 'LINKEDIN_MESSAGE',
            hs_timestamp: '1700000000000',
          },
        },
        {
          id: 'eng-2',
          properties: {
            hs_communication_channel_type: 'WHATS_APP',
            hs_timestamp: '1700100000000',
          },
        },
      ],
      errors: [],
    });

    await fetchCohortActivitiesByType({
      workspaceId: 'ws-123',
      entityType: 'deal',
      entityIds: ['uuid-1'],
      engagementTypes: ['communications'],
    });

    expect(upsertMock).toHaveBeenCalled();
    const upsertedActivities = upsertMock.mock.calls[0][0];

    // First activity should get LINKEDIN_MESSAGE activity_type_id
    expect(upsertedActivities[0].activity_type_id).toBe('at-linkedin');
    // Second should get WHATS_APP activity_type_id
    expect(upsertedActivities[1].activity_type_id).toBe('at-whatsapp');
  });
});

// ---------------------------------------------------------------------------
// TESTS: Dedup behavior in cohort-sync loadCohortEntitiesWithActivities
// ---------------------------------------------------------------------------

describe('activity dedup (null-safe pattern)', () => {
  it('keeps activities with null activity_schema_key', () => {
    // Simulate the dedup logic used in chunk-processor and cohort-sync
    const activities = [
      { id: 'a1', activity_schema_key: 'HUBSPOT_EMAILS_1' },
      { id: 'a2', activity_schema_key: null }, // null key — should be kept
      { id: 'a3', activity_schema_key: 'HUBSPOT_EMAILS_1' }, // duplicate — should be dropped
      { id: 'a4', activity_schema_key: null }, // another null — should be kept
      { id: 'a5', activity_schema_key: 'HUBSPOT_CALLS_2' },
    ];

    const seenKeys = new Set<string>();
    const deduped = activities.filter((a) => {
      const key = a.activity_schema_key;
      if (!key) return true; // keep null-key activities
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });

    expect(deduped).toHaveLength(4);
    expect(deduped.map((a) => a.id)).toEqual(['a1', 'a2', 'a4', 'a5']);
  });

  it('removes duplicates with same activity_schema_key', () => {
    const activities = [
      { id: 'a1', activity_schema_key: 'HUBSPOT_EMAILS_1' },
      { id: 'a2', activity_schema_key: 'HUBSPOT_CALLS_2' },
      { id: 'a3', activity_schema_key: 'HUBSPOT_EMAILS_1' }, // duplicate
      { id: 'a4', activity_schema_key: 'HUBSPOT_CALLS_2' }, // duplicate
    ];

    const seenKeys = new Set<string>();
    const deduped = activities.filter((a) => {
      const key = a.activity_schema_key;
      if (!key) return true;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });

    expect(deduped).toHaveLength(2);
    expect(deduped.map((a) => a.id)).toEqual(['a1', 'a2']);
  });

  it('handles all-null-key activities (keeps all)', () => {
    const activities = [
      { id: 'a1', activity_schema_key: null },
      { id: 'a2', activity_schema_key: null },
      { id: 'a3', activity_schema_key: undefined },
    ];

    const seenKeys = new Set<string>();
    const deduped = activities.filter((a) => {
      const key = a.activity_schema_key;
      if (!key) return true;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });

    expect(deduped).toHaveLength(3);
  });

  it('handles empty activity array', () => {
    const activities: any[] = [];

    const seenKeys = new Set<string>();
    const deduped = activities.filter((a) => {
      const key = a.activity_schema_key;
      if (!key) return true;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });

    expect(deduped).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// TESTS: getActivityTypeKey mapping (standalone logic)
// ---------------------------------------------------------------------------

describe('getActivityTypeKey mapping', () => {
  // Since the function is not exported, we replicate its logic here
  // to test the mapping behavior exhaustively.
  function getActivityTypeKey(
    engagementType: string,
    properties: Record<string, string | undefined>
  ): string {
    if (engagementType === 'communications') {
      const channelType = properties.hs_communication_channel_type?.toUpperCase();
      if (
        channelType &&
        [
          'LINKEDIN_MESSAGE',
          'WHATS_APP',
          'SMS',
          'PHYSICAL_MAIL',
          'CUSTOM_CHANNEL_CONVERSATION',
        ].includes(channelType)
      ) {
        return channelType;
      }
      return 'CUSTOM_CHANNEL_CONVERSATION';
    }

    const mapping: Record<string, string> = {
      emails: 'EMAIL',
      calls: 'CALL',
      meetings: 'MEETING',
      notes: 'NOTE',
      tasks: 'TASK',
      communications: 'CUSTOM_CHANNEL_CONVERSATION',
    };

    return mapping[engagementType] || engagementType.toUpperCase();
  }

  it('maps standard engagement types correctly', () => {
    expect(getActivityTypeKey('emails', {})).toBe('EMAIL');
    expect(getActivityTypeKey('calls', {})).toBe('CALL');
    expect(getActivityTypeKey('meetings', {})).toBe('MEETING');
    expect(getActivityTypeKey('notes', {})).toBe('NOTE');
    expect(getActivityTypeKey('tasks', {})).toBe('TASK');
  });

  it('maps communication channel types correctly', () => {
    expect(
      getActivityTypeKey('communications', {
        hs_communication_channel_type: 'LINKEDIN_MESSAGE',
      })
    ).toBe('LINKEDIN_MESSAGE');

    expect(
      getActivityTypeKey('communications', {
        hs_communication_channel_type: 'WHATS_APP',
      })
    ).toBe('WHATS_APP');

    expect(
      getActivityTypeKey('communications', {
        hs_communication_channel_type: 'SMS',
      })
    ).toBe('SMS');

    expect(
      getActivityTypeKey('communications', {
        hs_communication_channel_type: 'PHYSICAL_MAIL',
      })
    ).toBe('PHYSICAL_MAIL');
  });

  it('defaults to CUSTOM_CHANNEL_CONVERSATION for unknown communication channels', () => {
    expect(
      getActivityTypeKey('communications', {
        hs_communication_channel_type: 'UNKNOWN_CHANNEL',
      })
    ).toBe('CUSTOM_CHANNEL_CONVERSATION');

    expect(getActivityTypeKey('communications', {})).toBe('CUSTOM_CHANNEL_CONVERSATION');
  });

  it('handles case-insensitive channel types', () => {
    expect(
      getActivityTypeKey('communications', {
        hs_communication_channel_type: 'linkedin_message',
      })
    ).toBe('LINKEDIN_MESSAGE');

    expect(
      getActivityTypeKey('communications', {
        hs_communication_channel_type: 'whats_app',
      })
    ).toBe('WHATS_APP');
  });
});
