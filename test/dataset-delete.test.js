/**
 * Tests for dataset file deletion — audit findings C-2 and C-4.
 * Run with: node --test test/dataset-delete.test.js
 *
 * C-2 (S3 per-file delete no-op): deleteDatasetFile / deleteSourceFromDataset /
 * deleteDataset used to unlink local paths only. In S3 mode the stored objects
 * were never deleted, yet meta.json stopped referencing them — the dashboard
 * reported success while the files accumulated in the bucket forever.
 *
 * The contract these tests pin down:
 *   - the stored object is deleted BEFORE the metadata is rewritten;
 *   - when the storage delete throws, the caller gets { success: false } and
 *     meta.json is left byte-identical, so the file stays visible and the user
 *     can retry (the "keep file visible" failure policy).
 *
 * C-4 (upload size limit contradiction): the docs FAQ claimed "3 GB per uploaded
 * file" while the canonical catalog and test/plan-limits.test.js say 500 MB on
 * the free tier and 2 GB on paid tiers. The catalog is read out of the source
 * the same way plan-limits.test.js does, so the docs cannot drift from it again.
 *
 * server.js starts an HTTP server on import, so the helpers are sliced out of
 * its source — the same technique as test/plan-limits.test.js.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.join(__dirname, "..", "app", "server.js");
const DOCS_HTML = path.join(__dirname, "..", "frontend", "docs", "index.html");
const LANDING_HTML = path.join(__dirname, "..", "frontend", "landing", "index.html");
const src = fs.readFileSync(SERVER_JS, "utf8");

const MB = 1024 ** 2;
const GB = 1024 ** 3;

/**
 * Slice a top-level function out of server.js by name. Handles both `function`
 * and `async function` declarations.
 */
function grab(name) {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => /^async function [A-Za-z0-9_$]+\(/.test(l) && l.includes(`function ${name}(`));
  assert.notEqual(start, -1, `${name} not found in server.js`);
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] === "}") return lines.slice(start, i + 1).join("\n");
  }
  throw new Error(`no column-0 close brace for ${name}`);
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

/**
 * Build the three deletion helpers bound to a specific storage backend, so a
 * test can hand in a fake S3 backend whose delete() throws on demand.
 */
function makeDeleters(fileBackend, storageRoot) {
  const factory = new Function(`
    return function make(fileBackend, fs, path, storageRoot) {
      const STORAGE_ROOT = storageRoot;

      function getDatasetPaths(uid, datasetId) {
        const userRoot = path.join(STORAGE_ROOT, "users", uid);
        const datasetRoot = path.join(userRoot, "datasets", datasetId);
        return {
          root: datasetRoot,
          meta: path.join(datasetRoot, "meta.json"),
          source: path.join(datasetRoot, "source"),
          processed: path.join(datasetRoot, "processed"),
          corrections: path.join(datasetRoot, "corrections"),
        };
      }
      function isSafePathComponent(v) {
        return typeof v === "string" && v.length > 0 && !v.includes("/") && !v.includes("\\\\") && !v.includes("..") && !v.includes("\\0");
      }
      function atomicWriteFileSync(file, data) { fs.writeFileSync(file, data); }
      function mirrorDatasetMeta() {}
      function deleteDatasetMetaFromFirebase() {}
      function readDatasetMetaFromFirebase() { return null; }
      function withDatasetLock(uid, datasetId, fn) { return fn(); }
      function deleteIfExists(filePath) {
        try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
      }
      ${grab("loadDatasetMeta")}
      ${grab("deleteFromS3")}
      ${grab("deleteRemoteObject")}
      ${grab("deleteDataset")}
      ${grab("deleteSourceFromDataset")}
      ${grab("deleteDatasetFile")}
      return { deleteDataset, deleteSourceFromDataset, deleteDatasetFile };
    };
  `)();
  return factory(fileBackend, fs, path, storageRoot);
}

/** A dataset on disk with one source, one processed and one correction file. */
function seedDataset(root, uid = "user1", datasetId = "ds1") {
  const p = path.join(root, "users", uid, "datasets", datasetId);
  for (const dir of ["source", "processed", "corrections"]) fs.mkdirSync(path.join(p, dir), { recursive: true });

  const meta = {
    id: datasetId,
    name: "IMDAA test",
    sourceFile: "input.zip",
    files: { source: ["input.zip"], processed: ["out.csv"], corrections: ["corr.csv"] },
    relationships: { sourceToProcessed: [], sourceToCorrections: [] },
    createdAt: 1,
    updatedAt: 1,
  };
  fs.writeFileSync(path.join(p, "meta.json"), JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(p, "source", "input.zip"), "src-bytes");
  fs.writeFileSync(path.join(p, "processed", "out.csv"), "proc-bytes");
  fs.writeFileSync(path.join(p, "corrections", "corr.csv"), "corr-bytes");
  return { paths: p, metaPath: path.join(p, "meta.json"), meta };
}

