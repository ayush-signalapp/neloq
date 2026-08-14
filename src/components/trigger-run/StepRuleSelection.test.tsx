/**
 * StepRuleSelection — Unit Tests
 *
 * Tests the rule set selection step: loading/error/empty states,
 * preset/custom rule set rendering, recommendation card, and navigation.
 *
 * Mocks: apiGet, apiPost, operators, ResurrectionRuleBuilderModal.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('@/lib/api', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}));

vi.mock('@/lib/operators', () => ({
  getOperatorLabel: (op: string) => op,
  getOperatorsForDataType: () => [{ value: 'eq', label: 'equals' }],
}));

vi.mock('@/components/onboarding/ResurrectionRuleBuilderModal', () => ({
  getDefaultConfig: () => ({
    name: 'Custom Rule Set',
    sectionLogic: 'AND' as const,
    semanticFilters: {
      lossReasons: [] as string[],
      lossReasonKeywords: {} as Record<string, string[]>,
      relationshipQuality: [] as string[],
      relationshipQualityKeywords: {} as Record<string, string[]>,
      dealQuality: [] as string[],
      dealQualityKeywords: {} as Record<string, string[]>,
      leadQuality: [] as string[],
      leadQualityKeywords: {} as Record<string, string[]>,
      customLossReasons: [] as Array<{ name: string; keywords: string[] }>,
    },
    attributeFilters: { rules: [] as any[] },
    exclusions: {
      lossReasons: [] as string[],
      personas: [] as string[],
      attributeRules: [] as any[],
    },
  }),
}));

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { StepRuleSelection } from './StepRuleSelection';
import { apiGet } from '@/lib/api';
import type { CohortSelection, SelectedRuleSet } from './types';

// ---------------------------------------------------------------------------
// Test data
// ---------------------------------------------------------------------------

const SAMPLE_RULE_CONFIG = {
  name: 'Budget Recovery',
  sectionLogic: 'AND',
  semanticFilters: {
    lossReasons: ['Budget Constraints'],
    lossReasonKeywords: {},
    relationshipQuality: [],
    relationshipQualityKeywords: {},
    dealQuality: [],
    dealQualityKeywords: {},
    leadQuality: [],
    leadQualityKeywords: {},
    customLossReasons: [],
  },
  attributeFilters: { rules: [] },
  exclusions: { lossReasons: [], personas: [], attributeRules: [] },
};

const MOCK_AGENTS_RESPONSE = {
  organized: {
    phoenix: {
      rule_sets: [
        {
          id: 'rs-1',
          name: 'Budget Recovery',
          enabled: true,
          is_preset: true,
          preset_id: 'preset-budget',
          config: SAMPLE_RULE_CONFIG,
        },
        {
          id: 'rs-2',
          name: 'Timing Follow-up',
          enabled: true,
          is_preset: true,
          preset_id: 'preset-timing',
          config: { ...SAMPLE_RULE_CONFIG, name: 'Timing Follow-up' },
        },
        {
          id: 'rs-disabled',
          name: 'Disabled Rule',
          enabled: false,
          is_preset: true,
          config: SAMPLE_RULE_CONFIG,
        },
      ],
    },
    ember: {
      rule_sets: [
        {
          id: 'rs-ember-1',
          name: 'Lead Re-engagement',
          enabled: true,
          is_preset: true,
          preset_id: 'preset-lead',
          config: { ...SAMPLE_RULE_CONFIG, name: 'Lead Re-engagement' },
        },
      ],
    },
  },
};

const SAMPLE_COHORT: CohortSelection = {
  segment: 'Closed Lost',
  period: 'Q3 2025',
  count: 42,
  totalValue: 5000000,
  avgValue: 119047,
};

const defaultProps = {
  agentType: 'phoenix' as const,
  cohort: SAMPLE_COHORT,
  selectedRuleSets: [] as SelectedRuleSet[],
  onRuleSetsChange: vi.fn(),
  onBack: vi.fn(),
  onContinue: vi.fn(),
};

const setupDefaultMocks = () => {
  vi.mocked(apiGet).mockImplementation(async (url: string) => {
    if (url.includes('/api/settings/agents')) return MOCK_AGENTS_RESPONSE;
    if (url.includes('/api/onboarding/get-calibration-data')) {
      return { deal_attributes: [], lead_attributes: [], activity_types: [] };
    }
    if (url.includes('/api/cohort-snapshots/recommendation')) {
      return { suggested_rule_sets: [{ ruleSetId: 'rs-1' }] };
    }
    return {};
  });
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('StepRuleSelection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultMocks();
  });

  it('shows loading state during rule set fetch', () => {
    vi.mocked(apiGet).mockReturnValue(new Promise(() => {}));

    render(<StepRuleSelection {...defaultProps} />);

    expect(screen.getByText('Orchestrating logic...')).toBeDefined();
  });

  it('renders "Pre-set Rules" section heading after load', async () => {
    render(<StepRuleSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText('Pre-set Rules')).toBeDefined();
    });
  });

  it('renders "Custom Rule Sets" section heading', async () => {
    render(<StepRuleSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText('Custom Rule Sets')).toBeDefined();
    });
  });

  it('renders preset rule set names after data loads', async () => {
    render(<StepRuleSelection {...defaultProps} />);

    await waitFor(() => {
      // Budget Recovery may appear in both the preset list and recommendation card
      expect(screen.getAllByText('Budget Recovery').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Timing Follow-up').length).toBeGreaterThan(0);
    });
  });

  it('filters out disabled rule sets', async () => {
    render(<StepRuleSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getAllByText('Budget Recovery').length).toBeGreaterThan(0);
    });

    // Disabled rule should not appear
    expect(screen.queryByText('Disabled Rule')).toBeNull();
  });

  it('shows error state when agents API fails', async () => {
    vi.mocked(apiGet).mockImplementation(async (url: string) => {
      if (url.includes('/api/settings/agents')) throw new Error('Server error');
      if (url.includes('/api/onboarding/get-calibration-data'))
        return { deal_attributes: [], lead_attributes: [], activity_types: [] };
      if (url.includes('/api/cohort-snapshots/recommendation')) return { suggested_rule_sets: [] };
      return {};
    });

    render(<StepRuleSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText(/Failed to load rule sets/)).toBeDefined();
    });
  });

  it('renders "Add a new rule set" button', async () => {
    render(<StepRuleSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText(/Add a new rule set/)).toBeDefined();
    });
  });

  it('calls onBack when Back button is clicked', async () => {
    render(<StepRuleSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText('Pre-set Rules')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: /^back$/i }));

    expect(defaultProps.onBack).toHaveBeenCalledOnce();
  });

  it('renders Continue button as disabled when no rule set is selected', async () => {
    render(<StepRuleSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText('Pre-set Rules')).toBeDefined();
    });

    const continueButton = screen.getByRole('button', { name: /^continue$/i });
    expect(continueButton).toHaveProperty('disabled', true);
  });

  it('renders recommendation card', async () => {
    render(<StepRuleSelection {...defaultProps} />);

    expect(screen.getByText('Recommendation')).toBeDefined();

    await waitFor(() => {
      // Recommendation card should mention the cohort context
      expect(screen.getByText(/Closed Lost/)).toBeDefined();
    });
  });

  it('shows "No custom rule sets yet" when no custom sets exist', async () => {
    render(<StepRuleSelection {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText(/No custom rule sets yet/)).toBeDefined();
    });
  });

  it('shows ember rule sets for ember agent', async () => {
    render(<StepRuleSelection {...defaultProps} agentType="ember" />);

    await waitFor(() => {
      expect(screen.getByText('Lead Re-engagement')).toBeDefined();
    });
  });
});
