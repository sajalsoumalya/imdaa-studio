/**
 * Compute / storage node registry
 * ===============================
 * Lets a machine you own — a MacBook, a spare Linux box, a Windows desktop —
 * contribute processing power or disk to the VPS.
 *
 * WHY THE NODE DIALS OUT, ALWAYS.
 * A home machine sits behind NAT: the VPS can never open a connection to it.
 * So the node connects outward over Socket.IO and holds that connection open,
 * receiving work on it. This is the same model GitHub Actions and GitLab
 * runners use, and it means no port forwarding, no firewall rules, and no
 * inbound exposure of a personal machine.
 *
 * WHAT LIVES HERE.
 * The registry and the scheduling decision, both free of Express, Socket.IO and
 * the filesystem layout, so the parts most likely to be wrong — which node gets
 * a job, and whether a token is valid — are unit-testable without a server.
 * Transport and job relay live in server.js.
 *
 * TOKENS ARE STORED HASHED. Enrolment returns the plaintext token exactly once;
 * only an HMAC of it is persisted. A leaked registry therefore cannot be used
 * to impersonate a node, the same reasoning as password storage.
 *
 * PERSISTENCE IS INJECTED. This module never touches the filesystem: the caller
 * supplies { load, save } so the registry lives wherever the deployment keeps
 * its state (here: the Firebase Realtime Database). That matters because the
 * container disk is ephemeral — a disk-backed registry would silently reset on
 * every redeploy, invalidating every enrolled node's token and orphaning every
 * offloaded file in `locations`.
 */

import { createHmac, randomBytes, timingSafeEqual } from "crypto";

const NODE_ROLES = ["compute", "storage"];

// A node that has not been heard from in this long is treated as gone and its
// in-flight work is re-queued. Generous relative to the agent's heartbeat
// because a laptop lid closing should not orphan a job that is nearly done —
// but short enough that a dead node does not hold a queue slot for long.
export const NODE_OFFLINE_AFTER_MS = 90_000;

export const DEFAULT_NODE_POLICY = {
  // Master switch. Off = every job runs on the VPS, exactly as before nodes
  // existed.
  enabled: true,

  // Uploaded archives must travel VPS -> node -> back. On typical residential
  // upstream that is slower than simply converting on the VPS, so archives
  // above this size stay local. Downloads (ERA5/CMIP6) are exempt: the node
  // fetches from Copernicus directly and returns only the small CSV, which is
  // the case where a home machine is genuinely faster.
  //
  // Set to 0 to force everything to nodes regardless of transfer cost.
  localArchiveThresholdBytes: 1024 * 1024 * 1024, // 1 GB

  // Job kinds a node may run at all.
  allowedKinds: ["convert", "peek", "download"],
};

let store = { nodes: {}, policy: { ...DEFAULT_NODE_POLICY }, locations: {} };
let persistence = null;
let secret = "";
let logger = console;

// Live connection state. Deliberately NOT persisted: "online" is a property of
// this process's open sockets, and a restart means nothing is connected.
const runtime = new Map(); // nodeId -> { socketId, capabilities, activeJobs:Set, lastSeenAt }

/**
 * @param {object} opts
 * @param {{load: () => Promise<object|null>, save: (store: object) => any}} opts.persistence
 *   Durable store adapter. `load` returns the persisted registry (or null when
 *   none exists yet); `save` persists the whole registry.
 */
export async function initNodes({ persistence: adapter, secret: hmacSecret, logger: log } = {}) {
  persistence = adapter || null;
  secret = hmacSecret || "";
  logger = log || console;

  // Reset before loading. load() is a no-op when nothing is persisted, so
  // without this an init against a fresh store would silently inherit the
  // previous registry and — worse — the previous policy, meaning a
  // disabled-nodes setting could outlive the store it came from.
  store = { nodes: {}, policy: { ...DEFAULT_NODE_POLICY }, locations: {} };
  runtime.clear();

  await load();
  return { nodeCount: Object.keys(store.nodes).length };
}

async function load() {
  if (!persistence?.load) return;
  try {
    const raw = await persistence.load();
    if (!raw) return;
    store = {
      nodes: raw?.nodes && typeof raw.nodes === "object" ? raw.nodes : {},
      policy: { ...DEFAULT_NODE_POLICY, ...(raw?.policy || {}) },
      // Where offloaded files live. Persisted because losing this map would
      // orphan every cold file — the bytes exist on a node but nothing knows.
      locations: raw?.locations && typeof raw.locations === "object" ? raw.locations : {},
    };
  } catch (err) {
    logger.error?.(`[NODES] Failed to load registry: ${err.message}`);
  }
}

function save() {
  if (!persistence?.save) return;
  try {
    // The adapter owns serialization and error reporting; a rejected promise
    // here must not take down the caller mid-mutation.
    Promise.resolve(persistence.save(store)).catch((err) => {
      logger.error?.(`[NODES] Failed to persist registry: ${err.message}`);
    });
  } catch (err) {
    logger.error?.(`[NODES] Failed to persist registry: ${err.message}`);
  }
}