/**
 * A dataset where meta.json exists locally but the data files live only in S3
 * (no local copies). This is the normal production state after a container
 * restart wipes ephemeral local storage while the bucket retains the objects.
 */
function seedS3OnlyDataset(root, uid = "user1", datasetId = "ds1") {
  const p = path.join(root, "users", uid, "datasets", datasetId);
  // Directories exist so path.join works, but no data files are written.
  for (const dir of ["source", "processed", "corrections"]) fs.mkdirSync(path.join(p, dir), { recursive: true });

  const meta = {
    id: datasetId,
    name: "IMDAA S3-only test",
    sourceFile: "input.zip",
    files: { source: ["input.zip"], processed: ["out.csv"], corrections: ["corr.csv"] },
    relationships: { sourceToProcessed: [], sourceToCorrections: [] },
    createdAt: 1,
    updatedAt: 1,
  };
  fs.writeFileSync(path.join(p, "meta.json"), JSON.stringify(meta, null, 2));
  return { paths: p, metaPath: path.join(p, "meta.json"), meta };
}

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ds-delete-"));
}

/** Fake S3 backend: records every delete and can be told to fail. */
function fakeS3Backend({ failOn } = {}) {
  const deleted = [];
  return {
    isS3: true,
    deleted,
    toKey(abs) { return abs.replace(/^.*\/users\//, "users/"); },
    async deletePrefix(key) {
      if (failOn) throw new Error(`boom: ${key}`);
    },
    async delete(key) {
      if (failOn && key.includes(failOn)) throw new Error(`boom: ${key}`);
      deleted.push(key);
    },
  };
}

// ── C-2: storage delete must precede metadata removal ───────────────────────

describe("C-2 deleteDatasetFile", () => {
  it("deletes the stored object and then removes the metadata", async () => {
    const root = tmpRoot();
    const backend = fakeS3Backend();
    const { deleteDatasetFile } = makeDeleters(backend, root);
    const { metaPath } = seedDataset(root);

    const result = await deleteDatasetFile("user1", "ds1", "processed", "out.csv");

    assert.equal(result.success, true);
    assert.deepEqual(backend.deleted, ["users/user1/datasets/ds1/processed/out.csv"]);
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    assert.deepEqual(meta.files.processed, []);
  });

  it("keeps the file visible when the storage delete fails", async () => {
    const root = tmpRoot();
    const backend = fakeS3Backend({ failOn: "out.csv" });
    const { deleteDatasetFile } = makeDeleters(backend, root);
    const { metaPath, meta } = seedDataset(root);
    const before = fs.readFileSync(metaPath, "utf8");

    const result = await deleteDatasetFile("user1", "ds1", "processed", "out.csv");

    assert.equal(result.success, false);
    assert.match(result.error, /still available/i);
    // The regression guard: metadata untouched, so the file stays listed.
    assert.equal(fs.readFileSync(metaPath, "utf8"), before);
    assert.deepEqual(meta.files.processed, ["out.csv"]);
  });

  it("leaves local-mode behaviour unchanged", async () => {
    const root = tmpRoot();
    const localBackend = { isS3: false, toKey: (p) => p, async delete() {} };
    const { deleteDatasetFile } = makeDeleters(localBackend, root);
    const { metaPath } = seedDataset(root);

    const result = await deleteDatasetFile("user1", "ds1", "corrections", "corr.csv");

    assert.equal(result.success, true);
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    assert.deepEqual(meta.files.corrections, []);
    assert.ok(!fs.existsSync(path.join(root, "users/user1/datasets/ds1/corrections", "corr.csv")));
  });

  it("deletes an S3-only file (no local copy) without returning 'not found'", async () => {
    const root = tmpRoot();
    const backend = fakeS3Backend();
    const { deleteDatasetFile } = makeDeleters(backend, root);
    // Files exist in S3 only — nothing on local disk.
    const { metaPath } = seedS3OnlyDataset(root);

    const result = await deleteDatasetFile("user1", "ds1", "processed", "out.csv");

    assert.equal(result.success, true, `expected success but got: ${result.error}`);
    assert.deepEqual(backend.deleted, ["users/user1/datasets/ds1/processed/out.csv"]);
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    assert.deepEqual(meta.files.processed, []);
  });

  it("returns 'not found' only when neither local nor S3 applies", async () => {
    const root = tmpRoot();
    const localBackend = { isS3: false, toKey: (p) => p, async delete() {} };
    const { deleteDatasetFile } = makeDeleters(localBackend, root);
    seedS3OnlyDataset(root); // meta exists but no local files and no S3

    const result = await deleteDatasetFile("user1", "ds1", "processed", "out.csv");

    assert.equal(result.success, false);
    assert.match(result.error, /not found/i);
  });
});

describe("C-2 deleteSourceFromDataset", () => {
  it("cascade-deletes every stored object before clearing the metadata", async () => {
    const root = tmpRoot();
    const backend = fakeS3Backend();
    const { deleteSourceFromDataset } = makeDeleters(backend, root);
    const { metaPath } = seedDataset(root);

    const result = await deleteSourceFromDataset("user1", "ds1");

    assert.equal(result.success, true);
    assert.deepEqual(result.deletedFiles.sort(), ["corr.csv", "input.zip", "out.csv"]);
    assert.equal(backend.deleted.length, 3);
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    // files.source is cleared; sourceFile itself is left as-is, matching
    // pre-existing behaviour — the listMembership/summary views key off
    // files.* , and the source row no longer resolves to a stored object.
    assert.deepEqual(meta.files.source, []);
    assert.deepEqual(meta.files.processed, []);
    assert.deepEqual(meta.files.corrections, []);
  });

  it("aborts mid-cascade on a storage failure and keeps the dataset intact", async () => {
    const root = tmpRoot();
    // Source deletes fine; the processed file fails — a partial cascade.
    const backend = fakeS3Backend({ failOn: "out.csv" });
    const { deleteSourceFromDataset } = makeDeleters(backend, root);
    const { metaPath } = seedDataset(root);
    const before = fs.readFileSync(metaPath, "utf8");

    const result = await deleteSourceFromDataset("user1", "ds1");

    assert.equal(result.success, false);
    assert.match(result.error, /still available/i);
    // Nothing was rewritten, so every derived file stays visible and retryable.
    assert.equal(fs.readFileSync(metaPath, "utf8"), before);
  });

  it("cascade-deletes S3-only files even when no local copies exist", async () => {
    const root = tmpRoot();
    const backend = fakeS3Backend();
    const { deleteSourceFromDataset } = makeDeleters(backend, root);
    // Metadata present locally; data lives only in S3.
    const { metaPath } = seedS3OnlyDataset(root);

    const result = await deleteSourceFromDataset("user1", "ds1");

    assert.equal(result.success, true, `expected success but got: ${result.error}`);
    assert.deepEqual(result.deletedFiles.sort(), ["corr.csv", "input.zip", "out.csv"]);
    assert.equal(backend.deleted.length, 3);
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    assert.deepEqual(meta.files.processed, []);
    assert.deepEqual(meta.files.corrections, []);
  });
});

describe("C-2 deleteDataset", () => {
  it("deletes the remote prefix and then the local metadata", async () => {
    const root = tmpRoot();
    const backend = fakeS3Backend();
    const { deleteDataset } = makeDeleters(backend, root);
    const { paths } = seedDataset(root);
    let prefixDeleted = null;
    backend.deletePrefix = async (key) => { prefixDeleted = key; };

    const result = await deleteDataset("user1", "ds1");

    assert.equal(result.success, true);
    assert.equal(prefixDeleted, "users/user1/datasets/ds1");
    assert.ok(!fs.existsSync(paths));
  });

  it("reports failure instead of dropping the dataset when the prefix delete fails", async () => {
    const root = tmpRoot();
    const backend = fakeS3Backend({ failOn: "ds1" });
    const { deleteDataset } = makeDeleters(backend, root);
    const { metaPath } = seedDataset(root);
    const before = fs.readFileSync(metaPath, "utf8");

    const result = await deleteDataset("user1", "ds1");

    assert.equal(result.success, false);
    assert.match(result.error, /still available/i);
    assert.equal(fs.readFileSync(metaPath, "utf8"), before);
  });
});

// ── C-4: published upload limits must match the catalog ─────────────────────

describe("C-4 published upload limits", () => {
  it("does not claim 3 GB anywhere the docs or landing FAQ", () => {
    for (const file of [DOCS_HTML, LANDING_HTML]) {
      const html = fs.readFileSync(file, "utf8");
      assert.ok(!/3\s?GB per uploaded/i.test(html), `${file} still advertises 3 GB per upload`);
    }
  });

  it("matches the catalog's free and paid upload caps in both pages", () => {
    const freeMb = CATALOG.FREE.uploadLimit / MB;
    const paidGb = CATALOG.PRO.uploadLimit / GB;

    for (const file of [DOCS_HTML, LANDING_HTML]) {
      const html = fs.readFileSync(file, "utf8");
      assert.ok(
        new RegExp(`${freeMb} MB`).test(html),
        `${file} does not state the ${freeMb} MB free-tier upload cap`
      );
      assert.ok(
        new RegExp(`${paidGb} GB`).test(html),
        `${file} does not state the ${paidGb} GB paid-tier upload cap`
      );
    }
  });
});
