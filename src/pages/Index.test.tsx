/**
 * Index (Home) Page — Unit Tests
 *
 * Tests the home screen with agent grid, summary panel, welcome state,
 * trigger mode, and disabled agent handling.
 *
 * Mocks: useAgentStates, router hooks, child components, toast.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';

// ── React Query mock ────────────────────────────────────────────
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ refetchQueries: vi.fn() }),
}));

vi.mock('@/lib/queryKeys', () => ({
  queryKeys: { settings: { agents: ['settings', 'agents'] } },
}));

// ── Router mock ──────────────────────────────────────────────────
const mockNavigate = vi.fn();
const mockSetSearchParams = vi.fn();
let mockSearchParams = new URLSearchParams();
let mockRouteParams: Record<string, string | undefined> = {};

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [mockSearchParams, mockSetSearchParams],
  useParams: () => mockRouteParams,
  useNavigate: () => mockNavigate,
}));

// ── Toast mock ──────────────────────────────────────────────────
vi.mock('sonner', () => ({
  toast: vi.fn(),
}));

// ── Agent states hook mock ──────────────────────────────────────
const mockAgentStates: any = {};
let mockInitialSyncCompleted = true;
let mockIsLoading = false;

vi.mock('@/hooks/queries/useAgentStates', () => ({
  useAgentStates: () => ({
    agentStates: mockAgentStates,
    initialSyncCompleted: mockInitialSyncCompleted,
    isLoading: mockIsLoading,
  }),
  isFirstRunState: vi.fn().mockReturnValue(false),
  DEFAULT_AGENT_STATES: {},
}));

// ── Child component mocks ──────────────────────────────────────
vi.mock('@/components/Header', () => ({
  Header: () => <div data-testid="header">Header</div>,
}));

vi.mock('@/components/AppSidebar', () => ({
  AppSidebar: () => <nav data-testid="sidebar">Sidebar</nav>,
}));

vi.mock('@/components/home', () => ({
  AgentGrid: (props: any) => (
    <div data-testid="agent-grid">
      <span data-testid="selected-agent">{props.selectedAgentId}</span>
      <button data-testid="select-atlas" onClick={() => props.onSelectAgent('deal-guardian')}>
        Select Atlas
      </button>
      <button data-testid="select-iris" onClick={() => props.onSelectAgent('lead-monitor')}>
        Select Iris
      </button>
    </div>
  ),
  AgentSummaryPanel: (props: any) => (
    <div data-testid="agent-summary">Summary for {props.agentState?.agentId || 'unknown'}</div>
  ),
  CollapsedAgentStrip: (props: any) => (
    <div data-testid="collapsed-strip">
      <span data-testid="collapsed-agent">{props.selectedAgentId}</span>
    </div>
  ),
  WelcomeState: () => <div data-testid="welcome-state">Welcome to Neloq</div>,
  DisabledAgentPanel: (props: any) => (
    <div data-testid="disabled-panel">Disabled: {props.agentId}</div>
  ),
}));

vi.mock('@/components/trigger-run', () => ({
  TriggerWizardInline: (props: any) => (
    <div data-testid="trigger-wizard">
      <span data-testid="trigger-agent-type">{props.agentType}</span>
      <button data-testid="close-trigger" onClick={props.onClose}>
        Close
      </button>
    </div>
  ),
}));

import { render, screen, fireEvent } from '@testing-library/react';
import { isFirstRunState } from '@/hooks/queries/useAgentStates';
import Index from './Index';

// ── Helpers ──────────────────────────────────────────────────────

const ACTIVE_AGENT_STATE = {
  agentId: 'deal-guardian',
  status: 'LIVE',
  runState: 'idle',
  lastRun: '2 hours ago',
  hasConfig: true,
  metrics: { totalFindings: 10, atRisk: 3, stalled: 2, opportunities: 5 },
};

const DISABLED_AGENT_STATE = {
  agentId: 'deal-guardian',
  status: 'Disabled',
  runState: 'idle',
  lastRun: 'Never run',
  hasConfig: false,
  metrics: { totalFindings: 0, atRisk: 0, stalled: 0, opportunities: 0 },
};

const setupAgentStates = (overrides: Record<string, any> = {}) => {
  const defaults: Record<string, any> = {
    'deal-guardian': { ...ACTIVE_AGENT_STATE },
    'lead-monitor': { ...ACTIVE_AGENT_STATE, agentId: 'lead-monitor' },
    'deal-resurrection': { ...ACTIVE_AGENT_STATE, agentId: 'deal-resurrection' },
    'lead-resurrection': { ...ACTIVE_AGENT_STATE, agentId: 'lead-resurrection' },
  };
  Object.assign(mockAgentStates, { ...defaults, ...overrides });
};

describe('Index', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    mockRouteParams = {};
    mockIsLoading = false;
    mockInitialSyncCompleted = true;
    // Clear agent states
    for (const key of Object.keys(mockAgentStates)) delete mockAgentStates[key];
    vi.mocked(isFirstRunState).mockReturnValue(false);
    setupAgentStates();
  });

  // ── Layout ─────────────────────────────────────────────────────

  it('renders Header and AppSidebar', () => {
    render(<Index />);

    expect(screen.getByTestId('header')).toBeDefined();
    expect(screen.getByTestId('sidebar')).toBeDefined();
  });

  // ── Loading state ──────────────────────────────────────────────

  it('renders empty div when loading', () => {
    mockIsLoading = true;
    render(<Index />);

    // No agent grid, no welcome, no summary
    expect(screen.queryByTestId('agent-grid')).toBeNull();
    expect(screen.queryByTestId('welcome-state')).toBeNull();
    expect(screen.queryByTestId('agent-summary')).toBeNull();
  });

  // ── Welcome (first-run) state ──────────────────────────────────

  it('renders WelcomeState on first run', () => {
    vi.mocked(isFirstRunState).mockReturnValue(true);
    render(<Index />);

    expect(screen.getByTestId('welcome-state')).toBeDefined();
    expect(screen.queryByTestId('agent-grid')).toBeNull();
  });

  // ── Normal workstation state ───────────────────────────────────

  it('renders AgentGrid when not first run', () => {
    render(<Index />);

    expect(screen.getByTestId('agent-grid')).toBeDefined();
  });

  it('renders AgentSummaryPanel for selected agent', () => {
    render(<Index />);

    expect(screen.getByTestId('agent-summary')).toBeDefined();
    expect(screen.getByTestId('agent-summary').textContent).toContain('deal-guardian');
  });

  it('defaults selected agent to deal-guardian', () => {
    render(<Index />);

    expect(screen.getByTestId('selected-agent').textContent).toBe('deal-guardian');
  });

  it('reads initial agent from URL search param', () => {
    mockSearchParams = new URLSearchParams('agent=lead-monitor');
    render(<Index />);

    expect(screen.getByTestId('selected-agent').textContent).toBe('lead-monitor');
  });

  it('updates agent selection and URL on agent click', () => {
    render(<Index />);

    fireEvent.click(screen.getByTestId('select-iris'));

    expect(screen.getByTestId('selected-agent').textContent).toBe('lead-monitor');
    expect(mockSetSearchParams).toHaveBeenCalledWith({ agent: 'lead-monitor' }, { replace: true });
  });

  // ── Disabled agent state ───────────────────────────────────────

  it('renders DisabledAgentPanel when selected agent is disabled', () => {
    setupAgentStates({
      'deal-guardian': DISABLED_AGENT_STATE,
    });
    render(<Index />);

    expect(screen.getByTestId('disabled-panel')).toBeDefined();
    expect(screen.getByTestId('disabled-panel').textContent).toContain('deal-guardian');
    expect(screen.queryByTestId('agent-summary')).toBeNull();
  });

  // ── Trigger mode ───────────────────────────────────────────────

  it('renders TriggerWizardInline for phoenix trigger mode', () => {
    mockRouteParams = { triggerAgent: 'phoenix' };
    render(<Index />);

    expect(screen.getByTestId('trigger-wizard')).toBeDefined();
    expect(screen.getByTestId('trigger-agent-type').textContent).toBe('phoenix');
  });

  it('renders TriggerWizardInline for ember trigger mode', () => {
    mockRouteParams = { triggerAgent: 'ember' };
    render(<Index />);

    expect(screen.getByTestId('trigger-wizard')).toBeDefined();
    expect(screen.getByTestId('trigger-agent-type').textContent).toBe('ember');
  });

  it('renders CollapsedAgentStrip in trigger mode instead of AgentGrid', () => {
    mockRouteParams = { triggerAgent: 'phoenix' };
    render(<Index />);

    expect(screen.getByTestId('collapsed-strip')).toBeDefined();
    expect(screen.queryByTestId('agent-grid')).toBeNull();
  });

  it('navigates to home when trigger wizard is closed', () => {
    mockRouteParams = { triggerAgent: 'phoenix' };
    render(<Index />);

    fireEvent.click(screen.getByTestId('close-trigger'));

    expect(mockNavigate).toHaveBeenCalledWith('/home?agent=deal-resurrection');
  });

  it('navigates to home with ember agent when ember trigger is closed', () => {
    mockRouteParams = { triggerAgent: 'ember' };
    render(<Index />);

    fireEvent.click(screen.getByTestId('close-trigger'));

    expect(mockNavigate).toHaveBeenCalledWith('/home?agent=lead-resurrection');
  });

  // ── Invalid trigger agent ──────────────────────────────────────

  it('renders normal workstation when triggerAgent is invalid', () => {
    mockRouteParams = { triggerAgent: 'invalid' };
    render(<Index />);

    expect(screen.getByTestId('agent-grid')).toBeDefined();
    expect(screen.queryByTestId('trigger-wizard')).toBeNull();
  });
});
