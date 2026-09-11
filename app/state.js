/**
 * Shared mutable state — all live Maps, Sets, and plain-object stores.
 *
 * Route files import from here directly; server.js populates the plain-object
 * containers at startup via Object.assign() so they share the same reference.
 * ES-module live bindings mean every importer sees the mutated value.
 */

import { EventEmitter } from "events";

// ── In-memory job store ──────────────────────────────────────────────────────
export const jobs = Object.create(null);

// ── Persistent stores (populated by server.js at startup) ───────────────────
export const localJobStore = {};
export const localProfileStore = {};
export const membershipRequestStore = {};

// ── System settings (populated by server.js after loadSettings()) ────────────
export const sysSettings = {};

// ── Correction engine ────────────────────────────────────────────────────────
export const moduleSchemaCache = new Map();
export const activeCorrectionRuns = new Set();
export const engineBus = new EventEmitter();

// ── GEE OAuth2 state blobs (short-lived, keyed by `state` param) ─────────────
export const _geeOAuthStates = new Map();
{
  // Purge entries older than 10 minutes every 2 minutes
  const _i = setInterval(() => {
    const expire = Date.now() - 10 * 60 * 1000;
    for (const [k, v] of _geeOAuthStates) {
      if (v.createdAt < expire) _geeOAuthStates.delete(k);
    }
  }, 2 * 60 * 1000);
  _i.unref?.();
}

// ── GEE init tokens (one-use popup tokens, 3-min TTL) ───────────────────────
export const _geeInitTokens = new Map();
{
  const _ic = setInterval(() => {
    const expire = Date.now() - 3 * 60 * 1000;
    for (const [k, v] of _geeInitTokens) {
      if (v.createdAt < expire) _geeInitTokens.delete(k);
    }
  }, 60 * 1000);
  _ic.unref?.();
}

// ── Job persistence (debounce maps) ─────────────────────────────────────────
export const lastPersistAt = new Map();
export const pendingPersistTimers = new Map();
export const lastPersistSignature = new Map();

// ── Remote compute node state ────────────────────────────────────────────────
export const pendingRemoteOutputs = new Map(); // jobId → { localPath, nodeId }
export const pendingArchiveReads = new Map();
export const pendingRestoreWrites = new Map();

// ── Firebase token cache (populated by requireAuth on first verify) ──────────
export const firebaseTokenCache = { certs: null, expiresAt: 0 };

// ── Admin auth-log throttle ───────────────────────────────────────────────────
export const adminAuthLogState = new Map();

// ── Middleware request log ring buffer ───────────────────────────────────────
export const middlewareLogs = [];
export const MIDDLEWARE_LOG_LIMIT = 2000;

// ── Admin audit log ring buffer ─────────────────────────────────────────────
export const adminAuditLog = [];
export const ADMIN_AUDIT_LOG_LIMIT = 5000;

// ── Socket.IO instance (set by server.js after http server is created) ───────
export let io = null;
export function setIo(instance) { io = instance; }
