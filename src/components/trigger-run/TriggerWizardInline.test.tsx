/**
 * TriggerWizardInline — Unit Tests
 *
 * Tests the wizard orchestrator that manages step transitions,
 * state flow between steps, and the launch action.
 *
 * Strategy: Mock child step components to isolate orchestration logic.
 * We don't test the internals of StepCohortSelection etc. — those have
 * their own tests. We test that TriggerWizardInline passes correct props
 * and responds to callbacks.
 *
 * NOTE: Mock stubs use data-testid buttons to avoid conflicts with the
 * wizard footer which renders its own Continue/Back/Clear buttons.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

// ---------------------------------------------------------------------------
// Mock all child step components (we test orchestration, not step internals)
// Mock stubs do NOT render "Continue"/"Back"/"Clear" text buttons to avoid
// collisions with the wizard footer — they use data-testid only.
// ---------------------------------------------------------------------------

vi.mock('./StepCohortSelection', () => ({
  StepCohortSelection: (props: any) => (
    <div data-testid="step-cohort">
      <button
        data-testid="select-cohort"
        onClick={() =>
          props.onSelect({
            segment: 'Closed Lost',
            period: 'Q3 2025',
            count: 10,
            totalValue: 100000,
            avgValue: 10000,
          })
        }
      >
        Pick Cohort
      </button>
      <span data-testid="agent-type-cohort">{props.agentType}</span>
    </div>
  ),
}));

vi.mock('./StepPreview', () => ({
  StepPreview: (props: any) => (
    <div data-testid="step-preview">
      <span data-testid="agent-type-preview">{props.agentType}</span>
    </div>
  ),
}));

vi.mock('./StepRuleSelection', () => ({
  StepRuleSelection: (props: any) => (
    <div data-testid="step-rules">
      <button
        data-testid="select-rules"
        onClick={() => props.onRuleSetsChange([{ id: 'rs-1', name: 'Test Rule Set' }])}
      >
        Pick Rules
      </button>
      <button data-testid="continue-rules" onClick={props.onContinue}>
        Next Step
      </button>
    </div>
  ),
}));

vi.mock('./StepLaunch', () => ({
  StepLaunch: (props: any) => (
    <div data-testid="step-launch">
      <button data-testid="launch" onClick={props.onLaunch}>
        Launch Run
      </button>
      <button data-testid="back-launch" onClick={props.onBack}>
        Go Back
      </button>
      <button data-testid="edit-cohort" onClick={props.onEditCohort}>
        Edit Cohort
      </button>
      <button data-testid="edit-rules" onClick={props.onEditRules}>
        Edit Rules
      </button>
      <span data-testid="run-name">{props.runName}</span>
      <span data-testid="launching">{props.isLaunching ? 'true' : 'false'}</span>
    </div>
  ),
}));

vi.mock('./VerticalRunStepper', () => ({
  VerticalRunStepper: ({ currentStep }: { currentStep: number }) => (
    <div data-testid="stepper" data-step={currentStep}>
      Step {currentStep}
    </div>
  ),
}));

// Mock dependencies
vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ workspaceId: 'ws-1' }),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { id: 'agent-config-1' },
              error: null,
            }),
          }),
        }),
      }),
    }),
  },
}));

vi.mock('@/lib/api', () => ({
  apiPost: vi.fn().mockResolvedValue({}),
}));

import { TriggerWizardInline } from './TriggerWizardInline';

describe('TriggerWizardInline', () => {
  const onClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // -------------------------------------------------------------------------
  // Initial render
  // -------------------------------------------------------------------------

  it('renders wizard title with Phoenix agent name', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    expect(screen.getByText('Trigger Phoenix Run')).toBeDefined();
  });

  it('renders wizard title with Ember agent name', () => {
    render(<TriggerWizardInline agentType="ember" onClose={onClose} />);

    expect(screen.getByText('Trigger Ember Run')).toBeDefined();
  });

  it('renders stepper at step 1 initially', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    const stepper = screen.getByTestId('stepper');
    expect(stepper.getAttribute('data-step')).toBe('1');
  });

  it('shows Step 1 (cohort selection) initially', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    expect(screen.getByTestId('step-cohort')).toBeDefined();
    expect(screen.queryByTestId('step-preview')).toBeNull();
    expect(screen.queryByTestId('step-rules')).toBeNull();
    expect(screen.queryByTestId('step-launch')).toBeNull();
  });

  it('passes agentType to child step', () => {
    render(<TriggerWizardInline agentType="ember" onClose={onClose} />);

    expect(screen.getByTestId('agent-type-cohort').textContent).toBe('ember');
  });

  // -------------------------------------------------------------------------
  // Close button
  // -------------------------------------------------------------------------

  it('calls onClose when Close button clicked', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: /close/i }));

    expect(onClose).toHaveBeenCalledOnce();
  });

  // -------------------------------------------------------------------------
  // Footer behavior (step 1)
  // -------------------------------------------------------------------------

  it('does not show footer Continue when no cohort is selected', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    // Footer is not rendered at all (no Continue button in DOM)
    expect(screen.queryByRole('button', { name: /^continue$/i })).toBeNull();
  });

  it('shows footer with selection summary after selecting a cohort', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    // Select a cohort via mock stub
    fireEvent.click(screen.getByTestId('select-cohort'));

    // Footer should show selection details
    expect(screen.getByText(/Selected: Closed Lost • Q3 2025/)).toBeDefined();
    expect(screen.getByText(/10 deals/)).toBeDefined();
  });

  it('shows Clear and Continue buttons in footer after cohort selection', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    fireEvent.click(screen.getByTestId('select-cohort'));

    // Footer renders Clear + Continue
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /^continue$/i })).toBeDefined();
  });

  // -------------------------------------------------------------------------
  // Step transitions
  // -------------------------------------------------------------------------

  it('transitions from step 1 → step 2 after selecting cohort and continuing', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    // Select a cohort
    fireEvent.click(screen.getByTestId('select-cohort'));

    // Click the footer Continue
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));

    // Should now show step 2
    expect(screen.getByTestId('step-preview')).toBeDefined();
    expect(screen.queryByTestId('step-cohort')).toBeNull();
  });

  it('transitions from step 2 → step 3', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    // Step 1 → Step 2
    fireEvent.click(screen.getByTestId('select-cohort'));
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));

    // Step 2 footer has Continue
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));

    // Should now show step 3
    expect(screen.getByTestId('step-rules')).toBeDefined();
  });

  it('navigates back from step 2 → step 1 via footer Back', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    // Go to step 2
    fireEvent.click(screen.getByTestId('select-cohort'));
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));

    // Step 2 footer has a Back button
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }));

    expect(screen.getByTestId('step-cohort')).toBeDefined();
  });

  // -------------------------------------------------------------------------
  // Edit callbacks from step 4
  // -------------------------------------------------------------------------

  it('navigates to step 1 when onEditCohort called from step 4', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    // Navigate to step 4:
    // Step 1: select cohort → continue
    fireEvent.click(screen.getByTestId('select-cohort'));
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
    // Step 2: continue
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
    // Step 3: select rules → continue via mock stub
    fireEvent.click(screen.getByTestId('select-rules'));
    fireEvent.click(screen.getByTestId('continue-rules'));

    // Now on step 4
    expect(screen.getByTestId('step-launch')).toBeDefined();

    // Click Edit Cohort (from mock StepLaunch)
    fireEvent.click(screen.getByTestId('edit-cohort'));

    // Should go back to step 1
    expect(screen.getByTestId('step-cohort')).toBeDefined();
  });

  it('navigates to step 3 when onEditRules called from step 4', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    // Navigate to step 4
    fireEvent.click(screen.getByTestId('select-cohort'));
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
    fireEvent.click(screen.getByTestId('select-rules'));
    fireEvent.click(screen.getByTestId('continue-rules'));

    // Click Edit Rules
    fireEvent.click(screen.getByTestId('edit-rules'));

    // Should go back to step 3
    expect(screen.getByTestId('step-rules')).toBeDefined();
  });

  // -------------------------------------------------------------------------
  // Stepper tracks current step
  // -------------------------------------------------------------------------

  it('updates stepper as steps advance', () => {
    render(<TriggerWizardInline agentType="phoenix" onClose={onClose} />);

    expect(screen.getByTestId('stepper').getAttribute('data-step')).toBe('1');

    fireEvent.click(screen.getByTestId('select-cohort'));
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));

    expect(screen.getByTestId('stepper').getAttribute('data-step')).toBe('2');
  });
});
