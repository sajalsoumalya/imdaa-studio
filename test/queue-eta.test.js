/**
 * Tests for the Phase 1 queue + ETA work.
 * Run with: node --test test/queue-eta.test.js
 *
 * Scope, stated plainly: these cover app/eta.js in full, the two DEGRADATION
 * paths of app/queue.js (no REDIS_URL, and Redis unreachable), and the
 * dashboard's phase-line formatters.
 *
 * NOT covered: the Redis-ENABLED queue path — real positions, the per-user
 * fairness deferral, cancel-while-waiting. bullmq and ioredis are installed,
 * but there is no Redis server here to connect to. See the "Queue" section of
 * the Phase 1 verification steps for the manual checks; do not read a green run
 * here as "the queue works".
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const ETA_PATH = path.join(ROOT, "app", "eta.js");
const QUEUE_PATH = path.join(ROOT, "app", "queue.js");
const DASHBOARD_JS = path.join(ROOT, "frontend", "dashboard", "js", "app.js");

const { updateEta, resetEta, formatEta } = await import(ETA_PATH);

describe("eta.js — EWMA throughput", () => {
  it("converges on a steady rate", () => {
    const job = {};
    let t = 1_000_000;
    for (let i = 1; i <= 20; i++) {
      t += 1000;
      updateEta(job, i * 10, 1000, t); // 10 items/sec
    }
    assert.ok(Math.abs(job.throughput - 10) < 0.5, `throughput ${job.throughput}`);
    // 200 of 1000 done, 800 left at 10/s
    assert.ok(Math.abs(job.etaSeconds - 80) < 5, `eta ${job.etaSeconds}`);
  });

  it("gives no estimate until it has enough samples", () => {
    // A confident number from one data point is worse than no number: IMDAA
    // chunk costs vary enough that the first sample is not representative.
    const job = {};
    updateEta(job, 0, 100, 1000);
    assert.equal(job.etaSeconds, null);
    updateEta(job, 10, 100, 2000);
    assert.equal(job.etaSeconds, null);
    updateEta(job, 20, 100, 3000);
    updateEta(job, 30, 100, 4000);
    assert.ok(Number.isFinite(job.etaSeconds), `eta ${job.etaSeconds}`);
  });

  it("survives duplicate and zero-progress events", () => {
    const job = {};
    updateEta(job, 0, 100, 5000);
    updateEta(job, 10, 100, 6000);
    updateEta(job, 10, 100, 6000); // exact duplicate
    updateEta(job, 10, 100, 7000); // time passed, nothing done
    assert.ok(job.throughput === null || Number.isFinite(job.throughput), `throughput ${job.throughput}`);
    assert.ok(job.etaSeconds === null || job.etaSeconds >= 0, `eta ${job.etaSeconds}`);
  });

  it("reseeds when done goes backwards (a restart)", () => {
    const job = {};
    for (let i = 1; i <= 5; i++) updateEta(job, i * 10, 100, 1000 + i * 1000);
    updateEta(job, 0, 100, 20000);
    assert.equal(job.etaSeconds, null);
    assert.equal(job.throughput, null);
  });

  it("tracks throughput but reports no ETA when the total is unknown", () => {
    const job = {};
    for (let i = 1; i <= 5; i++) updateEta(job, i * 10, 0, 1000 + i * 1000);
    assert.ok(Number.isFinite(job.throughput));
    assert.equal(job.etaSeconds, null);
  });

  it("reacts to a speedup instead of staying anchored to a slow start", () => {
    const job = {};
    let t = 0;
    for (let i = 1; i <= 10; i++) { t += 10000; updateEta(job, i, 1000, t); }  // 0.1/s
    const slow = job.throughput;
    for (let i = 11; i <= 40; i++) { t += 100; updateEta(job, i, 1000, t); }   // 10/s
    assert.ok(job.throughput > slow * 5, `slow=${slow} now=${job.throughput}`);
  });

  it("reaches zero at completion and clears on reset", () => {
    const job = {};
    for (let i = 1; i <= 10; i++) updateEta(job, i * 10, 100, 1000 + i * 1000);
    assert.equal(job.etaSeconds, 0);

    resetEta(job);
    assert.equal(job.etaSeconds, null);
    assert.equal(job.throughput, null);
    assert.equal(job._etaState, undefined);
  });

  it("formats durations for humans", () => {
    assert.equal(formatEta(45), "45s");
    assert.equal(formatEta(250), "4m 10s");
    assert.equal(formatEta(120), "2m");
    assert.equal(formatEta(4320), "1h 12m");
    assert.equal(formatEta(3600), "1h");
    assert.equal(formatEta(null), null);
    assert.equal(formatEta(-5), null);
  });
});

describe("queue.js — degradation when Redis is unavailable", () => {
  // The whole point of these: MODE=offline and the upcoming NPM/install.sh
  // local build have no Redis at all, and must behave exactly as before.
  let savedRedisUrl;

  before(() => { savedRedisUrl = process.env.REDIS_URL; });
  after(() => {
    if (savedRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = savedRedisUrl;
  });

  it("runs jobs by direct spawn when REDIS_URL is unset", async () => {
    delete process.env.REDIS_URL;
    const logs = [];
    const logger = { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) };
    const q = await import(`${QUEUE_PATH}?case=no-url`);

    const ran = [];
    const enabled = await q.initQueue({
      handlers: {
        convert: async (id, payload) => { ran.push(["convert", id, payload]); },
        peek: async (id) => { ran.push(["peek", id]); },
      },
      getUserLimit: () => 1,
      logger,
    });

    assert.equal(enabled, false);
    assert.equal(q.isQueueEnabled(), false);
    assert.equal(logs.filter((m) => m.includes("direct-spawn")).length, 1, "should log the degradation exactly once");

    const result = await q.enqueue("convert", "job-1", { variants: ["a"] }, { uid: "u1" });
    assert.equal(result.queued, false);
    assert.equal(result.position, null);

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ran.length, 1);
    assert.deepEqual(ran[0], ["convert", "job-1", { variants: ["a"] }]);

    // Every query helper must be a safe no-op, not a throw.
    assert.equal(await q.getQueuePosition("convert", "job-1"), null);
    assert.equal(await q.isJobPending("job-1"), false);
    assert.equal(await q.removeIfWaiting("job-1"), false);
    assert.equal(q.getActiveCountForUid("nobody"), 0);
    await q.shutdownQueue();

    // initQueue must be idempotent — a second call must not double-register.
    assert.equal(await q.initQueue({ handlers: {}, getUserLimit: () => 1, logger }), false);

    // An unknown kind must be tolerated rather than crashing the request.
    await q.enqueue("nope", "x", {}, { uid: "u1" });
  });

  it("degrades with a fixable message when Redis is unreachable", async () => {
    // The production failure this guards: REDIS_URL is configured but the Redis
    // container is down or unreachable. The server must boot and keep converting
    // rather than refusing work or hanging on a connection that never opens.
    // Port 6390 is unused on purpose so the connection fails fast.
    process.env.REDIS_URL = "redis://127.0.0.1:6390";
    const logs = [];
    const logger = { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) };
    const q = await import(`${QUEUE_PATH}?case=unreachable`);

    const ran = [];
    const enabled = await q.initQueue({
      handlers: { convert: async (id) => { ran.push(id); } },
      getUserLimit: () => 1,
      logger,
    });

    assert.equal(enabled, false, "must not claim the queue is enabled");
    assert.equal(q.isQueueEnabled(), false);
    assert.ok(
      logs.some((m) => m.includes("direct-spawn")),
      `must say what it fell back to: ${JSON.stringify(logs)}`
    );

    await q.enqueue("convert", "j9", {}, { uid: "u1" });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(ran, ["j9"], "jobs must still run when Redis is down");

    await q.shutdownQueue();
  });
});

describe("dashboard — job phase line", () => {
  // frontend/dashboard/js/app.js is a browser bundle with no exports, so pull
  // the two pure formatters out by source and run them in isolation.
  const src = fs.readFileSync(DASHBOARD_JS, "utf8");

  function grab(name) {
    const lines = src.split("\n");
    const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
    assert.notEqual(start, -1, `${name} not found in the dashboard bundle`);
    for (let i = start + 1; i < lines.length; i++) {
      if (lines[i] === "}") return lines.slice(start, i + 1).join("\n");
    }
    throw new Error(`no column-0 close for ${name}`);
  }

  const { formatEtaSeconds, formatJobPhaseLine } = new Function(
    `${grab("formatEtaSeconds")}\n${grab("formatJobPhaseLine")}\nreturn {formatEtaSeconds, formatJobPhaseLine};`
  )();

  it("formats an ETA, and refuses to invent one", () => {
    assert.equal(formatEtaSeconds(45), "45s");
    assert.equal(formatEtaSeconds(250), "4m 10s");
    assert.equal(formatEtaSeconds(120), "2m");
    assert.equal(formatEtaSeconds(4320), "1h 12m");
    assert.equal(formatEtaSeconds(3600), "1h");
    // Number(null) is 0, which would render a confident "~0s remaining" for
    // every job the server has not estimated yet. Guard it explicitly.
    assert.equal(formatEtaSeconds(null), null);
    assert.equal(formatEtaSeconds(undefined), null);
    assert.equal(formatEtaSeconds(""), null);
    assert.equal(formatEtaSeconds(-5), null);
    assert.equal(formatEtaSeconds(NaN), null);
  });

  it("describes queued jobs by position", () => {
    assert.equal(formatJobPhaseLine({ status: "queued", queuePosition: 3 }), "Queued · position 3");
    assert.equal(formatJobPhaseLine({ status: "queued", queuePosition: null }), "Queued · waiting for a free slot");
    // Position 0 is not a position — it means "unknown", not "next".
    assert.equal(formatJobPhaseLine({ status: "queued", queuePosition: 0 }), "Queued · waiting for a free slot");
  });

  it("says nothing rather than something empty or redundant", () => {
    assert.equal(formatJobPhaseLine(null), "");
    assert.equal(formatJobPhaseLine({ status: "done", phase: null, etaSeconds: null }), "");
    assert.equal(formatJobPhaseLine({ status: "converting", phase: "converting", etaSeconds: null }), "");
    // "Phase: converting" next to a Converting status badge is noise.
    assert.equal(
      formatJobPhaseLine({ status: "converting", phase: "converting", etaSeconds: 250 }),
      "~4m 10s remaining"
    );
  });

  it("shows a distinct phase, which is how ERA5 reports progress", () => {
    assert.equal(
      formatJobPhaseLine({ status: "converting", phase: "downloading", etaSeconds: 250 }),
      "Phase: downloading · ~4m 10s remaining"
    );
    assert.equal(
      formatJobPhaseLine({ status: "converting", phase: "queued_at_cds", etaSeconds: null }),
      "Phase: queued_at_cds"
    );
  });
});
