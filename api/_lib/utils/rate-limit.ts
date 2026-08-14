/**
 * Rate limiter using sliding window algorithm
 * Enforces HubSpot API rate limit: 100 requests per 10 seconds
 */
export class RateLimiter {
  private requests: number[] = [];
  private maxRequests: number;
  private windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  /**
   * Wait for an available slot in the rate limit window
   * Automatically delays if rate limit is reached
   */
  async waitForSlot(): Promise<void> {
    const now = Date.now();

    // Remove requests outside the current window
    this.requests = this.requests.filter((timestamp) => now - timestamp < this.windowMs);

    // If we're at the limit, wait for the oldest request to expire
    if (this.requests.length >= this.maxRequests) {
      const oldestRequest = this.requests[0];
      const waitTime = this.windowMs - (now - oldestRequest);

      if (waitTime > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitTime + 100)); // +100ms buffer
        return this.waitForSlot(); // Recursive retry
      }
    }

    // Add current request to the window
    this.requests.push(now);
  }

  /**
   * Get current rate limit status
   * @returns Object with remaining requests and reset time
   */
  getStatus(): { remaining: number; resetAt: number } {
    const now = Date.now();
    const activeRequests = this.requests.filter((timestamp) => now - timestamp < this.windowMs);
    const remaining = Math.max(0, this.maxRequests - activeRequests.length);
    const oldestRequest = activeRequests[0] || now;
    const resetAt = oldestRequest + this.windowMs;

    return { remaining, resetAt };
  }
}
