import { describe, expect, it } from 'vitest';
import { getLocalHourFromTimezone } from './timezone.js';

describe('getLocalHourFromTimezone', () => {
  it('returns a valid local hour for a valid timezone', () => {
    const localHour = getLocalHourFromTimezone(12, 'Asia/Kolkata');
    expect(Number.isInteger(localHour)).toBe(true);
    expect(localHour).toBeGreaterThanOrEqual(0);
    expect(localHour).toBeLessThanOrEqual(23);
  });

  it('falls back to utc hour when timezone is invalid', () => {
    const utcHour = 7;
    expect(getLocalHourFromTimezone(utcHour, 'Invalid/Timezone')).toBe(utcHour);
  });
});
