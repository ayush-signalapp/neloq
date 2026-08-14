import { inngest } from '../../inngest.js';
import { createWorkspaceScopedClient } from '../../supabase/client.js';
import type { CRMProviderName } from '../../crm/types.js';

export type CRMDispatchAction =
  | 'fetch-metadata'
  | 'calculate-counts'
  | 'save-agent-rules'
  | 'initial-sync-start'
  | 'nightly-sync-start'
  | 'cohort-generate-snapshot'
  | 'cohort-monthly-refresh'
  | 'outcome-data-refresh';

type WorkspaceScopedEventData = {
  workspaceId: string;
  [key: string]: unknown;
};

const PROVIDER_EVENT_MAP: Record<CRMDispatchAction, Partial<Record<CRMProviderName, string>>> = {
  'fetch-metadata': {
    hubspot: 'hubspot/fetch-metadata',
  },
  'calculate-counts': {
    hubspot: 'hubspot/calculate-counts',
  },
  'save-agent-rules': {
    hubspot: 'hubspot/save-agent-rules',
  },
  'initial-sync-start': {
    hubspot: 'crm/hubspot/initial-sync-start',
  },
  'nightly-sync-start': {
    hubspot: 'crm/hubspot/nightly-sync-start',
  },
  'cohort-generate-snapshot': {
    hubspot: 'hubspot/cohort-generate-snapshot',
  },
  'cohort-monthly-refresh': {
    hubspot: 'hubspot/cohort-monthly-refresh',
  },
  'outcome-data-refresh': {
    hubspot: 'hubspot/outcome-data-refresh-requested',
  },
};

export function resolveProviderEventName(action: CRMDispatchAction, provider: string): string {
  const normalizedProvider = provider.trim().toLowerCase() as CRMProviderName;
  const providerMap = PROVIDER_EVENT_MAP[action];
  const providerEventName = providerMap[normalizedProvider];

  if (!providerEventName) {
    throw new Error(`[crm-dispatch] Unsupported CRM provider "${provider}" for action "${action}"`);
  }

  return providerEventName;
}

export async function getActiveCRMProviderForWorkspace(
  workspaceId: string
): Promise<CRMProviderName> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const { data: integration, error } = await supabase
    .from('integrations')
    .select('id, provider, category')
    .eq('workspace_id', workspaceId)
    .eq('is_active', true)
    // Backwards-compat: older rows may have NULL category for CRM integrations.
    .in('provider', ['hubspot', 'pipedrive', 'salesforce'])
    .or('category.eq.crm,category.is.null')
    .maybeSingle();

  if (error || !integration?.provider) {
    throw new Error(`[crm-dispatch] No active CRM integration found for workspace ${workspaceId}`);
  }

  if (integration.category == null) {
    // Best-effort self-heal for legacy rows so other codepaths that require
    // category='crm' don't keep failing.
    await supabase.from('integrations').update({ category: 'crm' }).eq('id', integration.id);
  }

  return integration.provider.trim().toLowerCase() as CRMProviderName;
}

function createCRMDispatchFunction(
  functionId: string,
  sourceEventName: string,
  action: CRMDispatchAction,
  options?: { priority?: { run: string } }
) {
  return inngest.createFunction(
    {
      id: functionId,
      retries: 2,
      ...(options?.priority && { priority: options.priority }),
    },
    { event: sourceEventName },
    async ({ event, step }) => {
      const payload = event.data as WorkspaceScopedEventData;

      if (!payload.workspaceId || typeof payload.workspaceId !== 'string') {
        throw new Error(`[crm-dispatch] Missing workspaceId for action "${action}"`);
      }

      const provider = await step.run('resolve-provider', async () => {
        return getActiveCRMProviderForWorkspace(payload.workspaceId);
      });

      const providerEventName = resolveProviderEventName(action, provider);

      await step.run('dispatch-provider-event', async () => {
        await inngest.send({
          name: providerEventName,
          data: payload,
        });

        return { providerEventName };
      });

      return {
        success: true,
        workspaceId: payload.workspaceId,
        action,
        provider,
        providerEventName,
      };
    }
  );
}

export const crmFetchMetadataDispatch = createCRMDispatchFunction(
  'crm-fetch-metadata-dispatch',
  'crm/fetch-metadata',
  'fetch-metadata',
  { priority: { run: '600' } }
);

export const crmCalculateCountsDispatch = createCRMDispatchFunction(
  'crm-calculate-counts-dispatch',
  'crm/calculate-counts',
  'calculate-counts',
  { priority: { run: '600' } }
);

export const crmSaveAgentRulesDispatch = createCRMDispatchFunction(
  'crm-save-agent-rules-dispatch',
  'crm/save-agent-rules',
  'save-agent-rules',
  { priority: { run: '600' } }
);

export const crmInitialSyncStartDispatch = createCRMDispatchFunction(
  'crm-initial-sync-start-dispatch',
  'crm/initial-sync-start',
  'initial-sync-start'
);

export const crmNightlySyncStartDispatch = createCRMDispatchFunction(
  'crm-nightly-sync-start-dispatch',
  'crm/nightly-sync-start',
  'nightly-sync-start'
);

export const crmCohortGenerateSnapshotDispatch = createCRMDispatchFunction(
  'crm-cohort-generate-snapshot-dispatch',
  'crm/cohort-generate-snapshot',
  'cohort-generate-snapshot'
);

export const crmCohortMonthlyRefreshDispatch = createCRMDispatchFunction(
  'crm-cohort-monthly-refresh-dispatch',
  'crm/cohort-monthly-refresh',
  'cohort-monthly-refresh'
);

export const crmOutcomeDataRefreshDispatch = createCRMDispatchFunction(
  'crm-outcome-data-refresh-dispatch',
  'crm/outcome-data-refresh',
  'outcome-data-refresh'
);
