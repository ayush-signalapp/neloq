// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { formatSignal, generateAIDescription } from './findings.js';

describe('formatSignal', () => {
  it.each([
    ['at_risk', 'At Risk'],
    ['stalled', 'Stalled'],
    ['resurface', 'Resurface'],
    ['opportunity', 'Opportunity'],
  ])('formats "%s" as "%s"', (input, expected) => {
    expect(formatSignal(input)).toBe(expected);
  });

  it('returns the input unchanged for unknown signal types', () => {
    expect(formatSignal('some_custom_signal')).toBe('some_custom_signal');
  });

  it('returns empty string unchanged', () => {
    expect(formatSignal('')).toBe('');
  });
});

describe('generateAIDescription', () => {
  describe('at_risk signal type', () => {
    it('returns competitor message for Competitor Pressure category', () => {
      expect(generateAIDescription('at_risk', 'Competitor Pressure', 'Acme Deal')).toBe(
        'Competitor activity detected, immediate attention needed'
      );
    });

    it('returns pricing message for Pricing Issue category', () => {
      expect(generateAIDescription('at_risk', 'Pricing Issue', 'Acme Deal')).toBe(
        'Pricing concerns raised, proposal revision may be needed'
      );
    });

    it('returns champion message for Champion Gone category', () => {
      expect(generateAIDescription('at_risk', 'Champion Gone', 'Acme Deal')).toBe(
        'Champion engagement dropping, re-engagement recommended'
      );
    });

    it('returns generic risk message for other categories', () => {
      expect(generateAIDescription('at_risk', 'Budget Freeze', 'Acme Deal')).toBe(
        'Risk signals detected, review recommended'
      );
    });
  });

  describe('stalled signal type', () => {
    it('returns ghosting message for Ghosting category', () => {
      expect(generateAIDescription('stalled', 'Ghosting', 'Acme Deal')).toBe(
        'No response received, follow-up urgently needed'
      );
    });

    it('returns velocity message for Deal Velocity category', () => {
      expect(generateAIDescription('stalled', 'Deal Velocity', 'Acme Deal')).toBe(
        'Deal velocity slowed significantly, check for blockers'
      );
    });

    it('returns generic stalled message for other categories', () => {
      expect(generateAIDescription('stalled', 'Something Else', 'Acme Deal')).toBe(
        'Progress has stalled, action needed to move forward'
      );
    });
  });

  describe('resurface signal type', () => {
    it('returns budget message for Budget Cycle category', () => {
      expect(generateAIDescription('resurface', 'Budget Cycle', 'Acme Deal')).toBe(
        'Budget cycle signals detected, good time to re-engage'
      );
    });

    it('returns hiring message for Hiring Growth category', () => {
      expect(generateAIDescription('resurface', 'Hiring Growth', 'Acme Deal')).toBe(
        'Company hiring indicates growth, opportunity to reconnect'
      );
    });

    it('returns generic resurface message for other categories', () => {
      expect(generateAIDescription('resurface', 'Website Activity', 'Acme Deal')).toBe(
        'Renewed interest signals detected, consider outreach'
      );
    });
  });

  it('returns "Review recommended" for unknown signal types', () => {
    expect(generateAIDescription('unknown_signal', 'Any Category', 'Acme Deal')).toBe(
      'Review recommended'
    );
  });

  it('handles case-insensitive category matching', () => {
    // UPPERCASE should still match
    expect(generateAIDescription('at_risk', 'COMPETITOR PRESSURE', 'Deal')).toBe(
      'Competitor activity detected, immediate attention needed'
    );
    // Mixed case
    expect(generateAIDescription('stalled', 'ghosting Client', 'Deal')).toBe(
      'No response received, follow-up urgently needed'
    );
  });

  it('handles null/undefined category gracefully', () => {
    // null category
    expect(generateAIDescription('at_risk', null as any, 'Deal')).toBe(
      'Risk signals detected, review recommended'
    );
    // undefined category
    expect(generateAIDescription('stalled', undefined as any, 'Deal')).toBe(
      'Progress has stalled, action needed to move forward'
    );
  });

  it('handles empty category string', () => {
    expect(generateAIDescription('at_risk', '', 'Deal')).toBe(
      'Risk signals detected, review recommended'
    );
  });
});
