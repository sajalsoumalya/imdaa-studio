/**
 * Tests for the dashboard's region-picker arithmetic (Phase 1, section D).
 * Run with: node --test test/region-estimate.test.js
 *
 * Scope: the pure functions behind the BBOX tab's "≈ N grid cells" estimate.
 * These are the numbers a researcher sizes a request against, so the awkward
 * cases — dateline crossing, coarsening, a grid with no resolution — are
 * asserted rather than eyeballed.
 *
 * NOT covered: DOM wiring (tab switching, input listeners, the upload handler).
 * frontend/dashboard/js/app.js is a browser bundle behind a Firebase auth guard
 * and there is no jsdom in this repo; those paths are checked by hand against a
 * running server. Do not read a green run here as "the region picker works".
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_JS = path.join(__dirname, "..", "frontend", "dashboard", "js", "app.js");
const src = fs.readFileSync(DASHBOARD_JS, "utf8");

/** Lift a column-0 function out of the browser bundle by source. */
function grab(name) {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
  assert.notEqual(start, -1, `${name} not found in the dashboard bundle`);
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] === "}") return lines.slice(start, i + 1).join("\n");
  }
  throw new Error(`no column-0 close for ${name}`);
}

// bboxCellCounts reads the module-level regionGridStepDeg, so the harness
// declares it and exposes a setter rather than pretending the function is pure.
const harness = new Function(`
  let regionGridStepDeg = null;
  ${grab("bboxCellCounts")}
  ${grab("formatBytesRough")}
  return {
    bboxCellCounts,
    formatBytesRough,
    setStep: (v) => { regionGridStepDeg = v; },
  };
`)();

const { bboxCellCounts, formatBytesRough, setStep } = harness;

// A 0.25° global grid, the ERA5 shape this estimate mostly gets used against.
const QUARTER_DEG = { nLat: 721, nLon: 1440, resLatDeg: 0.25, resLonDeg: 0.25 };

describe("bboxCellCounts — grid cells inside a box", () => {
  it("counts both endpoints of the span", () => {
    setStep(null);
    // 0..1 at 0.25° is 0, 0.25, 0.5, 0.75, 1.0 — five cells, not four.
    const counts = bboxCellCounts({ south: 0, north: 1, west: 0, east: 1 }, QUARTER_DEG);
    assert.deepEqual(counts, { nLat: 5, nLon: 5 });
  });

  it("sizes a real region against a real grid", () => {
    setStep(null);
    // Roughly India: 8..37N, 68..98E at 0.25°.
    const counts = bboxCellCounts({ south: 8, north: 37, west: 68, east: 98 }, QUARTER_DEG);
    assert.deepEqual(counts, { nLat: 117, nLon: 121 });
  });

  it("charges a dateline box for what it covers, not 360 minus it", () => {
    setStep(null);
    // west=170, east=-170 crosses the antimeridian: 20° wide, not 340°.
    const counts = bboxCellCounts({ south: 0, north: 1, west: 170, east: -170 }, QUARTER_DEG);
    assert.equal(counts.nLon, 81, "20 degrees at 0.25 is 81 cells");
  });

  it("never reports more cells than the grid has", () => {
    setStep(null);
    // A whole-globe box on a coarse grid must clamp to the grid, not overshoot.
    const coarse = { nLat: 5, nLon: 8, resLatDeg: 2.5, resLonDeg: 45 };
    const counts = bboxCellCounts({ south: -90, north: 90, west: -180, east: 180 }, coarse);
    assert.deepEqual(counts, { nLat: 5, nLon: 8 });
  });

  it("coarsening reduces the count", () => {
    setStep(null);
    const native = bboxCellCounts({ south: 0, north: 10, west: 0, east: 10 }, QUARTER_DEG);
    setStep(1);
    const coarsened = bboxCellCounts({ south: 0, north: 10, west: 0, east: 10 }, QUARTER_DEG);
    assert.equal(native.nLat, 41);
    assert.equal(coarsened.nLat, 11, "1 degree steps across 10 degrees");
    assert.ok(coarsened.nLat < native.nLat);
  });

  it("a step finer than the grid cannot invent cells", () => {
    setStep(0.05); // finer than the grid's 0.25
    const counts = bboxCellCounts({ south: 0, north: 1, west: 0, east: 1 }, QUARTER_DEG);
    // max(res, step) keeps this at the native count instead of 21x21.
    assert.deepEqual(counts, { nLat: 5, nLon: 5 });
  });

  it("refuses to estimate without a usable resolution", () => {
    setStep(null);
    const box = { south: 0, north: 1, west: 0, east: 1 };
    // A single-cell grid has no spacing, so describe_grid reports null — and an
    // estimate built from null would render "Infinity grid cells".
    assert.equal(bboxCellCounts(box, { nLat: 1, nLon: 1, resLatDeg: null, resLonDeg: null }), null);
    assert.equal(bboxCellCounts(box, { nLat: 10, nLon: 10, resLatDeg: 0, resLonDeg: 0.25 }), null);
    assert.equal(bboxCellCounts(box, null), null);
  });
});

describe("formatBytesRough", () => {
  it("scales units", () => {
    assert.equal(formatBytesRough(512), "512 B");
    assert.equal(formatBytesRough(2048), "2 KB");
    assert.equal(formatBytesRough(5 * 1024 * 1024), "5.0 MB");
    assert.equal(formatBytesRough(3 * 1024 * 1024 * 1024), "3.00 GB");
  });
});
