import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
// Use local inngest client to avoid cross-directory import issues with Vercel dev
import { inngest } from '../_lib/inngest.js';
import { z } from 'zod';
import {
  ScopeCustomFilterSchema,
  ScopeDateFilterSchema,
  TeamScopeSchema,
} from '../_lib/contracts/settings-agents.js';

const LeadScopePayloadSchema = z
  .object({
    active_statuses: z.array(z.string()).optional(),
    date_filters: z.array(ScopeDateFilterSchema).optional(),
    custom_filters: z.array(ScopeCustomFilterSchema).optional(),
    teams: TeamScopeSchema.optional(),
  })
  .strict();

const DealScopePayloadSchema = z
  .object({
    active_stages: z.array(z.string()).optional(),
    date_filters: z.array(ScopeDateFilterSchema).optional(),
    custom_filters: z.array(ScopeCustomFilterSchema).optional(),
    teams: TeamScopeSchema.optional(),
    is_active: z.boolean().optional(),
  })
  .strict();

const ScopeUpdateSchema = z.discriminatedUnion('update_type', [
  z
    .object({
      update_type: z.literal('leads'),
      execution_context: z.literal('onboarding_recalculation'),
      scope_payload: LeadScopePayloadSchema,
      pipeline_id: z.undefined().optional(),
    })
    .strict(),
  z
    .object({
      update_type: z.literal('deals'),
      execution_context: z.literal('onboarding_recalculation'),
      scope_payload: DealScopePayloadSchema,
      pipeline_id: z.string().min(1),
    })
    .strict(),
  z
    .object({
      update_type: z.literal('teams'),
      execution_context: z.literal('onboarding_recalculation'),
      scope_payload: TeamScopeSchema,
      pipeline_id: z.undefined().optional(),
    })
    .strict(),
]);

async function handler(req: VercelRequest, res: VercelResponse) {
  // Require authentication
  const auth = getRequestAuth(req);

  try {
    // Validate request body
    const body = ScopeUpdateSchema.parse(req.body);

    // Trigger Inngest workflow to recalculate counts
    await inngest.send({
      name: 'crm/calculate-counts',
      data: {
        workspaceId: auth.workspaceId,
        executionContext: body.execution_context,
        updateType: body.update_type,
        scopePayload: body.scope_payload,
        pipelineId: body.pipeline_id,
      },
    });

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('Update scope error:', error);
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid request body', details: error.errors });
    }
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
