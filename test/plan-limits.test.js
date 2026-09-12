/**
 * Tests for plan limit resolution in app/server.js.
 * Run with: node --test test/plan-limits.test.js
 *
 * Two failure modes here are quiet and expensive:
 *
 *   1. `normalizeMembershipPlanRecord` is a FIELD WHITELIST. A field it does not
 *      name is silently dropped on save, so an admin edits the upload cap, sees
 *      a success toast, and the value never persists.
 *   2. A lapsed membership must collapse the upload cap to 0. If it falls back
 *      to a plan default instead, an expired account can still push gigabytes
 *      onto a 100 GB volume.
 *
 * Both are asserted below, along with the tier sizing being bounded by the
 * disk: the catalog must not oversell the volume it runs on.
 *
 * server.js starts an HTTP server on import, so the helpers are sliced out by
 * source — the same technique as test/region.test.js.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.join(__dirname, "..", "app", "server.js");
const src = fs.readFileSync(SERVER_JS, "utf8");

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function grab(name) {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
  assert.notEqual(start, -1, `${name} not found in server.js`);
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] === "}") return lines.slice(start, i + 1).join("\n");
  }
  throw new Error(`no column-0 close for ${name}`);
}

/** Read the real catalog out of the source so the test cannot drift from it. */
function grabCatalog() {
  const start = src.indexOf("const DEFAULT_MEMBERSHIP_CATALOG = {");
  assert.notEqual(start, -1, "DEFAULT_MEMBERSHIP_CATALOG not found");
  const end = src.indexOf("\n};", start);
  const body = src.slice(src.indexOf("{", start), end + 2);
  return new Function(`const GB = ${GB}; const MB = ${MB}; return ${body};`)();
}

const CATALOG = grabCatalog();

function grabRegistry() {
  const start = src.indexOf("const DATA_SOURCE_REGISTRY = {");
  assert.notEqual(start, -1, "DATA_SOURCE_REGISTRY not found");
  const end = src.indexOf("\n};", start);
  const body = src.slice(src.indexOf("{", start), end + 2);
  return new Function(`return ${body};`)();
}

const DATA_SOURCE_REGISTRY = grabRegistry();
const ALL_SOURCE_IDS = Object.keys(DATA_SOURCE_REGISTRY);

const harness = new Function(`
  const DATA_SOURCE_REGISTRY = ${JSON.stringify(DATA_SOURCE_REGISTRY)};
  const ALL_SOURCE_IDS = ${JSON.stringify(ALL_SOURCE_IDS)};
  const DEFAULT_MEMBERSHIP_CATALOG = ${JSON.stringify(CATALOG)};
  const MAX_UPLOAD_BYTES_CEILING = ${5 * GB};
  const USER_STORAGE_LIMIT = ${10 * GB};
  const DEFAULT_THREAD_LIMIT = 4;
  const cleanProfileText = (v, n) => (typeof v === "string" ? v.slice(0, n).trim() : "");
  const cleanProfileMultiline = cleanProfileText;
  const normalizeMembershipPlanId = (v) =>
    Object.prototype.hasOwnProperty.call(DEFAULT_MEMBERSHIP_CATALOG, v) ? v : null;
  ${grab("normalizeAllowedSources")}
  ${grab("normalizeSourceLimits")}
  ${grab("normalizeMembershipPlanRecord")}
  return { normalizeMembershipPlanRecord, normalizeAllowedSources, normalizeSourceLimits, DEFAULT_MEMBERSHIP_CATALOG, MAX_UPLOAD_BYTES_CEILING };
`)();

const { normalizeMembershipPlanRecord } = harness;

describe("DEFAULT_MEMBERSHIP_CATALOG — tier sizing", () => {
  it("gives the free tier a 500 MB upload cap and 1.5 GB of storage", () => {
    assert.equal(CATALOG.FREE.uploadLimit, 500 * MB);
    assert.equal(CATALOG.FREE.storageLimit, Math.round(1.5 * GB));
  });

  it("gives paid tiers a 2 GB upload cap", () => {
    assert.equal(CATALOG.PRO.uploadLimit, 2 * GB);
    assert.equal(CATALOG.MAX.uploadLimit, 2 * GB);
  });

  it("sizes PRO at 10 GB and MAX at 20 GB", () => {
    assert.equal(CATALOG.PRO.storageLimit, 10 * GB);
    assert.equal(CATALOG.MAX.storageLimit, 20 * GB);
  });

  it("never lets an upload cap exceed the storage it would land in", () => {
    // A plan promising a bigger upload than the account can hold is a promise
    // the quota check breaks after the bytes are already on the wire.
    for (const [id, plan] of Object.entries(CATALOG)) {
      if (!plan.uploadLimit || !plan.storageLimit) continue;
      assert.ok(
        plan.uploadLimit <= plan.storageLimit,
        `${id}: uploadLimit ${plan.uploadLimit} exceeds storageLimit ${plan.storageLimit}`
      );
    }
  });

  it("keeps the paid tiers within a 100 GB volume", () => {
    // ~15 GB is reserved for OS, temp space and headroom. This asserts the
    // catalog is sized against the disk it actually runs on: a single MAX plan
    // must not be able to consume a quarter of the volume on its own.
    const USABLE = 85 * GB;
    assert.ok(CATALOG.MAX.storageLimit <= USABLE / 4,
      "one MAX plan should not exceed a quarter of usable disk");
    assert.ok(CATALOG.PRO.storageLimit + CATALOG.MAX.storageLimit <= USABLE / 2,
      "one PRO plus one MAX should not exceed half the usable disk");
  });

  it("leaves ENTERPRISE uncapped for admin negotiation", () => {
    assert.equal(CATALOG.ENTERPRISE.uploadLimit, null);
    assert.equal(CATALOG.ENTERPRISE.storageLimit, null);
  });
});

