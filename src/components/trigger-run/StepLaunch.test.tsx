/**
 * StepLaunch — Unit Tests
 *
 * Tests the final review/launch step of the trigger wizard.
 * Mocks: apiGet (profile fetch), useWorkspace (currency).
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { StepLaunch } from './StepLaunch';
import type { CohortSelection, SelectedRuleSet } from './types';

// Mock apiGet for profile fetch
vi.mock('@/lib/api', () => ({
  apiGet: vi.fn(),
}));

// Mock useWorkspace for currency
vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspace: () => ({ currency: 'INR' }),
}));

// Mock currency formatter
vi.mock('@/lib/currency', () => ({
  formatCurrencyWithZero: (value: number, _currency: string) => `₹${(value / 100000).toFixed(1)}L`,
}));

import { apiGet } from '@/lib/api';

const SAMPLE_COHORT: CohortSelection = {
  segment: 'Closed Lost',
  period: 'Q3 2025',
  count: 42,
  totalValue: 5000000,
  avgValue: 119047,
  pipeline: 'Sales Pipeline',
  pipelineId: 'pipe-1',
  segmentId: 'closedlost',
  segmentLabel: 'Closed Lost',
};

const SAMPLE_RULE_SETS: SelectedRuleSet[] = [
  { id: 'rs-1', name: 'Budget Constraints Recovery' },
  { id: 'rs-2', name: 'Timing Issue Follow-up' },
];

const defaultProps = {
  agentType: 'phoenix' as const,
  cohort: SAMPLE_COHORT,
  selectedRuleSets: SAMPLE_RULE_SETS,
  runName: 'My Test Run',
  onRunNameChange: vi.fn(),
  onBack: vi.fn(),
  onLaunch: vi.fn(),
  isLaunching: false,
  onEditCohort: vi.fn(),
  onEditRules: vi.fn(),
};

describe('StepLaunch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiGet).mockResolvedValue({ user: { email: 'test@neloq.com' } });
  });

  it('renders "Review Your Run" heading', () => {
    render(<StepLaunch {...defaultProps} />);

    expect(screen.getByText('Review Your Run')).toBeDefined();
  });

  it('renders cohort summary with segment and period', () => {
    render(<StepLaunch {...defaultProps} />);

    expect(screen.getByText('Closed Lost • Q3 2025')).toBeDefined();
    expect(screen.getByText(/42 deals/)).toBeDefined();
  });

  it('renders rule sets list', () => {
    render(<StepLaunch {...defaultProps} />);

    expect(screen.getByText(/Budget Constraints Recovery/)).toBeDefined();
    expect(screen.getByText(/Timing Issue Follow-up/)).toBeDefined();
  });

  it('renders run name input with current value', () => {
    render(<StepLaunch {...defaultProps} />);

    const input = screen.getByLabelText(/run name/i) as HTMLInputElement;
    expect(input.value).toBe('My Test Run');
  });

  it('calls onRunNameChange when input changes', () => {
    render(<StepLaunch {...defaultProps} />);

    const input = screen.getByLabelText(/run name/i);
    fireEvent.change(input, { target: { value: 'New Name' } });

    expect(defaultProps.onRunNameChange).toHaveBeenCalledWith('New Name');
  });

  it('renders launch button with Phoenix agent name', () => {
    render(<StepLaunch {...defaultProps} />);

    expect(screen.getByRole('button', { name: /start phoenix run/i })).toBeDefined();
  });

  it('renders launch button with Ember agent name', () => {
    render(<StepLaunch {...defaultProps} agentType="ember" />);

    expect(screen.getByRole('button', { name: /start ember run/i })).toBeDefined();
  });

  it('calls onLaunch when launch button clicked', () => {
    render(<StepLaunch {...defaultProps} />);

    fireEvent.click(screen.getByRole('button', { name: /start phoenix run/i }));

    expect(defaultProps.onLaunch).toHaveBeenCalledOnce();
  });

  it('shows loading spinner when isLaunching is true', () => {
    render(<StepLaunch {...defaultProps} isLaunching={true} />);

    expect(screen.getByText('Starting...')).toBeDefined();
  });

  it('disables buttons when isLaunching', () => {
    render(<StepLaunch {...defaultProps} isLaunching={true} />);

    const backButton = screen.getByRole('button', { name: /back/i });
    const launchButton = screen.getByText('Starting...').closest('button');

    expect(backButton).toHaveProperty('disabled', true);
    expect(launchButton).toHaveProperty('disabled', true);
  });

  it('calls onBack when Back button clicked', () => {
    render(<StepLaunch {...defaultProps} />);

    fireEvent.click(screen.getByRole('button', { name: /back/i }));

    expect(defaultProps.onBack).toHaveBeenCalledOnce();
  });

  it('renders Edit buttons for cohort and rules', () => {
    render(<StepLaunch {...defaultProps} />);

    const editButtons = screen.getAllByRole('button', { name: /edit/i });
    expect(editButtons.length).toBe(2);
  });

  it('calls onEditCohort when cohort Edit button clicked', () => {
    render(<StepLaunch {...defaultProps} />);

    const editButtons = screen.getAllByRole('button', { name: /edit/i });
    fireEvent.click(editButtons[0]); // First Edit = cohort

    expect(defaultProps.onEditCohort).toHaveBeenCalledOnce();
  });

  it('calls onEditRules when rules Edit button clicked', () => {
    render(<StepLaunch {...defaultProps} />);

    const editButtons = screen.getAllByRole('button', { name: /edit/i });
    fireEvent.click(editButtons[1]); // Second Edit = rules

    expect(defaultProps.onEditRules).toHaveBeenCalledOnce();
  });

  it('shows email notification info', async () => {
    render(<StepLaunch {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText(/test@neloq.com/)).toBeDefined();
    });
  });

  it('handles email fetch error gracefully', async () => {
    vi.mocked(apiGet).mockRejectedValue(new Error('Network error'));

    render(<StepLaunch {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText(/we will email you/i)).toBeDefined();
    });
  });

  it('shows "leads" for ember agent type', () => {
    render(<StepLaunch {...defaultProps} agentType="ember" />);

    expect(screen.getByText(/42 leads/)).toBeDefined();
  });
});
