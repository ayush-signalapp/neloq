/* eslint-disable @typescript-eslint/no-explicit-any */
import { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

/**
 * GET  /api/findings/column-preferences?viewKey=findings — column order + visibility + view state
 * PUT  /api/findings/column-preferences — partial update: columns and/or viewState
 *
 * viewKey scopes the row: 'findings' for shared column config, 'findings:{agentType}' for
 * per-agent view state. Defaults to 'findings' for backward compatibility.
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);
  const supabase = createRlsClient(auth.authToken);

  if (req.method === 'GET') {
    const viewKey = (req.query.viewKey as string) ?? 'findings';
    return handleGet(res, supabase, auth, viewKey);
  } else if (req.method === 'PUT') {
    return handlePut(req, res, supabase, auth);
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default withApiHandler({ methods: ['GET', 'PUT'], auth: 'required' }, handler);

// ─── Validation ──────────────────────────────────────────────────────

const VALID_VIEW_KEY_PATTERN = /^findings(:[a-z_]+)?$/;

type ColumnPref = { key: string; visible: boolean };

function isValidColumnsArray(val: unknown): val is ColumnPref[] {
  if (!Array.isArray(val)) return false;
  return val.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as any).key === 'string' &&
      typeof (item as any).visible === 'boolean'
  );
}

const filterValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.array(z.number()),
  z.null(),
]);

const viewStateSchema = z
  .object({
    signals: z.array(z.string()).optional(),
    teams: z.array(z.string()).optional(),
    pipelines: z.array(z.string()).optional(),
    outcomes: z.array(z.string()).optional(),
    month: z.string().optional(),
    cohortId: z.string().optional(),
    advancedFilters: z
      .object({
        conjunction: z.enum(['and', 'or']),
        conditions: z.array(
          z.object({
            field: z.string(),
            operator: z.enum([
              'eq',
              'neq',
              'gt',
              'gte',
              'lt',
              'lte',
              'in',
              'not_in',
              'contains',
              'not_contains',
              'between',
              'is_empty',
              'is_not_empty',
            ]),
            value: filterValueSchema.optional(),
            secondaryValue: filterValueSchema.optional(),
          })
        ),
      })
      .optional(),
    sortField: z.string().optional(),
    sortDirection: z.enum(['asc', 'desc']).optional(),
  })
  .nullable();

// ─── GET ──────────────────────────────────────────────────────────────

async function handleGet(
  res: VercelResponse,
  supabase: ReturnType<typeof createRlsClient>,
  auth: { workspaceId: string; user: { id: string } },
  viewKey: string
) {
  try {
    if (!VALID_VIEW_KEY_PATTERN.test(viewKey)) {
      return res.status(400).json({ error: 'Invalid viewKey' });
    }

    const { data, error } = await (supabase as any)
      .from('user_column_preferences')
      .select('columns, view_state')
      .eq('workspace_id', auth.workspaceId)
      .eq('user_id', auth.user.id)
      .eq('view_key', viewKey)
      .maybeSingle();

    if (error) {
      console.error('[column-preferences] GET error:', error);
      return res.status(500).json({ error: 'Failed to fetch column preferences' });
    }

    return res.status(200).json({
      columns: data?.columns ?? [],
      viewState: data?.view_state ?? null,
    });
  } catch (err) {
    console.error('[column-preferences] GET unexpected error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

// ─── PUT ──────────────────────────────────────────────────────────────

async function handlePut(
  req: VercelRequest,
  res: VercelResponse,
  supabase: ReturnType<typeof createRlsClient>,
  auth: { workspaceId: string; user: { id: string } }
) {
  try {
    const { columns, viewState, viewKey: bodyViewKey } = req.body || {};
    const viewKey = bodyViewKey ?? 'findings';

    if (!VALID_VIEW_KEY_PATTERN.test(viewKey)) {
      return res.status(400).json({ error: 'Invalid viewKey' });
    }

    // Must provide at least one data field
    if (columns === undefined && viewState === undefined) {
      return res.status(400).json({ error: 'Request must include columns and/or viewState' });
    }

    // Validate columns if provided
    if (columns !== undefined && !isValidColumnsArray(columns)) {
      return res
        .status(400)
        .json({ error: 'columns must be Array<{ key: string; visible: boolean }>' });
    }

    // Validate viewState if provided
    if (viewState !== undefined) {
      const parsed = viewStateSchema.safeParse(viewState);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'Invalid viewState shape',
          details: parsed.error.flatten(),
        });
      }
    }

    const workspace_id = auth.workspaceId;
    const user_id = auth.user.id;

    // Ensure the row exists (first save for a new user/agent).
    // ignoreDuplicates: true → ON CONFLICT DO NOTHING.
    const { error: ensureError } = await (supabase as any).from('user_column_preferences').upsert(
      {
        workspace_id,
        user_id,
        view_key: viewKey,
        columns: columns ?? [],
      },
      { onConflict: 'workspace_id,user_id,view_key', ignoreDuplicates: true }
    );

    if (ensureError) {
      console.error('[column-preferences] PUT ensure-row error:', ensureError);
      return res.status(500).json({ error: 'Failed to save preferences' });
    }

    // Update only the provided field(s) — avoids overwriting the other.
    const updatePayload: Record<string, unknown> = {};
    if (columns !== undefined) updatePayload.columns = columns;
    if (viewState !== undefined) updatePayload.view_state = viewState;

    const { error } = await (supabase as any)
      .from('user_column_preferences')
      .update(updatePayload)
      .eq('workspace_id', workspace_id)
      .eq('user_id', user_id)
      .eq('view_key', viewKey);

    if (error) {
      console.error('[column-preferences] PUT error:', error);
      return res.status(500).json({ error: 'Failed to save preferences' });
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[column-preferences] PUT unexpected error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
