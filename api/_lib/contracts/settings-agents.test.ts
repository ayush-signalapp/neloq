import { describe, expect, it } from 'vitest';
import {
  SettingsAgentsTogglePayloadSchema,
  SettingsAgentsUpdatePayloadSchema,
} from './settings-agents.js';

function buildValidPayload() {
  return {
    team_scope: {
      mode: 'all',
      included_ids: [],
    },
    agents: {
      deal_guardian_enabled: false,
      lead_monitor_enabled: true,
      lead_monitor: {
        active_statuses: ['new'],
        date_filters: [
          { property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30 },
        ],
        custom_filters: [],
        rule_set: [
          {
            status_id: 'new',
            label: 'New',
            bucket: 'At Risk',
            conditions: [{ property: 'time_in_status', operator: 'gt', value: 14 }],
          },
        ],
        signals_to_watch: ['Track other keywords'],
      },
      deal_guardians: [],
      phoenix: { presets: [], custom: [] },
      ember: { presets: [], custom: [] },
    },
  };
}

describe('SettingsAgentsUpdatePayloadSchema', () => {
  it('accepts a valid full payload', () => {
    const parsed = SettingsAgentsUpdatePayloadSchema.safeParse(buildValidPayload());
    expect(parsed.success).toBe(true);
  });

  it('rejects enabled lead monitor without lead_monitor payload', () => {
    const payload = buildValidPayload();
    payload.agents.lead_monitor = undefined as any;
    const parsed = SettingsAgentsUpdatePayloadSchema.safeParse(payload);
    expect(parsed.success).toBe(false);
  });

  it('rejects enabled deal guardian without deal_guardians payload', () => {
    const payload = buildValidPayload();
    payload.agents.deal_guardian_enabled = true;
    payload.agents.deal_guardians = [];
    const parsed = SettingsAgentsUpdatePayloadSchema.safeParse(payload);
    expect(parsed.success).toBe(false);
  });

  it('rejects custom filters that use legacy property key instead of field', () => {
    const payload = buildValidPayload() as any;
    payload.agents.lead_monitor.custom_filters = [
      { property: 'hs_lead_status', operator: 'is_any_of', value: ['NEW'] },
    ];

    const parsed = SettingsAgentsUpdatePayloadSchema.safeParse(payload);
    expect(parsed.success).toBe(false);
  });

  it('rejects unknown extra keys in date filters', () => {
    const payload = buildValidPayload() as any;
    payload.agents.lead_monitor.date_filters = [
      { property: 'lastmodifieddate', operator: 'last_n_days', duration_days: 30, foo: 'bar' },
    ];

    const parsed = SettingsAgentsUpdatePayloadSchema.safeParse(payload);
    expect(parsed.success).toBe(false);
  });
});

describe('SettingsAgentsTogglePayloadSchema', () => {
  it('accepts quick toggle payload', () => {
    const parsed = SettingsAgentsTogglePayloadSchema.safeParse({
      agents: { lead_monitor_enabled: true },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects empty toggle payload', () => {
    const parsed = SettingsAgentsTogglePayloadSchema.safeParse({
      agents: {},
    });
    expect(parsed.success).toBe(false);
  });
});
