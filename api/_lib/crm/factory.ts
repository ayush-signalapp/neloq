/**
 * CRM Provider Factory
 *
 * Creates the appropriate CRM provider instance based on the workspace's integration.
 * This is the main entry point for getting a CRM provider.
 */

import type { CRMProvider, CRMProviderName } from './types.js';
import { HubSpotProvider } from './providers/hubspot/index.js';
import { createServiceRoleClient } from '../supabase/client.js';

// Provider factory registry
const providerFactories: Record<CRMProviderName, (workspaceId: string) => CRMProvider> = {
  hubspot: (workspaceId) => new HubSpotProvider(workspaceId),
  // Future providers:
  // pipedrive: (workspaceId) => new PipedriveProvider(workspaceId),
  // salesforce: (workspaceId) => new SalesforceProvider(workspaceId),
  pipedrive: () => {
    throw new Error('Pipedrive provider not yet implemented');
  },
  salesforce: () => {
    throw new Error('Salesforce provider not yet implemented');
  },
};

/**
 * Get a CRM provider instance for a workspace
 *
 * This queries the database to determine which CRM is connected to the workspace,
 * then returns the appropriate provider instance.
 *
 * @param workspaceId - The workspace ID
 * @returns The CRM provider for this workspace
 * @throws Error if no active CRM integration found
 */
export async function getCRMProvider(workspaceId: string): Promise<CRMProvider> {
  const supabase = createServiceRoleClient();

  const { data: integration, error } = await supabase
    .from('integrations')
    .select('id, provider, category')
    .eq('workspace_id', workspaceId)
    .eq('is_active', true)
    // Backwards-compat: older rows may have NULL category for CRM integrations.
    .in('provider', ['hubspot', 'pipedrive', 'salesforce'])
    .or('category.eq.crm,category.is.null')
    .maybeSingle();

  if (error || !integration) {
    throw new Error(`No active CRM integration found for workspace ${workspaceId}`);
  }

  if (integration.category == null) {
    await supabase.from('integrations').update({ category: 'crm' }).eq('id', integration.id);
  }

  const providerName = integration.provider as CRMProviderName;
  const factory = providerFactories[providerName];

  if (!factory) {
    throw new Error(`Unknown CRM provider: ${providerName}`);
  }

  return factory(workspaceId);
}

/**
 * Get a CRM provider by name (when you already know which provider to use)
 *
 * Useful when you have the provider name from context and don't need a DB lookup.
 *
 * @param providerName - The provider name ('hubspot', 'pipedrive', etc.)
 * @param workspaceId - The workspace ID
 * @returns The CRM provider instance
 */
export function getCRMProviderByName(
  providerName: CRMProviderName,
  workspaceId: string
): CRMProvider {
  const factory = providerFactories[providerName];

  if (!factory) {
    throw new Error(`Unknown CRM provider: ${providerName}`);
  }

  return factory(workspaceId);
}

/**
 * Check if a provider is available/implemented
 *
 * @param providerName - The provider name to check
 * @returns true if the provider is implemented
 */
export function isProviderAvailable(providerName: string): providerName is CRMProviderName {
  if (providerName === 'hubspot') return true;
  // Add other providers as they're implemented
  // if (providerName === 'pipedrive') return true;
  // if (providerName === 'salesforce') return true;
  return false;
}

/**
 * Get list of all available CRM providers
 *
 * @returns Array of available provider names
 */
export function getAvailableProviders(): CRMProviderName[] {
  return ['hubspot'];
  // Return more as they're implemented:
  // return ['hubspot', 'pipedrive', 'salesforce'];
}
