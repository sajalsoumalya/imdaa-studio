/**
 * Tests for gzipped output storage in app/server.js.
 * Run with: node --test test/output-compression.test.js
 *
 * CSV outputs are stored gzipped (~4x smaller) but the job record keeps the
 * logical ".csv" name. That split has two failure modes, both of which look
 * like data loss to a researcher:
 *
 *   1. Resolution misses the .gz and reports the output as missing — the job
 *      shows "done" with a 0-byte file and no download.
 *   2. The download sends the compressed bytes WITHOUT Content-Encoding, so the
 *      browser saves gzip binary under a .csv name and Excel shows mojibake.
 *      Sending Content-Length alongside Content-Encoding is the same class of
 *      bug: it describes the compressed size while the client sees the
 *      decompressed stream, so the transfer looks truncated.
 *
 * Both are asserted below against a fake filesystem, so no temp files are
 * needed and the "neither file exists" case is testable.
 *
 * NOT covered: the Python writer. Its round-trip (gzip output decompresses
 * byte-identically to the previous plain-CSV output, and pandas.read_csv reads
 * the .gz directly) was verified against real pandas output; asserting it here
 * would only be testing the stdlib.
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

/** Build the resolvers over a fake filesystem containing exactly `present`. */
function resolversFor(present) {
  const set = new Set(present);
  return new Function(
    "fs",
    "path",
    `
    const GZ_SUFFIX = ".gz";
    ${grab("resolveStoredFile")}
    ${grab("logicalOutputName")}
    return { resolveStoredFile, logicalOutputName };
    `
  )({ existsSync: (p) => set.has(p) }, path);
}

const OUT = "/storage/users/u1/outputs/result.csv";

describe("resolveStoredFile", () => {
  it("prefers the compressed file when both exist", () => {
    const { resolveStoredFile } = resolversFor([OUT, `${OUT}.gz`]);
    assert.equal(resolveStoredFile(OUT), `${OUT}.gz`);
  });

  it("finds the compressed file when only it exists", () => {
    // The ordinary case after this change: the worker only writes the .gz.
    const { resolveStoredFile } = resolversFor([`${OUT}.gz`]);
    assert.equal(resolveStoredFile(OUT), `${OUT}.gz`);
  });

  it("still finds plain files written before compression existed", () => {
    // Migration: outputs produced by an older build must keep downloading.
    const { resolveStoredFile } = resolversFor([OUT]);
    assert.equal(resolveStoredFile(OUT), OUT);
  });

  it("returns null when neither form exists", () => {
    const { resolveStoredFile } = resolversFor([]);
    assert.equal(resolveStoredFile(OUT), null);
  });

  it("does not append a second .gz to an already-compressed path", () => {
    // Guards resolve(resolve(x)) — a doubled suffix would resolve to nothing.
    const { resolveStoredFile } = resolversFor([`${OUT}.gz`]);
    assert.equal(resolveStoredFile(`${OUT}.gz`), `${OUT}.gz`);
  });

  it("handles a null or empty path without throwing", () => {
    const { resolveStoredFile } = resolversFor([]);
    for (const bad of [null, undefined, ""]) {
      assert.equal(resolveStoredFile(bad), null);
    }
  });
});

describe("logicalOutputName", () => {
  it("hides the storage-level .gz from the user", () => {
    const { logicalOutputName } = resolversFor([]);
    assert.equal(logicalOutputName("/a/b/rainfall_2020.csv.gz"), "rainfall_2020.csv");
  });

  it("leaves an uncompressed name alone", () => {
    const { logicalOutputName } = resolversFor([]);
    assert.equal(logicalOutputName("/a/b/rainfall_2020.csv"), "rainfall_2020.csv");
  });

  it("returns an empty string rather than throwing on no input", () => {
    const { logicalOutputName } = resolversFor([]);
    assert.equal(logicalOutputName(null), "");
  });
});

describe("sendFileDownload — compressed transfers", () => {
  /** Minimal Express-ish response recorder. */
  function fakeRes() {
    const headers = {};
    return {
      headers,
      setHeader: (k, v) => { headers[k] = v; },
      removeHeader: (k) => { delete headers[k]; },
      status() { return this; },
      json() { return this; },
      destroy() {},
    };
  }

  function send(filePath, filename) {
    const res = fakeRes();
    const fn = new Function(
      "res", "filePath", "filename", "contentType",
      "statIfExists", "buildAttachmentDisposition", "logicalOutputName", "fs",
      `
      const GZ_SUFFIX = ".gz";
      ${grab("sendFileDownload")}
      return sendFileDownload(res, filePath, filename, contentType);
      `
    );
    const ok = fn(
      res, filePath, filename, "text/csv; charset=utf-8",
      () => ({ size: 12345 }),
      (name) => ({ safeName: name, header: `attachment; filename="${name}"` }),
      (p) => { const b = String(p).split("/").pop(); return b.endsWith(".gz") ? b.slice(0, -3) : b; },
      { createReadStream: () => ({ on() { return this; }, pipe() {} }) }
    );
    return { ok, headers: res.headers };
  }

  it("declares gzip encoding so the client decompresses transparently", () => {
    const { headers } = send(`${OUT}.gz`, "result.csv");
    assert.equal(headers["Content-Encoding"], "gzip");
  });

  it("omits Content-Length on a compressed transfer", () => {
    // Present, it describes the compressed size while the client reads the
    // decompressed stream — the download reads as truncated.
    const { headers } = send(`${OUT}.gz`, "result.csv");
    assert.equal(headers["Content-Length"], undefined);
  });

  it("presents a .csv filename even though the stored file is .gz", () => {
    const { headers } = send(`${OUT}.gz`, "rainfall.csv.gz");
    assert.equal(headers["X-Download-Filename"], "rainfall.csv");
  });

  it("keeps Content-Length and sets no encoding for a plain file", () => {
    const { headers } = send(OUT, "result.csv");
    assert.equal(headers["Content-Encoding"], undefined);
    assert.equal(headers["Content-Length"], 12345);
  });

  it("exposes Content-Encoding to cross-origin callers", () => {
    // The dashboard reads response headers; without this the browser hides it.
    const { headers } = send(`${OUT}.gz`, "result.csv");
    assert.match(headers["Access-Control-Expose-Headers"], /Content-Encoding/);
  });
});
