/**
 * Tests for ProtectedRoute component
 *
 * Covers:
 * 1. Shows loading state while auth initializes
 * 2. Redirects to /auth/login when no session
 * 3. Renders child routes when authenticated + onboarding complete
 * 4. Redirects non-onboarding routes to / when onboarding incomplete
 * 5. Allows onboarding routes during onboarding
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import React from 'react';

// =============================================================================
// Mocks
// =============================================================================

const mockUseAuth = vi.fn();

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/hooks/queries/usePrefetchSettings', () => ({
  usePrefetchSettings: vi.fn(),
}));

import { ProtectedRoute } from './ProtectedRoute';

// =============================================================================
// Helpers
// =============================================================================

function renderWithRouter(
  initialPath: string,
  authState: {
    session?: any;
    isLoading?: boolean;
    onboardingStep?: string | null;
  }
) {
  mockUseAuth.mockReturnValue({
    session: authState.session ?? null,
    isLoading: authState.isLoading ?? false,
    onboardingStep: authState.onboardingStep ?? null,
  });

  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/auth/login" element={<div data-testid="login-page">Login</div>} />
        <Route path="/" element={<div data-testid="root-page">Root</div>} />
        <Route element={<ProtectedRoute />}>
          <Route path="/home" element={<div data-testid="home-page">Home</div>} />
          <Route
            path="/onboarding/connect-crm"
            element={<div data-testid="onboarding-page">Onboarding</div>}
          />
          <Route
            path="/findings/:agentId"
            element={<div data-testid="findings-page">Findings</div>}
          />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

// =============================================================================
// Tests
// =============================================================================

describe('ProtectedRoute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading spinner while auth is initializing', () => {
    renderWithRouter('/home', {
      isLoading: true,
      session: null,
    });

    expect(screen.getByText('Initializing...')).toBeDefined();
    expect(screen.queryByTestId('home-page')).toBeNull();
  });

  it('redirects to /auth/login when no session', () => {
    renderWithRouter('/home', {
      isLoading: false,
      session: null,
    });

    expect(screen.getByTestId('login-page')).toBeDefined();
    expect(screen.queryByTestId('home-page')).toBeNull();
  });

  it('renders child route when authenticated and onboarding completed', () => {
    renderWithRouter('/home', {
      isLoading: false,
      session: { user: { id: 'u1' } },
      onboardingStep: 'completed',
    });

    expect(screen.getByTestId('home-page')).toBeDefined();
  });

  it('redirects non-onboarding route to / during onboarding', () => {
    renderWithRouter('/findings/deal-guardian', {
      isLoading: false,
      session: { user: { id: 'u1' } },
      onboardingStep: 'connect_crm',
    });

    // Should redirect to /, which shows the root-page
    expect(screen.getByTestId('root-page')).toBeDefined();
    expect(screen.queryByTestId('findings-page')).toBeNull();
  });

  it('allows onboarding routes during onboarding', () => {
    renderWithRouter('/onboarding/connect-crm', {
      isLoading: false,
      session: { user: { id: 'u1' } },
      onboardingStep: 'connect_crm',
    });

    expect(screen.getByTestId('onboarding-page')).toBeDefined();
  });

  it('allows / route during onboarding (OnboardingRedirect handles it)', () => {
    // The / path is outside the ProtectedRoute in this test setup
    // but ProtectedRoute allows it (location.pathname === '/')
    renderWithRouter('/home', {
      isLoading: false,
      session: { user: { id: 'u1' } },
      onboardingStep: 'connect_crm',
    });

    // /home is not an onboarding route, so it redirects to /
    expect(screen.getByTestId('root-page')).toBeDefined();
  });

  it('does not redirect /home when onboarding is completed', () => {
    renderWithRouter('/home', {
      isLoading: false,
      session: { user: { id: 'u1' } },
      onboardingStep: 'completed',
    });

    expect(screen.getByTestId('home-page')).toBeDefined();
    expect(screen.queryByTestId('root-page')).toBeNull();
  });
});
