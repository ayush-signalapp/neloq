import { inngest } from '../../inngest.js';
import { createWorkspaceScopedClient } from '../../supabase/client.js';
import { getCRMClient } from '../../crm/index.js';
import type { CRMAccountInfo, PropertyDefinition } from '../../crm/types.js';
import type { Json } from '../../types/database.js';
import { getOperatorsForField, getOnboardingOperatorsForField } from '../../hubspot/operators.js';
import { sendErrorAlert } from '../../utils/email.js';
import { toCanonicalCrmOptions } from '../../shared/crm-options.js';

export const fetchMetadata = inngest.createFunction(
  { id: 'hubspot-fetch-metadata', retries: 3, priority: { run: '600' } },
  { event: 'hubspot/fetch-metadata' },
  async ({ event, step }) => {
    const { workspaceId } = event.data;

    try {
      const crm = await getCRMClient(workspaceId);

      // ========================================================================
      // PHASE 1: Fetch all CRM data
      // All API calls to the CRM provider happen here. Results are held in
      // memory and persisted in Phase 2.
      // ========================================================================
      const teamResults = await step.run('fetch-teams', async () => crm.fetchTeams());

      const totalCounts = await step.run('fetch-total-counts', async () => {
        const leadsResponse = await crm.searchContacts(
          [{ operator: 'AND', filters: [{ field: 'status', operator: 'is_known', value: true }] }],
          ['id'],
          { limit: 1 }
        );

        const dealsResponse = await crm.searchDeals([], ['id'], { limit: 1 });

        return {
          total_leads_count: leadsResponse.total || 0,
          total_deals_count: dealsResponse.total || 0,
        };
      });

      const activityTypes = await step.run('fetch-activity-types', async () => {
        const crmActivityTypes = await crm.fetchActivityTypes().catch(() => []);

        // Start with mandatory standard activities (always human by default)
        const activities: Array<{ label: string; type: string; is_human: boolean }> = [
          { label: 'Call', type: 'CALL', is_human: true },
          { label: 'Meeting', type: 'MEETING', is_human: true },
          { label: 'Email', type: 'EMAIL', is_human: true },
          { label: 'Note', type: 'NOTE', is_human: true },
        ];

        for (const type of crmActivityTypes) {
          const exists = activities.some((a) => a.type === type.value);
          if (exists) continue;
          activities.push({
            label: type.label,
            type: type.value,
            is_human:
              type.is_human || ['SMS', 'WHATS_APP', 'LINKEDIN_MESSAGE'].includes(type.value),
          });
        }

        return activities;
      });

      const ownerResults = await step.run('fetch-owners', async () => crm.fetchOwners());
      const contactPropertyResults = await step.run('fetch-contact-properties', async () =>
        crm.fetchContactProperties()
      );
      const dealPropertyResults = await step.run('fetch-deal-properties', async () =>
        crm.fetchDealProperties()
      );
      const pipelines = await step.run('fetch-deal-pipelines', async () => crm.fetchPipelines());
      const accountInfo = (await step.run('fetch-account-info', async () => {
        return crm.fetchAccountInfo ? await crm.fetchAccountInfo() : null;
      })) as CRMAccountInfo | null;

      // ========================================================================
      // PHASE 2: Persist all metadata to the database
      // Everything is stored BEFORE marking onboarding_cache as 'complete',
      // so the frontend never navigates forward into pages that need this data
      // while it is still being written.
      // ========================================================================
      await step.run('store-owners', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        for (const owner of ownerResults) {
          await supabase.from('users').upsert(
            {
              workspace_id: workspaceId,
              crm_id: owner.id,
              email: owner.email?.toLowerCase(), // Normalize to lowercase for unique constraint
              full_name: owner.full_name,
              primary_team_id: owner.team_ids?.[0] || null,
              secondary_team_ids: owner.team_ids || [],
            },
            { onConflict: 'workspace_id,email' }
          );
        }
      });

      await step.run('update-workspace-settings', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        await supabase
          .from('workspaces')
          .update({
            currency: accountInfo?.currency || 'INR',
            timezone: accountInfo?.timezone || 'Asia/Kolkata',
            utc_offset: accountInfo?.utc_offset || '+05:30',
          })
          .eq('id', workspaceId);
      });

      // Store HubSpot portal ID for building HubSpot record URLs
      await step.run('store-hubspot-portal-id', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        if (accountInfo?.portal_id) {
          await supabase
            .from('integrations')
            .update({ remote_id: accountInfo.portal_id })
            .eq('workspace_id', workspaceId)
            .eq('provider', 'hubspot');
        }
      });

      const contactWhitelist: Record<
        string,
        { label: string; isFilterable: boolean; isOnboarding: boolean }
      > = {
        // Onboarding visible
        lifecyclestage: { label: 'Lifecycle Stage', isFilterable: true, isOnboarding: true },
        hs_lead_status: { label: 'Lead Status', isFilterable: true, isOnboarding: true },
        numemployees: { label: 'Number of Employees', isFilterable: true, isOnboarding: true },
        createdate: { label: 'Create Date', isFilterable: true, isOnboarding: true },
        lastmodifieddate: { label: 'Last Modified Date', isFilterable: true, isOnboarding: true },
        // Non-onboarding (for product use)
        email: { label: 'Email', isFilterable: true, isOnboarding: false },
        phone: { label: 'Phone', isFilterable: true, isOnboarding: false },
        hubspot_owner_id: { label: 'Contact Owner', isFilterable: true, isOnboarding: false },
        firstname: { label: 'First Name', isFilterable: false, isOnboarding: false },
        lastname: { label: 'Last Name', isFilterable: false, isOnboarding: false },
        company: { label: 'Company', isFilterable: false, isOnboarding: false },
        notes_last_updated: {
          label: 'Last Activity Date',
          isFilterable: false,
          isOnboarding: false,
        },
        hs_object_id: { label: 'Contact ID', isFilterable: false, isOnboarding: false },
      };

      await step.run('store-contact-attributes', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        // Store ALL contact properties from HubSpot (not just whitelisted).
        // Whitelisted properties get their filter/onboarding flags set;
        // non-whitelisted properties get false for both — available for custom field import.
        const rows = contactPropertyResults.map((prop: PropertyDefinition) => {
          const config = contactWhitelist[prop.name];
          return {
            workspace_id: workspaceId,
            integration_name: 'hubspot',
            resource_type: 'contact',
            attribute_schema_key: prop.name,
            attribute_label: config?.label || prop.label || prop.name,
            attribute_description: prop.description || null,
            data_type: prop.type,
            referenced_object_type: prop.referencedObjectType || null,
            is_custom: prop.is_custom ?? false,
            options: (prop.options ? toCanonicalCrmOptions(prop.options) : null) as Json,
            is_filterable: config?.isFilterable ?? false,
            is_onboarding_visible: config?.isOnboarding ?? false,
            supported_operators: config ? getOperatorsForField(prop.name, prop.type) : null,
            onboarding_operators: config?.isOnboarding
              ? getOnboardingOperatorsForField(prop.name, prop.type)
              : null,
          };
        });

        // Batch upsert in chunks of 50 to avoid payload limits
        const CHUNK_SIZE = 50;
        for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
          await supabase.from('crm_attributes').upsert(rows.slice(i, i + CHUNK_SIZE), {
            onConflict: 'workspace_id,integration_name,resource_type,attribute_schema_key',
          });
        }
      });

      // Manual injection of computed/system contact fields
      await step.run('inject-manual-contact-attributes', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const manualContactFields = [
          {
            key: 'full_name',
            label: 'Full Name',
            type: 'string',
            filterable: true,
            operators: ['contains', 'does_not_contain', 'is', 'is_not', 'starts_with'],
          },
          {
            key: 'associated_company_ids',
            label: 'Associated Companies',
            type: 'jsonb',
            filterable: false,
            operators: null,
          },
        ];
        for (const field of manualContactFields) {
          await supabase.from('crm_attributes').upsert(
            {
              workspace_id: workspaceId,
              integration_name: 'hubspot',
              resource_type: 'contact',
              attribute_schema_key: field.key,
              attribute_label: field.label,
              data_type: field.type,
              options: null,
              is_filterable: field.filterable,
              is_onboarding_visible: false,
              supported_operators: field.operators,
              onboarding_operators: null,
            },
            { onConflict: 'workspace_id,integration_name,resource_type,attribute_schema_key' }
          );
        }
      });

      // Note: Lead status options are stored in crm_attributes via store-contact-attributes step.
      // The get-calibration-data API will filter active statuses when building default rules.

      const dealWhitelist: Record<
        string,
        { label: string; isFilterable: boolean; isOnboarding: boolean }
      > = {
        // Onboarding visible
        amount: { label: 'Deal Value', isFilterable: true, isOnboarding: true },
        createdate: { label: 'Create Date', isFilterable: true, isOnboarding: true },
        dealstage: { label: 'Deal Stage', isFilterable: true, isOnboarding: true },
        hs_lastmodifieddate: {
          label: 'Last Modified Date',
          isFilterable: true,
          isOnboarding: true,
        },
        pipeline: { label: 'Pipeline', isFilterable: true, isOnboarding: true },
        // Non-onboarding (for product use)
        hs_object_id: { label: 'Deal ID', isFilterable: false, isOnboarding: false },
        closedate: { label: 'Close Date', isFilterable: false, isOnboarding: false },
        hubspot_owner_id: { label: 'Deal Owner', isFilterable: true, isOnboarding: false },
        dealname: { label: 'Deal Name', isFilterable: false, isOnboarding: false },
        notes_last_updated: {
          label: 'Last Activity Date',
          isFilterable: false,
          isOnboarding: false,
        },
      };

      await step.run('store-deal-attributes', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const rows = dealPropertyResults.map((prop: PropertyDefinition) => {
          const config = dealWhitelist[prop.name];
          return {
            workspace_id: workspaceId,
            integration_name: 'hubspot',
            resource_type: 'deal',
            attribute_schema_key: prop.name,
            attribute_label: config?.label || prop.label || prop.name,
            attribute_description: prop.description || null,
            data_type: prop.type,
            referenced_object_type: prop.referencedObjectType || null,
            is_custom: prop.is_custom ?? false,
            options: (prop.options ? toCanonicalCrmOptions(prop.options) : null) as Json,
            is_filterable: config?.isFilterable ?? false,
            is_onboarding_visible: config?.isOnboarding ?? false,
            supported_operators: config ? getOperatorsForField(prop.name, prop.type) : null,
            onboarding_operators: config?.isOnboarding
              ? getOnboardingOperatorsForField(prop.name, prop.type)
              : null,
          };
        });

        const CHUNK_SIZE = 50;
        for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
          await supabase.from('crm_attributes').upsert(rows.slice(i, i + CHUNK_SIZE), {
            onConflict: 'workspace_id,integration_name,resource_type,attribute_schema_key',
          });
        }
      });

      // Manual injection of computed/system deal fields
      await step.run('inject-manual-deal-attributes', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const manualDealFields = [
          {
            key: 'associated_contact_ids',
            label: 'Associated Contacts',
            type: 'jsonb',
            filterable: false,
            operators: null,
          },
          {
            key: 'associated_company_ids',
            label: 'Associated Companies',
            type: 'jsonb',
            filterable: false,
            operators: null,
          },
        ];
        for (const field of manualDealFields) {
          await supabase.from('crm_attributes').upsert(
            {
              workspace_id: workspaceId,
              integration_name: 'hubspot',
              resource_type: 'deal',
              attribute_schema_key: field.key,
              attribute_label: field.label,
              data_type: field.type,
              options: null,
              is_filterable: field.filterable,
              is_onboarding_visible: false,
              supported_operators: field.operators,
              onboarding_operators: null,
            },
            { onConflict: 'workspace_id,integration_name,resource_type,attribute_schema_key' }
          );
        }
      });

      // Seed default field mappings for this workspace
      await step.run('seed-default-field-mappings', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const defaults = [
          {
            canonical_field: 'deal_value',
            crm_property: 'amount',
            entity_type: 'deal',
            display_label: 'Deal Value',
          },
          {
            canonical_field: 'deal_owner',
            crm_property: 'hubspot_owner_id',
            entity_type: 'deal',
            display_label: 'Deal Owner',
          },
          {
            canonical_field: 'deal_name',
            crm_property: 'dealname',
            entity_type: 'deal',
            display_label: 'Deal Name',
          },
          {
            canonical_field: 'close_date',
            crm_property: 'closedate',
            entity_type: 'deal',
            display_label: 'Close Date',
          },
          {
            canonical_field: 'deal_stage',
            crm_property: 'dealstage',
            entity_type: 'deal',
            display_label: 'Deal Stage',
          },
          {
            canonical_field: 'deal_pipeline',
            crm_property: 'pipeline',
            entity_type: 'deal',
            display_label: 'Pipeline',
          },
          {
            canonical_field: 'lead_owner',
            crm_property: 'hubspot_owner_id',
            entity_type: 'lead',
            display_label: 'Lead Owner',
          },
          {
            canonical_field: 'lead_status',
            crm_property: 'hs_lead_status',
            entity_type: 'lead',
            display_label: 'Lead Status',
          },
          {
            canonical_field: 'lead_source',
            crm_property: 'hs_object_source_label',
            entity_type: 'lead',
            display_label: 'Lead Source',
          },
        ];

        const rows = defaults.map((d) => ({
          workspace_id: workspaceId,
          ...d,
          field_type: 'core' as const,
          provider: 'hubspot',
        }));

        // Note: cast to any until database types are regenerated with this table
        const { error } = await (
          supabase
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .from('workspace_field_mappings' as any) as any
        ).upsert(rows, {
          onConflict: 'workspace_id,canonical_field,entity_type',
          ignoreDuplicates: true,
        });

        if (error) {
          console.warn('[fetch-metadata] Failed to seed default field mappings:', error.message);
        }

        return { seeded: rows.length };
      });

      await step.run('process-pipelines', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);
        const allPipelines: Array<{ label: string; value: string; displayOrder: number }> = [],
          allStages: Array<{
            label: string;
            value: string;
            pipeline_id: string;
            pipeline_label: string;
            is_closed: boolean;
          }> = [];
        const pipelineResults = Array.isArray(pipelines) ? pipelines : [];
        for (const pipeline of pipelineResults) {
          allPipelines.push({
            label: pipeline.name,
            value: pipeline.id,
            displayOrder: pipeline.display_order ?? 0,
          });
          const stages = Array.isArray(pipeline?.stages) ? pipeline.stages : [];
          for (const stage of stages) {
            allStages.push({
              label: stage.name,
              value: stage.id,
              pipeline_id: pipeline.id,
              pipeline_label: pipeline.name,
              is_closed: stage.is_closed ?? false,
            });
          }
        }
        // Store pipeline and stage options in crm_attributes for use by get-calibration-data API
        await supabase
          .from('crm_attributes')
          .update({ options: allPipelines })
          .eq('workspace_id', workspaceId)
          .eq('attribute_schema_key', 'pipeline')
          .eq('resource_type', 'deal');
        await supabase
          .from('crm_attributes')
          .update({ options: allStages })
          .eq('workspace_id', workspaceId)
          .eq('attribute_schema_key', 'dealstage')
          .eq('resource_type', 'deal');
      });

      // ========================================================================
      // PHASE 3: Mark onboarding as complete
      // This is the LAST step. The frontend polls for status === 'complete' to
      // know when to show results on the Analysis Result page. By placing this
      // after ALL data persistence, the next page (/meet-your-agents) is
      // guaranteed to find pipelines, stages, and properties already in the DB.
      // ========================================================================
      await step.run('store-onboarding-cache', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        // Count user-facing properties (exclude internal hs_ system properties
        // unless they're in the whitelist like hs_lead_status, hs_object_source_label)
        const whitelistedHsContactProps = new Set(
          Object.keys(contactWhitelist).filter((k) => k.startsWith('hs_'))
        );
        const whitelistedHsDealProps = new Set(
          Object.keys(dealWhitelist).filter((k) => k.startsWith('hs_'))
        );

        const userFacingDealCount = dealPropertyResults.filter(
          (p: PropertyDefinition) => !p.name.startsWith('hs_') || whitelistedHsDealProps.has(p.name)
        ).length;

        const userFacingLeadCount = contactPropertyResults.filter(
          (p: PropertyDefinition) =>
            !p.name.startsWith('hs_') || whitelistedHsContactProps.has(p.name)
        ).length;

        const onboardingCache = {
          status: 'complete',
          total_leads_count: totalCounts.total_leads_count,
          total_deals_count: totalCounts.total_deals_count,
          teams: teamResults.map((t: { id: string; name: string }) => ({ id: t.id, name: t.name })),
          activity_types: activityTypes,
          deal_attribute_count: userFacingDealCount,
          lead_attribute_count: userFacingLeadCount,
          meta: {
            generated_at: new Date().toISOString(),
            version: 'v2_simplified',
          },
        };

        const { error } = await supabase
          .from('workspace_settings')
          .update({ onboarding_cache: onboardingCache })
          .eq('workspace_id', workspaceId);

        if (error) throw error;

        return onboardingCache;
      });

      // Note: agent_configurations are NOT created here anymore.
      // They are created in finish-setup when user completes Step 3 of onboarding.
      // activeLeadStatuses and activeDealStageFilters are stored in crm_attributes options
      // and will be used by the get-calibration-data API to build default rules.

      return {
        success: true,
        workspaceId,
        totalCounts,
        teamsCount: teamResults.length,
        activityTypesCount: activityTypes.length,
      };
    } catch (error) {
      await sendErrorAlert(error as Error, { workspaceId, step: 'fetch-metadata' });
      throw error;
    }
  }
);
