/**
 * Automated test suite for the rate limiter.
 *
 * Run with:  node src/test.js
 *
 * Uses Node's built-in http module — no test framework required.
 * The server is started on a random port, tests run sequentially,
 * then the server is closed.
 */

const http = require("http");
const app = require("./index");
const store = require("./store");

let server;
let baseUrl;
let passed = 0;
let failed = 0;

// ─── Helpers ────────────────────────────────────────────────────────────────

function request(method, path, tier) {
  return new Promise((resolve, reject) => {
    const headers = { "Content-Type": "application/json" };
    if (tier) headers["X-User-Tier"] = tier;

    const options = {
      hostname: "127.0.0.1",
      port: server.address().port,
      path,
      method,
      headers,
    };

    const req = http.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        try {
          resolve({ status: res.status || res.statusCode, body: JSON.parse(body) });
        } catch {
          resolve({ status: res.statusCode, body });
        }
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function assert(label, condition, detail = "") {
  if (condition) {
    console.log(`  ✓  ${label}`);
    passed++;
  } else {
    console.error(`  ✗  ${label}${detail ? " — " + detail : ""}`);
    failed++;
  }
}

async function repeat(n, method, path, tier) {
  const results = [];
  for (let i = 0; i < n; i++) {
    results.push(await request(method, path, tier));
  }
  return results;
}

// ─── Test cases ─────────────────────────────────────────────────────────────

async function testFreeAiLimit() {
  console.log("\n[1] free tier — ai endpoint (limit 5)");
  store.reset();

  const results = await repeat(6, "POST", "/ai/generate", "free");

  assert("first 5 requests return 200", results.slice(0, 5).every((r) => r.status === 200));
  assert("6th request returns 429", results[5].status === 429);
  assert(
    "429 body has correct shape",
    results[5].body.error === "rate_limit_exceeded" &&
      results[5].body.limit === 5 &&
      results[5].body.window_seconds === 60 &&
      typeof results[5].body.retry_after_seconds === "number"
  );
  assert(
    "retry_after_seconds is not negative",
    results[5].body.retry_after_seconds >= 0
  );
}

async function testFreeReadLimit() {
  console.log("\n[2] free tier — read endpoint (limit 30)");
  store.reset();

  const results = await repeat(31, "GET", "/data/list", "free");

  assert("first 30 requests return 200", results.slice(0, 30).every((r) => r.status === 200));
  assert("31st request returns 429", results[30].status === 429);
  assert("limit field is 30", results[30].body.limit === 30);
}

async function testPaidAiLimit() {
  console.log("\n[3] paid tier — ai endpoint (limit 30)");
  store.reset();

  const results = await repeat(31, "POST", "/ai/summarise", "paid");

  assert("first 30 requests return 200", results.slice(0, 30).every((r) => r.status === 200));
  assert("31st request returns 429", results[30].status === 429);
  assert("limit field is 30", results[30].body.limit === 30);
}

async function testPaidReadLimit() {
  console.log("\n[4] paid tier — read endpoint (limit 120)");
  store.reset();

  const results = await repeat(121, "GET", "/data/export", "paid");

  assert("first 120 requests return 200", results.slice(0, 120).every((r) => r.status === 200));
  assert("121st request returns 429", results[120].status === 429);
  assert("limit field is 120", results[120].body.limit === 120);
}

async function testMissingHeaderDefaultsFree() {
  console.log("\n[5] missing X-User-Tier header defaults to free");
  store.reset();

  // free ai limit is 5; send 6 with no tier header
  const results = await repeat(6, "POST", "/ai/generate", null);

  assert("first 5 succeed without header", results.slice(0, 5).every((r) => r.status === 200));
  assert("6th fails (free limit applied)", results[5].status === 429);
  assert("limit is 5 (free tier enforced)", results[5].body.limit === 5);
}

async function testInvalidHeaderDefaultsFree() {
  console.log("\n[6] invalid X-User-Tier value defaults to free");
  store.reset();

  const results = await repeat(6, "POST", "/ai/generate", "enterprise");

  assert("first 5 succeed with invalid tier", results.slice(0, 5).every((r) => r.status === 200));
  assert("6th fails (free limit applied)", results[5].status === 429);
}

async function testTiersAreIsolated() {
  console.log("\n[7] free and paid counters are independent");
  store.reset();

  // Exhaust the free limit on /ai/generate
  await repeat(5, "POST", "/ai/generate", "free");
  const freeBlocked = await request("POST", "/ai/generate", "free");
  assert("free tier is blocked after 5", freeBlocked.status === 429);

  // Paid tier should still have its own fresh counter
  const paidOk = await request("POST", "/ai/generate", "paid");
  assert("paid tier is unaffected", paidOk.status === 200);
}

async function testRetryAfterNeverNegative() {
  console.log("\n[8] retry_after_seconds is never negative");
  store.reset();

  await repeat(5, "POST", "/ai/generate", "free");
  const blocked = await request("POST", "/ai/generate", "free");
  assert(
    "retry_after_seconds >= 0",
    blocked.status === 429 && blocked.body.retry_after_seconds >= 0,
    `got ${blocked.body.retry_after_seconds}`
  );
}

async function testAllFourRoutes() {
  console.log("\n[9] all four required routes respond 200");
  store.reset();

  const r1 = await request("POST", "/ai/generate", "paid");
  const r2 = await request("POST", "/ai/summarise", "paid");
  const r3 = await request("GET", "/data/list", "paid");
  const r4 = await request("GET", "/data/export", "paid");

  assert("POST /ai/generate → 200", r1.status === 200 && r1.body.ok === true);
  assert("POST /ai/summarise → 200", r2.status === 200 && r2.body.ok === true);
  assert("GET  /data/list → 200", r3.status === 200 && r3.body.ok === true);
  assert("GET  /data/export → 200", r4.status === 200 && r4.body.ok === true);
}

// ─── Runner ─────────────────────────────────────────────────────────────────

async function run() {
  server = app.listen(0); // port 0 = OS assigns a free port
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  console.log(`\nTest server listening on ${baseUrl}`);

  try {
    await testFreeAiLimit();
    await testFreeReadLimit();
    await testPaidAiLimit();
    await testPaidReadLimit();
    await testMissingHeaderDefaultsFree();
    await testInvalidHeaderDefaultsFree();
    await testTiersAreIsolated();
    await testRetryAfterNeverNegative();
    await testAllFourRoutes();
  } finally {
    server.close();
  }

  console.log(`\n${"─".repeat(40)}`);
  console.log(`Results: ${passed} passed, ${failed} failed`);

  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Unexpected error:", err);
  process.exit(1);
});
