import { z } from 'zod';

export const TeamScopeSchema = z
  .object({
    mode: z.enum(['all', 'selected']),
    included_ids: z.array(z.string()),
  })
  .strict();

export const ScopeDateFilterSchema = z
  .object({
    property: z.string().min(1),
    duration_days: z.number().int().optional(),
    operator: z.string().min(1).optional(),
    value: z.string().min(1).optional(),
    value_end: z.string().min(1).optional(),
  })
  .strict();

export const ScopeCustomFilterSchema = z
  .object({
    field: z.string().min(1),
    operator: z.string().min(1),
    value: z.unknown(),
  })
  .strict();

const SignalSchema = z.union([
  z.string().min(1),
  z
    .object({
      label: z.string().min(1),
      keywords: z.array(z.string()).optional(),
      rulebroadmatch: z.boolean().optional(),
    })
    .strict(),
]);

const RuleConditionSchema = z
  .object({
    property: z.string().min(1),
    operator: z.string().min(1).optional(),
    value: z.union([z.number(), z.boolean()]).optional(),
    unit: z.string().optional(),
    scope: z.string().optional(),
    selected_types: z.array(z.string()).optional(),
    check_future_task: z.boolean().optional(),
    overdue_task_value: z.number().optional(),
    overdue_task_unit: z.string().optional(),
    window_basis: z.string().optional(),
    window_value: z.number().optional(),
    window_unit: z.string().optional(),
  })
  .passthrough();

const LeadMonitorRuleSchema = z
  .object({
    status_id: z.string().min(1),
    label: z.string().min(1),
    bucket: z.string().min(1),
    conditions: z.array(RuleConditionSchema),
  })
  .strict();

const DealGuardianRuleSchema = z
  .object({
    stage_id: z.string().min(1),
    label: z.string().min(1),
    bucket: z.string().min(1),
    conditions: z.array(RuleConditionSchema),
  })
  .strict();

const LeadMonitorPayloadSchema = z
  .object({
    active_statuses: z.array(z.string()),
    date_filters: z.array(ScopeDateFilterSchema).optional(),
    custom_filters: z.array(ScopeCustomFilterSchema).optional(),
    rule_set: z.array(LeadMonitorRuleSchema),
    signals_to_watch: z.array(SignalSchema),
  })
  .strict();

const DealGuardianPayloadSchema = z
  .object({
    pipeline_id: z.string().min(1),
    pipeline_label: z.string().min(1),
    active_stages: z.array(z.string()),
    date_filters: z.array(ScopeDateFilterSchema).optional(),
    custom_filters: z.array(ScopeCustomFilterSchema).optional(),
    rule_set: z.array(DealGuardianRuleSchema),
    signals_to_watch: z.array(SignalSchema),
  })
  .strict();

const ResurrectionRuleSetSchema = z
  .object({
    id: z.string().optional(),
    name: z.string().optional(),
    enabled: z.boolean().optional(),
    is_modified: z.boolean().optional(),
    config: z.record(z.string(), z.unknown()),
  })
  .strict();

const ResurrectionPayloadSchema = z
  .object({
    presets: z.array(ResurrectionRuleSetSchema),
    custom: z.array(ResurrectionRuleSetSchema),
  })
  .strict();

const AgentsPayloadSchema = z
  .object({
    deal_guardian_enabled: z.boolean(),
    lead_monitor_enabled: z.boolean(),
    lead_monitor: LeadMonitorPayloadSchema.optional(),
    deal_guardians: z.array(DealGuardianPayloadSchema).optional(),
    phoenix: ResurrectionPayloadSchema.optional(),
    ember: ResurrectionPayloadSchema.optional(),
  })
  .strict();

export const SettingsAgentsUpdatePayloadSchema = z
  .object({
    team_scope: TeamScopeSchema,
    agents: AgentsPayloadSchema,
  })
  .strict()
  .superRefine((payload, ctx) => {
    if (payload.agents.lead_monitor_enabled && !payload.agents.lead_monitor) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['agents', 'lead_monitor'],
        message: 'lead_monitor must be provided when lead_monitor_enabled is true',
      });
    }

    if (
      payload.agents.deal_guardian_enabled &&
      (!payload.agents.deal_guardians || payload.agents.deal_guardians.length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['agents', 'deal_guardians'],
        message: 'deal_guardians must be provided when deal_guardian_enabled is true',
      });
    }
  });

export const SettingsAgentsTogglePayloadSchema = z
  .object({
    agents: z
      .object({
        deal_guardian_enabled: z.boolean().optional(),
        lead_monitor_enabled: z.boolean().optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((payload, ctx) => {
    if (
      payload.agents.deal_guardian_enabled === undefined &&
      payload.agents.lead_monitor_enabled === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['agents'],
        message: 'At least one toggle flag must be provided',
      });
    }
  });

export type SettingsAgentsUpdatePayload = z.infer<typeof SettingsAgentsUpdatePayloadSchema>;
export type ScopeDateFilterPayload = z.infer<typeof ScopeDateFilterSchema>;
export type ScopeCustomFilterPayload = z.infer<typeof ScopeCustomFilterSchema>;
export type SettingsAgentsTogglePayload = z.infer<typeof SettingsAgentsTogglePayloadSchema>;
