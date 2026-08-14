// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { generateFeedbackToken, verifyFeedbackToken } from './email-feedback.js';

describe('/api/findings/email-feedback token verification', () => {
  it('accepts a valid token (sha256 hex digest)', () => {
    process.env.FEEDBACK_HMAC_SECRET = 'test-feedback-hmac-secret';

    const token = generateFeedbackToken('finding-1', 'workspace-1');
    expect(token).toMatch(/^[0-9a-f]{64}$/i);
    expect(verifyFeedbackToken('finding-1', 'workspace-1', token)).toBe(true);
  });

  it('rejects malformed tokens without throwing', () => {
    process.env.FEEDBACK_HMAC_SECRET = 'test-feedback-hmac-secret';

    // Wrong length (would have thrown with timingSafeEqual in the old implementation)
    expect(verifyFeedbackToken('finding-1', 'workspace-1', 'abcd')).toBe(false);

    // Not hex
    expect(verifyFeedbackToken('finding-1', 'workspace-1', 'x'.repeat(64))).toBe(false);
  });
});
