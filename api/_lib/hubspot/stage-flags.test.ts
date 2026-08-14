import { describe, expect, it } from 'vitest';
import { parseHubSpotStageFlags } from './stage-flags.js';

describe('parseHubSpotStageFlags', () => {
  it('parses standard HubSpot metadata string flags', () => {
    const flags = parseHubSpotStageFlags({
      metadata: {
        isClosed: 'true',
        probability: '1.0',
      },
    });

    expect(flags).toEqual({
      isClosed: true,
      isWon: true,
    });
  });

  it('returns false flags when metadata is missing', () => {
    const flags = parseHubSpotStageFlags({
      id: 'stage-1',
      label: 'Prospecting',
    });

    expect(flags).toEqual({
      isClosed: false,
      isWon: false,
    });
  });

  it('handles null metadata safely', () => {
    const flags = parseHubSpotStageFlags({
      metadata: null,
    });

    expect(flags).toEqual({
      isClosed: false,
      isWon: false,
    });
  });

  it('supports primitive variants for closed flag and probability', () => {
    const flags = parseHubSpotStageFlags({
      metadata: {
        isClosed: 1,
        probability: 1,
      },
    });

    expect(flags).toEqual({
      isClosed: true,
      isWon: true,
    });
  });

  it('falls back to stage-level fields when metadata payload is absent', () => {
    const flags = parseHubSpotStageFlags({
      isClosed: 'true',
      probability: '0.8',
    });

    expect(flags).toEqual({
      isClosed: true,
      isWon: false,
    });
  });
});
