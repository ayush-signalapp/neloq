import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createWorkspaceScopedClient } from '../_lib/supabase/client.js';

/**
 * Disconnect CRM integration and delete all workspace data.
 *
 * On reconnection, the initial sync will rebuild everything from the CRM.
 *
 * PHASE 1 — Delete agent outputs & CRM-derived data (children first):
 *   feedback_log, decision_traces, resurrection_outcome_snapshots,
 *   resurrection_run_chunks, findings, resurrection_cohorts,
 *   agent_runs, monthly_outcome_snapshots
 *
 * PHASE 2 — Delete ephemeral/computed data:
 *   cohort_snapshot_cells_temp, cohort_snapshots,
 *   cohort_recommendations, cohort_snapshot_jobs
 *
 * PHASE 3 — Delete CRM data & config:
 *   activities, deals, leads, active_agent_rules, resurrection_rule_sets,
 *   agent_configurations, activity_types, crm_attributes, crm_sync_state,
 *   teams, workspace_invites, users (except caller), integrations
 *
 * PHASE 4 — Reset workspace_settings
 *
 * Tables PRESERVED:
 *   workspaces, workspace_settings (row kept, fields reset), workspace_usage,
 *   logged-in user's users record
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const workspace_id = auth.workspaceId;
    const preserve_user_email = auth.user.email;

    // Create workspace-scoped Supabase client (sets RLS context)
    const supabase = await createWorkspaceScopedClient(workspace_id);

    // Only super admins can disconnect CRM.
    const { data: requester, error: requesterError } = await supabase
      .from('users')
      .select('role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', workspace_id)
      .single();

    if (requesterError || !requester) {
      return res.status(403).json({ error: 'User not found in workspace' });
    }

    if (requester.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only super admins can disconnect CRM' });
    }

    const errors: string[] = [];
    const deletedCounts: Record<string, number> = {};

    // Helper to delete all rows from a table for this workspace
    const deleteTable = async (
      tableName: string,
      options?: {
        filterColumn?: string;
        filterValue?: string;
        neqColumn?: string;
        neqValue?: string;
      }
    ) => {
      let query = (supabase as any).from(tableName).delete().eq('workspace_id', workspace_id);

      if (options?.filterColumn && options?.filterValue) {
        query = query.eq(options.filterColumn, options.filterValue);
      }
      if (options?.neqColumn && options?.neqValue) {
        query = query.neq(options.neqColumn, options.neqValue);
      }

      const { data, error } = await query.select('id');

      if (error) {
        console.error(`Error deleting ${tableName}:`, error);
        errors.push(tableName);
      } else {
        deletedCounts[tableName] = data?.length || 0;
      }
    };

    // ========================================================================
    // PHASE 1: Delete agent outputs & CRM-derived data (children first)
    // ========================================================================

    // 1.1 feedback_log (FK → findings CASCADE, FK → users CASCADE)
    await deleteTable('feedback_log');

    // 1.2 decision_traces (FK → findings SET NULL, FK → agent_runs CASCADE)
    await deleteTable('decision_traces');

    // 1.3 resurrection_outcome_snapshots (FK → resurrection_cohorts CASCADE)
    await deleteTable('resurrection_outcome_snapshots');

    // 1.4 resurrection_run_chunks (FK → agent_runs CASCADE)
    // Note: this table uses agent_run_id not workspace_id, so delete via agent_runs
    {
      const { data: runIds } = await supabase
        .from('agent_runs')
        .select('id')
        .eq('workspace_id', workspace_id);

      if (runIds && runIds.length > 0) {
        const ids = runIds.map((r: { id: string }) => r.id);
        const { data, error } = await (supabase as any)
          .from('resurrection_run_chunks')
          .delete()
          .in('agent_run_id', ids)
          .select('id');

        if (error) {
          console.error('Error deleting resurrection_run_chunks:', error);
          errors.push('resurrection_run_chunks');
        } else {
          deletedCounts['resurrection_run_chunks'] = data?.length || 0;
        }
      } else {
        deletedCounts['resurrection_run_chunks'] = 0;
      }
    }

    // 1.5 findings (FK → deals CASCADE, FK → leads CASCADE)
    await deleteTable('findings');

    // 1.6 resurrection_cohorts (FK → agent_runs SET NULL)
    await deleteTable('resurrection_cohorts');

    // 1.7 agent_runs (FK → agent_configurations CASCADE)
    await deleteTable('agent_runs');

    // 1.8 monthly_outcome_snapshots (no child FKs)
    await deleteTable('monthly_outcome_snapshots');

    // ========================================================================
    // PHASE 2: Delete ephemeral/computed data
    // ========================================================================

    // 2.1 cohort_snapshot_cells_temp (FK → cohort_snapshot_jobs CASCADE)
    await deleteTable('cohort_snapshot_cells_temp');

    // 2.2 cohort_snapshots
    await deleteTable('cohort_snapshots');

    // 2.3 cohort_recommendations
    await deleteTable('cohort_recommendations');

    // 2.4 cohort_snapshot_jobs
    await deleteTable('cohort_snapshot_jobs');

    // ========================================================================
    // PHASE 3: Delete CRM data & config
    // ========================================================================

    // 3.1 activities (FK → activity_types RESTRICT — must delete before activity_types)
    await deleteTable('activities');

    // 3.2 deals
    await deleteTable('deals');

    // 3.3 leads
    await deleteTable('leads');

    // 3.4 active_agent_rules (FK → agent_configurations RESTRICT)
    await deleteTable('active_agent_rules');

    // 3.5 resurrection_rule_sets (FK → agent_configurations CASCADE)
    await deleteTable('resurrection_rule_sets');

    // 3.6 agent_configurations
    await deleteTable('agent_configurations');

    // 3.7 activity_types
    await deleteTable('activity_types');

    // 3.8 crm_attributes
    await deleteTable('crm_attributes');

    // 3.9 crm_sync_state
    await deleteTable('crm_sync_state');

    // 3.10 teams
    await deleteTable('teams');

    // 3.11 workspace_invites (FK → users: invited_by RESTRICT — must delete before users)
    await deleteTable('workspace_invites');

    // 3.12 users (except logged-in user)
    await deleteTable('users', { neqColumn: 'email', neqValue: preserve_user_email });

    // 3.13 integrations
    await deleteTable('integrations');

    // ========================================================================
    // PHASE 4: Reset workspace_settings
    // ========================================================================
    const { error: settingsError } = await supabase
      .from('workspace_settings')
      .update({
        onboarding_cache: null,
        onboarding_step: 'connect_crm',
        onboarding_selections: null,
        last_nightly_sync_at: null,
        onboarding_email_sent_at: null,
        initial_sync_job_id: null,
        initial_sync_started_at: null,
        initial_sync_completed_at: null,
        initial_sync_status: null,
      })
      .eq('workspace_id', workspace_id);

    if (settingsError) {
      console.error('Error resetting workspace_settings:', settingsError);
      errors.push('workspace_settings');
    }

    // ========================================================================
    // Summary
    // ========================================================================
    if (errors.length > 0) {
      console.error(`Disconnect partially failed for workspace ${workspace_id}:`, errors);
      return res.status(207).json({
        success: false,
        message: 'Some cleanup operations failed',
        failed_tables: errors,
        deleted_counts: deletedCounts,
      });
    }

    console.log(`Workspace ${workspace_id} disconnected and cleaned up successfully`);
    console.log('Deleted counts:', deletedCounts);

    return res.status(200).json({
      success: true,
      message: 'Workspace disconnected. All CRM data has been removed.',
      deleted_counts: deletedCounts,
      preserved_user: preserve_user_email || null,
    });
  } catch (error) {
    console.error('Disconnect error:', error);

    return res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred during disconnect',
    });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