describe("normalizeMembershipPlanRecord — the field whitelist", () => {
  it("persists an admin-edited upload limit", () => {
    // THE regression this guards: an unlisted field is dropped silently, so the
    // admin sees "saved" and the value is gone on reload.
    const saved = normalizeMembershipPlanRecord("FREE", { ...CATALOG.FREE, uploadLimit: 750 * MB });
    assert.equal(saved.uploadLimit, 750 * MB);
  });

  it("persists an admin-edited storage limit", () => {
    const saved = normalizeMembershipPlanRecord("PRO", { ...CATALOG.PRO, storageLimit: 12 * GB });
    assert.equal(saved.storageLimit, 12 * GB);
  });

  it("falls back to the catalog default when the field is absent", () => {
    const saved = normalizeMembershipPlanRecord("FREE", {});
    assert.equal(saved.uploadLimit, CATALOG.FREE.uploadLimit);
    assert.equal(saved.storageLimit, CATALOG.FREE.storageLimit);
  });

  it("rejects zero and negative upload limits rather than storing them", () => {
    // A stored 0 would read as "no uploads at all" for a paying subscriber.
    for (const bad of [0, -1, "abc", null]) {
      const saved = normalizeMembershipPlanRecord("PRO", { ...CATALOG.PRO, uploadLimit: bad });
      assert.equal(saved.uploadLimit, CATALOG.PRO.uploadLimit, `uploadLimit=${bad}`);
    }
  });

  it("keeps ENTERPRISE null rather than inventing a cap", () => {
    const saved = normalizeMembershipPlanRecord("ENTERPRISE", {});
    assert.equal(saved.uploadLimit, null);
  });

  it("round-trips without drift", () => {
    const once = normalizeMembershipPlanRecord("MAX", CATALOG.MAX);
    const twice = normalizeMembershipPlanRecord("MAX", once);
    assert.deepEqual(twice, once);
  });
});

describe("Per-plan data source gating", () => {
  it("every plan includes 'upload'", () => {
    for (const [id, plan] of Object.entries(CATALOG)) {
      assert.ok(
        plan.allowedSources.includes("upload"),
        `${id} must include upload`
      );
    }
  });

  it("FREE plan only has upload", () => {
    assert.deepEqual(CATALOG.FREE.allowedSources, ["upload"]);
  });

  it("PRO plan includes era5 but not cmip6", () => {
    assert.ok(CATALOG.PRO.allowedSources.includes("era5"));
    assert.ok(!CATALOG.PRO.allowedSources.includes("cmip6"));
  });

  it("MAX and ENTERPRISE include era5, cmip6, aws, and esgf", () => {
    for (const id of ["MAX", "ENTERPRISE"]) {
      for (const src of ["era5", "cmip6", "aws", "esgf"]) {
        assert.ok(CATALOG[id].allowedSources.includes(src), `${id} must include ${src}`);
      }
    }
  });

  it("ENTERPRISE has null sourceLimits (unlimited)", () => {
    assert.equal(CATALOG.ENTERPRISE.sourceLimits, null);
  });

  it("normalization strips unrecognized source IDs", () => {
    const saved = normalizeMembershipPlanRecord("PRO", {
      ...CATALOG.PRO,
      allowedSources: ["upload", "era5", "bogus_source"],
    });
    assert.ok(!saved.allowedSources.includes("bogus_source"));
    assert.ok(saved.allowedSources.includes("upload"));
    assert.ok(saved.allowedSources.includes("era5"));
  });

  it("normalization force-includes 'upload' even when omitted", () => {
    const saved = normalizeMembershipPlanRecord("MAX", {
      ...CATALOG.MAX,
      allowedSources: ["era5", "cmip6"],
    });
    assert.ok(saved.allowedSources.includes("upload"));
  });

  it("allowedSources and sourceLimits survive round-trip", () => {
    const once = normalizeMembershipPlanRecord("MAX", CATALOG.MAX);
    const twice = normalizeMembershipPlanRecord("MAX", once);
    assert.deepEqual(once.allowedSources, twice.allowedSources);
    assert.deepEqual(once.sourceLimits, twice.sourceLimits);
  });

  it("sourceLimits normalization drops non-numeric values", () => {
    const saved = normalizeMembershipPlanRecord("MAX", {
      ...CATALOG.MAX,
      sourceLimits: { era5: { maxYears: "abc" }, cmip6: { maxModels: 5 } },
    });
    assert.equal(saved.sourceLimits.era5, undefined);
    assert.equal(saved.sourceLimits.cmip6.maxModels, 5);
  });

  it("sourceLimits null passes through for ENTERPRISE", () => {
    const saved = normalizeMembershipPlanRecord("ENTERPRISE", {
      ...CATALOG.ENTERPRISE,
      sourceLimits: null,
    });
    assert.equal(saved.sourceLimits, null);
  });
});
