/**
 * rateLimiter middleware factory.
 *
 * Usage:
 *   const rateLimiter = require('./middleware/rateLimiter');
 *   router.post('/ai/generate', rateLimiter('ai'), handler);
 *
 * The endpointType string (e.g. 'ai' or 'read') is attached at route
 * definition time and is never derived from the URL path.
 */

const { RULES, VALID_TIERS, VALID_ENDPOINT_TYPES } = require("../rules");
const store = require("../store");

/**
 * Build a caller-specific key that namespaces usage by:
 *   - who they are  (IP address used as a proxy for user identity;
 *                    swap for req.user.id if you add authentication)
 *   - what tier they are on
 *   - what class of endpoint they are hitting
 *
 * Combining tier into the key prevents a user from accidentally
 * sharing quota across tiers if the header changes mid-session.
 */
function buildKey(req, tier, endpointType) {
  // Use the X-Forwarded-For header if present (common behind proxies/load
  // balancers), otherwise fall back to the direct connection address.
  const ip =
    (req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
    req.socket.remoteAddress ||
    "unknown";
  return `${ip}:${tier}:${endpointType}`;
}

/**
 * Returns an Express middleware function that enforces rate limiting for
 * the given endpointType.
 *
 * @param {string} endpointType - Must be one of the keys in VALID_ENDPOINT_TYPES.
 */
function rateLimiter(endpointType) {
  if (!VALID_ENDPOINT_TYPES.has(endpointType)) {
    throw new Error(
      `rateLimiter: unknown endpointType "${endpointType}". ` +
        `Must be one of: ${[...VALID_ENDPOINT_TYPES].join(", ")}`
    );
  }

  return function rateLimitMiddleware(req, res, next) {
    // --- 1. Resolve caller tier -------------------------------------------
    // If the header is absent or carries an unrecognised value, default to
    // "free" as specified in the requirements.
    const rawTier = (req.headers["x-user-tier"] || "").toLowerCase();
    const tier = VALID_TIERS.has(rawTier) ? rawTier : "free";

    // --- 2. Look up the applicable rule -------------------------------------
    const ruleKey = `${tier}:${endpointType}`;
    const rule = RULES[ruleKey];

    // This branch should never be reached given the validation above, but
    // it is here as a defensive guard.
    if (!rule) {
      return res.status(500).json({ error: "internal_rate_limit_config_error" });
    }

    // --- 3. Build the per-caller storage key --------------------------------
    const storeKey = buildKey(req, tier, endpointType);

    // --- 4. Consume one token from the store --------------------------------
    const result = store.consume(storeKey, rule);

    if (result.allowed) {
      // Attach remaining quota to response headers as a courtesy to clients.
      res.setHeader("X-RateLimit-Limit", rule.limit);
      res.setHeader("X-RateLimit-Remaining", result.remaining);
      res.setHeader("X-RateLimit-Window-Seconds", rule.windowSeconds);
      return next();
    }

    // --- 5. Limit exceeded — return 429 with the required JSON shape --------
    res.setHeader("Retry-After", result.retryAfterSeconds);
    return res.status(429).json({
      error: "rate_limit_exceeded",
      limit: result.limit,
      window_seconds: result.windowSeconds,
      retry_after_seconds: result.retryAfterSeconds,
    });
  };
}

module.exports = rateLimiter;
