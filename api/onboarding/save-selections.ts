import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { z } from 'zod';
import { debugLog } from '../_lib/logging.js';

const SaveSelectionsSchema = z.object({
  teams: z.array(
    z.object({
      // HubSpot team IDs can be numbers, so accept both and convert to string
      id: z.union([z.string(), z.number()]).transform((val) => String(val)),
      name: z.string(),
    })
  ),
  activity_types: z.array(
    z.object({
      type: z.string(),
      label: z.string(),
      is_human: z.boolean(),
    })
  ),
  // Team scope: 'all' means monitor all teams (including future ones), 'selected' means only listed teams
  team_scope: z.enum(['all', 'selected']).optional().default('selected'),
});

async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    // Validate request body
    const body = SaveSelectionsSchema.parse(req.body);
    const { teams, activity_types, team_scope } = body;
    const workspace_id = auth.workspaceId;

    debugLog('[save-selections] Parsed data', {
      teamsCount: teams.length,
      activityTypesCount: activity_types.length,
      team_scope,
      workspace_id,
    });

    // Use an RLS-enforced client. Policies should ensure the caller is authorized
    // to modify only their workspace data.
    const supabase = createRlsClient(auth.authToken);

    // Save team scope to workspace_settings.onboarding_selections
    const { error: scopeError } = await supabase
      .from('workspace_settings')
      .update({
        onboarding_selections: {
          team_scope,
          selected_team_ids: teams.map((t) => t.id),
        },
      })
      .eq('workspace_id', workspace_id);

    if (scopeError) {
      console.error('Error saving team scope:', scopeError);
    }

    // Save teams to teams table
    debugLog('[save-selections] Saving teams', { workspace_id, count: teams.length });
    for (const team of teams) {
      const { data: teamData, error: teamError } = await supabase
        .from('teams')
        .upsert(
          {
            workspace_id: workspace_id,
            crm_id: team.id,
            name: team.name,
          },
          { onConflict: 'workspace_id,crm_id' }
        )
        .select();

      if (teamError) {
        console.error('[save-selections] Error saving team:', teamError);
      }
    }
    debugLog('[save-selections] Finished saving teams', { workspace_id });

    // Save activity types to activity_types table
    for (const activity of activity_types) {
      const { error: activityError } = await supabase.from('activity_types').upsert(
        {
          workspace_id: workspace_id,
          activity_schema_key: activity.type,
          label: activity.label,
          is_human: activity.is_human,
          is_filterable: true,
          integration_name: 'hubspot',
        },
        { onConflict: 'workspace_id,activity_schema_key' }
      );

      if (activityError) {
        console.error('Error saving activity type:', activityError);
      }
    }

    return res.status(200).json({
      success: true,
      saved: {
        teams: teams.length,
        activity_types: activity_types.length,
      },
    });
  } catch (error) {
    console.error('Save selections error:', error);
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid request body', details: error.errors });
    }
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
