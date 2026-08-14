export const queryKeys = {
  agentStates: ['agent-states'] as const,

  findings: {
    all: ['findings'] as const,
    filtered: (agentId: string, teamIds: string[], pipelineIds: string[]) =>
      ['findings', agentId, { teamIds, pipelineIds }] as const,
    paginated: (
      agentType: string,
      filters: Record<string, unknown>,
      page: number,
      pageSize: number
    ) => ['findings', 'paginated', agentType, filters, page, pageSize] as const,
    queried: (
      agentType: string,
      payload: Record<string, unknown>,
      page: number,
      pageSize: number
    ) => ['findings', 'queried', agentType, payload, page, pageSize] as const,
    customFilterFields: () => ['findings', 'custom-filter-fields'] as const,
    columnFields: () => ['findings', 'column-fields'] as const,
    columnPreferences: (agentType: string) =>
      ['findings', 'column-preferences', agentType] as const,
    viewState: (agentType: string) => ['findings', 'view-state', agentType] as const,
  },

  resurrectionRuns: (agentId: string) => ['resurrection-runs', agentId] as const,

  outcomes: {
    activeMonitoring: (agentType: string, timeRange: string, pipelineId?: string | null) =>
      ['outcomes', 'active-monitoring', agentType, timeRange, pipelineId ?? 'all'] as const,
    resurrection: (agentType: string, timeRange: string) =>
      ['outcomes', 'resurrection', agentType, timeRange] as const,
  },

  settings: {
    all: ['settings'] as const,
    main: ['settings', 'main'] as const,
    integrations: ['settings', 'integrations'] as const,
    agents: ['settings', 'agents'] as const,
    calibration: ['settings', 'calibration'] as const,
    team: ['settings', 'team'] as const,
    billing: ['settings', 'billing'] as const,
    fieldMapping: (entityType: string) => ['settings', 'field-mapping', entityType] as const,
    fieldMappingProperties: (entityType: string) =>
      ['settings', 'field-mapping-properties', entityType] as const,
  },
} as const;
