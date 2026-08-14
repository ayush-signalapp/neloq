/**
 * Agent Re-Sync Notifier
 *
 * Sends email when an agent completes its initial sync AFTER onboarding
 * (i.e., when a user re-enables an agent from Settings).
 *
 * Multi-pipeline aggregation:
 * - Atlas has multiple pipeline configs, each emitting its own completion event
 * - This notifier waits until ALL active Atlas pipelines have completed before
 *   sending a single aggregated email (same pattern as onboarding-complete-notifier)
 * - Iris has a single config, so email sends immediately
 *
 * Dedup: Uses agent_runs.completed_notification_email_sent_at to
 * prevent duplicates for the same run.
 *
 * Trigger logic:
 * - Same events as onboarding-complete-notifier
 * - Only fires when onboarding_email_sent_at IS set (post-onboarding)
 * - The onboarding notifier skips when onboarding_email_sent_at IS set
 * - So exactly one notifier handles each completion event
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { sendEmail } from '../../../email/resend.js';
import { getAppBaseUrl } from '../../../shared/app-url.js';
import {
  generateAgentResyncCompleteSubject,
  generateAgentResyncCompleteEmailHtml,
} from '../../../email/templates/agent-resync-complete.js';

const EMAIL_FROM = 'Neloq <hey@neloq.com>';
const APP_URL = getAppBaseUrl();

export const agentResyncNotifier = inngest.createFunction(
  {
    id: 'agent-resync-notifier',
    retries: 3,
    priority: { run: '600' },
  },
  [{ event: 'iris/initial-sync-complete' }, { event: 'atlas/initial-sync-complete' }],
  async ({ event, step }) => {
    const { workspaceId } = event.data;
    const eventName = event.name;

    console.info(`[agent-resync-notifier] Received ${eventName} for workspace ${workspaceId}`);

    // -------------------------------------------------------------------------
    // Step 1: Only handle post-onboarding completions
    // -------------------------------------------------------------------------
    const isPostOnboarding = await step.run('check-is-post-onboarding', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);
      const { data: settings } = await supabase
        .from('workspace_settings')
        .select('onboarding_email_sent_at')
        .eq('workspace_id', workspaceId)
        .single();

      return !!(settings as Record<string, unknown>)?.onboarding_email_sent_at;
    });

    if (!isPostOnboarding) {
      return { skipped: true, reason: 'onboarding-not-complete' };
    }

    // -------------------------------------------------------------------------
    // Step 2: Check if we should send now or wait for other pipelines
    // Atlas has multiple pipeline configs; wait until ALL have completed.
    // Iris has a single config, so send immediately.
    // -------------------------------------------------------------------------
    const shouldSend = await step.run('check-should-send', async () => {
      if (eventName === 'iris/initial-sync-complete') {
        return true;
      }

      // Atlas: check if ALL active pipeline configs have a completed initial_sync run
      const supabase = await createWorkspaceScopedClient(workspaceId);

      const { data: atlasConfigs } = await supabase
        .from('agent_configurations')
        .select('id, configuration')
        .eq('workspace_id', workspaceId)
        .eq('agent_type', 'active_deal_guardian');

      const activeAtlasConfigIds = (atlasConfigs || [])
        .filter((c) => (c.configuration as Record<string, unknown> | null)?.is_active)
        .map((c) => c.id);

      if (activeAtlasConfigIds.length === 0) return true;

      // Only consider unnotified runs (from this re-sync cycle, not old ones)
      const { data: completedRuns } = await supabase
        .from('agent_runs')
        .select('agent_configuration_id')
        .in('agent_configuration_id', activeAtlasConfigIds)
        .eq('run_type', 'initial_sync')
        .eq('status', 'completed')
        .is('completed_notification_email_sent_at', null);

      const completedConfigIds = new Set(
        (completedRuns || []).map((r) => r.agent_configuration_id)
      );

      const allDone = activeAtlasConfigIds.every((id: string) => completedConfigIds.has(id));

      if (!allDone) {
        console.info(
          `[agent-resync-notifier] Not all Atlas pipelines done (${completedConfigIds.size}/${activeAtlasConfigIds.length}), waiting`
        );
      }

      return allDone;
    });

    if (!shouldSend) {
      return { skipped: true, reason: 'waiting-for-other-pipelines' };
    }

    // -------------------------------------------------------------------------
    // Step 3: Gather aggregate stats across all pipeline runs
    // -------------------------------------------------------------------------
    const stats = await step.run('gather-stats', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      const agentType =
        eventName === 'iris/initial-sync-complete' ? 'active_lead_monitor' : 'active_deal_guardian';

      const { data: configs } = await supabase
        .from('agent_configurations')
        .select('id')
        .eq('workspace_id', workspaceId)
        .eq('agent_type', agentType);

      const configIds = (configs || []).map((c) => c.id);
      if (configIds.length === 0) {
        return { totalRecords: 0, totalFindings: 0, runIds: [] as string[] };
      }

      // Get records processed from unnotified completed runs
      const { data: runs } = await supabase
        .from('agent_runs')
        .select('id, records_processed')
        .in('agent_configuration_id', configIds)
        .eq('run_type', 'initial_sync')
        .eq('status', 'completed')
        .is('completed_notification_email_sent_at', null);

      let totalRecords = 0;
      const runIds: string[] = [];

      for (const run of runs || []) {
        totalRecords += run.records_processed || 0;
        runIds.push(run.id);
      }

      // Count flagged findings (at_risk + stalled only, excludes opportunity)
      const { count } = await supabase
        .from('findings')
        .select('id', { count: 'exact', head: true })
        .in('agent_configuration_id', configIds)
        .in('current_signal', ['at_risk', 'stalled']);

      return { totalRecords, totalFindings: count || 0, runIds };
    });

    if (stats.runIds.length === 0) {
      return { skipped: true, reason: 'no-unnotified-runs' };
    }

    // -------------------------------------------------------------------------
    // Step 4: Get recipient
    // -------------------------------------------------------------------------
    const recipient = await step.run('get-recipient', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      const { data: owner } = await supabase
        .from('users')
        .select('email, full_name')
        .eq('workspace_id', workspaceId)
        .eq('role', 'super_admin')
        .limit(1)
        .single();

      if (owner) return { email: owner.email, name: owner.full_name || '' };

      const { data: admin } = await supabase
        .from('users')
        .select('email, full_name')
        .eq('workspace_id', workspaceId)
        .eq('role', 'admin')
        .eq('status', 'active')
        .limit(1)
        .single();

      if (!admin) throw new Error(`No admin user found for workspace ${workspaceId}`);
      return { email: admin.email, name: admin.full_name || '' };
    });

    // -------------------------------------------------------------------------
    // Step 5: Send email
    // -------------------------------------------------------------------------
    const agentName = eventName === 'iris/initial-sync-complete' ? 'Iris' : 'Atlas';
    const agentSlug = eventName === 'iris/initial-sync-complete' ? 'lead-monitor' : 'deal-guardian';

    await step.run('send-email', async () => {
      const reviewUrl = `${APP_URL}/findings/${agentSlug}?signal=at-risk`;

      const html = generateAgentResyncCompleteEmailHtml({
        recipientName: recipient.name,
        agentName,
        recordsAnalysed: stats.totalRecords,
        findingsFlagged: stats.totalFindings,
        reviewUrl,
      });

      const subject = generateAgentResyncCompleteSubject({
        agentName,
        findingsFlagged: stats.totalFindings,
      });

      const result = await sendEmail({
        from: EMAIL_FROM,
        to: recipient.email,
        subject,
        html,
      });

      if (!result.success) {
        throw new Error(`Failed to send agent resync email: ${result.error}`);
      }

      console.info(
        `[agent-resync-notifier] Sent email to ${recipient.email} for ${agentName} resync (${stats.totalRecords} records, ${stats.totalFindings} findings)`
      );
    });

    // -------------------------------------------------------------------------
    // Step 6: Mark all runs as notified (dedup)
    // -------------------------------------------------------------------------
    await step.run('mark-notification-sent', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      for (const runId of stats.runIds) {
        await supabase
          .from('agent_runs')
          .update({ completed_notification_email_sent_at: new Date().toISOString() })
          .eq('id', runId);
      }

      console.info(
        `[agent-resync-notifier] Marked ${stats.runIds.length} runs as notified for workspace ${workspaceId}`
      );
    });

    return {
      success: true,
      agentName,
      emailSentTo: recipient.email,
      totalRecords: stats.totalRecords,
      totalFindings: stats.totalFindings,
      runsNotified: stats.runIds.length,
    };
  }
);
