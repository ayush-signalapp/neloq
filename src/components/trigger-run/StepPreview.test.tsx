/**
 * StepPreview — Unit Tests
 *
 * Tests the cohort preview step with sample records table.
 * Mocks: apiGet, useWorkspace.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { StepPreview } from './StepPreview';
import type { CohortSelection, PreviewRecord } from './types';

// Mock apiGet
vi.mock('@/lib/api', () => ({
  apiGet: vi.fn(),
}));

// Mock useWorkspace
vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspace: () => ({ currency: 'INR' }),
}));

// Mock currency formatter
vi.mock('@/lib/currency', () => ({
  formatCurrencyWithZero: (value: number) => `₹${value}`,
}));

import { apiGet } from '@/lib/api';

const SAMPLE_RECORDS: PreviewRecord[] = [
  {
    id: 'rec-1',
    crmId: 'crm-1',
    name: 'Acme Corp Deal',
    company: 'Acme Corp',
    value: 50000,
    date: '2025-06-15',
  },
  {
    id: 'rec-2',
    crmId: 'crm-2',
    name: 'Beta Inc Deal',
    company: 'Beta Inc',
    value: 25000,
    date: '2025-07-20',
  },
  { id: 'rec-3', crmId: 'crm-3', name: 'Gamma LLC Deal', company: null, value: null, date: null },
];

const COHORT_WITH_PREVIEWS: CohortSelection = {
  segment: 'Closed Lost',
  period: 'Q3 2025',
  count: 42,
  totalValue: 5000000,
  avgValue: 119047,
  previewRecords: SAMPLE_RECORDS,
};

const COHORT_WITHOUT_PREVIEWS: CohortSelection = {
  segment: 'Closed Lost',
  period: 'Q3 2025',
  count: 42,
  totalValue: 5000000,
  avgValue: 119047,
  segmentId: 'closedlost',
  snapshotConfig: {
    yAxis: 'stages',
    xAxis: 'created_date',
    groupBy: 'months',
    dateRange: '6',
  },
};

const defaultProps = {
  agentType: 'phoenix' as const,
  cohort: COHORT_WITH_PREVIEWS,
  onBack: vi.fn(),
  onContinue: vi.fn(),
};

describe('StepPreview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders collapsible sample records header', () => {
    render(<StepPreview {...defaultProps} />);

    expect(screen.getByText(/Preview Sample Records/)).toBeDefined();
    expect(screen.getByText(/3 of 42/)).toBeDefined();
  });

  it('table is hidden by default (collapsed)', () => {
    render(<StepPreview {...defaultProps} />);

    // Table should not be visible yet
    expect(screen.queryByText('Deal Name')).toBeNull();
  });

  it('expands table on click', () => {
    render(<StepPreview {...defaultProps} />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    // Table headers should be visible
    expect(screen.getByText('Deal Name')).toBeDefined();
    expect(screen.getByText('Company')).toBeDefined();
    expect(screen.getByText('Value')).toBeDefined();
  });

  it('shows record data in expanded table', () => {
    render(<StepPreview {...defaultProps} />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    expect(screen.getByText('Acme Corp Deal')).toBeDefined();
    expect(screen.getByText('Beta Inc Deal')).toBeDefined();
    expect(screen.getByText('Gamma LLC Deal')).toBeDefined();
  });

  it('shows "Lead Name" header for ember agent', () => {
    render(<StepPreview {...defaultProps} agentType="ember" />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    expect(screen.getByText('Lead Name')).toBeDefined();
    expect(screen.queryByText('Deal Name')).toBeNull();
  });

  it('hides Value column for ember agent', () => {
    render(<StepPreview {...defaultProps} agentType="ember" />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    expect(screen.queryByText('Value')).toBeNull();
  });

  it('shows footer with record count', () => {
    render(<StepPreview {...defaultProps} />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    expect(screen.getByText(/Showing 3 of 42/)).toBeDefined();
    expect(screen.getByText(/All 42 will be analyzed/)).toBeDefined();
  });

  it('handles dash fallback for missing company', () => {
    render(<StepPreview {...defaultProps} />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    // Gamma LLC Deal has null company — should show dash
    const dashCells = screen.getAllByText('—');
    expect(dashCells.length).toBeGreaterThan(0);
  });

  it('fetches preview when cohort has no previewRecords but has snapshotConfig', async () => {
    vi.mocked(apiGet).mockResolvedValue({
      preview_records: {
        'closedlost|Q3 2025': [
          {
            id: 'rec-1',
            name: 'Fetched Deal',
            company: 'Test Co',
            value: 30000,
            date: '2025-08-01',
          },
        ],
      },
    });

    render(<StepPreview {...defaultProps} cohort={COHORT_WITHOUT_PREVIEWS} />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    await waitFor(() => {
      expect(screen.getByText('Fetched Deal')).toBeDefined();
    });
  });

  it('shows loading state during fetch', () => {
    // Hang the API call
    vi.mocked(apiGet).mockReturnValue(new Promise(() => {}));

    render(<StepPreview {...defaultProps} cohort={COHORT_WITHOUT_PREVIEWS} />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    expect(screen.getByText(/Gathering records/)).toBeDefined();
  });

  it('shows error state when fetch fails', async () => {
    vi.mocked(apiGet).mockRejectedValue(new Error('Network error'));

    render(<StepPreview {...defaultProps} cohort={COHORT_WITHOUT_PREVIEWS} />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    await waitFor(() => {
      expect(screen.getByText(/Failed to load preview/)).toBeDefined();
    });
  });

  it('shows empty state when no records returned', async () => {
    vi.mocked(apiGet).mockResolvedValue({ preview_records: {} });

    render(<StepPreview {...defaultProps} cohort={COHORT_WITHOUT_PREVIEWS} />);

    fireEvent.click(screen.getByText(/Preview Sample Records/));

    await waitFor(() => {
      expect(screen.getByText(/No preview records available/)).toBeDefined();
    });
  });
});
