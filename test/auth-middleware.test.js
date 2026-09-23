/**
 * Unit tests for Firebase auth middleware in app/server.js.
 * Run with: node --test test/auth-middleware.test.js
 *
 * Tests cover:
 *   - getBearerToken: header parsing edge cases
 *   - makeAuthError: error shape
 *   - requireAuth: anonymous rejection, suspended account rejection
 *
 * server.js cannot be imported directly (it spins up HTTP on load), so the
 * pure utility functions are sliced from source and evaluated in isolation —
 * the same approach used by credentials.test.js and region.test.js.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.join(__dirname, "..", "app", "server.js");
const src = fs.readFileSync(SERVER_JS, "utf8");

// ── Source-slice helpers ──────────────────────────────────────────────────────

function grabFunctionBlock(name) {
  const lines = src.split("\n");
  // Match both `function foo(` and `async function foo(`
  const start = lines.findIndex((l) =>
    l.match(new RegExp(`^(?:async )?function ${name}\\(`))
  );
  assert.notEqual(start, -1, `${name} not found in server.js`);
  // Walk forward to find the closing brace at column 0
  let depth = 0;
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === "{") depth++;
      if (ch === "}") { depth--; if (depth === 0) return lines.slice(start, i + 1).join("\n"); }
    }
  }
  throw new Error(`No closing brace found for ${name}`);
}

// Build getBearerToken and makeAuthError as plain functions (no side-effects)
const getBearerToken = new Function(
  `${grabFunctionBlock("getBearerToken")}; return getBearerToken;`
)();

const makeAuthError = new Function(
  `${grabFunctionBlock("makeAuthError")}; return makeAuthError;`
)();

// ── getBearerToken tests ───────────────────────────────────────────────────

describe("getBearerToken", () => {
  it("returns null for missing header", () => {
    assert.equal(getBearerToken(undefined), null);
    assert.equal(getBearerToken(null), null);
  });

  it("returns null for empty string", () => {
    assert.equal(getBearerToken(""), null);
    assert.equal(getBearerToken("   "), null);
  });

  it("strips 'Bearer ' prefix (case-insensitive)", () => {
    assert.equal(getBearerToken("Bearer mytoken123"), "mytoken123");
    assert.equal(getBearerToken("bearer mytoken123"), "mytoken123");
    assert.equal(getBearerToken("BEARER mytoken123"), "mytoken123");
  });

  it("returns the raw value when no Bearer prefix is present", () => {
    assert.equal(getBearerToken("rawtoken"), "rawtoken");
  });

  it("returns the literal word 'Bearer' (no space → not a prefix) for 'Bearer '", () => {
    // "Bearer " trimmed → "Bearer" — no trailing space → does not match prefix; returned as raw value
    const result = getBearerToken("Bearer ");
    assert.ok(result === null || result === "Bearer",
      `Expected null or 'Bearer', got '${result}'`);
  });

  it("trims surrounding whitespace from the full header", () => {
    assert.equal(getBearerToken("  Bearer tok  "), "tok");
  });

  it("trims whitespace from the token portion after stripping prefix", () => {
    const result = getBearerToken("Bearer   mytoken  ");
    assert.ok(result && result.trim() === result, "Token should be trimmed");
  });

  it("handles non-string input gracefully", () => {
    assert.equal(getBearerToken(12345), null);
    assert.equal(getBearerToken({}), null);
    assert.equal(getBearerToken([]), null);
  });
});

// ── makeAuthError tests ────────────────────────────────────────────────────

describe("makeAuthError", () => {
  it("returns an Error instance", () => {
    const err = makeAuthError(401, "Unauthorized");
    assert.ok(err instanceof Error);
  });

  it("sets error.message", () => {
    const err = makeAuthError(403, "Forbidden");
    assert.equal(err.message, "Forbidden");
  });

  it("sets err.status", () => {
    const err = makeAuthError(401, "msg");
    assert.equal(err.status, 401);
  });

  it("sets err.code to empty string by default", () => {
    const err = makeAuthError(401, "msg");
    assert.equal(err.code, "");
  });

  it("accepts an explicit code", () => {
    const err = makeAuthError(403, "Suspended", "ACCOUNT_SUSPENDED");
    assert.equal(err.code, "ACCOUNT_SUSPENDED");
  });

  it("preserves distinct status codes", () => {
    assert.equal(makeAuthError(400, "x").status, 400);
    assert.equal(makeAuthError(500, "x").status, 500);
  });
});

// ── requireAuth behaviour (mocked) ─────────────────────────────────────────
//
// requireAuth calls resolveRequestUser (async) and getUserPolicySnapshot.
// We test its response contract by constructing a minimal stub environment.

describe("requireAuth contract", () => {
  /**
   * Build a minimal requireAuth function with injected dependencies so we can
   * control what resolveRequestUser and getUserPolicySnapshot return.
   */
  function buildRequireAuth({ resolvedUser, policySnapshot }) {
    const fn = new Function(
      "resolveRequestUser", "getUserPolicySnapshot", "makeAuthError",
      `
      ${grabFunctionBlock("requireAuth")}
      return requireAuth;
      `
    );
    return fn(
      async () => resolvedUser,
      () => policySnapshot,
      makeAuthError
    );
  }

  function mockRes() {
    const res = { _status: null, _json: null };
    res.status = (s) => { res._status = s; return res; };
    res.json = (body) => { res._json = body; return res; };
    return res;
  }

  it("calls next() for a valid authenticated non-suspended user with active membership", async () => {
    const auth = buildRequireAuth({
      resolvedUser: { uid: "uid123", email: "a@b.com", authType: "firebase" },
      policySnapshot: {
        role: "user",
        status: "ACTIVE",
        plan: "FREE",
        membership: { canProcess: true, state: "FREE" },
      },
    });
    const req = { headers: { authorization: "Bearer tok" }, path: "/api/convert/job1", method: "POST" };
    const res = mockRes();
    let nextCalled = false;
    await auth(req, res, () => { nextCalled = true; });
    assert.ok(nextCalled, "next() should be called for valid user with active membership");
    assert.equal(req.user.uid, "uid123");
  });

  it("returns 403 membership_required for user without canProcess", async () => {
    const auth = buildRequireAuth({
      resolvedUser: { uid: "uid789", email: "c@d.com", authType: "firebase" },
      policySnapshot: {
        role: "user",
        status: "ACTIVE",
        plan: "none",
        membership: { canProcess: false, state: "NONE" },
      },
    });
    const req = { headers: { authorization: "Bearer tok" }, path: "/api/convert/j3", method: "POST" };
    const res = mockRes();
    let nextCalled = false;
    await auth(req, res, () => { nextCalled = true; });
    assert.ok(!nextCalled, "next() should NOT be called without active membership");
    assert.equal(res._status, 403);
  });

  it("returns 401 for anonymous user", async () => {
    const auth = buildRequireAuth({
      resolvedUser: { uid: "anonymous", email: null, authType: "anonymous" },
      policySnapshot: { role: "guest", status: "NONE", plan: "none", membership: { canProcess: false, state: "NONE" } },
    });
    const req = { headers: {}, path: "/api/files", method: "GET" };
    const res = mockRes();
    let nextCalled = false;
    await auth(req, res, () => { nextCalled = true; });
    assert.ok(!nextCalled, "next() should NOT be called for anonymous user");
    assert.equal(res._status, 401);
  });

  it("returns 403 for a suspended user", async () => {
    const auth = buildRequireAuth({
      resolvedUser: { uid: "uid456", email: "b@c.com", authType: "firebase" },
      policySnapshot: { role: "user", status: "SUSPENDED", plan: "FREE", membership: { canProcess: false, state: "FREE" } },
    });
    const req = { headers: { authorization: "Bearer tok" }, path: "/api/convert/j2", method: "POST" };
    const res = mockRes();
    let nextCalled = false;
    await auth(req, res, () => { nextCalled = true; });
    assert.ok(!nextCalled, "next() should NOT be called for suspended user");
    assert.equal(res._status, 403);
  });

  it("allows admin through even if status is SUSPENDED", async () => {
    // Admins bypass SUSPENDED check and membership check per `policy.role !== "admin"`
    const auth = buildRequireAuth({
      resolvedUser: { uid: "admin1", email: "admin@x.com", authType: "firebase" },
      policySnapshot: { role: "admin", status: "SUSPENDED", plan: "ENTERPRISE", membership: { canProcess: true, state: "ENTERPRISE" } },
    });
    const req = { headers: { authorization: "Bearer tok" }, path: "/api/admin/overview", method: "GET" };
    const res = mockRes();
    let nextCalled = false;
    await auth(req, res, () => { nextCalled = true; });
    assert.ok(nextCalled, "Admin should pass the SUSPENDED check");
  });
});
