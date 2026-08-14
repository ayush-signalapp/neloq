/**
 * Tests for OnboardingRedirect component
 *
 * Covers:
 * 1. Loading state shows spinner
 * 2. completed → /home
 * 3. risk_calibration → /onboarding/meet-your-agents
 * 4. import_scope → /onboarding/import-scope
 * 5. connect_crm → /onboarding/connect-crm
 * 6. null/default → /onboarding/connect-crm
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

import { OnboardingRedirect } from './OnboardingRedirect';

// =============================================================================
// Helpers
// =============================================================================

function renderRedirect(authState: { isLoading: boolean; onboardingStep: string | null }) {
  mockUseAuth.mockReturnValue(authState);

  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<OnboardingRedirect />} />
        <Route path="/home" element={<div data-testid="home">Home</div>} />
        <Route
          path="/onboarding/connect-crm"
          element={<div data-testid="connect-crm">Connect CRM</div>}
        />
        <Route
          path="/onboarding/import-scope"
          element={<div data-testid="import-scope">Import Scope</div>}
        />
        <Route
          path="/onboarding/meet-your-agents"
          element={<div data-testid="meet-agents">Meet Agents</div>}
        />
      </Routes>
    </MemoryRouter>
  );
}

// =============================================================================
// Tests
// =============================================================================

describe('OnboardingRedirect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading when auth is loading', () => {
    renderRedirect({ isLoading: true, onboardingStep: null });
    // PageLoading renders a spinner/loading state — no route content should appear
    expect(screen.queryByTestId('home')).toBeNull();
    expect(screen.queryByTestId('connect-crm')).toBeNull();
  });

  it('redirects to /home when onboarding is completed', () => {
    renderRedirect({ isLoading: false, onboardingStep: 'completed' });
    expect(screen.getByTestId('home')).toBeDefined();
  });

  it('redirects to /onboarding/meet-your-agents for risk_calibration step', () => {
    renderRedirect({ isLoading: false, onboardingStep: 'risk_calibration' });
    expect(screen.getByTestId('meet-agents')).toBeDefined();
  });

  it('redirects to /onboarding/import-scope for import_scope step', () => {
    renderRedirect({ isLoading: false, onboardingStep: 'import_scope' });
    expect(screen.getByTestId('import-scope')).toBeDefined();
  });

  it('redirects to /onboarding/connect-crm for connect_crm step', () => {
    renderRedirect({ isLoading: false, onboardingStep: 'connect_crm' });
    expect(screen.getByTestId('connect-crm')).toBeDefined();
  });

  it('redirects to /onboarding/connect-crm for null/unknown step (default)', () => {
    renderRedirect({ isLoading: false, onboardingStep: null });
    expect(screen.getByTestId('connect-crm')).toBeDefined();
  });
});
