/**
 * HTTP integration smoke tests — C-5 fix.
 * Starts the Express app via supertest (no real listen; IMDAA_TEST_MODE=1 set
 * in npm run test:http so server.listen is skipped).
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";

// Set required environment variables before importing server
process.env.IMDAA_TEST_MODE = "1";
if (!process.env.SERVER_SECRET) {
  process.env.SERVER_SECRET = "test-secret-key-for-smoke-tests-32-bytes-hex";
}

// Importing server.js in IMDAA_TEST_MODE skips server.listen; we get `app`
// directly for supertest to bind to an ephemeral port.
const { app } = await import("../app/server.js");

const req = supertest(app);

// ── /api/health ──────────────────────────────────────────────────────────────

describe("/api/health", () => {
  it("returns 200 or 503 with expected shape (public endpoint)", async () => {
    const res = await req.get("/api/health");
    assert.ok(
      res.status === 200 || res.status === 503,
      `expected 200 or 503, got ${res.status}`
    );
    assert.ok(typeof res.body.ok === "boolean", "body.ok must be boolean");
    assert.ok(typeof res.body.version === "string", "body.version must be string");
    assert.ok(typeof res.body.uptime === "number", "body.uptime must be number");
    // Public endpoint should NOT expose infrastructure details
    assert.ok(!res.body.node, "body.node should NOT be exposed on public endpoint");
    assert.ok(!res.body.python, "body.python should NOT be exposed on public endpoint");
    assert.ok(!res.body.storage, "body.storage should NOT be exposed on public endpoint");
    assert.ok(!res.body.pid, "body.pid should NOT be exposed on public endpoint");
    assert.ok(!res.body.memory, "body.memory should NOT be exposed on public endpoint");
  });
});

// ── /api/ready ───────────────────────────────────────────────────────────────

describe("/api/ready", () => {
  it("returns 200 or 503 with checks object", async () => {
    const res = await req.get("/api/ready");
    assert.ok(
      res.status === 200 || res.status === 503,
      `expected 200 or 503, got ${res.status}`
    );
    assert.ok(typeof res.body.ready === "boolean", "body.ready must be boolean");
    assert.ok(res.body.checks && typeof res.body.checks.storage === "boolean");
  });
});

// ── /api/docs/units ──────────────────────────────────────────────────────────

describe("/api/docs/units", () => {
  it("returns 200 with an array", async () => {
    const res = await req.get("/api/docs/units");
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.body), "body must be an array");
  });
});

// ── Auth wall: protected routes must reject unauthenticated requests ──────────

describe("auth wall", () => {
  const protectedRoutes = [
    ["GET", "/api/files"],
    ["GET", "/api/jobs"],
    ["GET", "/api/membership/status"],
    ["POST", "/api/convert/fake-job-id"],
    ["POST", "/api/corrections/apply"],
  ];

  for (const [method, path] of protectedRoutes) {
    it(`${method} ${path} → 401 without token`, async () => {
      const res = await req[method.toLowerCase()](path);
      assert.strictEqual(
        res.status,
        401,
        `${method} ${path} should return 401 for unauthenticated request, got ${res.status}`
      );
    });
  }
});

// ── 404 on unknown API routes ────────────────────────────────────────────────

describe("404 on unknown API routes", () => {
  it("returns 404 JSON for unknown /api/* path", async () => {
    const res = await req.get("/api/this-route-does-not-exist-smoke-test");
    assert.strictEqual(res.status, 404);
    assert.ok(res.body.error, "body.error must be present");
  });
});

// ── Content-Type guards ──────────────────────────────────────────────────────

describe("content-type", () => {
  it("/api/health returns application/json", async () => {
    const res = await req.get("/api/health");
    assert.ok(
      res.headers["content-type"]?.includes("application/json"),
      `expected application/json, got ${res.headers["content-type"]}`
    );
  });
});
