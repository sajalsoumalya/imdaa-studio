/**
 * Tests for the compute-node registry and scheduler (app/nodes.js).
 * Run with: node --test test/nodes.test.js
 *
 * Three behaviours here decide whether attaching a laptop helps or hurts:
 *
 *   1. A token must never be stored in the clear, and must be compared in
 *      constant time. This is a bearer credential that grants job execution.
 *   2. chooseNode() must return null — "run on the VPS" — whenever anything is
 *      uncertain. Null is the path that has always worked; treating it as a
 *      failure case is how you end up with jobs stuck waiting for a laptop.
 *   3. A large uploaded archive must stay local. Shipping 2 GB over a home
 *      uplink and back is slower than converting it on the VPS, so "use my
 *      MacBook" must not silently make things worse. Downloads are exempt
 *      because their input comes from Copernicus, not from us.
 *
 * NOT covered: the Socket.IO transport and the job relay, which live in
 * server.js and need a running server.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

import * as nodes from "../app/nodes.js";

const GB = 1024 ** 3;

let storeFile;

beforeEach(() => {
  storeFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nodes-")), "nodes.json");
  nodes.initNodes({ storePath: storeFile, secret: "test-secret", logger: { error() {} } });
  nodes.__resetRuntime();
});

/** Enrol a node and bring it online with capacity to spare. */
function onlineNode(opts = {}) {
  const { node, token } = nodes.createNode({ name: "mac", concurrency: 2, ...opts });
  nodes.markOnline(node.id, { socketId: "s1", platform: "darwin", capabilities: { cores: 8 } });
  return { node, token };
}

describe("enrolment and tokens", () => {
  it("returns the plaintext token exactly once and never stores it", () => {
    const { node, token } = nodes.createNode({ name: "mac" });
    assert.match(token, /^[0-9a-f]{64}$/);

    const onDisk = fs.readFileSync(storeFile, "utf8");
    assert.ok(!onDisk.includes(token), "plaintext token was persisted");
    assert.ok(onDisk.includes(nodes.hashNodeToken(token)), "token hash should be persisted");

    // And it is never handed back out.
    assert.equal(nodes.getNode(node.id).tokenHash, undefined);
    assert.equal(nodes.listNodes()[0].tokenHash, undefined);
  });

  it("authenticates a valid token", () => {
    const { node, token } = nodes.createNode({ name: "mac" });
    assert.equal(nodes.authenticateNode(token)?.id, node.id);
  });

  it("rejects a wrong, empty, or malformed token", () => {
    nodes.createNode({ name: "mac" });
    for (const bad of ["", null, undefined, 42, "deadbeef", "f".repeat(64)]) {
      assert.equal(nodes.authenticateNode(bad), null, `accepted ${bad}`);
    }
  });

  it("refuses a disabled node's token without deleting it", () => {
    // Revoking access must not require destroying the record and its history.
    const { node, token } = nodes.createNode({ name: "mac" });
    nodes.updateNode(node.id, { enabled: false });
    assert.equal(nodes.authenticateNode(token), null);
    assert.ok(nodes.getNode(node.id), "node record should survive being disabled");
  });

  it("defaults a role-less node to compute rather than leaving it useless", () => {
    const { node } = nodes.createNode({ name: "mac", roles: {} });
    assert.equal(nodes.getNode(node.id).roles.compute, true);
  });

  it("keeps custom correction modules off by default", () => {
    // User-supplied Python running on someone's personal laptop is opt-in.
    const { node } = nodes.createNode({ name: "mac" });
    assert.equal(nodes.getNode(node.id).allowCustomModules, false);
  });

  it("survives a reload from disk", () => {
    const { node, token } = nodes.createNode({ name: "mac" });
    nodes.initNodes({ storePath: storeFile, secret: "test-secret", logger: { error() {} } });
    assert.equal(nodes.authenticateNode(token)?.id, node.id);
  });

  it("does not authenticate against a different server secret", () => {
    const { token } = nodes.createNode({ name: "mac" });
    nodes.initNodes({ storePath: storeFile, secret: "rotated", logger: { error() {} } });
    assert.equal(nodes.authenticateNode(token), null);
  });
});

