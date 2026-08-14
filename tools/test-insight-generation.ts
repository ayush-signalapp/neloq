/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Quick test script for insight generation.
 * Tests the full code path: hasInsightChanged → generateAndStoreLLMInsight
 *
 * Usage: npx tsx tools/test-insight-generation.ts
 */
import { config } from 'dotenv';
config({ path: '.env.local', override: true });
// Force re-read env after dotenv loads
import { createClient } from '@supabase/supabase-js';

// Use staging DB from .env.local
const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

// Staging Atlas config with 50 findings
const WORKSPACE_ID = '379d60ef-5d2d-497f-87c5-8699a8efae50';
const AGENT_CONFIG_ID = 'e27ac59a-5822-436e-9987-70a0568c641b';

async function main() {
  console.log('=== Testing Insight Generation ===\n');
  console.log(`Supabase URL: ${supabaseUrl}`);
  console.log(`Workspace: ${WORKSPACE_ID}`);
  console.log(`Agent Config: ${AGENT_CONFIG_ID}\n`);

  // Step 1: Test hasInsightChanged
  console.log('--- Step 1: hasInsightChanged ---');
  try {
    const { hasInsightChanged } = await import('../api/_lib/insights/generate-agent-insight.js');
    const changed = await hasInsightChanged(supabase, WORKSPACE_ID, AGENT_CONFIG_ID);
    console.log(`  Result: ${changed ? 'CHANGED (will regenerate)' : 'UNCHANGED (skip)'}\n`);
  } catch (err) {
    console.error('  ERROR in hasInsightChanged:', (err as Error).message);
    console.error('  Stack:', (err as Error).stack);
    return;
  }

  // Step 1.5: Test getEnrichedFindingSummary directly via fetchAllRows
  console.log('--- Step 1.5: Check findings count ---');
  try {
    const { fetchAllRows } = await import('../api/_lib/inngest/functions/initial-sync/utils.js');
    const findings = await fetchAllRows<any>(
      (from: number, to: number) =>
        supabase
          .from('findings')
          .select('id, current_signal_category, created_at, deal_id, lead_id, confidence_score')
          .eq('workspace_id', WORKSPACE_ID)
          .eq('agent_configuration_id', AGENT_CONFIG_ID)
          .eq('status', 'active')
          .range(from, to) as any
    );
    console.log(`  Active findings count: ${findings.length}`);
    if (findings.length > 0) {
      console.log(`  Sample finding:`, JSON.stringify(findings[0], null, 2));
    }
  } catch (err) {
    console.error('  ERROR fetching findings:', (err as Error).message);
  }

  // Step 2: Test generateAndStoreLLMInsight
  console.log('\n--- Step 2: generateAndStoreLLMInsight ---');
  try {
    const { generateAndStoreLLMInsight } =
      await import('../api/_lib/insights/generate-agent-insight.js');
    const result = await generateAndStoreLLMInsight(
      supabase,
      WORKSPACE_ID,
      AGENT_CONFIG_ID,
      'active_deal_guardian'
    );
    console.log(`  Result:`, JSON.stringify(result, null, 2));
  } catch (err) {
    console.error('  ERROR in generateAndStoreLLMInsight:', (err as Error).message);
    console.error('  Stack:', (err as Error).stack);
  }

  console.log('\n=== Done ===');
}

main().catch(console.error);
