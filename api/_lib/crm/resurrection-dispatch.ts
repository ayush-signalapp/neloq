import type { CohortCriteria, CohortSyncResult } from '../agents/resurrection/types.js';

type CohortEntityType = 'deal' | 'lead';
type CohortEngagementType = 'emails' | 'calls' | 'meetings' | 'notes' | 'tasks' | 'communications';

interface ProviderScopedBase {
  provider: string;
  workspaceId: string;
}

interface SyncCohortInput extends ProviderScopedBase {
  criteria: CohortCriteria;
  segmentTag?: string;
}

interface SyncDealContactsInput extends ProviderScopedBase {
  dealIds: string[];
}

interface FetchCohortActivitiesInput extends ProviderScopedBase {
  entityType: CohortEntityType;
  entityIds: string[];
  engagementTypes: CohortEngagementType[];
  includeAssociatedLeadActivities?: boolean;
}

interface RecomputeTimestampsInput extends ProviderScopedBase {
  entityType: CohortEntityType;
  entityIds: string[];
}

function normalizeProvider(provider: string): string {
  return provider.trim().toLowerCase();
}

function assertSupportedResurrectionProvider(provider: string): 'hubspot' {
  const normalizedProvider = normalizeProvider(provider);
  if (normalizedProvider !== 'hubspot') {
    throw new Error(
      `[resurrection-dispatch] Unsupported CRM provider "${provider}" for resurrection sync`
    );
  }
  return 'hubspot';
}

export async function syncDealCohortByProvider(input: SyncCohortInput): Promise<CohortSyncResult> {
  assertSupportedResurrectionProvider(input.provider);
  const { syncDealCohortFromHubSpot } = await import('./hubspot/cohort-sync.js');
  return syncDealCohortFromHubSpot(input.workspaceId, input.criteria, input.segmentTag);
}

export async function syncLeadCohortByProvider(input: SyncCohortInput): Promise<CohortSyncResult> {
  assertSupportedResurrectionProvider(input.provider);
  const { syncLeadCohortFromHubSpot } = await import('./hubspot/cohort-sync.js');
  return syncLeadCohortFromHubSpot(input.workspaceId, input.criteria, input.segmentTag);
}

export async function syncDealContactsForCohortByProvider(
  input: SyncDealContactsInput
): Promise<{ contactIds: string[]; contactCount: number }> {
  assertSupportedResurrectionProvider(input.provider);
  const { syncDealContactsForCohort } = await import('./hubspot/cohort-sync.js');
  return syncDealContactsForCohort(input.workspaceId, input.dealIds);
}

export async function fetchCohortActivitiesByProvider(input: FetchCohortActivitiesInput): Promise<{
  activitiesSynced: number;
  entitiesProcessed: number;
  engagementBreakdown: Record<string, number>;
  errors: string[];
}> {
  assertSupportedResurrectionProvider(input.provider);
  const { fetchCohortActivitiesByType } = await import('./hubspot/fetch-cohort-activities.js');
  return fetchCohortActivitiesByType({
    workspaceId: input.workspaceId,
    entityType: input.entityType,
    entityIds: input.entityIds,
    engagementTypes: input.engagementTypes,
    includeAssociatedLeadActivities: input.includeAssociatedLeadActivities,
  });
}

export async function recomputeCohortTimestampsByProvider(
  input: RecomputeTimestampsInput
): Promise<{ updatedCount: number }> {
  assertSupportedResurrectionProvider(input.provider);
  const { recomputeTimestampsForEntities } = await import('./hubspot/fetch-cohort-activities.js');
  return recomputeTimestampsForEntities({
    workspaceId: input.workspaceId,
    entityType: input.entityType,
    entityIds: input.entityIds,
  });
}
