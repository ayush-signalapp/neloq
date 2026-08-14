import { describe, expect, it } from 'vitest';
import {
  fetchCohortActivitiesByProvider,
  recomputeCohortTimestampsByProvider,
  syncDealCohortByProvider,
  syncDealContactsForCohortByProvider,
  syncLeadCohortByProvider,
} from './resurrection-dispatch.js';

const dummyCriteria = {
  segment: 'open',
  period: 'Q1 2026',
} as any;

describe('resurrection-dispatch provider guards', () => {
  it('rejects unsupported provider for deal cohort sync', async () => {
    await expect(
      syncDealCohortByProvider({
        provider: 'salesforce',
        workspaceId: 'ws_123',
        criteria: dummyCriteria,
      })
    ).rejects.toThrow(/unsupported crm provider/i);
  });

  it('rejects unsupported provider for lead cohort sync', async () => {
    await expect(
      syncLeadCohortByProvider({
        provider: 'pipedrive',
        workspaceId: 'ws_123',
        criteria: dummyCriteria,
      })
    ).rejects.toThrow(/unsupported crm provider/i);
  });

  it('rejects unsupported provider for deal-contact sync', async () => {
    await expect(
      syncDealContactsForCohortByProvider({
        provider: 'salesforce',
        workspaceId: 'ws_123',
        dealIds: ['deal_1'],
      })
    ).rejects.toThrow(/unsupported crm provider/i);
  });

  it('rejects unsupported provider for activity sync and timestamp recompute', async () => {
    await expect(
      fetchCohortActivitiesByProvider({
        provider: 'salesforce',
        workspaceId: 'ws_123',
        entityType: 'deal',
        entityIds: ['entity_1'],
        engagementTypes: ['emails'],
      })
    ).rejects.toThrow(/unsupported crm provider/i);

    await expect(
      recomputeCohortTimestampsByProvider({
        provider: 'pipedrive',
        workspaceId: 'ws_123',
        entityType: 'lead',
        entityIds: ['entity_1'],
      })
    ).rejects.toThrow(/unsupported crm provider/i);
  });
});