/** HMAC rather than a bare hash so a stolen registry cannot be brute-forced offline without the server secret. */
export function hashNodeToken(token) {
  return createHmac("sha256", secret).update(String(token)).digest("hex");
}

function normalizeRoles(raw) {
  const roles = {};
  for (const role of NODE_ROLES) roles[role] = Boolean(raw?.[role]);
  // A node that does nothing is a configuration mistake, not a valid state.
  if (!roles.compute && !roles.storage) roles.compute = true;
  return roles;
}

export function createNode({ name, roles, concurrency, allowCustomModules } = {}) {
  const id = `node_${randomBytes(8).toString("hex")}`;
  // 32 bytes: this is a bearer credential granting job execution, so it is
  // sized like a session secret rather than an API key a human retypes.
  const token = randomBytes(32).toString("hex");

  const node = {
    id,
    name: String(name || "").trim().slice(0, 64) || id,
    roles: normalizeRoles(roles),
    concurrency: clampConcurrency(concurrency),
    enabled: true,
    // Correction modules can be user-supplied when ALLOW_CUSTOM_MODULE_UPLOADS
    // is on. Running those on a personal machine means executing someone
    // else's Python on your laptop, so it is opt-in per node and off here.
    allowCustomModules: allowCustomModules === true,
    tokenHash: hashNodeToken(token),
    createdAt: Date.now(),
    lastSeenAt: null,
    platform: null,
    capabilities: null,
  };

  store.nodes[id] = node;
  save();
  // Plaintext token is returned exactly once and never stored.
  return { node: publicNode(node), token };
}

function clampConcurrency(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(32, Math.round(n));
}

export function updateNode(id, patch = {}) {
  const node = store.nodes[id];
  if (!node) return null;

  if (patch.name !== undefined) node.name = String(patch.name).trim().slice(0, 64) || node.id;
  if (patch.roles !== undefined) node.roles = normalizeRoles(patch.roles);
  if (patch.concurrency !== undefined) node.concurrency = clampConcurrency(patch.concurrency);
  if (patch.enabled !== undefined) node.enabled = patch.enabled !== false;
  if (patch.allowCustomModules !== undefined) node.allowCustomModules = patch.allowCustomModules === true;

  save();
  return publicNode(node);
}

export function deleteNode(id) {
  if (!store.nodes[id]) return false;
  delete store.nodes[id];
  runtime.delete(id);
  save();
  return true;
}

/**
 * Resolve a presented token to a node.
 *
 * Compared in constant time: a plain === leaks how many leading characters
 * matched, which is enough to reconstruct a valid hash one byte at a time.
 */
export function authenticateNode(token) {
  if (!token || typeof token !== "string") return null;
  const presented = Buffer.from(hashNodeToken(token), "hex");

  for (const node of Object.values(store.nodes)) {
    const stored = Buffer.from(String(node.tokenHash || ""), "hex");
    if (stored.length !== presented.length) continue;
    if (timingSafeEqual(stored, presented)) {
      return node.enabled ? node : null;
    }
  }
  return null;
}

export function markOnline(id, { socketId, platform, capabilities } = {}) {
  const node = store.nodes[id];
  if (!node) return null;

  node.lastSeenAt = Date.now();
  if (platform) node.platform = String(platform).slice(0, 64);
  if (capabilities) node.capabilities = capabilities;
  save();

  runtime.set(id, {
    socketId,
    capabilities: capabilities || null,
    activeJobs: runtime.get(id)?.activeJobs || new Set(),
    lastSeenAt: Date.now(),
  });
  return publicNode(node);
}

export function markOffline(id) {
  const live = runtime.get(id);
  // The caller re-queues these; returning them is how it learns what was lost.
  const orphaned = live ? [...live.activeJobs] : [];
  runtime.delete(id);
  return orphaned;
}

export function heartbeat(id) {
  const live = runtime.get(id);
  if (!live) return false;
  live.lastSeenAt = Date.now();
  const node = store.nodes[id];
  if (node) node.lastSeenAt = Date.now();
  return true;
}

export function isOnline(id) {
  const live = runtime.get(id);
  if (!live) return false;
  return Date.now() - live.lastSeenAt <= NODE_OFFLINE_AFTER_MS;
}

/** Nodes whose heartbeat has lapsed — the caller marks them offline and re-queues. */
export function findStaleNodes() {
  const stale = [];
  for (const [id, live] of runtime) {
    if (Date.now() - live.lastSeenAt > NODE_OFFLINE_AFTER_MS) stale.push(id);
  }
  return stale;
}

export function assignJob(nodeId, jobId) {
  const live = runtime.get(nodeId);
  if (!live) return false;
  live.activeJobs.add(jobId);
  return true;
}

export function releaseJob(nodeId, jobId) {
  runtime.get(nodeId)?.activeJobs.delete(jobId);
}

export function getSocketId(nodeId) {
  return runtime.get(nodeId)?.socketId || null;
}

export function findNodeByJob(jobId) {
  for (const [id, live] of runtime) {
    if (live.activeJobs.has(jobId)) return id;
  }
  return null;
}

export function getPolicy() {
  return { ...store.policy };
}

