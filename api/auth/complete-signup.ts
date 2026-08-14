import { VercelRequest, VercelResponse } from '@vercel/node';
import { withApiHandler } from '../_lib/api-handler.js';
import { createServiceRoleClient } from '../_lib/supabase/client.js';

/**
 * Complete signup endpoint
 * Called after Supabase Auth signup/signin to ensure workspace exists
 *
 * Flow:
 * 1. Check if user already has a workspace (return it)
 * 2. Check for pending invite by email (link to existing workspace)
 * 3. Check for shadow user with same email (upgrade to active)
 * 4. Create new workspace + user (as admin)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  // Handle CORS preflight

  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing authorization header' });
  }

  const token = authHeader.substring(7);

  const supabase = createServiceRoleClient();

  try {
    console.log('[complete-signup] Validating token...');

    // Validate auth token
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      console.error('[complete-signup] Auth error:', authError);
      return res.status(401).json({ error: 'Invalid token', details: authError?.message });
    }

    console.log('[complete-signup] User authenticated:', user.id, user.email);

    // ── STEP 1: Check if user already has a workspace (most common case on page reload) ──
    const { data: existingUser, error: existingUserError } = await supabase
      .from('users')
      .select('id, workspace_id, status')
      .eq('auth_user_id', user.id)
      .single();

    if (existingUser) {
      // Fetch onboarding_step from workspace_settings
      const { data: settings } = await supabase
        .from('workspace_settings')
        .select('onboarding_step')
        .eq('workspace_id', existingUser.workspace_id)
        .single();

      return res.status(200).json({
        workspace_id: existingUser.workspace_id,
        user_id: existingUser.id,
        onboarding_step: settings?.onboarding_step || 'connect_crm',
        already_exists: true,
      });
    }

    // ── STEP 2: Check for pending workspace invite by email ──
    const { data: pendingInvite, error: inviteError } = await supabase
      .from('workspace_invites')
      .select(
        `
        id,
        workspace_id,
        user_id,
        expires_at,
        accepted_at
      `
      )
      .ilike('users.email', user.email!)
      .is('accepted_at', null)
      .gt('expires_at', new Date().toISOString())
      .single();

    // If the above query doesn't work due to join syntax, try direct approach
    if (!pendingInvite && !inviteError) {
      // Check via users table
      const { data: invitedUser } = await supabase
        .from('users')
        .select('id, workspace_id, status')
        .ilike('email', user.email!)
        .eq('status', 'invited')
        .single();

      if (invitedUser) {
        console.log('[complete-signup] Found invited user, checking for valid invite');

        // Verify there's a valid invite
        const { data: validInvite } = await supabase
          .from('workspace_invites')
          .select('id, workspace_id')
          .eq('user_id', invitedUser.id)
          .is('accepted_at', null)
          .gt('expires_at', new Date().toISOString())
          .single();

        if (validInvite) {
          console.log(
            '[complete-signup] Accepting pending invite for workspace:',
            validInvite.workspace_id
          );

          // Link user to auth account
          const { error: linkError } = await supabase
            .from('users')
            .update({
              auth_user_id: user.id,
              status: 'active',
              role: 'admin',
            })
            .eq('id', invitedUser.id);

          if (linkError) {
            console.error('[complete-signup] Error linking invited user:', linkError);
            return res.status(500).json({ error: 'Failed to accept invitation' });
          }

          // Mark invite as accepted
          await supabase
            .from('workspace_invites')
            .update({ accepted_at: new Date().toISOString() })
            .eq('id', validInvite.id);

          // Fetch onboarding_step
          const { data: inviteSettings } = await supabase
            .from('workspace_settings')
            .select('onboarding_step')
            .eq('workspace_id', validInvite.workspace_id)
            .single();

          return res.status(200).json({
            workspace_id: validInvite.workspace_id,
            user_id: invitedUser.id,
            onboarding_step: inviteSettings?.onboarding_step || 'completed',
            accepted_invite: true,
          });
        }
      }
    }

    // Check for shadow user with same email (case-insensitive)
    const { data: shadowUser, error: shadowUserError } = await supabase
      .from('users')
      .select('id, workspace_id')
      .ilike('email', user.email!)
      .eq('status', 'shadow')
      .single();

    console.log('[complete-signup] Shadow user check:', shadowUser, shadowUserError?.message);

    if (shadowUser) {
      // Link shadow user to auth account and upgrade to active admin
      const { error: updateError } = await supabase
        .from('users')
        .update({
          auth_user_id: user.id,
          status: 'active',
          role: 'admin',
        })
        .eq('id', shadowUser.id);

      if (updateError) {
        console.error('Error upgrading shadow user:', updateError);
        return res.status(500).json({ error: 'Failed to upgrade shadow user' });
      }

      // Fetch onboarding_step from workspace_settings
      const { data: shadowSettings } = await supabase
        .from('workspace_settings')
        .select('onboarding_step')
        .eq('workspace_id', shadowUser.workspace_id)
        .single();

      return res.status(200).json({
        workspace_id: shadowUser.workspace_id,
        user_id: shadowUser.id,
        onboarding_step: shadowSettings?.onboarding_step || 'connect_crm',
        upgraded_from_shadow: true,
      });
    }

    // Check if there's an orphaned user with this email (from a failed previous signup)
    // This can happen if a user signs up in Supabase Auth but the workspace creation fails
    const { data: orphanedUser, error: orphanedUserError } = await supabase
      .from('users')
      .select('id, workspace_id, auth_user_id')
      .ilike('email', user.email!)
      .is('auth_user_id', null) // Not linked to any auth account yet
      .single();

    console.log('[complete-signup] Orphaned user check:', orphanedUser, orphanedUserError?.message);

    if (orphanedUser) {
      // Link this orphaned user to the auth account
      const { error: linkError } = await supabase
        .from('users')
        .update({
          auth_user_id: user.id,
          status: 'active',
          role: 'admin',
        })
        .eq('id', orphanedUser.id);

      if (linkError) {
        console.error('[complete-signup] Error linking orphaned user:', linkError);
        return res
          .status(500)
          .json({ error: 'Failed to link user account', details: linkError.message });
      }

      console.log('[complete-signup] Linked orphaned user:', orphanedUser.id);

      // Fetch onboarding_step from workspace_settings
      const { data: orphanedSettings } = await supabase
        .from('workspace_settings')
        .select('onboarding_step')
        .eq('workspace_id', orphanedUser.workspace_id)
        .single();

      return res.status(200).json({
        workspace_id: orphanedUser.workspace_id,
        user_id: orphanedUser.id,
        onboarding_step: orphanedSettings?.onboarding_step || 'connect_crm',
        linked_orphaned: true,
      });
    }

    // Create new workspace and user
    // Accept optional metadata from signup profile form
    const {
      workspaceName: providedWorkspaceName,
      fullName: providedFullName,
      inviteCode,
    } = req.body || {};

    const workspaceId = crypto.randomUUID();
    const fallbackName = user.email?.split('@')[0] || 'My Workspace';
    const finalWorkspaceName = providedWorkspaceName?.trim() || `${fallbackName}'s Workspace`;

    // Look up invite to get usage limits (if invite code was provided)
    let inviteActiveAgentLimit: number | undefined;
    let inviteResurrectionLimit: number | undefined;

    if (inviteCode) {
      const { data: inviteData } = await supabase
        .from('signup_invites')
        .select('active_agent_limit, resurrection_limit')
        .eq('invite_code', inviteCode.toUpperCase().trim())
        .is('used_at', null)
        .single();

      if (inviteData) {
        inviteActiveAgentLimit = inviteData.active_agent_limit ?? undefined;
        inviteResurrectionLimit = inviteData.resurrection_limit ?? undefined;
        console.log(
          '[complete-signup] Invite limits:',
          inviteActiveAgentLimit,
          inviteResurrectionLimit
        );
      }
    }

    // Create workspace (with usage limits from invite, or DB defaults if not set)
    const workspaceRow: {
      id: string;
      name: string;
      currency: string;
      active_agent_limit?: number;
      resurrection_limit?: number;
    } = {
      id: workspaceId,
      name: finalWorkspaceName,
      currency: 'USD',
    };
    if (inviteActiveAgentLimit !== undefined)
      workspaceRow.active_agent_limit = inviteActiveAgentLimit;
    if (inviteResurrectionLimit !== undefined)
      workspaceRow.resurrection_limit = inviteResurrectionLimit;

    const { error: workspaceError } = await supabase.from('workspaces').insert(workspaceRow);

    if (workspaceError) {
      console.error('[complete-signup] Error creating workspace:', workspaceError);
      return res
        .status(500)
        .json({ error: 'Failed to create workspace', details: workspaceError.message });
    }

    // Create workspace settings
    const { error: settingsError } = await supabase.from('workspace_settings').insert({
      workspace_id: workspaceId,
    });

    if (settingsError) {
      console.error('[complete-signup] Error creating workspace settings:', settingsError);
      // Don't fail - settings can be created later
    } else {
      console.log('[complete-signup] Workspace settings created');
    }

    // Create initial workspace_usage row for the current billing period
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    const { error: usageError } = await supabase.from('workspace_usage').insert({
      workspace_id: workspaceId,
      period_start: periodStart.toISOString().split('T')[0],
      period_end: periodEnd.toISOString().split('T')[0],
      active_agent_unique_records: 0,
      resurrection_run_records: 0,
    });

    if (usageError) {
      console.error('[complete-signup] Error creating workspace usage:', usageError);
      // Don't fail - usage row can be created lazily by usage.ts endpoint
    } else {
      console.log('[complete-signup] Workspace usage initialized');
    }

    // Create user as super admin (workspace owner)
    const { data: newUser, error: userError } = await supabase
      .from('users')
      .insert({
        workspace_id: workspaceId,
        auth_user_id: user.id,
        email: user.email!,
        full_name: providedFullName?.trim() || user.user_metadata?.full_name || null,
        role: 'super_admin',
        status: 'active',
      })
      .select('id')
      .single();

    if (userError) {
      console.error('[complete-signup] Error creating user:', userError);

      // If the unique constraint on auth_user_id was violated, a concurrent request
      // already created this user. Clean up the duplicate workspace and return the
      // existing user instead of failing.
      if (userError.code === '23505') {
        console.log(
          '[complete-signup] Duplicate detected (unique constraint), cleaning up and returning existing user'
        );
        // Clean up the workspace we just created (it's a duplicate)
        await supabase.from('workspace_usage').delete().eq('workspace_id', workspaceId);
        await supabase.from('workspace_settings').delete().eq('workspace_id', workspaceId);
        await supabase.from('workspaces').delete().eq('id', workspaceId);

        // Re-fetch the user that was created by the concurrent request
        const { data: raceWinner } = await supabase
          .from('users')
          .select('id, workspace_id')
          .eq('auth_user_id', user.id)
          .single();

        if (raceWinner) {
          const { data: raceSettings } = await supabase
            .from('workspace_settings')
            .select('onboarding_step')
            .eq('workspace_id', raceWinner.workspace_id)
            .single();

          return res.status(200).json({
            workspace_id: raceWinner.workspace_id,
            user_id: raceWinner.id,
            onboarding_step: raceSettings?.onboarding_step || 'connect_crm',
            already_exists: true,
          });
        }
      }

      // If user creation fails for another reason, clean up the workspace
      await supabase.from('workspace_usage').delete().eq('workspace_id', workspaceId);
      await supabase.from('workspace_settings').delete().eq('workspace_id', workspaceId);
      await supabase.from('workspaces').delete().eq('id', workspaceId);
      return res.status(500).json({ error: 'Failed to create user', details: userError.message });
    }

    console.log('[complete-signup] User created:', newUser.id);

    // Mark signup invite as used (if invite code was provided)
    if (inviteCode) {
      const { error: inviteUpdateError } = await supabase
        .from('signup_invites')
        .update({ used_at: new Date().toISOString(), used_by: user.id })
        .eq('invite_code', inviteCode.toUpperCase().trim())
        .is('used_at', null);

      if (inviteUpdateError) {
        console.error('[complete-signup] Error marking invite as used:', inviteUpdateError);
        // Don't fail - the account is created, invite tracking is secondary
      } else {
        console.log('[complete-signup] Signup invite marked as used');
      }
    }

    return res.status(201).json({
      workspace_id: workspaceId,
      user_id: newUser.id,
      onboarding_step: 'connect_crm',
      created: true,
    });
  } catch (error) {
    console.error('Complete signup error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST' }, handler);
