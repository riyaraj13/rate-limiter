/**
 * In-memory rate limit store.
 *
 * Each entry is keyed by a string of the form:
 *   "<userId>:<tier>:<endpointType>"
 *
 * and holds:
 *   { count: number, windowStart: number (ms epoch) }
 *
 * The store is a plain Map. No external process, file, or database is used.
 *
 * Thread-safety note:
 * Node.js executes JavaScript on a single thread. The event loop processes one
 * callback at a time, so the read-modify-write sequence inside `consume` is
 * atomic from the perspective of concurrent HTTP requests. No mutex or lock is
 * needed in a single-process deployment.
 */

class RateLimitStore {
  constructor() {
    this._store = new Map();
  }

  /**
   * Attempt to consume one request token for the given key and rule.
   *
   * Returns an object:
   *   { allowed: true,  remaining: number }
   *   { allowed: false, retryAfterSeconds: number, limit: number, windowSeconds: number }
   *
   * @param {string} key           - Unique identifier for this caller+endpoint combination.
   * @param {{ limit: number, windowSeconds: number }} rule
   */
  consume(key, rule) {
    const nowMs = Date.now();
    const windowMs = rule.windowSeconds * 1000;

    let entry = this._store.get(key);

    // No entry yet, or the window has fully elapsed → start a fresh window.
    if (!entry || nowMs - entry.windowStart >= windowMs) {
      entry = { count: 1, windowStart: nowMs };
      this._store.set(key, entry);
      return { allowed: true, remaining: rule.limit - 1 };
    }

    // Still inside the current window.
    if (entry.count < rule.limit) {
      entry.count += 1;
      return { allowed: true, remaining: rule.limit - entry.count };
    }

    // Limit exceeded — calculate how many seconds remain in the window.
    const elapsedMs = nowMs - entry.windowStart;
    const remainingMs = windowMs - elapsedMs;
    // Guard against clock skew or sub-millisecond races producing a negative value.
    const retryAfterSeconds = Math.max(0, Math.ceil(remainingMs / 1000));

    return {
      allowed: false,
      retryAfterSeconds,
      limit: rule.limit,
      windowSeconds: rule.windowSeconds,
    };
  }

  /**
   * Expose store size — useful for health checks or tests.
   */
  get size() {
    return this._store.size;
  }

  /**
   * Clear all entries — used in tests between scenarios.
   */
  reset() {
    this._store.clear();
  }
}

// Export a singleton so every part of the app shares the same store instance.
module.exports = new RateLimitStore();
