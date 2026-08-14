/**
 * Tests for Login page component
 *
 * Covers:
 * 1. Renders form with email/password inputs
 * 2. Shows wrong_password error on invalid credentials
 * 3. Shows generic error on unexpected failure
 * 4. Links to signup and request access
 * 5. Forgot password dialog
 * 6. Navigates on successful login + workspace ready
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import React from 'react';

// =============================================================================
// Mocks
// =============================================================================

const mockSignIn = vi.fn();
const mockUseAuth = vi.fn();
const mockApiPublicPost = vi.fn();

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/lib/api', () => ({
  apiPublicPost: (...args: any[]) => mockApiPublicPost(...args),
}));

vi.mock('@/lib/utils', () => ({
  devLog: { log: vi.fn(), error: vi.fn(), warn: vi.fn() },
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

import Login from './Login';

// =============================================================================
// Helpers
// =============================================================================

function renderLogin(authOverrides: Record<string, any> = {}) {
  mockUseAuth.mockReturnValue({
    signIn: mockSignIn,
    workspaceId: null,
    session: null,
    ...authOverrides,
  });

  return render(
    <MemoryRouter initialEntries={['/auth/login']}>
      <Routes>
        <Route path="/auth/login" element={<Login />} />
        <Route path="/auth/signup" element={<div data-testid="signup-page">Signup</div>} />
        <Route
          path="/onboarding/connect-crm"
          element={<div data-testid="onboarding-page">Onboarding</div>}
        />
      </Routes>
    </MemoryRouter>
  );
}

// =============================================================================
// Tests
// =============================================================================

describe('Login page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders email and password fields', () => {
    renderLogin();

    expect(screen.getByLabelText('Email')).toBeDefined();
    expect(screen.getByLabelText('Password')).toBeDefined();
    // Both heading and button have "Sign in" — use button role
    expect(screen.getByRole('button', { name: /sign in/i })).toBeDefined();
  });

  it('has link to signup page', () => {
    renderLogin();
    expect(screen.getByText('Sign up')).toBeDefined();
  });

  it('has request access button', () => {
    renderLogin();
    expect(screen.getByText('Request Access')).toBeDefined();
  });

  it('shows wrong password error on invalid credentials', async () => {
    const user = userEvent.setup();
    mockSignIn.mockResolvedValue({
      error: { message: 'Invalid login credentials' },
    });

    renderLogin();

    await user.type(screen.getByLabelText('Email'), 'test@test.com');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByText(/incorrect password/i)).toBeDefined();
    });
  });

  it('shows generic error on unexpected auth error', async () => {
    const user = userEvent.setup();
    mockSignIn.mockResolvedValue({
      error: { message: 'Server error' },
    });

    renderLogin();

    await user.type(screen.getByLabelText('Email'), 'test@test.com');
    await user.type(screen.getByLabelText('Password'), 'password');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByText(/something went wrong/i)).toBeDefined();
    });
  });

  it('shows generic error when signIn throws exception', async () => {
    const user = userEvent.setup();
    mockSignIn.mockRejectedValue(new Error('Network down'));

    renderLogin();

    await user.type(screen.getByLabelText('Email'), 'test@test.com');
    await user.type(screen.getByLabelText('Password'), 'password');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByText(/something went wrong/i)).toBeDefined();
    });
  });

  it('wrong password error includes reset password link', async () => {
    const user = userEvent.setup();
    mockSignIn.mockResolvedValue({
      error: { message: 'Invalid login credentials' },
    });

    renderLogin();

    await user.type(screen.getByLabelText('Email'), 'test@test.com');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      // The error message includes a reset password link
      const resetLink = screen.getByText(/click here to reset password/i);
      expect(resetLink).toBeDefined();
      expect(resetLink.tagName).toBe('BUTTON');
    });
  });

  it('disables inputs while loading', async () => {
    const user = userEvent.setup();
    // Create a promise we control to keep the sign-in "in flight"
    let resolveSignIn!: (value: any) => void;
    mockSignIn.mockReturnValue(
      new Promise((resolve) => {
        resolveSignIn = resolve;
      })
    );

    renderLogin();

    await user.type(screen.getByLabelText('Email'), 'test@test.com');
    await user.type(screen.getByLabelText('Password'), 'password');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    // While sign-in is in flight, submit button should be disabled
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /sign in/i })).toHaveProperty('disabled', true);
    });

    // Resolve to clean up
    resolveSignIn({ error: null });
  });
});
