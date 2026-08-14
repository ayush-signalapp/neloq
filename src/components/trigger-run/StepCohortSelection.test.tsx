/**
 * StepCohortSelection — Unit Tests
 *
 * Tests the cohort selection step: visual query builder, chart rendering,
 * AI recommendation card, and loading/error/empty states.
 *
 * Mocks: apiGet, useWorkspace, currency formatter, Recharts.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';

// Mock Recharts to avoid SVG rendering in jsdom
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div data-testid="chart-container">{children}</div>,
  BarChart: ({ children }: any) => <div data-testid="bar-chart">{children}</div>,
  Bar: () => <div data-testid="bar" />,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

vi.mock('@/lib/api', () => ({
  apiGet: vi.fn(),
}));

vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspace: () => ({ currency: 'INR' }),
}));

vi.mock('@/lib/currency', () => ({
  formatCurrencyWithZero: (value: number) => `₹${value}`,
}));

import { render, screen, waitFor } from '@testing-library/react';
import { StepCohortSelection } from './StepCohortSelection';
import { apiGet } from '@/lib/api';

// ---------------------------------------------------------------------------
// Test data
// ---------------------------------------------------------------------------

const SNAPSHOT_COMPLETED = {
  id: 'snap-1',
  generation_status: 'completed',
  snapshot_date: '2025-06-01',
  counts: [
    {
      period: 'Jun',
      segment: 'closedlost',
      segmentLabel: 'Closed Lost',
      count: 42,
      totalValue: 500000,
    },
    {
      period: 'May',
      segment: 'closedlost',
      segmentLabel: 'Closed Lost',
      count: 18,
      totalValue: 200000,
    },
  ],
  segment_metadata: {
    segments: [{ id: 'closedlost', label: 'Closed Lost', color: '#EF4444' }],
  },
  preview_records: {},
};

const SNAPSHOT_PENDING = {
  id: null,
  generation_status: 'pending',
  snapshot_date: null,
  counts: [],
  segment_metadata: { segments: [] },
  preview_records: {},
};

const SNAPSHOT_EMPTY = {
  id: 'snap-2',
  generation_status: 'completed',
  snapshot_date: '2025-06-01',
  counts: [],
  segment_metadata: { segments: [] },
  preview_records: {},
};

const RECOMMENDATION_DATA = {
  cohort: {
    segment: 'closedlost',
    segmentLabel: 'Closed Lost',
    period: 'Jun',
    count: 42,
    totalValue: 500000,
    reasoningBullets: ['High re-engagement potential', 'Budget cycle reset'],
  },
  suggested_rule_sets: [],
  queue_position: 0,
  queue_total: 0,
};

const defaultProps = {
  agentType: 'phoenix' as const,
  selectedCohort: null,
  onSelect: vi.fn(),
  onClear: vi.fn(),
  onContinue: vi.fn(),
};

/**
 * Default mock implementation that routes apiGet calls to the right fixture.
 */
