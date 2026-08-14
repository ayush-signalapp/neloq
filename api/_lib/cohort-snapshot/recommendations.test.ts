import { describe, expect, it } from 'vitest';
import { generateRecommendationQueue } from './recommendations.js';
import type { CohortCount } from './types.js';

const BASE_COUNTS: CohortCount[] = [
  {
    period: 'Q1 2024',
    segment: 'closed_lost',
    segmentLabel: 'Closed Lost',
    count: 12,
    totalValue: 250000,
  },
];

describe('generateRecommendationQueue', () => {
  it('uses workspace currency for phoenix value bullets', async () => {
    const queue = await generateRecommendationQueue('ws_123', 'phoenix', BASE_COUNTS, 'USD');
    expect(queue).toHaveLength(1);
    expect(queue[0].reasoningBullets[0]).toContain('$');
  });

  it('falls back to INR when currency is not provided', async () => {
    const queue = await generateRecommendationQueue('ws_123', 'phoenix', BASE_COUNTS);
    expect(queue).toHaveLength(1);
    expect(queue[0].reasoningBullets[0]).toContain('₹');
  });
});
