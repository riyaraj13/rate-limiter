# Context-Aware Rate Limiter

A production-style rate limiting middleware built with Node.js 18+ and Express. It reads the caller's tier and the endpoint type from each incoming request and applies the correct rule — without touching any external storage, cache, or database.

## Deployment

**Live URL:** *(add your deployed URL here after deploying)*

---

## How to run

### Prerequisites

- Node.js 18 or later
- npm

### Install dependencies

```bash
npm install
```

### Start the server

```bash
npm start
```

The server listens on port `3000` by default. Set the `PORT` environment variable to override:

```bash
PORT=8080 npm start
```

### Run the automated tests

```bash
npm test
```

The test script starts the server on a random free port, runs all scenarios, prints a pass/fail summary, and exits with code `1` if any assertion fails.

### Manual smoke test with curl

```bash
# As a free user — should succeed for the first 5 calls, then 429 on the 6th
for i in $(seq 1 6); do
  curl -s -o /dev/null -w "%{http_code}\n" \
       -X POST http://localhost:3000/ai/generate \
       -H "X-User-Tier: free"
done

# As a paid user — same endpoint, independent counter
curl -s -X POST http://localhost:3000/ai/generate \
     -H "X-User-Tier: paid" | jq .
```

---

## Routes

| Method | Path | Endpoint type |
|--------|------|---------------|
| POST | `/ai/generate` | `ai` |
| POST | `/ai/summarise` | `ai` |
| GET | `/data/list` | `read` |
| GET | `/data/export` | `read` |

---

## Rate limit rules

| Tier | Endpoint type | Limit | Window |
|------|---------------|-------|--------|
| free | ai | 5 | 60 s |
| free | read | 30 | 60 s |
| paid | ai | 30 | 60 s |
| paid | read | 120 | 60 s |

---

## Design decisions

### Why the endpoint type is a tag, not a URL parse

The requirement explicitly forbids deriving the endpoint type from the URL path. The code honours this by passing the endpoint type as a string argument to the `rateLimiter()` factory function directly in the route definition:

```js
router.post("/generate", rateLimiter("ai"), handler);
```

This means the middleware never looks at `req.path` or `req.url`. The type is baked into the middleware instance at startup. A route could be renamed to `/ai/v2/generate-text` without changing the rate limit behaviour at all.

### The storage key design

Each caller is tracked by a composite key: `<ip>:<tier>:<endpointType>`. Including the tier in the key means that a caller whose tier header changes between requests cannot accidentally share a counter with another tier. Including the IP (with X-Forwarded-For support for reverse proxies) provides per-caller isolation without requiring authentication.

If authentication is added to the app, swapping `req.socket.remoteAddress` for `req.user.id` is a one-line change in `buildKey()`.

### Atomic read-modify-write in Node.js

JavaScript's event loop processes one callback at a time. The read → check → increment sequence inside `store.consume()` is never interrupted by another request, so no mutex, lock, or compare-and-swap primitive is needed. This is a genuine property of the Node.js runtime, not an optimistic assumption.

### Why a Map and not an object literal

`Map` has O(1) average-case get/set and does not inherit prototype properties, making it a safer and slightly faster key-value store than a plain object.

### Sliding vs fixed window

The implementation uses a **fixed window**: the window starts on the first request and resets exactly `windowSeconds` seconds later. A sliding window would be fairer — a user can't burst all five free AI requests at second 59, reset at second 60, and immediately fire five more — but it requires storing a full timestamp log per caller. For the scope of this assessment a fixed window is appropriate and is the industry default for simple rate limiters.

### Default to free tier on missing or invalid header

The requirement states: "If the header is absent or invalid, treat the caller as free tier." The middleware checks `VALID_TIERS.has(rawTier)` and falls back to `"free"` for any non-matching value, including an empty string, a typo, or a completely absent header.

### 429 response format

The JSON body follows the schema exactly:

```json
{
  "error": "rate_limit_exceeded",
  "limit": 5,
  "window_seconds": 60,
  "retry_after_seconds": 34
}
```

`retry_after_seconds` is computed as `Math.ceil((windowStart + windowMs - now) / 1000)` and clamped to zero with `Math.max(0, ...)` to prevent negative values from clock skew or edge-of-window races.

A `Retry-After` HTTP header (standard RFC 7231) is also set for clients that know how to use it.

### Informational response headers on successful requests

Allowed responses include `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Window-Seconds`. These are not required by the spec but are a common courtesy in APIs — they let a well-behaved client slow down before hitting the limit.

---

## Project structure

```
src/
├── index.js                  # App entry point, mounts routers
├── rules.js                  # Canonical rule table (tier × endpoint type)
├── store.js                  # In-memory Map-based counter store
├── middleware/
│   └── rateLimiter.js        # Middleware factory — the core logic
├── routes/
│   ├── ai.js                 # POST /ai/generate, POST /ai/summarise
│   └── data.js               # GET /data/list, GET /data/export
└── test.js                   # Self-contained automated tests
```

---

## Limitations

### Single-process only

The store is a `Map` that lives in the memory of one Node.js process. If you run multiple instances (e.g. behind a load balancer with two workers), each instance has its own counter. A user could send 5 requests to instance A, 5 to instance B, and hit the AI endpoint 10 times without being blocked. Fixing this requires a shared external store (Redis, etc.), which is outside the scope of this assessment.

### IP-based identity can be spoofed or shared

The rate limit key is built from the caller's IP address. A user behind a NAT or a corporate proxy shares one IP with many people, so all of them share one counter. Conversely, a motivated attacker can rotate IPs to bypass the limit. Production systems solve this with authenticated user IDs rather than IP addresses.

### No persistence across restarts

Because the store is in-memory, all counters are lost when the process exits. A user who exhausted their quota in the last 10 seconds would get a fresh window immediately after a server restart. For a production deployment this is acceptable only if restarts are rare and the business cost of under-enforcement is low.

### Fixed window boundary burst

As noted in the design decisions section, the fixed-window approach allows a burst of up to 2× the limit across a window boundary. For example, a free AI user can fire 5 requests at second 59 and 5 more at second 61, getting 10 requests in a 2-second span without triggering a 429. A sliding window (or token bucket) algorithm eliminates this but adds complexity.

### No automatic eviction of stale entries

The `Map` grows monotonically. In a long-running server with many unique callers, memory usage increases over time. A production implementation would periodically sweep the store and delete entries whose window has long expired. For the scale of this assessment, this is not a practical concern.

### X-Forwarded-For trust

The middleware trusts the `X-Forwarded-For` header unconditionally. In a deployment not behind a trusted reverse proxy, a caller can forge this header to impersonate another IP and steal their rate limit budget. The header should only be trusted if the request originates from a known proxy.
