/**
 * AIRecommendationCard — Unit Tests
 *
 * Pure presentational component: renders a card with title, content,
 * and optional action button. No hooks, no API calls.
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AIRecommendationCard } from './AIRecommendationCard';

describe('AIRecommendationCard', () => {
  it('renders title and text content', () => {
    render(
      <AIRecommendationCard
        title="AI Suggestion"
        content="We recommend targeting Closed Lost deals from Q3."
      />
    );

    expect(screen.getByText('AI Suggestion')).toBeDefined();
    expect(screen.getByText(/We recommend targeting/)).toBeDefined();
  });

  it('renders ReactNode content', () => {
    render(
      <AIRecommendationCard
        title="Recommendation"
        content={<span data-testid="custom-node">Custom JSX</span>}
      />
    );

    expect(screen.getByTestId('custom-node')).toBeDefined();
  });

  it('renders primary action button when provided', () => {
    const onClick = vi.fn();
    render(
      <AIRecommendationCard
        title="Suggestion"
        content="Some content"
        primaryAction={{ label: 'Accept Recommendation', onClick }}
      />
    );

    const button = screen.getByRole('button', { name: /accept recommendation/i });
    expect(button).toBeDefined();

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('does not render button when primaryAction is not provided', () => {
    render(<AIRecommendationCard title="Title" content="Content" />);

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('applies custom className', () => {
    const { container } = render(
      <AIRecommendationCard title="Title" content="Content" className="my-custom-class" />
    );

    // The card element should have the custom class
    const card = container.firstChild as HTMLElement;
    expect(card.className).toContain('my-custom-class');
  });

  it('renders Sparkles icon', () => {
    const { container } = render(<AIRecommendationCard title="Title" content="Content" />);

    // lucide-react renders an SVG element
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
  });
});
