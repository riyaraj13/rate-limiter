/**
 * Rate limiting rules keyed by "tier:endpointType".
 * These are the canonical rule definitions — the middleware reads from here,
 * so changing a limit means changing it in exactly one place.
 */
const RULES = {
  "free:ai":   { limit: 5,   windowSeconds: 60 },
  "free:read": { limit: 30,  windowSeconds: 60 },
  "paid:ai":   { limit: 30,  windowSeconds: 60 },
  "paid:read": { limit: 120, windowSeconds: 60 },
};

const VALID_TIERS = new Set(["free", "paid"]);
const VALID_ENDPOINT_TYPES = new Set(["ai", "read"]);

module.exports = { RULES, VALID_TIERS, VALID_ENDPOINT_TYPES };
