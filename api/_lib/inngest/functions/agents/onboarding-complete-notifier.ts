/**
 * Onboarding Complete Notifier
 *
 * Sends an email to the workspace owner when their onboarding agents
 * (Iris and/or Atlas) finish their initial analysis.
 *
 * Trigger logic:
 * - iris/initial-sync-complete: If Atlas is NOT active, send email immediately.
 *   If Atlas IS active, skip — Atlas completion will trigger the email.
 * - atlas/initial-sync-complete: Always check if all Atlas pipelines are done,
 *   then send email (Atlas is always the last agent when active).
 *
 * Deduplication: Uses workspace_settings.onboarding_email_sent_at to prevent
 * duplicate emails (e.g., multi-pipeline Atlas emitting multiple completion events).
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { sendEmail } from '../../../email/resend.js';
import { getAppBaseUrl } from '../../../shared/app-url.js';
import {
  generateOnboardingCompleteEmailHtml,
  generateOnboardingCompleteSubject,
} from '../../../email/templates/onboarding-agents-complete.js';

// =============================================================================
// CONSTANTS
// =============================================================================

const EMAIL_FROM = 'Neloq <hey@neloq.com>';
const APP_URL = getAppBaseUrl();

// =============================================================================
// FUNCTION
// =============================================================================

export const onboardingCompleteNotifier = inngest.createFunction(
  {
    id: 'onboarding-complete-notifier',
    retries: 3,
    priority: { run: '600' },
  },
  [{ event: 'iris/initial-sync-complete' }, { event: 'atlas/initial-sync-complete' }],
  async ({ event, step }) => {
    const { workspaceId } = event.data;
    const eventName = event.name;

    console.info(
      `[onboarding-complete-notifier] Received ${eventName} for workspace ${workspaceId}`
    );

    // -------------------------------------------------------------------------
    // Step 1: Check if onboarding email was already sent (dedup)
    // -------------------------------------------------------------------------
    const alreadySent = await step.run('check-dedup', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      const { data: settings } = await supabase
        .from('workspace_settings')
        .select('onboarding_email_sent_at')
        .eq('workspace_id', workspaceId)
        .single();

      return !!(settings as Record<string, unknown>)?.onboarding_email_sent_at;
    });

    if (alreadySent) {
      console.info(
        `[onboarding-complete-notifier] Email already sent for workspace ${workspaceId}, skipping`
      );
      return { skipped: true, reason: 'already-sent' };
    }

    // -------------------------------------------------------------------------
    // Step 2: Check if we should send now or wait for the other agent
    // -------------------------------------------------------------------------
    const shouldSend = await step.run('check-should-send', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      if (eventName === 'iris/initial-sync-complete') {
        // Iris finished — check if Atlas is also active
        const { data: atlasConfigs } = await supabase
          .from('agent_configurations')
          .select('id, configuration')
          .eq('workspace_id', workspaceId)
          .eq('agent_type', 'active_deal_guardian');

        const activeAtlasConfigs = (atlasConfigs || []).filter(
          (c) => (c.configuration as Record<string, unknown> | null)?.is_active
        );

        if (activeAtlasConfigs.length > 0) {
          console.info(
            `[onboarding-complete-notifier] Atlas is active (${activeAtlasConfigs.length} configs), waiting for Atlas completion`
          );
          return false;
        }

        // Atlas not active — Iris is the only agent, send now
        return true;
      }

      // Atlas finished — check all Atlas pipelines are done
      const { data: atlasConfigs } = await supabase
        .from('agent_configurations')
        .select('id, configuration')
        .eq('workspace_id', workspaceId)
        .eq('agent_type', 'active_deal_guardian');

      const activeAtlasConfigIds = (atlasConfigs || [])
        .filter((c) => (c.configuration as Record<string, unknown> | null)?.is_active)
        .map((c) => c.id);

      if (activeAtlasConfigIds.length === 0) {
        // Shouldn't happen (we received atlas event), but handle gracefully
        return true;
      }

      // Count completed initial_sync runs for these configs
      const { data: completedRuns } = await supabase
        .from('agent_runs')
        .select('agent_configuration_id')
        .in('agent_configuration_id', activeAtlasConfigIds)
        .eq('run_type', 'initial_sync')
        .eq('status', 'completed');

      const completedConfigIds = new Set(
        (completedRuns || []).map((r) => r.agent_configuration_id)
      );

      const allDone = activeAtlasConfigIds.every((id: string) => completedConfigIds.has(id));

      if (!allDone) {
        console.info(
          `[onboarding-complete-notifier] Not all Atlas pipelines done (${completedConfigIds.size}/${activeAtlasConfigIds.length}), waiting`
        );
        return false;
      }

      return true;
    });

    if (!shouldSend) {
      return { skipped: true, reason: 'waiting-for-other-agent' };
    }

    // -------------------------------------------------------------------------
    // Step 3: Gather stats from agent_runs
    // -------------------------------------------------------------------------
    const stats = await step.run('gather-stats', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      // Check which agents are active
      const { data: configs } = await supabase
        .from('agent_configurations')
        .select('id, agent_type, configuration')
        .eq('workspace_id', workspaceId)
        .in('agent_type', ['active_lead_monitor', 'active_deal_guardian']);

      const irisActive = (configs || []).some(
        (c) =>
          c.agent_type === 'active_lead_monitor' &&
          (c.configuration as Record<string, unknown> | null)?.is_active
      );
      const atlasActive = (configs || []).some(
        (c) =>
          c.agent_type === 'active_deal_guardian' &&
          (c.configuration as Record<string, unknown> | null)?.is_active
      );

      const irisConfigIds = (configs || [])
        .filter(
          (c) =>
            c.agent_type === 'active_lead_monitor' &&
            (c.configuration as Record<string, unknown> | null)?.is_active
        )
        .map((c) => c.id);
      const atlasConfigIds = (configs || [])
        .filter(
          (c) =>
            c.agent_type === 'active_deal_guardian' &&
            (c.configuration as Record<string, unknown> | null)?.is_active
        )
        .map((c) => c.id);

      // Get records processed from agent_runs (deals/leads analysed)
      let leadsAnalysed = 0;
      let dealsAnalysed = 0;

      if (irisConfigIds.length > 0) {
        const { data: irisRuns } = await supabase
          .from('agent_runs')
          .select('records_processed')
          .in('agent_configuration_id', irisConfigIds)
          .eq('run_type', 'initial_sync')
          .eq('status', 'completed');

        for (const run of irisRuns || []) {
          leadsAnalysed += run.records_processed || 0;
        }
      }

      if (atlasConfigIds.length > 0) {
        const { data: atlasRuns } = await supabase
          .from('agent_runs')
          .select('records_processed')
          .in('agent_configuration_id', atlasConfigIds)
          .eq('run_type', 'initial_sync')
          .eq('status', 'completed');

        for (const run of atlasRuns || []) {
          dealsAnalysed += run.records_processed || 0;
        }
      }

      // Count flagged findings (at_risk + stalled only, excludes opportunity)
      const allConfigIds = [...irisConfigIds, ...atlasConfigIds];
      let findingsFlagged = 0;

      if (allConfigIds.length > 0) {
        const { count } = await supabase
          .from('findings')
          .select('id', { count: 'exact', head: true })
          .in('agent_configuration_id', allConfigIds)
          .in('current_signal', ['at_risk', 'stalled']);

        findingsFlagged = count || 0;
      }

      return {
        irisActive,
        atlasActive,
        leadsAnalysed,
        dealsAnalysed,
        findingsFlagged,
      };
    });

    // Log when no records were processed (0 leads/deals is valid — agents still ran)
    if (stats.leadsAnalysed === 0 && stats.dealsAnalysed === 0) {
      console.info(
        `[onboarding-complete-notifier] No records to process for workspace ${workspaceId}, but agents completed — sending email`
      );
    }

    // -------------------------------------------------------------------------
    // Step 4: Get workspace owner info
    // -------------------------------------------------------------------------
    const recipient = await step.run('get-recipient', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      // Workspace creator has role 'super_admin'
      const { data: owner, error } = await supabase
        .from('users')
        .select('email, full_name')
        .eq('workspace_id', workspaceId)
        .eq('role', 'super_admin')
        .limit(1)
        .single();

      if (error || !owner) {
        // Fallback: get any admin user
        const { data: admin } = await supabase
          .from('users')
          .select('email, full_name')
          .eq('workspace_id', workspaceId)
          .eq('role', 'admin')
          .eq('status', 'active')
          .limit(1)
          .single();

        if (!admin) {
          throw new Error(`No admin user found for workspace ${workspaceId}`);
        }
        return { email: admin.email, name: admin.full_name || '' };
      }

      return { email: owner.email, name: owner.full_name || '' };
    });

    // -------------------------------------------------------------------------
    // Step 5: Send email
    // -------------------------------------------------------------------------
    await step.run('send-email', async () => {
      const agentSlug = stats.atlasActive ? 'deal-guardian' : 'lead-monitor';
      const reviewUrl = `${APP_URL}/findings/${agentSlug}?signal=at-risk`;
      const settingsUrl = `${APP_URL}/settings`;

      const html = generateOnboardingCompleteEmailHtml({
        recipientName: recipient.name,
        irisActive: stats.irisActive,
        atlasActive: stats.atlasActive,
        dealsAnalysed: stats.dealsAnalysed,
        leadsAnalysed: stats.leadsAnalysed,
        findingsFlagged: stats.findingsFlagged,
        reviewUrl,
        settingsUrl,
      });

      const subject = generateOnboardingCompleteSubject({
        irisActive: stats.irisActive,
        atlasActive: stats.atlasActive,
        findingsFlagged: stats.findingsFlagged,
      });

      const result = await sendEmail({
        from: EMAIL_FROM,
        to: recipient.email,
        subject,
        html,
      });

      if (!result.success) {
        throw new Error(`Failed to send onboarding complete email: ${result.error}`);
      }

      console.info(
        `[onboarding-complete-notifier] Sent email to ${recipient.email} for workspace ${workspaceId}`
      );
    });

    // -------------------------------------------------------------------------
    // Step 6: Mark email as sent (dedup flag)
    // -------------------------------------------------------------------------
    await step.run('mark-sent', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      await supabase
        .from('workspace_settings')
        .update({
          onboarding_email_sent_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as Record<string, unknown>)
        .eq('workspace_id', workspaceId);

      console.info(
        `[onboarding-complete-notifier] Marked onboarding email as sent for workspace ${workspaceId}`
      );
    });

    return {
      success: true,
      emailSentTo: recipient.email,
      stats,
    };
  }
);
