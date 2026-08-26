/**
 * Tests for the region contract in app/server.js.
 * Run with: node --test test/region.test.js
 *
 * server.js starts an HTTP server on import, so these extract the pure region
 * helpers by source and exercise them directly. That is deliberately narrow:
 * it covers the normalize/validate contract that decides what reaches Python.
 *
 * The numeric subsetting behaviour (descending latitude, 0-360 longitude,
 * antimeridian) is tested on the Python side — see python/test_region.py.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.join(__dirname, "..", "app", "server.js");
const src = fs.readFileSync(SERVER_JS, "utf8");

/**
 * Slice a top-level function out of server.js by column-0 boundaries. Brace
 * counting is not used because it trips over braces inside strings and regexes.
 */
function grab(name) {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
  assert.notEqual(start, -1, `${name} not found in server.js`);
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] === "}") return lines.slice(start, i + 1).join("\n");
  }
  throw new Error(`no column-0 close for ${name}`);
}

const REGION_MODES = ["all", "points", "bbox", "geojson"];
const isValidUuid = (s) =>
  typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

const { normalizeRegion, validateRegion } = new Function(
  "REGION_MODES",
  "isValidUuid",
  `${grab("normalizeRegion")}\n${grab("validateRegion")}\nreturn { normalizeRegion, validateRegion };`
)(REGION_MODES, isValidUuid);

const bboxErrors = (bbox, opts) => validateRegion(normalizeRegion({ mode: "bbox", bbox }, {}), opts);

describe("normalizeRegion — backwards compatibility", () => {
  it("turns a legacy spatialFilters body into points mode", () => {
    // Requests that predate `region` must keep working untouched.
    const region = normalizeRegion(undefined, {
      spatialFilters: [{ lat: 20, lon: 77 }],
      distanceThreshold: 25,
    });
    assert.equal(region.mode, "points");
    assert.equal(region.thresholdKm, 25);
    assert.deepEqual(region.points, [{ lat: 20, lon: 77 }]);
  });

  it("defaults an empty body to the whole grid", () => {
    assert.equal(normalizeRegion(undefined, {}).mode, "all");
  });

  it("falls back to 'all' for an unrecognised mode", () => {
    assert.equal(normalizeRegion({ mode: "orbital" }, {}).mode, "all");
  });
});

describe("normalizeRegion — regionId is untrusted input", () => {
  it("drops a regionId that is not a uuid", () => {
    // regionId reaches the filesystem via getRegionPaths, so anything that is
    // not a plain uuid must not survive normalisation.
    assert.equal(normalizeRegion({ mode: "geojson", regionId: "../../etc/passwd" }, {}).regionId, null);
    assert.equal(normalizeRegion({ mode: "geojson", regionId: "a/b" }, {}).regionId, null);
    assert.equal(normalizeRegion({ mode: "geojson", regionId: 42 }, {}).regionId, null);
  });

  it("keeps a valid uuid", () => {
    const id = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
    assert.equal(normalizeRegion({ mode: "geojson", regionId: id }, {}).regionId, id);
  });
});

describe("validateRegion — bounding boxes", () => {
  it("accepts an ordinary box", () => {
    assert.deepEqual(bboxErrors({ north: 20, south: 10, east: 80, west: 70 }), []);
  });

  it("accepts a box that crosses the antimeridian", () => {
    // east < west means "crosses the dateline" (e.g. the Pacific), not
    // "inverted". python/region.py handles it with an OR instead of an AND.
    // Rejecting it would make the Pacific unreachable in a worldwide tool.
    assert.deepEqual(bboxErrors({ north: 20, south: 10, east: -170, west: 170 }), []);
  });

  it("rejects inverted latitudes", () => {
    assert.ok(bboxErrors({ north: 10, south: 20, east: 80, west: 70 }).some((e) => /south must be less/.test(e)));
  });

  it("rejects a zero-width box", () => {
    assert.ok(bboxErrors({ north: 20, south: 10, east: 70, west: 70 }).some((e) => /must differ/.test(e)));
  });

  it("rejects out-of-range coordinates", () => {
    assert.ok(bboxErrors({ north: 95, south: 10, east: 80, west: 70 }).some((e) => /between -90/.test(e)));
    assert.ok(bboxErrors({ north: 20, south: 10, east: 200, west: 70 }).some((e) => /between -180/.test(e)));
    assert.ok(bboxErrors({ north: 20, south: 10, east: 80, west: -200 }).some((e) => /between -180/.test(e)));
  });

  it("measures a dateline box by the width it actually covers", () => {
    // west=170 east=-170 spans 20 degrees, not 340. Measuring it the naive way
    // would reject a small Pacific box as "too large".
    assert.deepEqual(bboxErrors({ north: 20, south: 10, east: -170, west: 170 }, { maxBboxAreaDeg2: 500 }), []);
    // And a genuinely wide box is still capped.
    assert.ok(
      bboxErrors({ north: 20, south: 10, east: 170, west: -170 }, { maxBboxAreaDeg2: 500 })
        .some((e) => /too large/.test(e))
    );
  });
});

describe("validateRegion — points and uploads", () => {
  it("requires a regionId for an uploaded region", () => {
    assert.ok(validateRegion(normalizeRegion({ mode: "geojson" }, {})).some((e) => /regionId/.test(e)));
  });

  it("caps the point count", () => {
    const points = Array.from({ length: 1001 }, () => ({ lat: 1, lon: 1 }));
    assert.ok(
      validateRegion(normalizeRegion({ mode: "points", points, thresholdKm: 50 }, {}))
        .some((e) => /max 1000/.test(e))
    );
  });

  it("bounds the distance threshold", () => {
    const region = normalizeRegion({ mode: "points", points: [{ lat: 1, lon: 1 }], thresholdKm: 9999 }, {});
    assert.ok(validateRegion(region).some((e) => /between 0 and 5000/.test(e)));
  });
});
