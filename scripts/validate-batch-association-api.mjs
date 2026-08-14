/**
 * Validate HubSpot v4 Batch Association API for All 6 Engagement Types
 *
 * Tests that `POST /crm/v4/associations/{entityType}/{engagementType}/batch/read`
 * works for all combinations needed by the Two-Phase Architecture (D3).
 *
 * Usage:
 *   WORKSPACE_ID=<uuid> node scripts/validate-batch-association-api.mjs
 *
 * Prerequisites:
 *   - Valid HubSpot integration for the workspace
 *   - At least some deals with activities in the workspace
 */

import { createWorkspaceScopedClient } from '../api/_lib/supabase/client.js';
import { getHubSpotCompatClient } from '../api/_lib/crm/hubspot/compat-client.js';

const ENGAGEMENT_TYPES = ['emails', 'calls', 'meetings', 'notes', 'tasks', 'communications'];
const ENTITY_TYPES = ['deals', 'contacts'];

async function main() {
  const workspaceId = process.env.WORKSPACE_ID;
  if (!workspaceId) {
    console.error('❌ WORKSPACE_ID environment variable is required');
    process.exit(1);
  }

  console.log(
    `\n🔍 Validating batch association API for workspace ${workspaceId.slice(0, 8)}...\n`
  );

  const supabase = await createWorkspaceScopedClient(workspaceId);
  const hubspot = await getHubSpotCompatClient(workspaceId);

  // Get a few deal and contact CRM IDs to test with
  const { data: deals } = await supabase
    .from('deals')
    .select('crm_id')
    .eq('workspace_id', workspaceId)
    .not('crm_id', 'is', null)
    .limit(5);

  const { data: leads } = await supabase
    .from('leads')
    .select('crm_id')
    .eq('workspace_id', workspaceId)
    .not('crm_id', 'is', null)
    .limit(5);

  const sampleIds = {
    deals: (deals || []).map((d) => d.crm_id).filter(Boolean),
    contacts: (leads || []).map((l) => l.crm_id).filter(Boolean),
  };

  console.log(`Sample deal CRM IDs: ${sampleIds.deals.length}`);
  console.log(`Sample contact CRM IDs: ${sampleIds.contacts.length}\n`);

  if (sampleIds.deals.length === 0 && sampleIds.contacts.length === 0) {
    console.error('❌ No deals or contacts found in workspace');
    process.exit(1);
  }

  const results = [];

  for (const entityType of ENTITY_TYPES) {
    const ids = sampleIds[entityType];
    if (ids.length === 0) {
      console.log(`⏭️  Skipping ${entityType} — no sample IDs\n`);
      continue;
    }

    for (const engagementType of ENGAGEMENT_TYPES) {
      const label = `${entityType} → ${engagementType}`;
      try {
        const start = Date.now();
        const result = await hubspot.batchGetEntityEngagementAssociations(
          entityType,
          engagementType,
          ids
        );
        const duration = Date.now() - start;

        const totalAssociations = (result.results || []).reduce(
          (sum, r) => sum + (r.to || []).length,
          0
        );

        console.log(
          `✅ ${label.padEnd(30)} ${duration}ms  ${result.results?.length || 0} entities → ${totalAssociations} associations`
        );
        results.push({ label, status: 'ok', duration, totalAssociations });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.log(`❌ ${label.padEnd(30)} FAILED: ${msg}`);
        results.push({ label, status: 'error', error: msg });
      }
    }
    console.log();
  }

  // Summary
  const passed = results.filter((r) => r.status === 'ok').length;
  const failed = results.filter((r) => r.status === 'error').length;
  console.log(`\n${'='.repeat(60)}`);
  console.log(`Results: ${passed} passed, ${failed} failed out of ${results.length} tests`);

  if (failed > 0) {
    console.log('\n❌ FAILED tests:');
    for (const r of results.filter((r) => r.status === 'error')) {
      console.log(`  ${r.label}: ${r.error}`);
    }
    process.exit(1);
  } else {
    console.log('\n✅ All batch association API endpoints validated successfully!');
    console.log(
      'The Two-Phase Architecture (D3) can safely use batchGetEntityEngagementAssociations.'
    );
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
