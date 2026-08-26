/**
 * Tests for the ERA5 request gate in app/server.js.
 * Run with: node --test test/era5-request.test.js
 *
 * These two functions are what stand between a researcher and a wasted slot in
 * the Copernicus queue. A request that is too large has to be rejected BEFORE
 * submission, because CDS queue time is often tens of minutes and a partial
 * multi-gigabyte download leaves nothing useful behind.
 *
 * The size arithmetic is asserted against hand-computed numbers rather than
 * snapshots, so a change to the byte-per-value constants shows up as a
 * deliberate decision instead of a silently re-baselined test.
 *
 * server.js starts an HTTP server on import, so the helpers are sliced out by
 * source — same technique as test/region.test.js.
 *
 * NOT covered: the routes themselves (they need an authenticated request and a
 * storage-usage figure), and the CDS call.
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

/** Pull the numeric constants out of the source so the test cannot drift from it. */
function constant(name) {
  const match = src.match(new RegExp(`^const ${name} = ([^;]+);`, "m"));
  assert.ok(match, `${name} not found in server.js`);
  // eslint-disable-next-line no-new-func
  return new Function(`return (${match[1]});`)();
}

const ERA5_RES_DEG = constant("ERA5_RES_DEG");
const CSV_BYTES_PER_VALUE = constant("CSV_BYTES_PER_VALUE");
const CSV_BYTES_PER_ROW_OVERHEAD = constant("CSV_BYTES_PER_ROW_OVERHEAD");
const ERA5_GLOBAL_CELLS = 721 * 1440;

const harness = new Function(`
  const ERA5_RES_DEG = ${ERA5_RES_DEG};
  const ERA5_GLOBAL_CELLS = ${ERA5_GLOBAL_CELLS};
  const CSV_BYTES_PER_VALUE = ${CSV_BYTES_PER_VALUE};
  const CSV_BYTES_PER_ROW_OVERHEAD = ${CSV_BYTES_PER_ROW_OVERHEAD};
  ${grab("estimateEra5Output")}
  ${grab("validateEra5Spec")}
  return { estimateEra5Output, validateEra5Spec };
`)();

const { estimateEra5Output, validateEra5Spec } = harness;

// Roughly India, the region this tool is built around.
const INDIA = { north: 37, south: 8, east: 98, west: 68 };

const BASE = {
  variables: ["2m_temperature"],
  dateStart: "2020-01-01",
  dateEnd: "2020-01-01",
};

describe("estimateEra5Output", () => {
  it("counts both endpoints of the date range", () => {
    const one = estimateEra5Output({ ...BASE, hours: ["00:00"] });
    assert.equal(one.days, 1, "a single-day request is one day, not zero");
    assert.equal(one.timesteps, 1);

    const week = estimateEra5Output({ ...BASE, dateEnd: "2020-01-07", hours: ["00:00"] });
    assert.equal(week.days, 7);
  });

  it("defaults to all 24 hours when hours are unspecified", () => {
    assert.equal(estimateEra5Output(BASE).hours, 24);
    assert.equal(estimateEra5Output(BASE).timesteps, 24);
  });

  it("assumes the whole globe when no bounding box is given", () => {
    // An absent `area` means global at CDS, so the estimate must say global
    // too — under-estimating here is how a user gets a surprise 40 GB CSV.
    assert.equal(estimateEra5Output(BASE).cells, ERA5_GLOBAL_CELLS);
  });

  it("sizes a real region against the ERA5 grid", () => {
    const est = estimateEra5Output({ ...BASE, region: { bbox: INDIA }, hours: ["00:00"] });
    // 29 deg lat / 0.25 + 1 = 117; 30 deg lon / 0.25 + 1 = 121.
    assert.equal(est.cells, 117 * 121);
    assert.equal(est.rows, 117 * 121);
  });

  it("charges a dateline box for the width it covers, not 360 minus it", () => {
    const est = estimateEra5Output({
      ...BASE,
      hours: ["00:00"],
      region: { bbox: { north: 1, south: 0, east: -170, west: 170 } },
    });
    // 20 degrees wide at 0.25 is 81 columns, not 1361.
    assert.equal(est.cells, 5 * 81);
  });

  it("never estimates more cells than the global grid has", () => {
    const est = estimateEra5Output({
      ...BASE,
      hours: ["00:00"],
      region: { bbox: { north: 90, south: -90, east: 180, west: -180 } },
    });
    assert.equal(est.cells, ERA5_GLOBAL_CELLS);
  });

  it("counts a column per variable per level", () => {
    const est = estimateEra5Output({
      ...BASE,
      variables: ["temperature", "geopotential"],
      levels: [850, 500],
      hours: ["00:00"],
      region: { bbox: INDIA },
    });
    assert.equal(est.columns, 4, "2 variables x 2 levels");
  });

  it("computes CSV bytes from rows and columns", () => {
    const est = estimateEra5Output({ ...BASE, hours: ["00:00"], region: { bbox: INDIA } });
    const expected = 117 * 121 * (CSV_BYTES_PER_ROW_OVERHEAD + 1 * CSV_BYTES_PER_VALUE);
    assert.equal(est.csvBytes, expected);
  });

  it("scales with the date range", () => {
    const day = estimateEra5Output({ ...BASE, region: { bbox: INDIA } });
    const week = estimateEra5Output({ ...BASE, dateEnd: "2020-01-07", region: { bbox: INDIA } });
    assert.equal(week.csvBytes, day.csvBytes * 7);
  });
});