describe("chooseNode — falls back to the VPS whenever unsure", () => {
  it("returns null when no node is enrolled", () => {
    assert.equal(nodes.chooseNode({ kind: "convert" }), null);
  });

  it("returns null when the only node is offline", () => {
    // Registered but not connected: the laptop is asleep.
    nodes.createNode({ name: "mac" });
    assert.equal(nodes.chooseNode({ kind: "convert" }), null);
  });

  it("returns null when nodes are disabled by policy", () => {
    onlineNode();
    nodes.setPolicy({ enabled: false });
    assert.equal(nodes.chooseNode({ kind: "convert" }), null);
  });

  it("returns null for a job kind the policy excludes", () => {
    onlineNode();
    nodes.setPolicy({ allowedKinds: ["download"] });
    assert.equal(nodes.chooseNode({ kind: "convert" }), null);
  });

  it("returns null once every node is at its concurrency limit", () => {
    const { node } = onlineNode({ concurrency: 1 });
    nodes.assignJob(node.id, "job-1");
    assert.equal(nodes.chooseNode({ kind: "convert" }), null);
  });

  it("skips a storage-only node for compute work", () => {
    const { node } = nodes.createNode({ name: "nas", roles: { compute: false, storage: true } });
    nodes.markOnline(node.id, { socketId: "s", capabilities: { cores: 4 } });
    assert.equal(nodes.chooseNode({ kind: "convert" }), null);
  });

  it("picks an online, idle, compute-capable node", () => {
    const { node } = onlineNode();
    assert.equal(nodes.chooseNode({ kind: "convert" }), node.id);
  });
});

describe("chooseNode — transfer cost", () => {
  it("keeps a large uploaded archive on the VPS", () => {
    // THE regression that makes "use my MacBook" a downgrade: 2 GB up to a home
    // machine and a CSV back is slower than converting here.
    onlineNode();
    assert.equal(nodes.chooseNode({ kind: "convert", inputBytes: 2 * GB }), null);
  });

  it("sends a small archive to a node", () => {
    const { node } = onlineNode();
    assert.equal(nodes.chooseNode({ kind: "convert", inputBytes: 50 * 1024 * 1024 }), node.id);
  });

  it("exempts downloads from the size threshold", () => {
    // ERA5 input comes from Copernicus, never over our link, so a huge request
    // is exactly the case a node SHOULD take.
    const { node } = onlineNode();
    assert.equal(
      nodes.chooseNode({ kind: "download", inputBytes: 40 * GB, transfersInput: false }),
      node.id
    );
  });

  it("honours a zero threshold as force-everything-remote", () => {
    const { node } = onlineNode();
    nodes.setPolicy({ localArchiveThresholdBytes: 0 });
    assert.equal(nodes.chooseNode({ kind: "convert", inputBytes: 500 * GB }), node.id);
  });
});

describe("chooseNode — load balancing", () => {
  it("prefers the node with the most free capacity, not the most free slots", () => {
    const big = nodes.createNode({ name: "desktop", concurrency: 8 }).node;
    const small = nodes.createNode({ name: "laptop", concurrency: 2 }).node;
    nodes.markOnline(big.id, { socketId: "a", capabilities: { cores: 16 } });
    nodes.markOnline(small.id, { socketId: "b", capabilities: { cores: 4 } });

    // 4/8 busy = 50%; 0/2 busy = 0%. The idle laptop wins on proportion.
    for (let i = 0; i < 4; i++) nodes.assignJob(big.id, `j${i}`);
    assert.equal(nodes.chooseNode({ kind: "convert" }), small.id);
  });

  it("breaks ties on core count", () => {
    const weak = nodes.createNode({ name: "weak", concurrency: 4 }).node;
    const strong = nodes.createNode({ name: "strong", concurrency: 4 }).node;
    nodes.markOnline(weak.id, { socketId: "a", capabilities: { cores: 2 } });
    nodes.markOnline(strong.id, { socketId: "b", capabilities: { cores: 32 } });
    assert.equal(nodes.chooseNode({ kind: "convert" }), strong.id);
  });
});

describe("losing a node mid-job", () => {
  it("reports the orphaned jobs so they can be re-queued", () => {
    // The behaviour that matters most: a closed lid must not lose the work.
    const { node } = onlineNode({ concurrency: 4 });
    nodes.assignJob(node.id, "job-a");
    nodes.assignJob(node.id, "job-b");

    const orphaned = nodes.markOffline(node.id);
    assert.deepEqual(orphaned.sort(), ["job-a", "job-b"]);
    assert.equal(nodes.isOnline(node.id), false);
    assert.equal(nodes.chooseNode({ kind: "convert" }), null);
  });

  it("finds which node owns a job, for cancellation", () => {
    const { node } = onlineNode();
    nodes.assignJob(node.id, "job-x");
    assert.equal(nodes.findNodeByJob("job-x"), node.id);
    assert.equal(nodes.findNodeByJob("job-unknown"), null);
  });

  it("frees the slot when a job finishes", () => {
    const { node } = onlineNode({ concurrency: 1 });
    nodes.assignJob(node.id, "job-1");
    assert.equal(nodes.chooseNode({ kind: "convert" }), null);
    nodes.releaseJob(node.id, "job-1");
    assert.equal(nodes.chooseNode({ kind: "convert" }), node.id);
  });

  it("treats a node with a lapsed heartbeat as offline", () => {
    const { node } = onlineNode();
    assert.equal(nodes.isOnline(node.id), true);

    // Simulate a silent drop: connected socket, no heartbeat since.
    nodes.markOnline(node.id, { socketId: "s1" });
    const original = Date.now;
    Date.now = () => original() + nodes.NODE_OFFLINE_AFTER_MS + 1000;
    try {
      assert.equal(nodes.isOnline(node.id), false);
      assert.deepEqual(nodes.findStaleNodes(), [node.id]);
      assert.equal(nodes.chooseNode({ kind: "convert" }), null);
    } finally {
      Date.now = original;
    }
  });

  it("deleting a node removes it from scheduling immediately", () => {
    const { node } = onlineNode();
    assert.equal(nodes.deleteNode(node.id), true);
    assert.equal(nodes.chooseNode({ kind: "convert" }), null);
    assert.equal(nodes.getNode(node.id), null);
  });
});

