/**
 * VerticalRunStepper — Unit Tests
 *
 * Pure presentational component: renders a 4-step vertical stepper.
 * No hooks, no API calls. Validates step states (completed, active, upcoming)
 * and the correct rendering of labels.
 */

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { VerticalRunStepper } from './VerticalRunStepper';

const STEP_LABELS = ['Select Cohort', 'Preview', 'Rules', 'Launch'];

describe('VerticalRunStepper', () => {
  it('renders all 4 step labels', () => {
    render(<VerticalRunStepper currentStep={1} />);

    for (const label of STEP_LABELS) {
      expect(screen.getByText(label)).toBeDefined();
    }
  });

  it('shows step 1 as active when currentStep=1', () => {
    render(<VerticalRunStepper currentStep={1} />);

    // Step 1 label should have active styling (primary font-semibold)
    const stepLabel = screen.getByText('Select Cohort');
    expect(stepLabel.className).toContain('font-semibold');
  });

  it('shows completed check icon for passed steps', () => {
    const { container } = render(<VerticalRunStepper currentStep={3} />);

    // Steps 1 and 2 are completed — they should have check icons (SVG)
    const svgs = container.querySelectorAll('svg');
    // 2 completed steps = 2 check SVGs
    expect(svgs.length).toBe(2);
  });

  it('shows step numbers for active and upcoming steps', () => {
    render(<VerticalRunStepper currentStep={2} />);

    // Step 1 is completed (check icon, no number "1")
    // Step 2 is active (shows "2")
    // Steps 3, 4 are upcoming (show "3", "4")
    expect(screen.getByText('2')).toBeDefined();
    expect(screen.getByText('3')).toBeDefined();
    expect(screen.getByText('4')).toBeDefined();
  });

  it('renders completed steps with emerald styling', () => {
    render(<VerticalRunStepper currentStep={3} />);

    const selectCohortLabel = screen.getByText('Select Cohort');
    expect(selectCohortLabel.className).toContain('emerald');

    const previewLabel = screen.getByText('Preview');
    expect(previewLabel.className).toContain('emerald');
  });

  it('renders upcoming steps with muted styling', () => {
    render(<VerticalRunStepper currentStep={1} />);

    const previewLabel = screen.getByText('Preview');
    expect(previewLabel.className).toContain('slate-400');

    const rulesLabel = screen.getByText('Rules');
    expect(rulesLabel.className).toContain('slate-400');
  });

  it('renders connector lines between steps (3 lines for 4 steps)', () => {
    const { container } = render(<VerticalRunStepper currentStep={1} />);

    // Connector lines are w-0.5 h-6 divs
    const connectors = container.querySelectorAll('.h-6');
    expect(connectors.length).toBe(3);
  });

  it('colors connector lines green for completed steps', () => {
    const { container } = render(<VerticalRunStepper currentStep={4} />);

    // Steps 1-3 are completed, so all 3 connectors should be emerald
    const connectors = container.querySelectorAll('.h-6');
    for (const connector of connectors) {
      expect(connector.className).toContain('emerald');
    }
  });

  it('marks all steps as completed at step 4', () => {
    const { container } = render(<VerticalRunStepper currentStep={4} />);

    // 3 completed steps (1,2,3) get check icons
    const svgs = container.querySelectorAll('svg');
    expect(svgs.length).toBe(3);

    // Step 4 shows "4" as active
    expect(screen.getByText('4')).toBeDefined();
    const launchLabel = screen.getByText('Launch');
    expect(launchLabel.className).toContain('font-semibold');
  });
});