describe("validateEra5Spec", () => {
  const errorsFor = (patch) => validateEra5Spec({ ...BASE, ...patch });

  it("accepts an ordinary request", () => {
    assert.deepEqual(validateEra5Spec(BASE), []);
  });

  it("accepts a request that starts today", () => {
    // Boundary case: today at 00:00Z is in the past by any wall clock, and
    // rejecting it would block the most recent data a user can actually get.
    const today = new Date().toISOString().slice(0, 10);
    assert.deepEqual(errorsFor({ dateStart: today, dateEnd: today }), []);
  });

  it("requires at least one variable", () => {
    assert.match(errorsFor({ variables: [] }).join(" "), /at least one/i);
    assert.match(errorsFor({ variables: ["  "] }).join(" "), /at least one/i);
    assert.match(errorsFor({ variables: undefined }).join(" "), /at least one/i);
  });

  it("rejects a reversed date range", () => {
    assert.match(
      errorsFor({ dateStart: "2020-03-01", dateEnd: "2020-02-01" }).join(" "),
      /not be before/i
    );
  });

  it("rejects a future start date", () => {
    // ERA5 trails real time; without this the user queues for nothing.
    const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    assert.match(errorsFor({ dateStart: future, dateEnd: future }).join(" "), /future/i);
  });

  it("rejects malformed dates", () => {
    assert.match(errorsFor({ dateStart: "01-01-2020" }).join(" "), /YYYY-MM-DD/);
    assert.match(errorsFor({ dateEnd: "" }).join(" "), /YYYY-MM-DD/);
  });

  it("treats an explicitly empty hour list as an error, not as 'all hours'", () => {
    // Silently expanding an empty selection to 24 hours hands the user 24x the
    // data they asked for, after they have already waited for it.
    assert.match(errorsFor({ hours: [] }).join(" "), /at least one hour/i);
  });

  it("allows omitted hours", () => {
    assert.deepEqual(errorsFor({ hours: null }), []);
    assert.deepEqual(errorsFor({ hours: undefined }), []);
  });

  it("rejects malformed hours", () => {
    assert.match(errorsFor({ hours: ["noon"] }).join(" "), /HH:MM/);
    assert.match(errorsFor({ hours: ["0:00"] }).join(" "), /HH:MM/);
  });

  it("rejects non-positive or non-numeric pressure levels", () => {
    assert.match(errorsFor({ levels: [0] }).join(" "), /positive numbers/i);
    assert.match(errorsFor({ levels: ["surface"] }).join(" "), /positive numbers/i);
    assert.match(errorsFor({ levels: 850 }).join(" "), /must be a list/i);
  });

  it("allows omitted levels", () => {
    assert.deepEqual(errorsFor({ levels: null }), []);
  });

  it("caps the variable count", () => {
    assert.match(
      errorsFor({ variables: Array.from({ length: 51 }, (_, i) => `v${i}`) }).join(" "),
      /too many variables/i
    );
  });
});