describe("storage role", () => {
  it("lists only online, enabled, storage-capable nodes", () => {
    const both = nodes.createNode({ name: "both", roles: { compute: true, storage: true } }).node;
    const computeOnly = nodes.createNode({ name: "cpu", roles: { compute: true } }).node;
    const offlineStore = nodes.createNode({ name: "off", roles: { storage: true } }).node;
    nodes.markOnline(both.id, { socketId: "a" });
    nodes.markOnline(computeOnly.id, { socketId: "b" });
    // offlineStore never connects.

    assert.deepEqual(nodes.listStorageNodes().map((n) => n.id), [both.id]);
    assert.ok(offlineStore, "offline storage node still exists in the registry");
  });
});

describe("cold tier — file locations", () => {
  it("treats an unknown file as local", () => {
    // The safe default: a bookkeeping gap must mean "look on this server", not
    // "assume it is on some node", which would make a present file unreachable.
    assert.equal(nodes.getFileLocation("u1/processed/never-seen.csv").type, "local");
  });

  it("records and reports where an archived file lives", () => {
    const { node } = onlineNode({ roles: { storage: true } });
    nodes.setFileLocation("u1/processed/a.csv", { type: "node", nodeId: node.id, bytes: 100 });

    const loc = nodes.getFileLocation("u1/processed/a.csv");
    assert.equal(loc.type, "node");
    assert.equal(loc.nodeId, node.id);
    assert.equal(loc.nodeOnline, true);
    assert.equal(loc.nodeName, "mac");
  });

  it("reports a sleeping node as offline rather than missing", () => {
    // The distinction the UI depends on: "archived, node offline" is a wait,
    // "missing" is data loss.
    const { node } = onlineNode({ roles: { storage: true } });
    nodes.setFileLocation("u1/processed/a.csv", { type: "node", nodeId: node.id });
    nodes.markOffline(node.id);

    const loc = nodes.getFileLocation("u1/processed/a.csv");
    assert.equal(loc.type, "node");
    assert.equal(loc.nodeOnline, false);
    assert.equal(loc.nodeMissing, false);
  });

  it("flags a file whose node was revoked", () => {
    const { node } = onlineNode({ roles: { storage: true } });
    nodes.setFileLocation("u1/processed/a.csv", { type: "node", nodeId: node.id });
    nodes.deleteNode(node.id);
    assert.equal(nodes.getFileLocation("u1/processed/a.csv").nodeMissing, true);
  });

  it("clears the record when a file is restored to local", () => {
    const { node } = onlineNode({ roles: { storage: true } });
    nodes.setFileLocation("u1/processed/a.csv", { type: "node", nodeId: node.id });
    nodes.setFileLocation("u1/processed/a.csv", { type: "local" });
    assert.equal(nodes.getFileLocation("u1/processed/a.csv").type, "local");
    assert.equal(nodes.listFileLocations().length, 0);
  });

  it("survives a reload — losing this map would orphan every cold file", () => {
    const { node } = onlineNode({ roles: { storage: true } });
    nodes.setFileLocation("u1/processed/a.csv", { type: "node", nodeId: node.id });

    nodes.initNodes({ storePath: storeFile, secret: "test-secret", logger: { error() {} } });
    const loc = nodes.getFileLocation("u1/processed/a.csv");
    assert.equal(loc.type, "node");
    assert.equal(loc.nodeId, node.id);
    // Offline after a restart, because nothing is connected yet — but known.
    assert.equal(loc.nodeOnline, false);
  });

  it("only offers an online storage-capable node for offload", () => {
    assert.equal(nodes.chooseStorageNode(), null);
    const { node } = onlineNode({ roles: { compute: true, storage: true } });
    assert.equal(nodes.chooseStorageNode(), node.id);
    nodes.markOffline(node.id);
    assert.equal(nodes.chooseStorageNode(), null);
  });
});
