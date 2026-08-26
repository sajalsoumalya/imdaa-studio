/**
 * Tests for home-wizard step navigation in frontend/dashboard/js/app.js.
 * Run with: node --test test/wizard-steps.test.js
 *
 * The upload and ERA5 flows share one wizard and diverge after the source
 * step, which means Next and Back have to step OVER the steps that do not
 * apply. An off-by-one here does not throw — it strands the user on a blank
 * step with a dead arrow, or lets Next run off the end of the flow.
 *
 * Both directions are asserted for both sources, plus the boundary cases at
 * either end where seek() must report "nowhere to go".
 *
 * NOT covered: goTo()/updateUI() DOM effects (class toggling, titles). app.js
 * is a browser bundle and there is no jsdom in this repo; seek() is the part
 * that carries the logic, and it touches only steps.length, stepIds and
 * isEnabled.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_JS = path.join(__dirname, "..", "frontend", "dashboard", "js", "app.js");
const src = fs.readFileSync(APP_JS, "utf8");

/** Lift a column-0 declaration (class or function) out of the browser bundle. */
function grabBlock(header) {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l.startsWith(header));
  assert.notEqual(start, -1, `${header} not found in the dashboard bundle`);
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] === "}") return lines.slice(start, i + 1).join("\n");
  }
  throw new Error(`no column-0 close for ${header}`);
}

/** The real step order, read from the bundle so the test cannot drift from it. */
function stepIds() {
  const match = src.match(/^const HOME_STEP_IDS = (\[[^\]]+\]);/m);
  assert.ok(match, "HOME_STEP_IDS not found");
  return new Function(`return ${match[1]};`)();
}

const HOME_STEP_IDS = stepIds();

const harness = new Function(`
  let selectedSource = "upload";
  ${grabBlock("class Wizard {")}
  ${grabBlock("function homeStepEnabled(")}
  return {
    Wizard,
    homeStepEnabled,
    setSource: (v) => { selectedSource = v; },
  };
`)();

const { Wizard, homeStepEnabled, setSource } = harness;

/**
 * A Wizard with its DOM dependencies left off.
 *
 * seek()/idAt() read only steps.length, stepIds and isEnabled, so the
 * constructor (which needs a container and buttons) is bypassed deliberately
 * rather than mocked into existence.
 */
function makeWizard(isEnabled) {
  const w = Object.create(Wizard.prototype);
  w.steps = new Array(HOME_STEP_IDS.length);
  w.stepIds = HOME_STEP_IDS;
  w.isEnabled = isEnabled;
  return w;
}

/** Walk the flow forward from `start`, collecting the step names visited. */
function walkForward(w, start) {
  const seen = [];
  let i = w.seek(start, 1);
  while (i !== -1) {
    seen.push(w.stepIds[i]);
    i = w.seek(i + 1, 1);
  }
  return seen;
}

describe("HOME_STEP_IDS", () => {
  it("keeps source first and review last", () => {
    // Both flows must begin at the source choice and end at the manifest.
    assert.equal(HOME_STEP_IDS[0], "source");
    assert.equal(HOME_STEP_IDS[HOME_STEP_IDS.length - 1], "review");
  });

  it("contains every step both flows reference", () => {
    for (const step of ["source", "upload", "era5", "variables", "outputs", "region", "review"]) {
      assert.ok(HOME_STEP_IDS.includes(step), `missing step '${step}'`);
    }
  });
});

describe("homeStepEnabled", () => {
  it("enables the archive steps only for the upload source", () => {
    setSource("upload");
    for (const step of ["upload", "variables", "outputs"]) {
      assert.equal(homeStepEnabled(step), true, step);
    }
    assert.equal(homeStepEnabled("era5"), false);
  });

  it("enables the era5 step only for the era5 source", () => {
    setSource("era5");
    assert.equal(homeStepEnabled("era5"), true);
    for (const step of ["upload", "variables", "outputs"]) {
      assert.equal(homeStepEnabled(step), false, step);
    }
  });

  it("keeps the shared steps enabled for both sources", () => {
    for (const source of ["upload", "era5"]) {
      setSource(source);
      for (const step of ["source", "region", "review"]) {
        assert.equal(homeStepEnabled(step), true, `${source}/${step}`);
      }
    }
  });
});

describe("Wizard.seek — forward navigation", () => {
  it("walks the full archive flow when the upload source is chosen", () => {
    setSource("upload");
    const w = makeWizard(homeStepEnabled);
    assert.deepEqual(walkForward(w, 0), [
      "source", "upload", "variables", "outputs", "region", "review",
    ]);
  });

  it("skips the archive steps entirely on the era5 flow", () => {
    setSource("era5");
    const w = makeWizard(homeStepEnabled);
    // The three archive steps describe a peeked file that does not exist here.
    assert.deepEqual(walkForward(w, 0), ["source", "era5", "region", "review"]);
  });

  it("jumps from era5 straight to region", () => {
    setSource("era5");
    const w = makeWizard(homeStepEnabled);
    const era5 = HOME_STEP_IDS.indexOf("era5");
    assert.equal(w.stepIds[w.seek(era5 + 1, 1)], "region");
  });

  it("jumps from source straight to era5, skipping upload", () => {
    setSource("era5");
    const w = makeWizard(homeStepEnabled);
    assert.equal(w.stepIds[w.seek(1, 1)], "era5");
  });

  it("reports nowhere to go past the last step", () => {
    // This is what keeps the Next arrow dead on the review step instead of
    // letting it advance past the end of the flow.
    setSource("upload");
    const w = makeWizard(homeStepEnabled);
    assert.equal(w.seek(HOME_STEP_IDS.length, 1), -1);
    assert.equal(w.seek(HOME_STEP_IDS.indexOf("review") + 1, 1), -1);
  });
});

describe("Wizard.seek — backward navigation", () => {
  it("goes back from region to era5 on the era5 flow", () => {
    setSource("era5");
    const w = makeWizard(homeStepEnabled);
    const region = HOME_STEP_IDS.indexOf("region");
    assert.equal(w.stepIds[w.seek(region - 1, -1)], "era5");
  });

  it("goes back from region to outputs on the upload flow", () => {
    setSource("upload");
    const w = makeWizard(homeStepEnabled);
    const region = HOME_STEP_IDS.indexOf("region");
    assert.equal(w.stepIds[w.seek(region - 1, -1)], "outputs");
  });

  it("goes back from era5 to source", () => {
    setSource("era5");
    const w = makeWizard(homeStepEnabled);
    const era5 = HOME_STEP_IDS.indexOf("era5");
    assert.equal(w.stepIds[w.seek(era5 - 1, -1)], "source");
  });

  it("reports nowhere to go before the first step", () => {
    setSource("upload");
    const w = makeWizard(homeStepEnabled);
    assert.equal(w.seek(-1, -1), -1);
  });
});

describe("Wizard.seek — degenerate predicates", () => {
  it("returns the next index when everything is enabled", () => {
    const w = makeWizard(() => true);
    assert.equal(w.seek(0, 1), 0);
    assert.equal(w.seek(3, 1), 3);
  });

  it("returns -1 when nothing is enabled, rather than looping", () => {
    const w = makeWizard(() => false);
    assert.equal(w.seek(0, 1), -1);
    assert.equal(w.seek(HOME_STEP_IDS.length - 1, -1), -1);
  });
});
