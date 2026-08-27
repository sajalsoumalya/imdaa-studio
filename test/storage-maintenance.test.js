/**
 * Tests for storage reclaim decisions in app/server.js.
 * Run with: node --test test/storage-maintenance.test.js
 *
 * These functions DELETE USER DATA, so the guards are the point:
 *
 *   1. A source archive is reclaimed only after the job SUCCEEDED. Reclaiming
 *      the input of a failed or cancelled job destroys the only copy of what
 *      the user needs in order to retry.
 *   2. retainSource is an explicit opt-out and must always win.
 *   3. Pressure eviction must free only what is needed to get back under the
 *      watermark — a brief spike must not wipe the archive.
 *
 * NOT covered: the sweeps themselves, which walk the real filesystem and job
 * store. Their orphan rule (never touch a file younger than an hour, because it
 * may belong to an upload whose job record has not been persisted yet) is
 * asserted here only through the constant.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.join(__dirname, "..", "app", "server.js");
const src = fs.readFileSync(SERVER_JS, "utf8");

function grab(name) {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
  assert.notEqual(start, -1, `${name} not found in server.js`);
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] === "}") return lines.slice(start, i + 1).join("\n");
  }
  throw new Error(`no column-0 close for ${name}`);
}

const harness = new Function(`
  ${grab("shouldReclaimSource")}
  ${grab("isExpiredByRetention")}
  ${grab("planPressureEviction")}
  return { shouldReclaimSource, isExpiredByRetention, planPressureEviction };
`)();

const { shouldReclaimSource, isExpiredByRetention, planPressureEviction } = harness;

const POLICY = {
  uploadsDays: 30, outputsDays: 30, correctionsDays: 30,
  sourceGraceHours: 24, tempHours: 24, diskWatermarkPercent: 85,
};

const NOW = 1_700_000_000_000;
const HOURS = 3600 * 1000;
const DAYS = 24 * HOURS;

const doneJob = (over = {}) => ({ status: "done", updatedAt: NOW - 48 * HOURS, ...over });

describe("shouldReclaimSource", () => {
  it("reclaims a successful job's archive once the grace period has passed", () => {
    assert.equal(shouldReclaimSource(doneJob(), POLICY, NOW), true);
  });

  it("keeps the archive during the grace period", () => {
    // The window that lets a user re-run with different variables without
    // re-uploading gigabytes.
    assert.equal(shouldReclaimSource(doneJob({ updatedAt: NOW - 2 * HOURS }), POLICY, NOW), false);
  });

  it("never reclaims the input of a job that did not succeed", () => {
    // THE guard that matters: this is the data needed to retry.
    for (const status of ["error", "cancelled", "converting", "queued", "peeked", "interrupted"]) {
      assert.equal(shouldReclaimSource(doneJob({ status }), POLICY, NOW), false, status);
    }
  });

  it("honours an explicit retainSource opt-out", () => {
    assert.equal(shouldReclaimSource(doneJob({ retainSource: true }), POLICY, NOW), false);
  });

  it("is idempotent — an already-reclaimed job is not reclaimed twice", () => {
    assert.equal(shouldReclaimSource(doneJob({ sourceReclaimedAt: NOW - HOURS }), POLICY, NOW), false);
  });

  it("refuses to act on a job with no completion time", () => {
    // No timestamp means the age is unknowable, so the safe answer is "keep".
    assert.equal(shouldReclaimSource({ status: "done" }, POLICY, NOW), false);
    assert.equal(shouldReclaimSource(null, POLICY, NOW), false);
  });

  it("respects a zero grace period as reclaim-immediately", () => {
    const eager = { ...POLICY, sourceGraceHours: 0 };
    assert.equal(shouldReclaimSource(doneJob({ updatedAt: NOW }), eager, NOW), true);
  });
});

describe("isExpiredByRetention", () => {
  it("expires a job past its bucket retention", () => {
    assert.equal(isExpiredByRetention({ updatedAt: NOW - 31 * DAYS }, POLICY, NOW), true);
  });

  it("keeps a job inside retention", () => {
    assert.equal(isExpiredByRetention({ updatedAt: NOW - 29 * DAYS }, POLICY, NOW), false);
  });

  it("uses the corrections retention for a correction run", () => {
    const policy = { ...POLICY, outputsDays: 30, correctionsDays: 1 };
    const job = { runId: "run-1", updatedAt: NOW - 2 * DAYS };
    assert.equal(isExpiredByRetention(job, policy, NOW), true);
    // The same age under the outputs bucket is still within retention.
    assert.equal(isExpiredByRetention({ updatedAt: NOW - 2 * DAYS }, policy, NOW), false);
  });

  it("treats a job with no timestamp as expired", () => {
    // Unlike source reclaim, a record with no time is junk metadata rather than
    // irreplaceable input, so purging it is the right default.
    assert.equal(isExpiredByRetention({}, POLICY, NOW), true);
  });
});

describe("planPressureEviction", () => {
  const files = [
    { path: "/a", size: 100, mtimeMs: 300 }, // newest
    { path: "/b", size: 100, mtimeMs: 100 }, // oldest
    { path: "/c", size: 100, mtimeMs: 200 },
  ];

  it("evicts oldest first", () => {
    assert.deepEqual(planPressureEviction(files, 100).map((f) => f.path), ["/b"]);
  });

  it("stops as soon as enough has been freed", () => {
    // A spike must not wipe everything — only what the watermark requires.
    assert.deepEqual(planPressureEviction(files, 150).map((f) => f.path), ["/b", "/c"]);
  });

  it("evicts nothing when nothing needs freeing", () => {
    assert.deepEqual(planPressureEviction(files, 0), []);
    assert.deepEqual(planPressureEviction(files, -50), []);
  });

  it("returns everything it has when the need exceeds what is available", () => {
    assert.equal(planPressureEviction(files, 10_000).length, 3);
  });

  it("does not mutate the caller's list", () => {
    const original = files.map((f) => f.path);
    planPressureEviction(files, 250);
    assert.deepEqual(files.map((f) => f.path), original);
  });
});

describe("orphan safety", () => {
  it("never considers a file younger than an hour an orphan", () => {
    // An upload in flight has bytes on disk before its job record is persisted.
    // Reclaiming those would corrupt live work.
    const match = src.match(/const ORPHAN_MIN_AGE_MS = ([^;]+);/);
    assert.ok(match, "ORPHAN_MIN_AGE_MS not found");
    const value = new Function(`return ${match[1]}`)();
    assert.ok(value >= 60 * 60 * 1000, `orphan grace is only ${value}ms`);
  });

  it("skips the orphan sweep entirely when the reference set failed to build", () => {
    // Regression. runStorageMaintenance() was originally invoked at module
    // scope, above the `const GZ_SUFFIX` the output resolvers depend on. Every
    // getOutputPath() threw on the temporal dead zone, `referenced` came back
    // empty, and the sweep deleted live outputs as orphans.
    //
    // An orphan is defined by ABSENCE from that set, so an incomplete set must
    // never authorise deletion.
    const start = src.indexOf("// ── 3: orphan files");
    const end = src.indexOf("// ── 4:", start);
    const section = src.slice(start, end);
    assert.ok(
      /if \(report\.errors\.length\)/.test(section),
      "orphan sweep must bail out when any job failed to resolve its files"
    );
    assert.ok(section.includes("orphanSweepSkipped"), "the skip should be reported, not silent");
  });

  it("does not start maintenance at module scope", () => {
    // The same regression from the other side: the boot call must live inside
    // server.listen(), after every const it depends on is initialised.
    assert.ok(
      !/^void runStorageMaintenance\(\);/m.test(src),
      "maintenance must not be invoked at module scope"
    );
    assert.ok(
      /startStorageMaintenance\(\);/.test(src),
      "maintenance should be started explicitly once the server is up"
    );
  });

  it("evicts only uploads under pressure, never outputs", () => {
    // A result may be hours of compute the user cannot reproduce; an archive
    // can be re-uploaded. Asserted against the source so the rule cannot be
    // quietly widened to `processed`.
    const start = src.indexOf("// ── 5: pressure eviction");
    const end = src.indexOf("report.diskAfter", start);
    const section = src.slice(start, end);
    assert.ok(section.includes("userPaths.uploads"), "pressure eviction should scan uploads");
    assert.ok(!section.includes("userPaths.processed"), "pressure eviction must not scan outputs");
  });
});
