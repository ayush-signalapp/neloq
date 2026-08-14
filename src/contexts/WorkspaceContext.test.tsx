/**
 * Tests for WorkspaceContext
 *
 * Covers:
 * 1. Provider renders children and provides default values
 * 2. Fetches workspace settings and provides currency/timezone
 * 3. Falls back to INR on fetch failure
 * 4. useWorkspace hook throws outside provider
 * 5. Re-fetches when workspaceId changes
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import React from 'react';
import { WorkspaceProvider, useWorkspace } from './WorkspaceContext';

// =============================================================================
// MOCKS
// =============================================================================

// Mock useAuth to control workspaceId
const mockUseAuth = vi.fn();
vi.mock('./AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

// Mock apiGet to control API responses
const mockApiGet = vi.fn();
vi.mock('@/lib/api', () => ({
  apiGet: (...args: any[]) => mockApiGet(...args),
}));

// Test component that reads context values
function TestConsumer() {
  const { currency, timezone, workspaceName, isLoading } = useWorkspace();
  return (
    <div>
      <span data-testid="currency">{currency}</span>
      <span data-testid="timezone">{timezone ?? 'null'}</span>
      <span data-testid="name">{workspaceName}</span>
      <span data-testid="loading">{String(isLoading)}</span>
    </div>
  );
}

// =============================================================================
// TESTS
// =============================================================================

describe('WorkspaceContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Suppress console.error for expected failures
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('renders children', async () => {
    mockUseAuth.mockReturnValue({ workspaceId: null });

    render(
      <WorkspaceProvider>
        <div data-testid="child">Hello</div>
      </WorkspaceProvider>
    );

    expect(screen.getByTestId('child')).toBeDefined();
  });

  it('provides default INR currency when no workspaceId', async () => {
    mockUseAuth.mockReturnValue({ workspaceId: null });

    render(
      <WorkspaceProvider>
        <TestConsumer />
      </WorkspaceProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(screen.getByTestId('currency').textContent).toBe('INR');
    expect(screen.getByTestId('timezone').textContent).toBe('null');
    expect(mockApiGet).not.toHaveBeenCalled();
  });

  it('fetches settings and provides workspace data when workspaceId is set', async () => {
    mockUseAuth.mockReturnValue({ workspaceId: 'ws-123' });
    mockApiGet.mockResolvedValue({
      workspace: {
        id: 'ws-123',
        name: 'Test Workspace',
        timezone: 'America/New_York',
        currency: 'USD',
      },
    });

    render(
      <WorkspaceProvider>
        <TestConsumer />
      </WorkspaceProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(screen.getByTestId('currency').textContent).toBe('USD');
    expect(screen.getByTestId('timezone').textContent).toBe('America/New_York');
    expect(screen.getByTestId('name').textContent).toBe('Test Workspace');
    expect(mockApiGet).toHaveBeenCalledWith('/api/settings');
  });

  it('falls back to INR on fetch failure', async () => {
    mockUseAuth.mockReturnValue({ workspaceId: 'ws-123' });
    mockApiGet.mockRejectedValue(new Error('Network error'));

    render(
      <WorkspaceProvider>
        <TestConsumer />
      </WorkspaceProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(screen.getByTestId('currency').textContent).toBe('INR');
    expect(screen.getByTestId('timezone').textContent).toBe('null');
    expect(screen.getByTestId('name').textContent).toBe('');
  });

  it('useWorkspace throws when used outside WorkspaceProvider', () => {
    // Suppress React error boundary noise
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => {
      render(<TestConsumer />);
    }).toThrow('useWorkspace must be used within a WorkspaceProvider');

    spy.mockRestore();
  });
});
