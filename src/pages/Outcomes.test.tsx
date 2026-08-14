/**
 * Outcomes Page — Unit Tests
 *
 * Simple container page that renders two child sections.
 * Mocks: Header, AppSidebar, ActiveMonitoringSection, ResurrectionRunsSection.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/Header', () => ({
  Header: () => <div data-testid="header">Header</div>,
}));

vi.mock('@/components/AppSidebar', () => ({
  AppSidebar: () => <nav data-testid="sidebar">Sidebar</nav>,
}));

vi.mock('@/components/outcomes', () => ({
  ActiveMonitoringSection: (props: any) => (
    <div data-testid="active-monitoring">
      <span data-testid="active-agent">{props.selectedAgent}</span>
      <span data-testid="active-time-range">{props.timeRange}</span>
      <button data-testid="switch-active-agent" onClick={() => props.onAgentChange('lead-monitor')}>
        Switch Agent
      </button>
      <button data-testid="switch-active-time" onClick={() => props.onTimeRangeChange('6')}>
        Switch Time
      </button>
    </div>
  ),
  ResurrectionRunsSection: (props: any) => (
    <div data-testid="resurrection-runs">
      <span data-testid="res-agent">{props.selectedAgent}</span>
      <span data-testid="res-time-range">{props.timeRange}</span>
      <button
        data-testid="switch-res-agent"
        onClick={() => props.onAgentChange('lead-resurrection')}
      >
        Switch Res Agent
      </button>
      <button data-testid="switch-res-time" onClick={() => props.onTimeRangeChange('3')}>
        Switch Res Time
      </button>
    </div>
  ),
}));

import { render, screen, fireEvent } from '@testing-library/react';
import Outcomes from './Outcomes';

describe('Outcomes', () => {
  it('renders Header and AppSidebar', () => {
    render(<Outcomes />);

    expect(screen.getByTestId('header')).toBeDefined();
    expect(screen.getByTestId('sidebar')).toBeDefined();
  });

  it('renders ActiveMonitoringSection with default props', () => {
    render(<Outcomes />);

    expect(screen.getByTestId('active-monitoring')).toBeDefined();
    expect(screen.getByTestId('active-agent').textContent).toBe('deal-guardian');
    expect(screen.getByTestId('active-time-range').textContent).toBe('12');
  });

  it('renders ResurrectionRunsSection with default props', () => {
    render(<Outcomes />);

    expect(screen.getByTestId('resurrection-runs')).toBeDefined();
    expect(screen.getByTestId('res-agent').textContent).toBe('deal-resurrection');
    expect(screen.getByTestId('res-time-range').textContent).toBe('12');
  });

  it('updates active monitoring agent when child triggers change', () => {
    render(<Outcomes />);

    fireEvent.click(screen.getByTestId('switch-active-agent'));

    expect(screen.getByTestId('active-agent').textContent).toBe('lead-monitor');
  });

  it('updates active monitoring time range when child triggers change', () => {
    render(<Outcomes />);

    fireEvent.click(screen.getByTestId('switch-active-time'));

    expect(screen.getByTestId('active-time-range').textContent).toBe('6');
  });

  it('updates resurrection agent when child triggers change', () => {
    render(<Outcomes />);

    fireEvent.click(screen.getByTestId('switch-res-agent'));

    expect(screen.getByTestId('res-agent').textContent).toBe('lead-resurrection');
  });

  it('updates resurrection time range when child triggers change', () => {
    render(<Outcomes />);

    fireEvent.click(screen.getByTestId('switch-res-time'));

    expect(screen.getByTestId('res-time-range').textContent).toBe('3');
  });

  it('renders both sections in a scrollable main area', () => {
    const { container } = render(<Outcomes />);

    const main = container.querySelector('main');
    expect(main).not.toBeNull();
    expect(main!.className).toContain('overflow-auto');
  });
});