const setupDefaultMocks = () => {
  vi.mocked(apiGet).mockImplementation(async (url: string) => {
    if (url.includes('/api/cohort-snapshots/pipelines')) {
      return { pipelines: [{ id: 'pipe-1', label: 'Sales Pipeline' }] };
    }
    if (url.includes('/api/cohort-snapshots/recommendation')) {
      return RECOMMENDATION_DATA;
    }
    if (url.includes('/api/cohort-snapshots')) {
      return SNAPSHOT_COMPLETED;
    }
    return {};
  });
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('StepCohortSelection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultMocks();
  });

  it('renders "Deals" entity label for phoenix agent', async () => {
    render(<StepCohortSelection {...defaultProps} />);

    expect(screen.getByText('Deals')).toBeDefined();
  });

  it('renders "Leads" entity label for ember agent', async () => {
    render(<StepCohortSelection {...defaultProps} agentType="ember" />);

    expect(screen.getByText('Leads')).toBeDefined();
  });

  it('renders visual query builder labels', async () => {
    render(<StepCohortSelection {...defaultProps} />);

    // Natural-language query builder connectors
    expect(screen.getByText('Show me')).toBeDefined();
    expect(screen.getByText('by')).toBeDefined();
    expect(screen.getByText('over')).toBeDefined();
    expect(screen.getByText('grouped by')).toBeDefined();
  });

  it('renders Y-axis default as "Stages"', async () => {
    render(<StepCohortSelection {...defaultProps} />);

    expect(screen.getByText('Stages')).toBeDefined();
  });

  it('renders default date range label', async () => {
    render(<StepCohortSelection {...defaultProps} />);

    expect(screen.getByText('Last 6 Months')).toBeDefined();
  });

  it('renders default group-by as "Months"', async () => {
    render(<StepCohortSelection {...defaultProps} />);

    expect(screen.getByText('Months')).toBeDefined();
  });

  it('shows loading state during snapshot fetch', () => {
    // Hang the API calls
    vi.mocked(apiGet).mockReturnValue(new Promise(() => {}));

    render(<StepCohortSelection {...defaultProps} />);

    expect(screen.getByText('Assembling cohort...')).toBeDefined();
  });

  it('shows error state when snapshot fetch fails', async () => {
    vi.mocked(apiGet).mockImplementation(async (url: string) => {
      if (url.includes('/api/cohort-snapshots/pipelines')) return { pipelines: [] };
      if (url.includes('/api/cohort-snapshots/recommendation'))
        return { cohort: null, suggested_rule_sets: [] };
      if (url.includes('/api/cohort-snapshots')) throw new Error('Network error');
      return {};
    });

    render(<StepCohortSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText(/Failed to load snapshot/)).toBeDefined();
    });
  });

  it('shows pending message when snapshot is not yet completed', async () => {
    vi.mocked(apiGet).mockImplementation(async (url: string) => {
      if (url.includes('/api/cohort-snapshots/pipelines')) return { pipelines: [] };
      if (url.includes('/api/cohort-snapshots/recommendation'))
        return { cohort: null, suggested_rule_sets: [] };
      if (url.includes('/api/cohort-snapshots')) return SNAPSHOT_PENDING;
      return {};
    });

    render(<StepCohortSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText(/Phoenix is active and working/)).toBeDefined();
    });
  });

  it('shows empty state when no cohorts match filters', async () => {
    vi.mocked(apiGet).mockImplementation(async (url: string) => {
      if (url.includes('/api/cohort-snapshots/pipelines')) return { pipelines: [] };
      if (url.includes('/api/cohort-snapshots/recommendation'))
        return { cohort: null, suggested_rule_sets: [] };
      if (url.includes('/api/cohort-snapshots')) return SNAPSHOT_EMPTY;
      return {};
    });

    render(<StepCohortSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText(/No cohorts match the selected filters/)).toBeDefined();
    });
  });

  it('renders chart and legend when snapshot data is available', async () => {
    render(<StepCohortSelection {...defaultProps} />);

    // The component has cascading effects: pipeline fetch → auto-select
    // single pipeline → re-fetch snapshot → set data → render chart.
    // We need to flush all microtasks before asserting.
    await vi.waitFor(
      () => {
        expect(screen.getByText('Closed Lost')).toBeDefined();
      },
      { timeout: 3000, interval: 100 }
    );

    // Chart container from mocked Recharts should also be present
    expect(screen.getByTestId('chart-container')).toBeDefined();
  });

  it('renders AI recommendation card', () => {
    render(<StepCohortSelection {...defaultProps} />);

    expect(screen.getByText('Recommendation')).toBeDefined();
  });

  it('shows pipeline selector for phoenix agent', async () => {
    render(<StepCohortSelection {...defaultProps} />);

    // "from" connector visible (pipeline section)
    await waitFor(() => {
      expect(screen.getByText('from')).toBeDefined();
    });
  });

  it('hides pipeline selector for ember agent', async () => {
    render(<StepCohortSelection {...defaultProps} agentType="ember" />);

    // "from" connector should NOT be present (no pipeline for leads)
    expect(screen.queryByText('from')).toBeNull();
  });
});
