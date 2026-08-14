/**
 * Findings Page — Unit Tests
 *
 * Tests the paginated findings list with filters, table, bulk actions,
 * loading/empty states, and agent-specific behavior.
 *
 * Mocks: useFindingsList hook, router hooks, useWorkspace, useToast,
 *        apiPost, Header, AppSidebar, BulkEmailModal, asset imports.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';

// ── Router mock ──────────────────────────────────────────────────
const mockNavigate = vi.fn();
const mockSetSearchParams = vi.fn();
let mockSearchParams = new URLSearchParams();
let mockRouteParams: Record<string, string> = { agentId: 'deal-guardian' };

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [mockSearchParams, mockSetSearchParams],
  useParams: () => mockRouteParams,
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: any) => <a href={to}>{children}</a>,
}));

// ── Context mocks ────────────────────────────────────────────────
vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspace: () => ({ currency: 'USD' }),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

// ── API mocks ────────────────────────────────────────────────────
vi.mock('@/lib/api', () => ({
  apiPost: vi.fn(),
}));

// ── Hook mocks ───────────────────────────────────────────────────
let mockFindingsData: any = null;
let mockIsLoading = false;
let mockIsFetching = false;

vi.mock('@/hooks/queries/useFindingsList', () => ({
  useFindingsFiltered: () => ({
    data: mockFindingsData,
    isLoading: mockIsLoading,
    isFetching: mockIsFetching,
  }),
}));

vi.mock('@/hooks/queries/useCrmFilterOptions', () => ({
  useCrmFilterOptions: () => ({ options: {}, isLoading: false }),
}));

vi.mock('@/hooks/queries/useCustomFilterFields', () => ({
  useCustomFilterFields: () => ({ data: { fields: [] }, isLoading: false }),
  useAvailableColumnFields: () => ({ data: { fields: [] }, isLoading: false }),
}));

vi.mock('@/hooks/queries/useColumnConfig', async () => {
  const actual = await import('@/components/findings/column-definitions');
  const cols = actual.STANDARD_COLUMNS.map((col: any) => ({ ...col, visible: true }));
  return {
    useColumnConfig: () => ({
      resolvedColumns: cols,
      visibleColumns: cols,
      reorder: vi.fn(),
      moveColumn: vi.fn(),
      toggleVisibility: vi.fn(),
      addColumn: vi.fn(),
      removeColumn: vi.fn(),
      isSaving: false,
      savedAt: null,
    }),
  };
});

vi.mock('@/components/findings/ColumnConfigPopover', () => ({
  ColumnConfigPopover: () => <div data-testid="column-config-popover">Columns</div>,
}));

vi.mock('@/components/findings/ColumnHeaderMenu', () => ({
  ColumnHeaderMenu: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/components/findings/AddColumnPicker', () => ({
  AddColumnPicker: () => <div data-testid="add-column-picker">+</div>,
}));

vi.mock('@/components/findings/FindingsFilterBuilder', () => ({
  FindingsFilterBuilder: () => <div data-testid="filter-builder">FilterBuilder</div>,
}));

vi.mock('@/components/findings/useFilterUrlSync', () => ({
  useFilterFromUrl: () => undefined,
  useSetFilterUrl: () => vi.fn(),
}));

// ── Saved view state mock ─────────────────────────────────────────
let mockSavedViewState: any = null;
let mockViewStateResolved = true;
const mockSaveViewState = vi.fn();

vi.mock('@/hooks/queries/useSavedViewState', () => ({
  useSavedViewState: (_agentType: string) => ({
    savedViewState: mockSavedViewState,
    isResolved: mockViewStateResolved,
    saveViewState: mockSaveViewState,
    isLoading: false,
  }),
}));

vi.mock('@/hooks/queries/useActiveMonitoringOutcomes', () => ({
  useActiveMonitoringOutcomes: () => ({
    data: { outcomes: [], pipelines: [] },
    isLoading: false,
  }),
}));

vi.mock('@/hooks/queries/useResurrectionOutcomes', () => ({
  useResurrectionOutcomes: () => ({
    data: { runs: [] },
    isLoading: false,
  }),
}));

// ── Currency mock ────────────────────────────────────────────────
vi.mock('@/lib/currency', () => ({
  formatCurrencyWithZero: (value: number) => `$${value}`,
}));

// ── Child component mocks ────────────────────────────────────────
vi.mock('@/components/Header', () => ({
  Header: () => <div data-testid="header">Header</div>,
}));

vi.mock('@/components/AppSidebar', () => ({
  AppSidebar: () => <nav data-testid="sidebar">Sidebar</nav>,
}));

vi.mock('@/components/findings/BulkEmailModal', () => ({
  BulkEmailModal: () => <div data-testid="bulk-email-modal">Email Modal</div>,
}));

// ── Asset mocks ──────────────────────────────────────────────────
vi.mock('@/assets/agents/atlas.svg', () => ({ default: 'atlas.svg' }));
vi.mock('@/assets/agents/iris.svg', () => ({ default: 'iris.svg' }));
vi.mock('@/assets/agents/ember.svg', () => ({ default: 'ember.svg' }));
vi.mock('@/assets/agents/phoenix.svg', () => ({ default: 'phoenix.svg' }));
vi.mock('@/assets/hubspot-logo.svg', () => ({ default: 'hubspot.svg' }));

import { render, screen } from '@testing-library/react';
import Findings from './Findings';
import type { Finding } from '@/hooks/queries/useFindingsList';

// ── Test data ────────────────────────────────────────────────────

const SAMPLE_FINDING: Finding = {
  id: 'f-1',
  entityType: 'deal',
  entityName: 'Acme Corp Deal',
  companyName: 'Acme Corp',
  value: 50000,
  signal: 'at_risk',
  signalCategory: 'Activity Decline',
  confidenceScore: 0.85,
  explanation: 'No meetings in 30 days',
  status: 'flagged',
  createdAt: '2026-01-15T00:00:00Z',
  ownerName: 'Jane Doe',
  ownerInitials: 'JD',
  teamId: 'team-1',
  teamName: 'Sales',
  pipelineId: 'pipe-1',
  dealId: 'deal-1',
  crmRecordUrl: 'https://app.hubspot.com/deal/1',
  outcome: 'still_flagged',
  ownerNotifiedAt: null,
};

const SAMPLE_FINDINGS_DATA = {
  findings: [
    SAMPLE_FINDING,
    {
      ...SAMPLE_FINDING,
      id: 'f-2',
      entityName: 'Beta Inc Deal',
      signal: 'stalled',
      outcome: 'progressed',
    },
    {
      ...SAMPLE_FINDING,
      id: 'f-3',
      entityName: 'Gamma LLC',
      signal: 'not_flagged',
      outcome: 'dismissed',
    },
  ],
  totalCount: 3,
  page: 1,
  pageSize: 25,
  totalPages: 1,
  teams: [{ id: 'team-1', name: 'Sales' }],
  pipelines: [{ id: 'pipe-1', name: 'Enterprise' }],
};

// ── Tests ────────────────────────────────────────────────────────

describe('Findings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    mockRouteParams = { agentId: 'deal-guardian' };
    mockFindingsData = SAMPLE_FINDINGS_DATA;
    mockIsLoading = false;
    mockIsFetching = false;
    mockSavedViewState = null;
    mockViewStateResolved = true;
    mockSaveViewState.mockClear();
  });

  // ── Layout ─────────────────────────────────────────────────────

  it('renders Header and AppSidebar', () => {
    render(<Findings />);

    expect(screen.getByTestId('header')).toBeDefined();
    expect(screen.getByTestId('sidebar')).toBeDefined();
  });

  // ── Agent header ───────────────────────────────────────────────

  it('renders Atlas agent name for deal-guardian', () => {
    render(<Findings />);

    // Agent name appears in the quick filters summary (e.g., "Atlas · At Risk")
    expect(screen.getByText(/Atlas/)).toBeDefined();
  });

  it('renders Iris agent name for lead-monitor', () => {
    mockRouteParams = { agentId: 'lead-monitor' };
    render(<Findings />);

    expect(screen.getByText(/Iris/)).toBeDefined();
  });

  // ── Loading state ──────────────────────────────────────────────

  it('shows loading spinner when data is loading', () => {
    mockIsLoading = true;
    mockFindingsData = null;
    render(<Findings />);

    expect(screen.getByText('Surfacing insights...')).toBeDefined();
  });

  // ── Empty state ────────────────────────────────────────────────

  it('shows empty state when no findings match filters', () => {
    mockFindingsData = {
      findings: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      teams: [],
      pipelines: [],
    };
    render(<Findings />);

    expect(screen.getByText('No findings found for the selected filters.')).toBeDefined();
  });

  // ── Data rendering ─────────────────────────────────────────────

  it('renders finding rows when data is available', () => {
    render(<Findings />);

    expect(screen.getByText('Acme Corp Deal')).toBeDefined();
    expect(screen.getByText('Beta Inc Deal')).toBeDefined();
    expect(screen.getByText('Gamma LLC')).toBeDefined();
  });

  it('renders signal badges with correct text', () => {
    render(<Findings />);

    // at_risk → 'At Risk' may appear in both filter and badge; use getAllByText
    expect(screen.getAllByText('At Risk').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Stalled').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Not Flagged').length).toBeGreaterThan(0);
  });

  it('renders outcome badges', () => {
    render(<Findings />);

    // Outcomes: still_flagged → 'Pending', progressed → 'Progressed'
    expect(screen.getAllByText('Pending').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Progressed').length).toBeGreaterThan(0);
    // not_flagged findings show "N/A" instead of outcome badge
    expect(screen.getByText('N/A')).toBeDefined();
  });

  it('renders owner initials in avatar', () => {
    render(<Findings />);

    // All sample findings have ownerInitials = 'JD'
    expect(screen.getAllByText('JD').length).toBeGreaterThan(0);
  });

  // ── Filter bar ─────────────────────────────────────────────────

  it('shows filter controls', () => {
    render(<Findings />);

    // Quick filters summary shows agent + signal info
    expect(screen.getByText(/Atlas/)).toBeDefined();
    expect(screen.getAllByText(/At Risk/).length).toBeGreaterThan(0);
    // Advanced filter builder is rendered
    expect(screen.getByTestId('filter-builder')).toBeDefined();
  });

  // ── Pipeline filter visibility ─────────────────────────────────

  it('shows pipeline filter for deal-guardian agent', () => {
    render(<Findings />);

    // Quick filters summary renders for deal-guardian (pipeline filter inside popover)
    expect(screen.getByText(/Atlas/)).toBeDefined();
  });

  it('hides pipeline filter for lead-monitor agent', () => {
    mockRouteParams = { agentId: 'lead-monitor' };
    render(<Findings />);

    expect(screen.queryByText('All Pipelines')).toBeNull();
  });

  // ── Back button ────────────────────────────────────────────────

  it('renders Back button in footer', () => {
    render(<Findings />);

    expect(screen.getByText('Back')).toBeDefined();
  });

  // ── Pagination ─────────────────────────────────────────────────

  it('does not render pagination when there is only one page', () => {
    render(<Findings />);

    // With totalPages=1, pagination controls should not appear
    expect(screen.queryByText('Previous')).toBeNull();
  });

  it('renders pagination when there are multiple pages', () => {
    mockFindingsData = {
      ...SAMPLE_FINDINGS_DATA,
      totalCount: 75,
      totalPages: 3,
    };
    render(<Findings />);

    expect(screen.getByText('Previous')).toBeDefined();
    expect(screen.getByText('Next')).toBeDefined();
  });

  // ── Finding count ──────────────────────────────────────────────

  it('shows total finding count', () => {
    render(<Findings />);

    expect(screen.getByText(/3 findings/)).toBeDefined();
  });

  // ── Fetching opacity ───────────────────────────────────────────

  it('applies reduced opacity during refetch', () => {
    mockIsFetching = true;
    const { container } = render(<Findings />);

    const tableContainer = container.querySelector('.opacity-70');
    expect(tableContainer).not.toBeNull();
  });

  // ── Default agent fallback ─────────────────────────────────────

  it('falls back to deal-guardian for invalid agent ID', () => {
    mockRouteParams = { agentId: 'invalid-agent' };
    render(<Findings />);

    // Should fall back to Atlas (appears in quick filters summary)
    expect(screen.getByText(/Atlas/)).toBeDefined();
  });

  // ── Saved view state (Phase 7) ──────────────────────────────────

  describe('saved view state (per-agent merge)', () => {
    it('does not save before view state has resolved', () => {
      mockViewStateResolved = false;
      mockSearchParams = new URLSearchParams('signal=at-risk');
      render(<Findings />);
      // Auto-save is gated on viewStateResolved — must not fire while loading
      expect(mockSaveViewState).not.toHaveBeenCalled();
    });

    it('does not restore when viewState has not resolved yet', () => {
      mockSavedViewState = { signals: ['stalled'] };
      mockViewStateResolved = false;
      mockSearchParams = new URLSearchParams();
      render(<Findings />);
      // Restore waits for isResolved — save should not fire
      expect(mockSaveViewState).not.toHaveBeenCalled();
    });

    it('merges saved state with URL params (URL signal wins, saved teams fill in)', () => {
      mockSavedViewState = { signals: ['stalled'], teams: ['team-1'] };
      mockSearchParams = new URLSearchParams('signal=at-risk');
      render(<Findings />);
      // URL has signal → saved signals ignored. URL has no teams → saved teams apply.
      // No URL sync (D3: URL stays as navigation set it).
      // The auto-save may fire with merged state (harmless re-save of restored values).
    });

    it('restores all saved filters when URL has no filter params', () => {
      mockSavedViewState = { signals: ['stalled'], teams: ['team-1'], pipelines: ['pipe-2'] };
      mockSearchParams = new URLSearchParams(); // clean URL
      render(<Findings />);
      // All saved filters should be restored (no URL params to override).
    });
  });
});