export function setPolicy(patch = {}) {
  const next = { ...store.policy };
  if (patch.enabled !== undefined) next.enabled = patch.enabled !== false;
  if (patch.localArchiveThresholdBytes !== undefined) {
    const n = Number(patch.localArchiveThresholdBytes);
    // 0 is meaningful: "send everything to nodes regardless of transfer cost".
    next.localArchiveThresholdBytes = Number.isFinite(n) && n >= 0 ? Math.round(n) : next.localArchiveThresholdBytes;
  }
  if (Array.isArray(patch.allowedKinds)) {
    next.allowedKinds = patch.allowedKinds.filter((k) => typeof k === "string");
  }
  store.policy = next;
  save();
  return getPolicy();
}

/** Registry entry without the token hash — safe to send to the admin panel. */
function publicNode(node) {
  if (!node) return null;
  const live = runtime.get(node.id);
  const { tokenHash, ...rest } = node;
  return {
    ...rest,
    online: isOnline(node.id),
    activeJobs: live ? live.activeJobs.size : 0,
    liveCapabilities: live?.capabilities || node.capabilities || null,
  };
}

export function listNodes() {
  return Object.values(store.nodes)
    .map(publicNode)
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
}

export function getNode(id) {
  return publicNode(store.nodes[id]);
}

/**
 * Decide where a job should run.
 *
 * Returns a node id, or null meaning "run it on the VPS". Null is always a
 * valid answer and is the answer whenever anything is uncertain — the VPS path
 * is the one that has always worked, so it is the safe default rather than a
 * failure case.
 *
 * `inputBytes` matters only for work whose input lives ON the VPS. A download
 * job fetches from Copernicus directly, so its input never crosses our link and
 * the size threshold does not apply to it.
 */
export function chooseNode({ kind, inputBytes = 0, transfersInput = true } = {}) {
  const policy = store.policy;
  if (!policy.enabled) return null;
  if (kind && !policy.allowedKinds.includes(kind)) return null;

  // Sending a large archive over a home uplink and back is usually slower than
  // just converting it here. Threshold 0 disables the check entirely.
  if (
    transfersInput &&
    policy.localArchiveThresholdBytes > 0 &&
    Number(inputBytes) > policy.localArchiveThresholdBytes
  ) {
    return null;
  }

  const candidates = Object.values(store.nodes).filter((node) => {
    if (!node.enabled || !node.roles.compute) return false;
    if (!isOnline(node.id)) return false;
    const live = runtime.get(node.id);
    return live.activeJobs.size < node.concurrency;
  });

  if (!candidates.length) return null;

  // Least loaded by proportion of its own capacity, so a 8-slot desktop is
  // preferred over a 1-slot laptop that is already busy. Cores break ties.
  candidates.sort((a, b) => {
    const loadA = runtime.get(a.id).activeJobs.size / a.concurrency;
    const loadB = runtime.get(b.id).activeJobs.size / b.concurrency;
    if (loadA !== loadB) return loadA - loadB;
    return (b.capabilities?.cores || 0) - (a.capabilities?.cores || 0);
  });

  return candidates[0].id;
}

/** Online nodes that accepted the storage role — used by the Phase 5 cold tier. */
export function listStorageNodes() {
  return Object.values(store.nodes)
    .filter((n) => n.enabled && n.roles.storage && isOnline(n.id))
    .map(publicNode);
}

// ── Cold tier (Phase 5) ───────────────────────────────────────────────────
// A storage node holds a COLD COPY of files the VPS has offloaded. It is never
// the only copy of something a user can request without warning: the VPS always
// keeps the metadata, so the file list stays complete even when every node is
// asleep, and a request for an offline file gets an explicit "archived, node
// offline" answer rather than a 404 that reads as data loss.

/** Record where a file physically lives. Metadata always stays on the VPS. */
export function setFileLocation(key, location) {
  store.locations = store.locations || {};
  if (!location || location.type === "local") {
    delete store.locations[key];
  } else {
    store.locations[key] = { ...location, at: Date.now() };
  }
  save();
  return getFileLocation(key);
}

/**
 * Where a file lives.
 *
 * Returns a `local` record for anything unknown. That default matters: an
 * unrecognised key must resolve to "look on this server", never to "assume it
 * is on some node", or a bookkeeping gap would make a present file unreachable.
 */
export function getFileLocation(key) {
  const rec = store.locations?.[key];
  if (!rec) return { type: "local" };
  const node = store.nodes[rec.nodeId];
  return {
    ...rec,
    nodeName: node?.name || rec.nodeId,
    nodeOnline: node ? isOnline(rec.nodeId) : false,
    // A node that has been revoked cannot serve anything, and saying so is
    // better than reporting it merely offline forever.
    nodeMissing: !node,
  };
}

export function listFileLocations() {
  return Object.entries(store.locations || {}).map(([key, rec]) => ({ key, ...getFileLocation(key) }));
}

/** Pick a storage node with the storage role, online, for offloading. */
export function chooseStorageNode() {
  const candidates = listStorageNodes();
  return candidates.length ? candidates[0].id : null;
}

/** Test seam: drop all in-memory connection state without touching the registry. */
export function __resetRuntime() {
  runtime.clear();
}
