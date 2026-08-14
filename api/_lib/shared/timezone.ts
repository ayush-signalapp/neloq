/**
 * Get the local hour for a given timezone at a specific UTC hour.
 * Falls back to UTC hour if timezone is invalid.
 */
export function getLocalHourFromTimezone(utcHour: number, timezone: string): number {
  try {
    const now = new Date();
    now.setUTCHours(utcHour, 0, 0, 0);

    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      hour12: false,
    });

    return parseInt(formatter.format(now), 10);
  } catch {
    return utcHour;
  }
}
