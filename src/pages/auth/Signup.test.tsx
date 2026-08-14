/**
 * Tests for Signup page component
 *
 * Covers:
 * 1. Renders form with email and invite code inputs
 * 2. Client-side validation: empty fields
 * 3. Validates invite code via API before navigating
 * 4. Shows error when invite code is invalid
 * 5. Navigates to profile page on valid invite
 * 6. Handles API failures gracefully
 * 7. Has links to login and request access
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import React from 'react';

// =============================================================================
// Mocks
// =============================================================================

const mockApiPublicPost = vi.fn();

vi.mock('@/lib/api', () => ({
  apiPublicPost: (...args: any[]) => mockApiPublicPost(...args),
}));

import Signup from './Signup';

// =============================================================================
// Helpers
// =============================================================================

function renderSignup() {
  return render(
    <MemoryRouter initialEntries={['/auth/signup']}>
      <Routes>
        <Route path="/auth/signup" element={<Signup />} />
        <Route
          path="/auth/signup/profile"
          element={<div data-testid="profile-page">Profile</div>}
        />
        <Route path="/auth/login" element={<div data-testid="login-page">Login</div>} />
      </Routes>
    </MemoryRouter>
  );
}

// =============================================================================
// Tests
// =============================================================================

describe('Signup page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders email and invite code form fields', () => {
    renderSignup();

    expect(screen.getByLabelText('Email')).toBeDefined();
    expect(screen.getByLabelText('Invite Code')).toBeDefined();
    expect(screen.getByText('Continue')).toBeDefined();
  });

  it('has link to login page', () => {
    renderSignup();
    expect(screen.getByText('Sign in')).toBeDefined();
  });

  it('has request access button', () => {
    renderSignup();
    expect(screen.getByText('Request Access')).toBeDefined();
  });

  it('uppercases invite code input automatically', async () => {
    const user = userEvent.setup();
    renderSignup();

    const codeInput = screen.getByLabelText('Invite Code');
    await user.type(codeInput, 'abc');

    expect((codeInput as HTMLInputElement).value).toBe('ABC');
  });

  it('validates invite code via API on submit', async () => {
    const user = userEvent.setup();
    mockApiPublicPost.mockResolvedValue({ valid: true });

    renderSignup();

    await user.type(screen.getByLabelText('Email'), 'test@example.com');
    await user.type(screen.getByLabelText('Invite Code'), 'H7K3M9');
    await user.click(screen.getByText('Continue'));

    await waitFor(() => {
      expect(mockApiPublicPost).toHaveBeenCalledWith('/api/auth/validate-invite', {
        email: 'test@example.com',
        inviteCode: 'H7K3M9',
      });
    });
  });

  it('navigates to profile page on valid invite', async () => {
    const user = userEvent.setup();
    mockApiPublicPost.mockResolvedValue({ valid: true });

    renderSignup();

    await user.type(screen.getByLabelText('Email'), 'test@example.com');
    await user.type(screen.getByLabelText('Invite Code'), 'H7K3M9');
    await user.click(screen.getByText('Continue'));

    await waitFor(() => {
      expect(screen.getByTestId('profile-page')).toBeDefined();
    });
  });

  it('shows error when invite code is invalid', async () => {
    const user = userEvent.setup();
    mockApiPublicPost.mockResolvedValue({ valid: false, error: 'Code has expired' });

    renderSignup();

    await user.type(screen.getByLabelText('Email'), 'test@example.com');
    await user.type(screen.getByLabelText('Invite Code'), 'EXPIRED');
    await user.click(screen.getByText('Continue'));

    await waitFor(() => {
      expect(screen.getByText('Code has expired')).toBeDefined();
    });
  });

  it('shows generic error on API failure', async () => {
    const user = userEvent.setup();
    mockApiPublicPost.mockRejectedValue(new Error('Network error'));

    renderSignup();

    await user.type(screen.getByLabelText('Email'), 'test@example.com');
    await user.type(screen.getByLabelText('Invite Code'), 'H7K3M9');
    await user.click(screen.getByText('Continue'));

    await waitFor(() => {
      expect(screen.getByText('Something went wrong. Please try again.')).toBeDefined();
    });
  });
});
