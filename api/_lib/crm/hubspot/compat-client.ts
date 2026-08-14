import { getCRMClient } from '../index.js';
import type { CRMProvider } from '../types.js';

export type HubSpotEngagementType =
  | 'emails'
  | 'calls'
  | 'meetings'
  | 'notes'
  | 'tasks'
  | 'communications';

export interface HubSpotCompatClient extends CRMProvider {
  readonly workspaceId: string;
  readonly name: 'hubspot';

  searchDealsWithProperties(
    filters: any,
    properties: string[],
    limit?: number,
    after?: string
  ): Promise<{ results: any[]; paging?: { next?: { after: string } }; total: number }>;

  searchContactsWithProperties(
    filters: any,
    properties: string[],
    limit?: number,
    after?: string
  ): Promise<{ results: any[]; paging?: { next?: { after: string } }; total: number }>;

  batchReadContactsWithHistory(
    ids: string[],
    properties: string[],
    historyProperties: string[]
  ): Promise<{
    results: Array<{
      id: string;
      properties: Record<string, string | undefined>;
      propertiesWithHistory?: Record<
        string,
        Array<{
          value: string;
          timestamp: string;
          sourceType?: string;
          sourceId?: string;
        }>
      >;
    }>;
    errors?: any[];
  }>;

  batchReadDealsWithHistory(
    ids: string[],
    properties: string[],
    historyProperties: string[]
  ): Promise<{
    results: Array<{
      id: string;
      properties: Record<string, string | undefined>;
      propertiesWithHistory?: Record<
        string,
        Array<{
          value: string;
          timestamp: string;
          sourceType?: string;
          sourceId?: string;
        }>
      >;
    }>;
    errors?: any[];
  }>;

  batchGetDealContactAssociations(
    dealIds: string[]
  ): Promise<{ results: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }> }>;

  batchReadContactsRaw(
    ids: string[],
    properties: string[]
  ): Promise<{ results: any[]; errors?: any[] }>;
  batchReadDealsRaw(
    ids: string[],
    properties: string[]
  ): Promise<{ results: any[]; errors?: any[] }>;

  batchGetEngagementContactAssociations(
    engagementType: HubSpotEngagementType,
    engagementIds: string[]
  ): Promise<{ results: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }> }>;

  batchGetEngagementDealAssociations(
    engagementType: HubSpotEngagementType,
    engagementIds: string[]
  ): Promise<{ results: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }> }>;

  batchGetEntityEngagementAssociations(
    entityType: 'deals' | 'contacts',
    engagementType: HubSpotEngagementType,
    entityIds: string[]
  ): Promise<{ results: Array<{ from: { id: string }; to: Array<{ toObjectId: string }> }> }>;

  getAssociationsWithPagination(
    fromObjectType: string,
    fromObjectId: string,
    toObjectType: string,
    limit?: number,
    after?: string
  ): Promise<{
    results: Array<{ id: string; type: string }>;
    paging?: { next?: { after: string } };
  }>;

  batchReadEngagements(
    engagementType: HubSpotEngagementType,
    ids: string[],
    properties: string[]
  ): Promise<{ results: any[]; errors?: any[] }>;

  searchEngagements(
    objectType: HubSpotEngagementType,
    filters: any[],
    properties: string[],
    limit?: number,
    after?: string
  ): Promise<{ results: any[]; paging?: { next?: { after: string } }; total: number }>;
}

export async function getHubSpotCompatClient(workspaceId: string): Promise<HubSpotCompatClient> {
  const crm = await getCRMClient(workspaceId);
  if (crm.name !== 'hubspot') {
    throw new Error(
      `[crm] HubSpot compat client requested for non-HubSpot workspace ${workspaceId}`
    );
  }

  return crm as unknown as HubSpotCompatClient;
}
