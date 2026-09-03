/**
 * Tests for at-rest encryption of third-party credentials in app/server.js.
 * Run with: node --test test/credentials.test.js
 *
 * These assert security properties, not just round-tripping: that the stored
 * blob does not leak the token, that tampering is detected rather than
 * returning garbage, and that a rotated SERVER_SECRET degrades to "no token on
 * file" instead of throwing on every request.
 *
 * server.js starts an HTTP server on import, so the helpers are sliced out by
 * source — the same technique as test/region.test.js.
 *
 * NOT covered: the routes themselves (they need an authenticated request), and
 * file permissions on credentials.json.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createHash, createCipheriv, createDecipheriv, randomBytes } from "crypto";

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

/** Build the crypto helpers against a chosen SERVER_SECRET. */
function harnessFor(secret) {
  return new Function(
    "createHash",
    "createCipheriv",
    "createDecipheriv",
    "randomBytes",
    "SERVER_SECRET",
    `
    const CREDENTIAL_KEY_LABEL = "imdaa:credential:v1";
    ${grab("credentialKey")}
    ${grab("encryptSecret")}
    ${grab("decryptSecret")}
    return { encryptSecret, decryptSecret, credentialKey };
    `
  )(createHash, createCipheriv, createDecipheriv, randomBytes, secret);
}

const SECRET = "a".repeat(64);
const { encryptSecret, decryptSecret, credentialKey } = harnessFor(SECRET);

// Shaped like a real Copernicus personal access token.
const TOKEN = "8f2c1d5e-4b7a-4c9d-9e3f-2a6b8c0d1e4f";

describe("encryptSecret / decryptSecret", () => {
  it("round-trips a token", () => {
    assert.equal(decryptSecret(encryptSecret(TOKEN)), TOKEN);
  });

  it("does not leave the token recoverable from the stored blob", () => {
    const blob = encryptSecret(TOKEN);
    const serialized = JSON.stringify(blob);
    assert.ok(!serialized.includes(TOKEN), "token appears verbatim in the stored record");
    // Also check the decoded ciphertext, in case base64 hid a match above.
    assert.ok(
      !Buffer.from(blob.data, "base64").toString("utf8").includes(TOKEN),
      "token recoverable by decoding the ciphertext"
    );
  });

  it("uses a fresh IV each time, so identical tokens do not produce identical records", () => {
    const a = encryptSecret(TOKEN);
    const b = encryptSecret(TOKEN);
    assert.notEqual(a.iv, b.iv);
    assert.notEqual(a.data, b.data, "deterministic ciphertext would reveal token reuse across users");
  });

  it("detects a tampered ciphertext instead of returning garbage", () => {
    const blob = encryptSecret(TOKEN);
    const bytes = Buffer.from(blob.data, "base64");
    bytes[0] ^= 0xff;
    assert.equal(decryptSecret({ ...blob, data: bytes.toString("base64") }), null);
  });

  it("detects a tampered auth tag", () => {
    const blob = encryptSecret(TOKEN);
    const tag = Buffer.from(blob.tag, "base64");
    tag[0] ^= 0xff;
    assert.equal(decryptSecret({ ...blob, tag: tag.toString("base64") }), null);
  });

  it("returns null for an incomplete record rather than throwing", () => {
    // A half-written credentials.json must not take down every request that
    // reads it.
    for (const blob of [null, undefined, {}, { iv: "x" }, { iv: "x", tag: "y" }]) {
      assert.equal(decryptSecret(blob), null);
    }
  });

  it("degrades to null after a SERVER_SECRET rotation", () => {
    // The dev path regenerates an ephemeral SERVER_SECRET on every boot, so this
    // is the ordinary case, not an attack. It must read as "no token on file".
    const blob = encryptSecret(TOKEN);
    const rotated = harnessFor("b".repeat(64));
    assert.equal(rotated.decryptSecret(blob), null);
  });

  it("derives a key distinct from the raw secret", () => {
    // Domain separation from the HMAC that signs download tokens: the same
    // bytes must not be doing double duty as a cipher key.
    const key = credentialKey();
    assert.equal(key.length, 32);
    assert.notEqual(key.toString("hex"), SECRET);
    assert.notEqual(key.toString("hex"), createHash("sha256").update(SECRET).digest("hex"));
  });
});
