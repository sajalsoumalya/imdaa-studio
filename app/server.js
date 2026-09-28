/**
 * NetCDF Studio — Express API Server
 * =====================================
 * Browser PWA → Express API → Python worker
 *
 * The server is the source of truth for:
 * - job ownership / authorization
 * - live progress updates
 * - file inventory for Requests + Files tabs
 * - cleanup / cancellation lifecycle
 */

import express from "express";
import cors from "cors";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import helmet from "helmet";
import compression from "compression";
import cookieSession from "cookie-session";
import * as multerPkg from "multer";
import { createServer } from "http";
import { Server } from "socket.io";
import { v4 as uuidv4 } from "uuid";
import pino from "pino";
import path from "path";
import fs from "fs";
import os from "os";
import readline from "readline";
import zlib from "zlib";
import { fileURLToPath } from "url";
import admin from "firebase-admin";
import { spawn, spawnSync } from "child_process";
import { EventEmitter } from "events";
import {
  createVerify,
  createHmac,
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from "crypto";
import { updateEta, resetEta } from "./eta.js";
import {
  initQueue,
  enqueue,
  isQueueEnabled,
  getQueuePosition,
  isJobPending,
  removeIfWaiting,
  shutdownQueue,
} from "./queue.js";
import * as nodeRegistry from "./nodes.js";
import { middlewareLogs, MIDDLEWARE_LOG_LIMIT, adminAuditLog, ADMIN_AUDIT_LOG_LIMIT } from "./state.js";
import {
  ADMIN_EMAILS, S3_ENABLED, S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY,
  S3_BUCKET, S3_REGION, S3_FORCE_PATH_STYLE, S3_BUCKET_QUOTA_BYTES,
  STORAGE_ROOT, GLOBAL_DIR, SETTINGS_DIR, MODULES_DIR, PYTHON_TEMP_DIR,
} from "./config.js";
import { createStorage } from "./storage-backend.js";

// ── S3 direct-upload client (created early so multer-s3 storage can use it) ──
let _multerS3Module = null;
let _uploadS3Client = null;
if (S3_ENABLED) {
  // Security: Validate S3 credentials are not hardcoded or empty
  if (!S3_ACCESS_KEY || !S3_SECRET_KEY) {
    console.error("FATAL: S3_ENABLED but S3_ACCESS_KEY or S3_SECRET_KEY is missing");
    console.error("Set S3_ACCESS_KEY and S3_SECRET_KEY environment variables");
    process.exit(1);
  }

  // Security: Warn if credentials appear to be hardcoded in source
  if (S3_ACCESS_KEY.startsWith("AKIA") && S3_SECRET_KEY.length < 40) {
    console.warn("⚠️  WARNING: S3_SECRET_KEY appears to be hardcoded or too short");
    console.warn("   Use environment variables for credentials");
  }

  const { S3Client } = await import("@aws-sdk/client-s3");
  _uploadS3Client = new S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION,
    forcePathStyle: S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: S3_ACCESS_KEY, secretAccessKey: S3_SECRET_KEY },
  });
  _multerS3Module = (await import("multer-s3")).default;

  console.log(`[S3] Client initialized for bucket: ${S3_BUCKET}`);
  console.log(`[S3] Endpoint: ${S3_ENDPOINT}`);
  console.log(`[S3] Region: ${S3_REGION}`);
}

/**
 * @typedef {Object} StoragePaths
 * @property {string} root
 * @property {string} uploads
 * @property {string} processed
 * @property {string} corrected
 * @property {string} datasets
 */

/**
 * @typedef {Object} DatasetPaths
 * @property {string} root
 * @property {string} meta
 * @property {string} source
 * @property {string} processed
 * @property {string} corrections
 */

/**
 * @typedef {Object} UserPolicy
 * @property {string} status - ACTIVE | SUSPENDED | REVIEW | PENDING
 * @property {string} role - user | admin
 * @property {string} subscription - NONE | PRO | MAX | ENTERPRISE
 * @property {number} storageLimit - bytes
 * @property {number} threadLimit - max threads
 * @property {MembershipSnapshot} membership
 */

/**
 * @typedef {Object} MembershipSnapshot
 * @property {string} state - NONE | PENDING | ACTIVE | EXPIRED | DECLINED | CANCELLED | DISCUSSION
 * @property {boolean} isActive
 * @property {boolean} canProcess
 * @property {boolean} needsSelection
 * @property {boolean} isPending
 * @property {string} planId
 * @property {string} label
 * @property {string} requestId
 * @property {number} requestedAt
 * @property {number} approvedAt
 * @property {number} expiresAt
 * @property {string} priceLabel
 * @property {string} requestedPlanId
 * @property {string} requestedPlanLabel
 * @property {boolean} discussionRequired
 * @property {Object|null} plan
 */

/**
 * @typedef {Object} Job
 * @property {string} id
 * @property {string} uid
 * @property {string} authType
 * @property {string|null} deviceId
 * @property {string} filename
 * @property {string} outputFilename
 * @property {string} status - uploaded | queued | peeking | peeked | converting | done | error | cancelled | interrupted
 * @property {string} mode - online
 * @property {number} timestamp
 * @property {number} updatedAt
 * @property {number} percent
 * @property {number} done
 * @property {number} total
 * @property {number} size - CSV file size in bytes
 * @property {number} threads
 * @property {string[]} errors
 * @property {string[]} columns
 * @property {string[]} variants
 * @property {Object[]|null} peekRows
 * @property {string[]} diagnosticCols
 * @property {string|null} sourceJobId
 * @property {string|null} runId
 * @property {string[]} files
 * @property {CorrectionMeta|null} correctionMeta
 * @property {Object[]} spatialFilters
 * @property {number} distanceThreshold
 * @property {Object[]} zipFiles
 * @property {Object[]} allZips
 * @property {string} uploadName
 * @property {string} uploadExt
 * @property {number} uploadSize
 * @property {string} outputPath
 * @property {string} datasetId
 */

/**
 * @typedef {Object} CorrectionMeta
 * @property {string|null} sourceBucket
 * @property {string} sourceStorageName
 * @property {string} sourceDisplayName
 * @property {string} sourceJobId
 * @property {string} sourceArchiveName
 * @property {string} sourceArchiveStorageName
 * @property {string} parentProcessedStorageName
 * @property {string} variableHeader
 * @property {string} moduleId
 * @property {string} moduleLabel
 * @property {string} frequency
 * @property {string} outputPrefix
 * @property {Object[]} aggregations
 */

/**
 * @typedef {Object} FileInventoryItem
 * @property {string} id
 * @property {string} bucket - uploads | processed | corrected | datasets
 * @property {string} kind
 * @property {string} storageName
 * @property {string} filename
 * @property {string} outputFilename
 * @property {string} sourceFilename
 * @property {string} archiveStorageName
 * @property {string} archiveFilename
 * @property {string} status
 * @property {number} percent
 * @property {number} timestamp
 * @property {number} updatedAt
 * @property {number} size
 * @property {number} zipSize
 * @property {number} csvSize
 * @property {number} totalSize
 * @property {boolean} hasZip
 * @property {boolean} hasCsv
 * @property {string|null} runId
 * @property {Object[]} allZips
 * @property {string|null} relatedJobId
 * @property {string[]} files
 * @property {CorrectionMeta|null} correctionMeta
 * @property {string} downloadUrl
 * @property {string|null} previewUrl
 * @property {string} deleteUrl
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

// Crash-safe file write: serialize to a sibling temp file, fsync it, then
// rename over the target. rename(2) is atomic within a filesystem, so a crash,
// a full disk, or a concurrent reader mid-write can never observe a truncated
// file — the previous good copy stays intact until the new one is complete.
// Every long-lived store (jobs, profiles, memberships, settings, credentials,
// dataset meta) goes through this; a torn write to any of them used to mean
// silent, permanent data loss.
function atomicWriteFileSync(filePath, data, options = {}) {
  const dir = path.dirname(filePath);
  const buf = Buffer.isBuffer(data)
    ? data
    : Buffer.from(String(data), options.encoding || "utf8");
  const tmp = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
  );
  const fd = fs.openSync(tmp, "w", options.mode ?? 0o666);
  try {
    let off = 0;
    while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { }
    throw err;
  }
  // openSync's mode is umask-masked and only applies on create, so pin it
  // explicitly for secret files (the credentials store needs 0o600).
  if (options.mode != null) {
    try { fs.chmodSync(filePath, options.mode); } catch { }
  }
}

// ── Production-Safe Error Helper ───────────────────────────────────────────
/**
 * Sanitize error messages for production to avoid leaking internal details.
 * In development, return full error for debugging.
 */
function safeErrorMessage(error, fallback = "An error occurred") {
  if (process.env.NODE_ENV !== "production") {
    return error?.message || fallback;
  }
  // In production, return generic message and log the actual error
  console.error("[ERROR]", error?.message || error);
  return fallback;
}

// ── Global Server Secret ───────────────────────────────────────────────────
// SERVER_SECRET is mandatory for session signing, download tokens, and credential encryption.
// It must be set in all environments (development, staging, production).
if (!process.env.SERVER_SECRET) {
  console.error("FATAL: SERVER_SECRET environment variable is required.");
  console.error("Generate a secure secret with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"");
  console.error("Then set it in your .env file: SERVER_SECRET=<your-secret>");
  process.exit(1);
}
const SERVER_SECRET = process.env.SERVER_SECRET;

// ── Copernicus Climate Data Store ─────────────────────────────────────────
// Overridable so a deployment can point at the ADS or a mirror without a code
// change. The token itself is per-user and never lives in the environment of
// this process — only in the environment of the worker that needs it.
const CDS_API_URL = process.env.CDS_API_URL || "";

// Copernicus Licence v1.2 requires attribution wherever the data is shown or
// redistributed. Rendered in the dashboard and written into every ERA5 CSV, so
// a researcher who shares only the CSV still carries the attribution with it.
const COPERNICUS_ATTRIBUTION =
  "Generated using Copernicus Climate Change Service information " +
  `${new Date().getUTCFullYear()}. Neither the European Commission nor ECMWF ` +
  "is responsible for any use of the Copernicus information or data it contains.";

// ── Persistent Storage Config (The Ideal Way) ──────────────────────────────
// Mount candidates in preference order. /mnt/imdaa-storage is retained after
// the rename to NetCDF Studio because it is a REAL MOUNT on the running VPS:
// dropping it would silently relocate every existing user's files to an empty
// in-repo directory on the next deploy. New installs get the current name.
// Absolute origin a remote compute node can reach us on. Nodes live on other
// machines, so a relative path is meaningless to them — without this they
// cannot fetch job input or return output, and remote dispatch stays disabled.
const PUBLIC_BASE_URL = (() => {
  let raw = String(
    process.env.PUBLIC_BASE_URL ||
    (process.env.APP_DOMAIN ? `https://${process.env.APP_DOMAIN}` : "")
  ).replace(/\/+$/, "");
  // Ensure the value has a scheme so it is usable as an absolute URL origin.
  if (raw && !raw.match(/^https?:\/\//)) raw = `https://${raw}`;
  return raw;
})();

// Docs subdomain URL — used to rewrite %%DOC_URL%% placeholders in landing HTML.
const DOC_URL = process.env.DOC_DOMAIN
  ? `https://${process.env.DOC_DOMAIN}`
  : (process.env.APP_DOMAIN ? `https://docs.${process.env.APP_DOMAIN}` : "https://docs.netcdfstudio.soumalya.in");

// Google Earth Engine — server-managed via Firebase service account.
// No per-user OAuth; the server's own service account handles all GEE requests.

/**
 * Generates and ensures the existence of user-specific storage directories.
 * Legacy structure: storage/users/<UID>/{uploads,outputs,corrected}
 */
function getStoragePaths(uid) {
  if (!uid || typeof uid !== "string" || uid.includes("..") || uid.includes("/") || uid.includes("\\")) return null;
  const userRoot = path.join(STORAGE_ROOT, "users", uid);
  const paths = {
    root: userRoot,
    uploads: path.join(userRoot, "uploads"),
    processed: path.join(userRoot, "outputs"),
    corrected: path.join(userRoot, "corrected"),
    datasets: path.join(userRoot, "datasets"),
  };

  // When S3 is the backend, local dirs are not used — skip creation
  if (!S3_ENABLED) {
    Object.values(paths).forEach(p => {
      if (!fs.existsSync(p)) {
        try {
          fs.mkdirSync(p, { recursive: true });
        } catch (err) {
          if (err.code !== "EACCES") {
            console.error(`[STORAGE] Failed to create directory ${p}:`, err.message);
          }
        }
      }
    });
  }

  return paths;
}

// ── Dataset-Based Storage System ───────────────────────────────────────────
/**
 * New storage structure: storage/users/<UID>/datasets/<dataset-id>/
 *   meta.json        - relationships & metadata
 *   source/          - original uploads
 *   processed/      - converted outputs
 *   corrections/     - correction module outputs
 */

// ── Per-dataset async mutex (H-3) ───────────────────────────────────────────
// Serializes all read-modify-write operations on a dataset's meta.json.
// Without this, an async operation (e.g. deleteDatasetFile awaiting S3) can
// overlap with a sync one (addFileToDataset), and the last writer wins —
// losing the other's changes.
//
// Usage:
//   return withDatasetLock(uid, datasetId, async () => { /* read / mutate / write */ });
//
const _datasetLocks = new Map();
function withDatasetLock(uid, datasetId, fn) {
  const key = `${uid}:${datasetId}`;
  // Build a serial chain: this fn runs only after the previous holder resolves.
  const prev = _datasetLocks.get(key) || Promise.resolve();
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  _datasetLocks.set(key, barrier);
  const result = prev.then(fn).catch(fn);          // run fn; propagate error to caller
  result.finally(() => {
    release();                                       // unblock the next waiter
    if (_datasetLocks.get(key) === barrier) _datasetLocks.delete(key);
  });
  return result;
}

function getDatasetPaths(uid, datasetId) {
  if (!uid || !datasetId) return null;
  // Validate datasetId format to prevent path traversal
  if (typeof datasetId !== "string" || datasetId.includes("..") || datasetId.includes("/") || datasetId.includes("\\")) {
    console.error(`[SECURITY] Attempted path traversal in datasetId: ${datasetId}`);
    return null;
  }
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

/**
 * Check if local filesystem operations are allowed.
 * In S3 mode, all files should be stored in S3 bucket - no local directories needed.
 * Returns true only when S3 is NOT enabled (i.e., local storage mode).
 */
function isLocalStorageMode() {
  return !fileBackend?.isS3;
}

/**
 * Ensure directories exist ONLY in local storage mode.
 * In S3 mode, this is a no-op - files go directly to S3 bucket.
 * Safe to call from any code path that might touch local filesystem.
 */
function safeMkdir(dirPath) {
  if (!isLocalStorageMode()) return;
  if (!fs.existsSync(dirPath)) {
    try {
      fs.mkdirSync(dirPath, { recursive: true });
    } catch (err) {
      if (err.code !== "EACCES") {
        console.error(`[STORAGE] Failed to create directory ${dirPath}:`, err.message);
      }
    }
  }
}

/**
 * Load dataset meta from disk; fall back to Firebase when in S3 mode and the
 * local file is absent. If the meta is fetched from Firebase it is written
 * back to disk so the rest of the caller can treat it as a normal local file.
 * Returns null when the dataset does not exist in either store.
 */
async function loadDatasetMeta(uid, datasetId, paths) {
  if (fs.existsSync(paths.meta)) {
    try { return JSON.parse(fs.readFileSync(paths.meta, "utf8")); } catch { /* fall through */ }
  }
  if (!fileBackend?.isS3) return null;
  const remote = await readDatasetMetaFromFirebase(uid, datasetId);
  if (!remote) return null;
  // In S3 mode, we do NOT create local directories - metadata lives in Firebase only
  // Local file creation is skipped in pure S3 mode
  if (!fileBackend?.isS3) {
    try {
      [paths.source, paths.processed, paths.corrections].forEach(d => {
        if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
      });
      atomicWriteFileSync(paths.meta, JSON.stringify(remote, null, 2));
    } catch { /* best-effort; mutating operations will create as needed */ }
  }
  return remote;
}

/**
 * Create a new dataset for an uploaded file
 */
function createDataset(uid, uploadFilename, metadata = {}) {
  const datasetId = uuidv4();
  const paths = getDatasetPaths(uid, datasetId);

  // Create directory structure ONLY in local mode (not S3)
  ensureDatasetDirs(paths);

  // Create meta.json
  const meta = {
    id: datasetId,
    name: uploadFilename.replace(/\.\w+$/, ""),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    sourceFile: uploadFilename,
    files: { source: [uploadFilename], processed: [], corrections: [] },
    relationships: { sourceToProcessed: [], sourceToCorrections: [] },
    ...metadata
  };

  atomicWriteFileSync(paths.meta, JSON.stringify(meta, null, 2));
  mirrorDatasetMeta(uid, datasetId, meta);
  return { datasetId, paths, meta };
}

/**
 * Update dataset metadata (e.g., after processing or correction)
 */
function updateDatasetMeta(uid, datasetId, updates) {
  return withDatasetLock(uid, datasetId, () => {
    const paths = getDatasetPaths(uid, datasetId);
    if (!fs.existsSync(paths.meta)) return null;

    const meta = JSON.parse(fs.readFileSync(paths.meta, "utf8"));
    const updated = { ...meta, ...updates, updatedAt: Date.now() };
    atomicWriteFileSync(paths.meta, JSON.stringify(updated, null, 2));
    mirrorDatasetMeta(uid, datasetId, updated);
    return updated;
  });
}

/**
 * Add file to dataset and update relationships.
 * Returns a Promise<meta|null> — await at every call site.
 */
function addFileToDataset(uid, datasetId, fileType, filename) {
  return withDatasetLock(uid, datasetId, () => {
    const paths = getDatasetPaths(uid, datasetId);
    if (!fs.existsSync(paths.meta)) return null;

    const meta = JSON.parse(fs.readFileSync(paths.meta, "utf8"));
    if (!meta.files[fileType]) meta.files[fileType] = [];
    if (!meta.files[fileType].includes(filename)) {
      meta.files[fileType].push(filename);
    }
    meta.updatedAt = Date.now();

    // Update relationships
    if (fileType === "processed" && meta.sourceFile) {
      meta.relationships.sourceToProcessed.push({
        source: meta.sourceFile,
        output: filename,
        type: "conversion"
      });
    } else if (fileType === "corrections" && meta.sourceFile) {
      meta.relationships.sourceToCorrections.push({
        source: meta.sourceFile,
        correction: filename,
        type: "correction"
      });
    }

    atomicWriteFileSync(paths.meta, JSON.stringify(meta, null, 2));
    mirrorDatasetMeta(uid, datasetId, meta);
    return meta;
  });
}

/**
 * Delete entire dataset (cascade delete - source + all derived files)
 */
async function deleteDataset(uid, datasetId) {
  const paths = getDatasetPaths(uid, datasetId);
  const localExists = fs.existsSync(paths.root);

  // In S3 mode the dataset root may not exist locally — still delete from S3.
  if (!localExists && !fileBackend?.isS3) return false;

  // Delete the remote objects first. If the bucket delete fails the dataset
  // must stay listed so the user can retry — deleting meta.json here would
  // report success while every object remains in storage.
  if (fileBackend?.isS3) {
    try {
      await fileBackend.deletePrefix(fileBackend.toKey(paths.root));
    } catch (err) {
      console.error(`[S3] Dataset delete failed for ${paths.root}: ${err.message}`);
      return { success: false, error: "Failed to delete the stored dataset. It is still available — please try again." };
    }
  }

  // Delete all local files in dataset
  if (localExists) {
    const dirs = [paths.source, paths.processed, paths.corrections];
    for (const dir of dirs) {
      if (fs.existsSync(dir)) {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          const filePath = path.join(dir, file);
          if (fs.statSync(filePath).isFile()) {
            fs.unlinkSync(filePath);
          }
        }
      }
    }

    if (fs.existsSync(paths.meta)) {
      fs.unlinkSync(paths.meta);
    }

    for (const dir of dirs) {
      if (fs.existsSync(dir)) {
        try { fs.rmdirSync(dir); } catch { /* ignore if not empty */ }
      }
    }

    try { fs.rmdirSync(paths.root); } catch { /* ignore */ }
  }

  deleteDatasetMetaFromFirebase(uid, datasetId);

  return { success: true };
}

/**
 * Delete source file from dataset - triggers cascade delete of all derived files
 */
async function deleteSourceFromDataset(uid, datasetId) {
  return withDatasetLock(uid, datasetId, async () => {
  const paths = getDatasetPaths(uid, datasetId);
  const meta = await loadDatasetMeta(uid, datasetId, paths);
  if (!meta) return { success: false, error: "Dataset not found" };
  const deletedFiles = [];

  // The stored objects must be gone before meta.json stops referencing them,
  // otherwise a delete reports success while the files stay in the bucket.
  // Any failure here returns before the metadata rewrite below, leaving the
  // dataset exactly as it was so the user can retry.
  try {
    // Delete source file.
    // deleteRemoteObject is a no-op when S3 is not configured.
    // deleteIfExists is a no-op when the local file is absent.
    // Both are called unconditionally so S3-only files are not skipped.
    if (meta.sourceFile) {
      const sourcePath = path.join(paths.source, meta.sourceFile);
      await deleteRemoteObject(sourcePath);
      deleteIfExists(sourcePath);
      deletedFiles.push(meta.sourceFile);
    }

    // Cascade delete: remove ALL processed files
    for (const processedFile of meta.files.processed) {
      const filePath = path.join(paths.processed, processedFile);
      await deleteRemoteObject(filePath);
      deleteIfExists(filePath);
      deletedFiles.push(processedFile);
    }

    // Cascade delete: remove ALL correction files
    for (const corrFile of meta.files.corrections) {
      const filePath = path.join(paths.corrections, corrFile);
      await deleteRemoteObject(filePath);
      deleteIfExists(filePath);
      deletedFiles.push(corrFile);
    }
  } catch (err) {
    console.error(`[S3] Source delete failed for dataset ${datasetId}: ${err.message}`);
    return {
      success: false,
      error: "Failed to delete the stored files. They are still available — please try again.",
    };
  }

  // Update meta to reflect deletion
  meta.files.source = [];
  meta.files.processed = [];
  meta.files.corrections = [];
  meta.relationships = { sourceToProcessed: [], sourceToCorrections: [] };
  meta.updatedAt = Date.now();
  atomicWriteFileSync(paths.meta, JSON.stringify(meta, null, 2));
  mirrorDatasetMeta(uid, datasetId, meta);

  return { success: true, deletedFiles };
  }); // end withDatasetLock
}

/**
 * Delete an individual file from a dataset (processed or correction)
 */
async function deleteDatasetFile(uid, datasetId, subfolder, filename) {
  // Input validation before acquiring the lock — no I/O, safe to do upfront.
  if (!isSafePathComponent(subfolder) || !isSafePathComponent(filename)) {
    return { success: false, error: "Invalid path component." };
  }
  if (subfolder !== "processed" && subfolder !== "corrections" && subfolder !== "source") {
    return { success: false, error: "Invalid subfolder. Use source, processed, or corrections." };
  }

  return withDatasetLock(uid, datasetId, async () => {
    const paths = getDatasetPaths(uid, datasetId);
    if (!paths) return { success: false, error: "Dataset not found" };
    const metaObj = await loadDatasetMeta(uid, datasetId, paths);
    if (!metaObj) return { success: false, error: "Dataset not found" };

    const filePath = path.join(paths[subfolder], filename);
    // In S3 mode the file may not exist locally — still attempt the remote
    // delete. Only short-circuit when there is genuinely nowhere to look.
    const localFileExists = fs.existsSync(filePath);
    if (!localFileExists && !fileBackend?.isS3) {
      return { success: false, error: "File not found." };
    }

    // Delete the stored object first. If the bucket delete fails we return
    // without touching meta.json, so the file stays listed and retryable.
    try {
      await deleteRemoteObject(filePath);
    } catch (err) {
      console.error(`[S3] Delete failed for ${filePath}: ${err.message}`);
      return {
        success: false,
        error: "Failed to delete the stored file. It is still available — please try again.",
      };
    }

    deleteIfExists(filePath);

    // Update meta to remove the file reference (metaObj was already loaded above)
    const meta = metaObj;
    if (subfolder === "processed" && meta.files.processed) {
      meta.files.processed = meta.files.processed.filter((f) => f !== filename);
    } else if (subfolder === "corrections" && meta.files.corrections) {
      meta.files.corrections = meta.files.corrections.filter((f) => f !== filename);
    } else if (subfolder === "source" && meta.files.source) {
      meta.files.source = meta.files.source.filter((f) => f !== filename);
      if (meta.sourceFile === filename) meta.sourceFile = null;
    }
    meta.updatedAt = Date.now();
    atomicWriteFileSync(paths.meta, JSON.stringify(meta, null, 2));
    mirrorDatasetMeta(uid, datasetId, meta);

    return { success: true, deletedFile: filename };
  }); // end withDatasetLock
}

/**
 * List all datasets for a user with their file counts
 */
function datasetMetaToSummary(id, meta) {
  return {
    id: meta.id || id,
    name: meta.name,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    sourceFile: meta.sourceFile,
    fileCount: (meta.files?.source?.length || 0) +
               (meta.files?.processed?.length || 0) +
               (meta.files?.corrections?.length || 0),
    hasSource: (meta.files?.source?.length || 0) > 0,
    hasProcessed: (meta.files?.processed?.length || 0) > 0,
    hasCorrections: (meta.files?.corrections?.length || 0) > 0
  };
}

async function listDatasets(uid) {
  const userPaths = getStoragePaths(uid);
  const hasLocalDir = userPaths.datasets && fs.existsSync(userPaths.datasets);

  if (hasLocalDir) {
    const datasetIds = fs.readdirSync(userPaths.datasets).filter(d => {
      try {
        return fs.statSync(path.join(userPaths.datasets, d)).isDirectory();
      } catch { return false; }
    });

    if (datasetIds.length > 0) {
      return datasetIds.map(id => {
        const metaPath = path.join(userPaths.datasets, id, "meta.json");
        if (!fs.existsSync(metaPath)) return { id, name: "Unknown", fileCount: 0 };
        try {
          return datasetMetaToSummary(id, JSON.parse(fs.readFileSync(metaPath, "utf8")));
        } catch {
          return { id, name: "Corrupted", fileCount: 0 };
        }
      });
    }
  }

  const fbData = await listDatasetMetaFromFirebase(uid);
  if (fbData && typeof fbData === "object") {
    return Object.entries(fbData).map(([id, meta]) => {
      try { return datasetMetaToSummary(id, meta); }
      catch { return { id, name: "Unknown", fileCount: 0 }; }
    });
  }

  return [];
}

/**
 * Generate deterministic filename for correction files
 * Same parameters = same filename = overwrites previous
 * Different parameters = different hash = new file (preserved)
 */
function generateCorrectionFilename(sourceName, moduleId, frequency, outputPrefix, inputIndices = []) {
  // Create hash from all parameters
  const params = [
    sourceName || "",
    moduleId || "",
    frequency || "hourly",
    outputPrefix || "Output",
    inputIndices.sort().join(",")
  ].join("|");

  const hash = createHash("md5").update(params).digest("hex").substring(0, 6);

  // Clean source name
  const baseName = (sourceName || "Output")
    .replace(/\.[^/.]+$/, "") // remove extension
    .replace(/[^a-zA-Z0-9]/g, "_"); // replace special chars

  // Clean module ID
  const cleanModule = (moduleId || "correction")
    .replace(/[^a-zA-Z0-9]/g, "");

  return `${baseName}_${cleanModule}_${frequency}_${hash}.csv`;
}

const FRONTEND_DIR = path.join(ROOT, "frontend");
const LANDING_DIR = path.join(FRONTEND_DIR, "landing");
const DASHBOARD_DIR = path.join(FRONTEND_DIR, "dashboard");
const ADMIN_DIR = path.join(FRONTEND_DIR, "admin");
const DOCS_DIR = path.join(FRONTEND_DIR, "docs");
const SHARED_DIR = path.join(FRONTEND_DIR, "shared");
const JOB_STORE_PATH = path.join(SETTINGS_DIR, "job-store.json");
const PROFILE_STORE_PATH = path.join(SETTINGS_DIR, "profile-store.json");
const SETTINGS_PATH = path.join(SETTINGS_DIR, "settings.json");
const MEMBERSHIP_REQUESTS_PATH = path.join(SETTINGS_DIR, "membership-requests.json");

// ── Settings (must be loaded before bootstrap functions) ──────────────────────

function isPopulatedJsonFile(filePath) {
  try {
    return fs.existsSync(filePath) && fs.readFileSync(filePath, "utf8").trim().length > 0;
  } catch {
    return false;
  }
}

const LOCAL_JOB_STORE_PRESENT = isPopulatedJsonFile(JOB_STORE_PATH);
const LOCAL_PROFILE_STORE_PRESENT = isPopulatedJsonFile(PROFILE_STORE_PATH);
const LOCAL_SETTINGS_STORE_PRESENT = isPopulatedJsonFile(SETTINGS_PATH);
const LOCAL_MEMBERSHIP_REQUESTS_PRESENT = isPopulatedJsonFile(MEMBERSHIP_REQUESTS_PATH);

const PYTHON_BIN = process.env.PYTHON_BIN || "python3";

// M-10: Warn if GEE OAuth env vars are missing (no runtime validation)
const GEE_CLIENT_ID = process.env.GEE_CLIENT_ID || "";
const GEE_CLIENT_SECRET = process.env.GEE_CLIENT_SECRET || "";
const GEE_REDIRECT_URI = process.env.GEE_REDIRECT_URI || "";
if (GEE_CLIENT_ID || GEE_CLIENT_SECRET || GEE_REDIRECT_URI) {
  // At least one is set; validate all three are present
  if (!GEE_CLIENT_ID || !GEE_CLIENT_SECRET || !GEE_REDIRECT_URI) {
    console.warn("⚠️  GEE OAuth partially configured: GEE_CLIENT_ID, GEE_CLIENT_SECRET, and GEE_REDIRECT_URI must all be set. GEE integration will be disabled.");
  }
}

// M-11: Startup check for PYTHON_BIN and worker files
const PYTHON_WORKER_ENTRY = path.join(ROOT, "python", "worker_entry.py");
const PYTHON_CONVERT = path.join(ROOT, "python", "convert.py");
if (!fs.existsSync(PYTHON_WORKER_ENTRY)) {
  console.error(`❌  Python worker entry not found: ${PYTHON_WORKER_ENTRY}. Job submission will fail.`);
}
if (!fs.existsSync(PYTHON_CONVERT)) {
  console.error(`❌  Python convert script not found: ${PYTHON_CONVERT}. Conversion jobs will fail.`);
}
(async () => {
  try {
    const { spawn } = await import("child_process");
    const check = spawn(PYTHON_BIN, ["--version"], { stdio: "ignore" });
    check.on("error", (err) => {
      console.error(`❌  PYTHON_BIN "${PYTHON_BIN}" not found or not executable. Job submission will fail: ${err.message}`);
    });
  } catch (e) {
    console.error(`❌  Failed to verify PYTHON_BIN: ${e.message}`);
  }
})();

const WORKER_PY = path.join(ROOT, "python", "worker_entry.py");
const MODULE_EXEC_PY = path.join(ROOT, "python", "execute_module.py");
const INSPECT_MODULE_PY = path.join(ROOT, "python", "inspect_module.py");
const USER_STORAGE_LIMIT = 10 * 1024 * 1024 * 1024; // 10 GB
const DEFAULT_THREAD_LIMIT = 4;
const DEFAULT_MEMBERSHIP_TERM_DAYS = 30;

// Absolute per-file ceiling wired into multer. This is a backstop, NOT the
// user-facing limit: multer fixes `limits.fileSize` at construction time and
// cannot vary it per request, so the real per-plan cap is enforced up front in
// enforceStorageQuota() from Content-Length — which rejects before a single
// byte is written to disk. No plan may exceed this.
const MAX_UPLOAD_BYTES_CEILING = 5 * 1024 * 1024 * 1024; // 5 GB

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

// Plan defaults. These are DEFAULTS only — the live values come from
// sysSettings.memberships.plans and are editable in the admin panel without a
// redeploy. This object is the source of truth for a fresh install and the
// fallback for any field an admin has not overridden.
//
// Sizing is bounded by the 100 GB VPS volume: with ~15 GB reserved for the OS,
// temp space and headroom, these tiers allow roughly 4 MAX + 5 PRO subscribers
// before storage is the binding constraint. Raising them without adding disk
// oversells the volume.
//
// `uploadLimit` caps a SINGLE upload request; `storageLimit` caps the account
// total. They are separate because a user can accumulate many small archives.

const DATA_SOURCE_REGISTRY = {
  upload:  { id: "upload",  label: "Upload Archive",    alwaysIncluded: true  },
  era5:    { id: "era5",    label: "ERA5 Reanalysis",   alwaysIncluded: false },
  cmip6:   { id: "cmip6",   label: "CMIP6 Projections", alwaysIncluded: false },
  aws:     { id: "aws",     label: "AWS Open Data",     alwaysIncluded: false },
  esgf:    { id: "esgf",    label: "ESGF Federation",   alwaysIncluded: false },
};
const ALL_SOURCE_IDS = Object.keys(DATA_SOURCE_REGISTRY);

const DEFAULT_MEMBERSHIP_CATALOG = {
  FREE: {
    id: "FREE",
    label: "Free Tier",
    headline: "Evaluate NetCDF Studio at no cost",
    description: "1.5 GB server storage with 1 processing thread, and uploads up to 500 MB. Enough for testing and small research projects. No credit card required.",
    storageLimit: Math.round(1.5 * GB),
    uploadLimit: 500 * MB,
    threadLimit: 1,
    monthlyPriceInr: 0,
    priceLabel: "Free",
    active: true,
    discussionRequired: false,
    allowedSources: ["upload"],
    sourceLimits: {},
  },
  PRO: {
    id: "PRO",
    label: "Pro Membership",
    headline: "Single-researcher monthly access",
    description: "10 GB server storage with 1 processing thread, and uploads up to 2 GB, for focused monthly archive work.",
    storageLimit: 10 * GB,
    uploadLimit: 2 * GB,
    threadLimit: 1,
    monthlyPriceInr: 1000,
    priceLabel: "Rs. 1000 / month",
    active: true,
    discussionRequired: false,
    allowedSources: ["upload", "era5"],
    sourceLimits: { era5: { maxYears: 5 } },
  },
  MAX: {
    id: "MAX",
    label: "Max Membership",
    headline: "Higher-capacity monthly research access",
    description: "20 GB server storage with 2 processing threads, and uploads up to 2 GB, for heavier recurring processing runs.",
    storageLimit: 20 * GB,
    uploadLimit: 2 * GB,
    threadLimit: 2,
    monthlyPriceInr: 2500,
    priceLabel: "Rs. 2500 / month",
    active: true,
    discussionRequired: false,
    allowedSources: ["upload", "era5", "cmip6", "aws", "esgf"],
    sourceLimits: { era5: { maxYears: 20 }, cmip6: { maxModels: 8 } },
  },
  ENTERPRISE: {
    id: "ENTERPRISE",
    label: "Enterprise Membership",
    headline: "Institutional or team onboarding",
    description: "Requires admin discussion for custom storage, thread allocation, billing, and operational support.",
    storageLimit: null,
    uploadLimit: null,
    threadLimit: null,
    monthlyPriceInr: null,
    priceLabel: "Discussion required",
    active: true,
    discussionRequired: true,
    allowedSources: ["upload", "era5", "cmip6", "aws", "esgf"],
    sourceLimits: null,
  },
  RESEARCHER: {
    id: "RESEARCHER",
    label: "Researcher Access",
    headline: "ESGF and ERA5 access for academic researchers",
    description: "10 GB server storage with 2 processing threads, uploads up to 2 GB, ERA5 and ESGF federation access. Designed for academic and institutional research workflows.",
    storageLimit: 10 * GB,
    uploadLimit: 2 * GB,
    threadLimit: 2,
    monthlyPriceInr: 1500,
    priceLabel: "Rs. 1500 / month",
    active: true,
    discussionRequired: true,
    allowedSources: ["upload", "era5", "esgf"],
    sourceLimits: { era5: { maxYears: 10 } },
  },
  DATA_ACCESS: {
    id: "DATA_ACCESS",
    label: "Data Access",
    headline: "AWS Open Data and upload-only access",
    description: "5 GB server storage with 1 processing thread, uploads up to 1 GB, AWS Open Data ERA5 access. For users who need public dataset downloads without full CMIP6 access.",
    storageLimit: 5 * GB,
    uploadLimit: 1 * GB,
    threadLimit: 1,
    monthlyPriceInr: 500,
    priceLabel: "Rs. 500 / month",
    active: true,
    discussionRequired: false,
    allowedSources: ["upload", "aws"],
    sourceLimits: {},
  },
};

// Load settings after default constants are initialized to avoid TDZ issues
const sysSettings = loadSettings();
const ALLOW_CUSTOM_MODULE_UPLOADS = process.env.ALLOW_CUSTOM_MODULE_UPLOADS === "true";
const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

const engineBus = new EventEmitter();
const moduleSchemaCache = new Map();
const MODULE_SCHEMA_CACHE_MAX = 50;
const activeCorrectionRuns = new Set();
// Guard against duplicate POST /api/convert for the same jobId.
const _activeConvertJobs = new Set();

// ── Firebase Admin Setup ──────────────────────────────────────────────────
let db = null;
let fileBackend = null; // initialized in server.listen callback via createStorage()
let serviceAccount = null;

try {
  const serviceAccountPath = path.join(__dirname, "firebase-service-key.json");
const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
try {
  if (serviceAccountRaw) {
    const parsed = JSON.parse(serviceAccountRaw);
    if (parsed.project_id && (parsed.private_key || parsed.client_email)) {
      serviceAccount = parsed;
    } else {
      console.warn("\u26a0\ufe0f FIREBASE_SERVICE_ACCOUNT_JSON missing required fields (project_id, private_key).");
    }
  } else if (fs.existsSync(serviceAccountPath)) {
    const parsed = JSON.parse(fs.readFileSync(serviceAccountPath, "utf8"));
    if (parsed.project_id && (parsed.private_key || parsed.client_email)) {
      serviceAccount = parsed;
    } else {
      console.warn("\u26a0\ufe0f firebase-service-key.json missing required fields.");
    }
  }
} catch (err) {
  console.warn("\u26a0\ufe0f Failed to parse Firebase service account:", err.message);
}

  if (serviceAccount) {
    // Service account loaded successfully - avoid logging sensitive details
    const databaseURL =
      process.env.FIREBASE_DATABASE_URL?.trim() ||
      serviceAccount.databaseURL ||
      serviceAccount.database_url ||
      `https://${serviceAccount.project_id}-default-rtdb.firebaseio.com`;
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      databaseURL,
    });
    db = admin.database();
    console.log(`[FIREBASE] Admin initialized (db: ${databaseURL}).`);

    try {
      const testRef = db.ref("_health_check");
      await testRef.set({ ts: Date.now(), boot: true });
      const snap = await testRef.once("value");
      if (snap.exists()) {
        console.log("[FIREBASE] RTDB write+read confirmed.");
      } else {
        console.error("[FIREBASE] RTDB: write succeeded but read returned empty. Check database URL and security rules.");
      }
    } catch (connErr) {
      console.error(`[FIREBASE] RTDB write test FAILED: ${connErr.message}`);
      console.error(`[FIREBASE] Current URL: ${databaseURL}`);
      console.error(`[FIREBASE] Find your RTDB URL at: https://console.firebase.google.com/project/${serviceAccount.project_id}/database`);
    }
  } else {
    console.warn("[FIREBASE] No service account found. Set FIREBASE_SERVICE_ACCOUNT_JSON env var. Data will NOT persist across deploys!");
  }
} catch (err) {
  console.warn("[FIREBASE] Init failed:", err.message);
}

const FIREBASE_ADMIN_READY = Boolean(db);
const firebaseTokenCache = {
  certs: null,
  expiresAt: 0,
};
const FIREBASE_STORE_PATHS = {
  profiles: "profiles",
  jobs: "jobs",
  membershipRequests: "membershipRequests",
  settings: "settings",
};
let firebaseMirrorQueue = Promise.resolve();
const ADMIN_AUTH_LOG_THROTTLE_MS = 60 * 1000;
const adminAuthLogState = new Map();

// Prune stale admin auth log entries every 10 minutes
function pruneAdminAuthLogState() {
  const cutoff = now() - ADMIN_AUTH_LOG_THROTTLE_MS * 2;
  for (const [key, ts] of adminAuthLogState) {
    if (ts < cutoff) adminAuthLogState.delete(key);
  }
}
setInterval(pruneAdminAuthLogState, 10 * 60 * 1000);

function clonePlain(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function shouldLogAdminAuthAttempt(uid, email) {
  const key = `${uid}:${email}`;
  const currentTime = now();
  const lastLoggedAt = Number(adminAuthLogState.get(key) || 0);
  if (currentTime - lastLoggedAt < ADMIN_AUTH_LOG_THROTTLE_MS) {
    return false;
  }
  adminAuthLogState.set(key, currentTime);
  return true;
}

function isObjectLike(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function replaceObjectContents(target, source) {
  Object.keys(target).forEach(key => delete target[key]);
  if (isObjectLike(source)) {
    Object.assign(target, source);
  }
}

async function readFirebaseStore(pathName) {
  if (!FIREBASE_ADMIN_READY) return null;
  const snap = await db.ref(pathName).once("value");
  return snap.exists() ? snap.val() : null;
}

function enqueueFirebaseMirror(task, label) {
  if (!FIREBASE_ADMIN_READY) {
    return Promise.resolve(false);
  }

  const runner = async () => {
    try {
      await task();
      return true;
    } catch (err) {
      console.warn(`⚠️  Firebase mirror failed for ${label}:`, err.message);
      return false;
    }
  };

  firebaseMirrorQueue = firebaseMirrorQueue.then(runner, runner);
  return firebaseMirrorQueue;
}

function mirrorStoreToFirebase(pathName, payload, label) {
  if (!FIREBASE_ADMIN_READY) return;
  void enqueueFirebaseMirror(() => db.ref(pathName).set(clonePlain(payload)), label);
}

function mirrorDatasetMeta(uid, datasetId, meta) {
  if (!FIREBASE_ADMIN_READY || !uid || !datasetId) return;
  void enqueueFirebaseMirror(
    () => db.ref(`datasets/${uid}/${datasetId}`).set(clonePlain(meta)),
    `dataset-meta:${datasetId}`
  );
}

function deleteDatasetMetaFromFirebase(uid, datasetId) {
  if (!FIREBASE_ADMIN_READY || !uid || !datasetId) return;
  void enqueueFirebaseMirror(
    () => db.ref(`datasets/${uid}/${datasetId}`).remove(),
    `dataset-meta-delete:${datasetId}`
  );
}

function mirrorRegionMeta(uid, regionId, meta) {
  if (!FIREBASE_ADMIN_READY || !uid || !regionId) return;
  void enqueueFirebaseMirror(
    () => db.ref(`regions/${uid}/${regionId}`).set(clonePlain(meta)),
    `region-meta:${regionId}`
  );
}

function deleteRegionMetaFromFirebase(uid, regionId) {
  if (!FIREBASE_ADMIN_READY || !uid || !regionId) return;
  void enqueueFirebaseMirror(
    () => db.ref(`regions/${uid}/${regionId}`).remove(),
    `region-meta-delete:${regionId}`
  );
}

async function readDatasetMetaFromFirebase(uid, datasetId) {
  if (!FIREBASE_ADMIN_READY || !uid || !datasetId) return null;
  try {
    const snap = await db.ref(`datasets/${uid}/${datasetId}`).once("value");
    return snap.exists() ? snap.val() : null;
  } catch { return null; }
}

async function readRegionMetaFromFirebase(uid, regionId) {
  if (!FIREBASE_ADMIN_READY || !uid || !regionId) return null;
  try {
    const snap = await db.ref(`regions/${uid}/${regionId}`).once("value");
    return snap.exists() ? snap.val() : null;
  } catch { return null; }
}

async function listDatasetMetaFromFirebase(uid) {
  if (!FIREBASE_ADMIN_READY || !uid) return null;
  try {
    const snap = await db.ref(`datasets/${uid}`).once("value");
    return snap.exists() ? snap.val() : null;
  } catch { return null; }
}

async function listRegionMetaFromFirebase(uid) {
  if (!FIREBASE_ADMIN_READY || !uid) return null;
  try {
    const snap = await db.ref(`regions/${uid}`).once("value");
    return snap.exists() ? snap.val() : null;
  } catch { return null; }
}

function loadLocalJobStore() {
  try {
    if (!fs.existsSync(JOB_STORE_PATH)) {
      return {};
    }
    const raw = fs.readFileSync(JOB_STORE_PATH, "utf8");
    return raw.trim() ? JSON.parse(raw) : {};
  } catch (err) {
    console.warn("⚠️  Failed to load local job store:", err.message);
    return {};
  }
}

function bytesFromGigabytes(gigabytes) {
  const numeric = Number(gigabytes);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 0;
  }
  return Math.round(numeric * (1024 ** 3));
}

function gigabytesFromBytes(bytes) {
  const numeric = Number(bytes);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  return Number((numeric / (1024 ** 3)).toFixed(1));
}

function normalizeMembershipPlanId(raw) {
  const value = String(raw || "").trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(DEFAULT_MEMBERSHIP_CATALOG, value) ? value : null;
}

function normalizeAllowedSources(raw, fallback) {
  if (!Array.isArray(raw) || raw.length === 0) return fallback;
  const valid = raw.map(s => String(s).trim().toLowerCase()).filter(s => ALL_SOURCE_IDS.includes(s));
  if (!valid.includes("upload")) valid.unshift("upload");
  return valid;
}

function normalizeSourceLimits(raw, fallback) {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object") return fallback ?? {};
  const out = {};
  for (const sourceId of ALL_SOURCE_IDS) {
    if (!raw[sourceId] || typeof raw[sourceId] !== "object") continue;
    const entry = {};
    for (const [k, v] of Object.entries(raw[sourceId])) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) entry[k] = Math.round(n);
    }
    if (Object.keys(entry).length > 0) out[sourceId] = entry;
  }
  return out;
}

function normalizeMembershipPlanRecord(planId, rawPlan = {}) {
  const normalizedId = normalizeMembershipPlanId(planId) || "PRO";
  const fallback = DEFAULT_MEMBERSHIP_CATALOG[normalizedId];
  const parsedStorageLimit = Number(rawPlan.storageLimit);
  const parsedUploadLimit = Number(rawPlan.uploadLimit);
  const parsedThreadLimit = Number(rawPlan.threadLimit);
  const parsedMonthlyPrice = Number(rawPlan.monthlyPriceInr);

  return {
    id: normalizedId,
    label: cleanProfileText(rawPlan.label ?? fallback.label, 80) || fallback.label,
    headline: cleanProfileText(rawPlan.headline ?? fallback.headline, 160) || fallback.headline,
    description: cleanProfileMultiline(rawPlan.description ?? fallback.description, 400) || fallback.description,
    storageLimit: Number.isFinite(parsedStorageLimit) && parsedStorageLimit > 0
      ? Math.round(parsedStorageLimit)
      : fallback.storageLimit,
    uploadLimit: Number.isFinite(parsedUploadLimit) && parsedUploadLimit > 0
      ? Math.round(parsedUploadLimit)
      : fallback.uploadLimit ?? null,
    threadLimit: Number.isFinite(parsedThreadLimit) && parsedThreadLimit > 0
      ? Math.max(1, Math.min(32, Math.round(parsedThreadLimit)))
      : fallback.threadLimit,
    monthlyPriceInr: Number.isFinite(parsedMonthlyPrice) && parsedMonthlyPrice > 0
      ? Math.round(parsedMonthlyPrice)
      : fallback.monthlyPriceInr,
    priceLabel: cleanProfileText(rawPlan.priceLabel ?? fallback.priceLabel, 80) || fallback.priceLabel,
    active: rawPlan.active === false ? false : true,
    discussionRequired: rawPlan.discussionRequired === true || fallback.discussionRequired === true,
    allowedSources: normalizeAllowedSources(rawPlan.allowedSources, fallback.allowedSources),
    sourceLimits: normalizeSourceLimits(rawPlan.sourceLimits, fallback.sourceLimits),
  };
}

function normalizeMembershipSettings(rawSettings = {}) {
  const next = {
    units: Array.isArray(rawSettings.units) ? rawSettings.units : [],
    corrections: Array.isArray(rawSettings.corrections) ? rawSettings.corrections : [],
    memberships: {
      plans: {},
      config: {},
    },
  };

  const rawMemberships = rawSettings.memberships && typeof rawSettings.memberships === "object"
    ? rawSettings.memberships
    : {};
  const rawPlans = rawMemberships.plans && typeof rawMemberships.plans === "object"
    ? rawMemberships.plans
    : rawSettings.membershipPlans && typeof rawSettings.membershipPlans === "object"
      ? rawSettings.membershipPlans
      : {};

  Object.keys(DEFAULT_MEMBERSHIP_CATALOG).forEach(planId => {
    next.memberships.plans[planId] = normalizeMembershipPlanRecord(planId, rawPlans[planId] || {});
  });

  const rawConfig = rawMemberships.config && typeof rawMemberships.config === "object"
    ? rawMemberships.config
    : {};
  const parsedTermDays = Number(rawConfig.defaultTermDays);
  next.memberships.config = {
    paymentLink: String(rawConfig.paymentLink || process.env.PAYMENT_LINK || ""),
    defaultTermDays: Number.isFinite(parsedTermDays) && parsedTermDays > 0
      ? Math.min(3650, Math.round(parsedTermDays))
      : DEFAULT_MEMBERSHIP_TERM_DAYS,
  };

  return next;
}

function isPersistedJobRecord(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (
      typeof value.status === "string" ||
      typeof value.filename === "string" ||
      typeof value.outputFilename === "string" ||
      typeof value.timestamp === "number" ||
      Array.isArray(value.zipFiles) ||
      Array.isArray(value.allZips) ||
      Array.isArray(value.files) ||
      typeof value.runId === "string"
    )
  );
}

function normalizeLoadedJobStore(rawStore = {}) {
  const normalized = {};
  let mutated = false;

  for (const [key, value] of Object.entries(rawStore || {})) {
    if (isPersistedJobRecord(value)) {
      const uid = typeof value.uid === "string" && value.uid.trim() ? value.uid.trim() : null;
      if (!uid) {
        mutated = true;
        continue;
      }

      normalized[uid] = normalized[uid] || {};
      const payload = { ...value };
      delete payload.uid;
      delete payload.id;
      delete payload.authType;
      normalized[uid][key] = payload;
      mutated = true;
      continue;
    }

    if (!value || typeof value !== "object" || Array.isArray(value)) {
      mutated = true;
      continue;
    }

    const bucket = {};
    for (const [jobId, jobLike] of Object.entries(value)) {
      if (!isPersistedJobRecord(jobLike)) {
        mutated = true;
        continue;
      }
      const payload = { ...jobLike };
      delete payload.uid;
      delete payload.id;
      delete payload.authType;
      bucket[jobId] = payload;
    }

    if (Object.keys(bucket).length > 0) {
      normalized[key] = bucket;
    } else {
      mutated = true;
    }
  }

  return { store: normalized, mutated };
}

const rawLocalJobStore = loadLocalJobStore();
const normalizedLocalJobStoreResult = normalizeLoadedJobStore(rawLocalJobStore);
const localJobStore = normalizedLocalJobStoreResult.store;

function loadLocalProfileStore() {
  try {
    if (!fs.existsSync(PROFILE_STORE_PATH)) {
      return {};
    }
    const raw = fs.readFileSync(PROFILE_STORE_PATH, "utf8");
    return raw.trim() ? JSON.parse(raw) : {};
  } catch (err) {
    console.warn("⚠️  Failed to load local profile store:", err.message);
    return {};
  }
}

const localProfileStore = loadLocalProfileStore();

function loadMembershipRequestStore() {
  try {
    if (!fs.existsSync(MEMBERSHIP_REQUESTS_PATH)) {
      return {};
    }
    const raw = fs.readFileSync(MEMBERSHIP_REQUESTS_PATH, "utf8");
    return raw.trim() ? JSON.parse(raw) : {};
  } catch (err) {
    console.warn("⚠️  Failed to load membership request store:", err.message);
    return {};
  }
}

const membershipRequestStore = loadMembershipRequestStore();

function saveLocalProfileStore({ skipFirebase = false } = {}) {
  if (!FIREBASE_ADMIN_READY) {
    try {
      atomicWriteFileSync(PROFILE_STORE_PATH, JSON.stringify(localProfileStore, null, 2));
    } catch (err) {
      console.error("Failed to save local profile store:", err.message);
    }
  }
  if (!skipFirebase) {
    mirrorStoreToFirebase(FIREBASE_STORE_PATHS.profiles, localProfileStore, "profiles");
  }
}

// Debounce the local disk write so rapid-fire calls (many jobs writing within the
// same 2s throttle window) collapse into a single fsync. Firebase mirroring has
// its own async queue and is unaffected. 500ms is short enough to be a durable
// backup while eliminating the per-job synchronous write storm.
let _jobStoreDiskTimer = null;
function _flushJobStoreToDisk() {
  _jobStoreDiskTimer = null;
  try {
    atomicWriteFileSync(JOB_STORE_PATH, JSON.stringify(localJobStore, null, 2));
  } catch (err) {
    console.error("Failed to save local job store:", err.message);
  }
}

function saveLocalJobStore({ skipFirebase = false, immediate = false } = {}) {
  // Always write to disk — serves as a crash-recovery backup regardless of
  // whether Firebase is also syncing. Without this, a crash between Firebase
  // writes loses all in-flight job state.
  if (immediate) {
    if (_jobStoreDiskTimer) { clearTimeout(_jobStoreDiskTimer); _jobStoreDiskTimer = null; }
    _flushJobStoreToDisk();
  } else {
    if (!_jobStoreDiskTimer) {
      _jobStoreDiskTimer = setTimeout(_flushJobStoreToDisk, 500);
      if (typeof _jobStoreDiskTimer.unref === "function") _jobStoreDiskTimer.unref();
    }
  }
  if (!skipFirebase) {
    mirrorStoreToFirebase(FIREBASE_STORE_PATHS.jobs, localJobStore, "jobs");
  }
}

function saveMembershipRequestStore({ skipFirebase = false } = {}) {
  if (!FIREBASE_ADMIN_READY) {
    try {
      atomicWriteFileSync(MEMBERSHIP_REQUESTS_PATH, JSON.stringify(membershipRequestStore, null, 2));
    } catch (err) {
      console.error("Failed to save membership request store:", err.message);
    }
  }
  if (!skipFirebase) {
    mirrorStoreToFirebase(FIREBASE_STORE_PATHS.membershipRequests, membershipRequestStore, "membershipRequests");
  }
}

if (normalizedLocalJobStoreResult.mutated) {
  console.log("🛠️  Normalized persisted job store structure.");
  saveLocalJobStore();
}

function resolveFirebaseProjectId() {
  if (process.env.FIREBASE_PROJECT_ID?.trim()) {
    return process.env.FIREBASE_PROJECT_ID.trim();
  }

  if (admin.apps.length > 0) {
    const options = admin.app().options || {};
    if (typeof options.projectId === "string" && options.projectId.trim()) {
      return options.projectId.trim();
    }

    if (typeof options.databaseURL === "string") {
      const dbMatch = options.databaseURL.match(/https:\/\/([^.]+)-default-rtdb\.firebaseio\.com/i);
      if (dbMatch?.[1]) {
        return dbMatch[1];
      }
    }
  }

  try {
    const firebaseConfigPath = path.join(ROOT, "pwa", "js", "firebase-config.js");
    const source = fs.readFileSync(firebaseConfigPath, "utf8");
    const match = source.match(/projectId:\s*"([^"]+)"/);
    if (match?.[1]) {
      return match[1].trim();
    }
  } catch {
    // Ignore config parsing failures.
  }

  return null;
}

const FIREBASE_PROJECT_ID = resolveFirebaseProjectId();
const FIREBASE_TOKEN_VERIFICATION_READY = Boolean(FIREBASE_PROJECT_ID);

function decodeBase64Url(input) {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Buffer.from(padded, "base64");
}

function parseMaxAge(header) {
  if (!header) return 3600;
  const match = header.match(/max-age=(\d+)/i);
  return match ? Math.max(60, parseInt(match[1], 10) || 3600) : 3600;
}

async function getFirebasePublicCerts() {
  const nowMs = Date.now();
  if (firebaseTokenCache.certs && firebaseTokenCache.expiresAt > nowMs) {
    return firebaseTokenCache.certs;
  }

  const response = await fetch(FIREBASE_CERTS_URL);
  if (!response.ok) {
    throw makeAuthError(503, "Unable to verify your sign-in right now. Please try again.");
  }

  const certs = await response.json();
  const maxAge = parseMaxAge(response.headers.get("cache-control"));
  firebaseTokenCache.certs = certs;
  firebaseTokenCache.expiresAt = nowMs + maxAge * 1000;
  return certs;
}

async function verifyFirebaseTokenWithPublicCerts(token) {
  if (!FIREBASE_TOKEN_VERIFICATION_READY) {
    throw makeAuthError(
      503,
      "Server auth is not configured. Set FIREBASE_PROJECT_ID or provide firebase-service-key.json."
    );
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    throw makeAuthError(401, "Invalid sign-in token.");
  }

  let header;
  let payload;
  try {
    header = JSON.parse(decodeBase64Url(parts[0]).toString("utf8"));
    payload = JSON.parse(decodeBase64Url(parts[1]).toString("utf8"));
  } catch {
    throw makeAuthError(401, "Invalid sign-in token.");
  }

  if (header.alg !== "RS256" || !header.kid) {
    throw makeAuthError(401, "Invalid sign-in token.");
  }

  const certs = await getFirebasePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    firebaseTokenCache.certs = null;
    firebaseTokenCache.expiresAt = 0;
    throw makeAuthError(401, "Sign-in token is no longer valid. Please sign in again.");
  }

  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();

  const signature = decodeBase64Url(parts[2]);
  const verified = verifier.verify(cert, signature);
  if (!verified) {
    throw makeAuthError(401, "Invalid sign-in token.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== expectedIss ||
    typeof payload.sub !== "string" ||
    !payload.sub.trim() ||
    typeof payload.iat !== "number" ||
    typeof payload.exp !== "number" ||
    payload.iat > nowSec + 300 ||
    payload.exp <= nowSec
  ) {
    throw makeAuthError(401, "Sign-in token is invalid or expired.");
  }

  return {
    uid: payload.user_id || payload.sub,
    email: payload.email || null,
    emailVerified: payload.email_verified === true,
    displayName: payload.name || null,
    authType: "firebase",
    deviceId: null,
  };
}

const multer = multerPkg.default || multerPkg;

const storage = (S3_ENABLED && _multerS3Module)
  ? _multerS3Module({
      s3: _uploadS3Client,
      bucket: S3_BUCKET,
      contentType: _multerS3Module.AUTO_CONTENT_TYPE,
      key: function (req, file, cb) {
        const uid = req.user?.uid;
        if (!uid) return cb(new Error("Unauthorized"));
        const datasetId = req._imdaaDatasetId;
        const safeName = file.originalname.replace(/[^\w.-]/g, "_");
        const filename = Date.now() + "-" + safeName;
        cb(null, `users/${uid}/datasets/${datasetId}/source/${filename}`);
      },
    })
  : multer.diskStorage({
      destination: async function (req, file, cb) {
        try {
          const user = await resolveRequestUser(req);
          if (!user || !user.uid) return cb(new Error("Unauthorized: Cannot determine user for upload."));
          const paths = getStoragePaths(user.uid);
          cb(null, paths.uploads);
        } catch (err) {
          cb(err);
        }
      },
      filename: function (req, file, cb) {
        const safeName = file.originalname.replace(/[^\w.-]/g, "_");
        cb(null, Date.now() + "-" + safeName);
      },
    });

const ALLOWED_UPLOAD_EXTENSIONS = new Set([".nc", ".nc4", ".nc3", ".hdf", ".hdf5", ".h5", ".grib", ".grib2", ".csv", ".zip", ".gz", ".tar", ".geojson", ".json", ".tif", ".tiff"]);
const upload = multer({
  storage,
  limits: {
    fileSize: MAX_UPLOAD_BYTES_CEILING,
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error(`File type "${ext}" is not allowed. Accepted: ${[...ALLOWED_UPLOAD_EXTENSIONS].join(", ")}`));
    }
  },
});

// ── Chunked-upload session tracking ─────────────────────────────────────────
const _chunkSessions = new Map();
setInterval(() => {
  const cutoff = Date.now() - 3600000; // 1 hour
  for (const [id, session] of _chunkSessions) {
    if (session.createdAt < cutoff) {
      try { fs.rmSync(session.chunkDir, { recursive: true, force: true }); } catch (_) {}
      _chunkSessions.delete(id);
    }
  }
}, 300000); // prune every 5 minutes

const _chunkUpload = (() => {
  const _m = multerPkg.default || multerPkg;
  return _m({
    storage: _m.diskStorage({
      destination: (req, _file, cb) => {
        const uploadId = (req.params.uploadId || "").replace(/[^a-zA-Z0-9_-]/g, "");
        if (!uploadId) return cb(new Error("Missing uploadId"));
        const dir = path.join(os.tmpdir(), "netcdf-chunks", uploadId);
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      },
      filename: (_req, _file, cb) => cb(null, `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`),
    }),
    limits: { fileSize: 60 * 1024 * 1024 }, // 60 MB max per chunk
  });
})();

// ── Settings Management ───────────────────────────────────────────────────




function loadSettings() {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) {
      const initial = normalizeMembershipSettings({
        units: [
          { id: uuidv4(), label: "Kelvin to Celsius", source: "K", target: "C", formula: "x - 273.15" },
          { id: uuidv4(), label: "Fraction to %", source: "fraction", target: "%", formula: "x * 100" },
          { id: uuidv4(), label: "m to mm", source: "m", target: "mm", formula: "x * 1000" }
        ],
        corrections: []
      });
      atomicWriteFileSync(SETTINGS_PATH, JSON.stringify(initial, null, 2));
      return initial;
    }
    return normalizeMembershipSettings(JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf8")));
  } catch (err) {
    console.error("Failed to load settings:", err.message);
    return normalizeMembershipSettings({ units: [], corrections: [] });
  }
}

function bootstrapScientificModules(creatorUid = "system-admin") {
  try {
    const correctionRoot = path.join(ROOT, "correction");
    if (!fs.existsSync(correctionRoot)) {
      console.warn("⚠️  Scientific correction directory not found at:", correctionRoot);
      return;
    }

    const pipelines = fs.readdirSync(correctionRoot).filter(f => {
      try { return fs.statSync(path.join(correctionRoot, f)).isDirectory(); } catch { return false; }
    });

    const activeIds = new Set();
    let addedCount = 0;
    for (const pipeline of pipelines) {
      const pPath = path.join(correctionRoot, pipeline);
      const files = fs.readdirSync(pPath);
      const pyFile = files.find(f => f.endsWith(".py"));
      const mdFile = files.find(f => f.endsWith(".md"));

      if (pyFile) {
        const pyPath = path.join(pPath, pyFile);

        // Security: Validate Python file path is within correction directory
        const resolvedPyPath = path.resolve(pyPath);
        const correctionRootResolved = path.resolve(path.join(ROOT, "correction"));
        if (!resolvedPyPath.startsWith(correctionRootResolved + path.sep)) {
          console.error(`[SECURITY] Python file outside correction directory: ${pyPath}`);
          continue;
        }

        if (pyPath.includes('..') || pyPath.includes('\0')) {
          console.error(`[SECURITY] Invalid Python path (traversal attempt): ${pyPath}`);
          continue;
        }

        // moduleId is the folder name, lowercase, with optional _pipeline suffix removed
        const moduleId = pipeline.toLowerCase().replace(/_pipeline$/, "");
        activeIds.add(moduleId);

        const moduleLabel = pipeline.replace(/_/g, " ").replace(/\sPipeline$/i, "");

        // Inspect module for schema and required variables
        let schema = null;
        let reqVars = ["Target Variable"];
        try {
            const inspect = spawnSync(PYTHON_BIN, [INSPECT_MODULE_PY, "--module_path", pyPath], { timeout: 15_000 });
            if (inspect.status === 0) {
                const out = JSON.parse(inspect.stdout.toString());
                schema = out.aggregationSchema;
                reqVars = out.requiredVariables;
            }
        } catch (e) { console.error(`Failed to inspect ${pyFile}:`, e.message); }

        const existingIdx = sysSettings.corrections.findIndex(c => c.id === moduleId);
        const moduleData = {
          id: moduleId,
          label: moduleLabel,
          ownerUid: creatorUid,
          isShared: true,
          script: { name: pyFile, internalName: path.join(pipeline, pyFile) },
          theory: mdFile ? { name: mdFile, internalName: path.join(pipeline, mdFile) } : null,
          hasScript: true,
          hasTheory: !!mdFile,
          timestamp: Date.now(),
          requiredVariables: reqVars,
          aggregationSchema: schema
        };

        if (existingIdx === -1) {
          sysSettings.corrections.push(moduleData);
          addedCount++;
        } else {
          sysSettings.corrections[existingIdx] = { ...sysSettings.corrections[existingIdx], ...moduleData };
        }
      }
    }

    // 🚨 PRUNE STALE MODULES: Remove modules from settings if they no longer exist on disk
    const originalCount = sysSettings.corrections.length;
    sysSettings.corrections = sysSettings.corrections.filter(c => activeIds.has(c.id));
    
    if (sysSettings.corrections.length < originalCount || addedCount > 0) {
      if (sysSettings.corrections.length < originalCount) {
        console.log(`🧹  Pruned ${originalCount - sysSettings.corrections.length} stale scientific modules.`);
      }
      if (addedCount > 0) {
        console.log(`✅ Bootstrapped ${addedCount} new scientific modules.`);
      }
      saveSettings();
    }
  } catch (err) {
    console.error("❌ Failed to bootstrap scientific modules:", err.message);
  }
}

function bootstrapUnits() {
  try {
    const unitsPath = path.join(ROOT, "units.json");
    if (!fs.existsSync(unitsPath)) return;

    const defaultUnits = JSON.parse(fs.readFileSync(unitsPath, "utf-8"));
    let added = 0;

    for (const u of defaultUnits) {
      const existing = sysSettings.units.find(ex => ex.id === u.id);
      if (!existing) {
        sysSettings.units.push(u);
        added++;
      }
    }
    if (added > 0) {
      console.log(`✅ Bootstrapped ${added} default scientific units.`);
      saveSettings();
    }
  } catch (err) {
    console.error("❌ Unit bootstrap failed:", err.message);
  }
}

async function restorePersistentStoresFromFirebase(attempt = 1) {
  if (!FIREBASE_ADMIN_READY) {
    console.warn("⚠️  Firebase Admin not ready — skipping store restore. Data from previous deploys will be lost.");
    return;
  }

  try {
    console.log(`☁️  Restoring persistent stores from Firebase (attempt ${attempt})...`);

    // Firebase is authoritative source when present, even if local file exists
    // (e.g., after disk replacement, Firebase has newer data)
    const remoteProfiles = await readFirebaseStore(FIREBASE_STORE_PATHS.profiles);
    if (isObjectLike(remoteProfiles) && Object.keys(remoteProfiles).length > 0) {
      replaceObjectContents(localProfileStore, remoteProfiles);
      saveLocalProfileStore({ skipFirebase: true });
      const activeCount = Object.values(localProfileStore).filter(p => p?.membershipStatus === "ACTIVE").length;
      console.log(`☁️  Restored ${Object.keys(localProfileStore).length} profile(s) from Firebase (${activeCount} active memberships).`);
    } else if (Object.keys(localProfileStore).length > 0) {
      console.log(`☁️  Profiles: using ${Object.keys(localProfileStore).length} local record(s).`);
    } else {
      console.warn("⚠️  No profile data found in Firebase or local store.");
    }

    const remoteJobs = await readFirebaseStore(FIREBASE_STORE_PATHS.jobs);
    if (isObjectLike(remoteJobs) && Object.keys(remoteJobs).length > 0) {
      const normalizedRemoteJobs = normalizeLoadedJobStore(remoteJobs).store;
      replaceObjectContents(localJobStore, normalizedRemoteJobs);
      saveLocalJobStore({ skipFirebase: true });
      console.log(`☁️  Restored ${Object.keys(localJobStore).length} job bucket(s) from Firebase.`);
    } else if (Object.keys(localJobStore).length > 0) {
      console.log(`☁️  Jobs: using ${Object.keys(localJobStore).length} local bucket(s).`);
    }

    const remoteMembershipRequests = await readFirebaseStore(FIREBASE_STORE_PATHS.membershipRequests);
    if (isObjectLike(remoteMembershipRequests) && Object.keys(remoteMembershipRequests).length > 0) {
      replaceObjectContents(membershipRequestStore, remoteMembershipRequests);
      saveMembershipRequestStore({ skipFirebase: true });
      console.log(`☁️  Restored ${Object.keys(membershipRequestStore).length} membership request(s) from Firebase.`);
    } else if (Object.keys(membershipRequestStore).length > 0) {
      console.log(`☁️  Membership requests: using ${Object.keys(membershipRequestStore).length} local record(s).`);
    }

    const remoteSettings = await readFirebaseStore(FIREBASE_STORE_PATHS.settings);
    if (isObjectLike(remoteSettings) && Object.keys(remoteSettings).length > 0) {
      replaceObjectContents(sysSettings, normalizeMembershipSettings(remoteSettings));
      console.log("☁️  Restored settings store from Firebase.");
    }
  } catch (err) {
    console.warn(`⚠️  Firebase restore failed (attempt ${attempt}):`, err.message);
    if (attempt < 3) {
      console.log(`☁️  Retrying Firebase restore in ${attempt * 2}s...`);
      await new Promise(r => setTimeout(r, attempt * 2000));
      return restorePersistentStoresFromFirebase(attempt + 1);
    }
    console.error("❌  Firebase restore exhausted retries. Membership/profile data may be missing until user re-authenticates.");
  }
}

await restorePersistentStoresFromFirebase();

bootstrapScientificModules();
cleanupStuckJobs();

// ── Data Retention Policy (30 Days) ───────────────────────────────────────
// ── Storage maintenance ───────────────────────────────────────────────────
// The volume is 100 GB and finite, so reclaiming space is not housekeeping —
// it is what keeps the service running. Five sweeps, each reclaiming a
// different kind of waste:
//
//   1. Source archives  — a 2 GB upload that produced a 50 MB CSV is dead
//      weight the moment the conversion succeeds. Biggest single win.
//   2. Expired jobs     — per-bucket retention, previously a hardcoded 30 days.
//   3. Orphan files     — bytes on disk no job record refers to. These
//      accumulated forever before this existed.
//   4. Temp files       — scratch left behind by workers that were killed.
//   5. Pressure eviction— above a disk watermark, evict oldest-first early
//      rather than waiting for retention to catch up.

const DEFAULT_RETENTION_POLICY = {
  uploadsDays: 30,
  outputsDays: 30,
  correctionsDays: 30,
  // Grace before a converted job's source ZIP is reclaimed, so a user can
  // immediately re-run with different variables without re-uploading.
  sourceGraceHours: 24,
  tempHours: 48,
  // Above this, evict early. Below it, retention alone governs.
  diskWatermarkPercent: 85,
};

// A file younger than this is never treated as an orphan: it may belong to an
// upload in flight whose job record has not been persisted yet. Deleting those
// would corrupt live work, which is far worse than reclaiming late.
const ORPHAN_MIN_AGE_MS = 60 * 60 * 1000;

function getRetentionPolicy() {
  return { ...DEFAULT_RETENTION_POLICY, ...(sysSettings.retention || {}) };
}

function setRetentionPolicy(patch = {}) {
  const next = getRetentionPolicy();
  for (const key of Object.keys(DEFAULT_RETENTION_POLICY)) {
    if (patch[key] === undefined) continue;
    const n = Number(patch[key]);
    if (!Number.isFinite(n) || n < 0) continue;
    // 0 is meaningful for the day counts ("reclaim as soon as eligible") but a
    // 0% watermark would evict constantly, so that one has a floor.
    next[key] = key === "diskWatermarkPercent" ? Math.min(99, Math.max(50, n)) : n;
  }
  sysSettings.retention = next;
  saveSettings();
  return next;
}

/**
 * Is this job's source archive reclaimable?
 *
 * Only for a job that actually SUCCEEDED — reclaiming the input of a failed or
 * cancelled job would destroy the only copy of data the user may still need to
 * retry with. `retainSource` is the user's explicit opt-out.
 */
function shouldReclaimSource(job, policy, nowMs) {
  if (!job || job.status !== "done") return false;
  if (job.retainSource === true) return false;
  if (job.sourceReclaimedAt) return false;
  const finishedAt = Number(job.updatedAt || job.timestamp || 0);
  if (!finishedAt) return false;
  return nowMs - finishedAt >= policy.sourceGraceHours * 3600 * 1000;
}

/** Has the whole job aged out of its bucket's retention? */
function isExpiredByRetention(job, policy, nowMs) {
  if (!job) return false;
  const age = nowMs - Number(job.updatedAt || job.timestamp || 0);
  const days = job.runId ? policy.correctionsDays : policy.outputsDays;
  return age > days * 24 * 3600 * 1000;
}

/**
 * Choose files to evict under disk pressure, oldest first.
 *
 * Returns only as many as are needed to get back under the watermark, so a
 * brief spike does not wipe the archive.
 */
function planPressureEviction(candidates, bytesToFree) {
  if (bytesToFree <= 0) return [];
  const ordered = [...candidates].sort((a, b) => a.mtimeMs - b.mtimeMs);
  const chosen = [];
  let freed = 0;
  for (const file of ordered) {
    if (freed >= bytesToFree) break;
    chosen.push(file);
    freed += file.size;
  }
  return chosen;
}

/** Disk usage for the storage volume, or null where statfs is unavailable. */
function getDiskUsage(target = STORAGE_ROOT) {
  try {
    const st = fs.statfsSync?.(target);
    if (!st) return null;
    const total = st.blocks * st.bsize;
    const free = st.bavail * st.bsize;
    if (!total) return null;
    return { total, free, used: total - free, usedPercent: ((total - free) / total) * 100 };
  } catch {
    return null;
  }
}

/**
 * Run every sweep and return a report of what was reclaimed.
 *
 * `force` means "ignore the source grace period and run regardless of
 * schedule". It does NOT bypass retention or delete live work — the admin
 * button asks for a sweep now, not for destruction.
 */
async function runStorageMaintenance({ force = false } = {}) {
  const policy = getRetentionPolicy();
  const nowMs = Date.now();
  const report = {
    startedAt: nowMs,
    sourcesReclaimed: 0, sourceBytes: 0,
    jobsPurged: 0, purgedBytes: 0,
    orphansRemoved: 0, orphanBytes: 0,
    tempRemoved: 0, tempBytes: 0,
    evicted: 0, evictedBytes: 0,
    diskBefore: getDiskUsage(),
    errors: [],
  };

  const sizeOf = (p) => statIfExists(p)?.size || 0;
  // Every path a job legitimately owns; anything else in those directories is
  // an orphan.
  const referenced = new Set();

  // ── 1 + 2: per-job source reclaim and expiry ────────────────────────────
  for (const uid of Object.keys(localJobStore)) {
    for (const jobId of Object.keys(localJobStore[uid])) {
      const job = localJobStore[uid][jobId];
      const hydrated = { ...job, id: jobId, uid };

      try {
        if (isExpiredByRetention(job, policy, nowMs)) {
          const userPaths = getStoragePaths(uid);
          if (hydrated.runId && Array.isArray(hydrated.files) && userPaths) {
            for (const fileName of hydrated.files) {
              const p = path.join(userPaths.corrected, fileName);
              report.purgedBytes += sizeOf(p);
              deleteIfExists(p);
            }
          }
          for (const p of getZipPaths(jobId, hydrated)) {
            report.purgedBytes += sizeOf(p);
            deleteIfExists(p);
          }
          const out = getOutputPath(jobId, hydrated);
          report.purgedBytes += sizeOf(out);
          deleteIfExists(out);

          delete localJobStore[uid][jobId];
          if (!Object.keys(localJobStore[uid]).length) delete localJobStore[uid];
          report.jobsPurged++;
          continue;
        }

        if (force ? job.status === "done" && !job.retainSource && !job.sourceReclaimedAt
                  : shouldReclaimSource(job, policy, nowMs)) {
          let reclaimed = 0;
          for (const p of getZipPaths(jobId, hydrated)) {
            reclaimed += sizeOf(p);
            deleteIfExists(p);
          }
          if (reclaimed > 0) {
            // Recorded so the sweep is idempotent and the UI can explain why
            // the source is no longer downloadable.
            job.sourceReclaimedAt = nowMs;
            report.sourcesReclaimed++;
            report.sourceBytes += reclaimed;
          }
        }

        // Survivors' files are legitimate; note them before the orphan sweep.
        for (const p of getZipPaths(jobId, hydrated)) referenced.add(path.resolve(p));
        const outPath = getOutputPath(jobId, hydrated);
        if (outPath) referenced.add(path.resolve(outPath));
      } catch (err) {
        report.errors.push(`job ${jobId}: ${err.message}`);
      }
    }
  }

  // ── 3: orphan files ─────────────────────────────────────────────────────
  // An orphan is defined by ABSENCE from `referenced`, so a reference set that
  // failed to build completely would mark live files as garbage. If any job
  // errored above, the set is untrustworthy and this sweep is skipped entirely:
  // reclaiming late is recoverable, deleting a user's results is not.
  if (report.errors.length) {
    log.system.error(
      `[STORAGE] Skipping orphan sweep: ${report.errors.length} job(s) failed to resolve ` +
      `their files, so the reference set is incomplete. First: ${report.errors[0]}`
    );
    report.orphanSweepSkipped = true;
  } else for (const uid of listStorageUids()) {
    const userPaths = getStoragePaths(uid);
    if (!userPaths) continue;
    for (const dirKey of ["uploads", "processed", "corrected"]) {
      const dir = userPaths[dirKey];
      if (!dir || !fs.existsSync(dir)) continue;
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }

      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const full = path.resolve(path.join(dir, entry.name));
        if (referenced.has(full)) continue;
        const stat = statIfExists(full);
        if (!stat) continue;
        if (nowMs - stat.mtimeMs < ORPHAN_MIN_AGE_MS) continue; // may be in flight
        report.orphanBytes += stat.size;
        deleteIfExists(full);
        report.orphansRemoved++;
      }
    }
  }

  // ── 4: worker scratch ───────────────────────────────────────────────────
  try {
    if (fs.existsSync(PYTHON_TEMP_DIR)) {
      for (const entry of fs.readdirSync(PYTHON_TEMP_DIR, { withFileTypes: true })) {
        const full = path.join(PYTHON_TEMP_DIR, entry.name);
        const stat = statIfExists(full);
        if (!stat) continue;
        if (nowMs - stat.mtimeMs < policy.tempHours * 3600 * 1000) continue;
        report.tempBytes += stat.size;
        try {
          fs.rmSync(full, { recursive: true, force: true });
          report.tempRemoved++;
        } catch (err) {
          report.errors.push(`temp ${entry.name}: ${err.message}`);
        }
      }
    }
  } catch (err) {
    report.errors.push(`temp sweep: ${err.message}`);
  }

  if (report.jobsPurged || report.sourcesReclaimed) saveLocalJobStore();

  // ── 5: pressure eviction ────────────────────────────────────────────────
  const disk = getDiskUsage();
  if (disk && disk.usedPercent > policy.diskWatermarkPercent) {
    const targetBytes = disk.total * (policy.diskWatermarkPercent / 100);
    const bytesToFree = disk.used - targetBytes;

    const candidates = [];
    for (const uid of listStorageUids()) {
      const userPaths = getStoragePaths(uid);
      if (!userPaths?.uploads || !fs.existsSync(userPaths.uploads)) continue;
      for (const entry of fs.readdirSync(userPaths.uploads, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = path.join(userPaths.uploads, entry.name);
        const stat = statIfExists(full);
        // Only uploads are evicted, never outputs: an archive can be
        // re-uploaded, whereas a result may be hours of compute the user
        // cannot reproduce.
        if (stat) candidates.push({ path: full, size: stat.size, mtimeMs: stat.mtimeMs });
      }
    }

    for (const file of planPressureEviction(candidates, bytesToFree)) {
      deleteIfExists(file.path);
      report.evicted++;
      report.evictedBytes += file.size;
    }
    if (report.evicted) {
      log.system.warn(
        `[STORAGE] Disk at ${disk.usedPercent.toFixed(1)}% (watermark ${policy.diskWatermarkPercent}%); ` +
        `evicted ${report.evicted} archive(s), ${(report.evictedBytes / 1048576).toFixed(0)} MB.`
      );
    }
  }

  report.diskAfter = getDiskUsage();
  report.finishedAt = Date.now();
  report.reclaimedBytes =
    report.sourceBytes + report.purgedBytes + report.orphanBytes + report.tempBytes + report.evictedBytes;

  if (report.reclaimedBytes > 0 || report.errors.length) {
    log.system.info(
      `[STORAGE] Reclaimed ${(report.reclaimedBytes / 1048576).toFixed(1)} MB ` +
      `(sources ${report.sourcesReclaimed}, jobs ${report.jobsPurged}, orphans ${report.orphansRemoved}, ` +
      `temp ${report.tempRemoved}, evicted ${report.evicted})`
    );
  }
  return report;
}

/** UIDs that have a storage directory, whether or not they have job records. */
function listStorageUids() {
  const usersRoot = path.join(STORAGE_ROOT, "users");
  if (!fs.existsSync(usersRoot)) return [];
  try {
    return fs.readdirSync(usersRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

// Run at startup and then every 6 hours. More often than the old 24 h because
// the sweeps are now cheap and the disk is the binding constraint.
// Started from server.listen(), NOT here: this function depends on consts
// declared further down the file (GZ_SUFFIX and the output resolvers), and a
// module-scope call runs inside their temporal dead zone — every
// getOutputPath() throws, the reference set comes back empty, and the orphan
// sweep then treats live outputs as garbage.
function startMembershipExpirySweep() {
  function sweep() {
    const n = now();
    for (const uid of collectAdminUserIds()) {
      const m = getUserMembershipSnapshot(uid);
      if (m.state === "ACTIVE" && m.expiresAt > 0 && m.expiresAt <= n) {
        expireMembershipForUser(uid, "auto-expired", "system").catch(() => {});
      }
    }
  }
  sweep();
  const _i = setInterval(sweep, 60 * 60 * 1000);
  _i.unref?.();
}

let _cleanupInterval = null;
function startStorageMaintenance() {
  void runStorageMaintenance();
  _cleanupInterval = setInterval(() => void runStorageMaintenance(), 6 * 60 * 60 * 1000);
  _cleanupInterval.unref?.();
}

bootstrapUnits();
syncAllPersistentStoresToFirebase();
void enqueueFirebaseMirror(async () => true, "startup-sync-flush");

// Graceful shutdown: clear intervals, persist state, close connections
let isShuttingDown = false;
async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  
  log.system.info({ signal }, "Graceful shutdown initiated");

  // Stop accepting new connections
  clearInterval(_cleanupInterval);
  
  // Mark all active jobs as interrupted for recovery on restart
  let interruptedCount = 0;
  for (const job of Object.values(jobs)) {
    if (["peeking", "converting"].includes(job.status)) {
      job.status = "interrupted";
      job.updatedAt = now();
      job.errors = job.errors || [];
      job.errors.push(`Server shutdown (${signal}): Job interrupted. Safe to restart.`);
      await persistJobSnapshot(job.id);
      interruptedCount++;
    }
  }
  if (interruptedCount > 0) {
    log.system.info({ count: interruptedCount }, "Marked active jobs as interrupted");
  }

  // Close Socket.IO connections gracefully
  io.close(() => {
    log.system.info("Socket.IO connections closed");
  });

  // Stop pulling new work and release the Redis locks held by active BullMQ
  // jobs. Without this the workers keep their locks until they stall out, which
  // delays recovery of the jobs we just marked interrupted.
  try {
    await shutdownQueue();
    log.system.info("Job queue closed");
  } catch (e) {
    log.system.warn({ err: e.message }, "Job queue shutdown failed");
  }

  // Flush Firebase mirrors
  try {
    await firebaseMirrorQueue;
    log.system.info("Firebase mirror queue flushed");
  } catch (e) {
    log.system.warn({ err: e.message }, "Firebase mirror flush failed");
  }

  // Close HTTP server
  server.close(() => {
    log.system.info("HTTP server closed");
    process.exit(0);
  });

  // Force exit after 30 seconds
  setTimeout(() => {
    log.system.error("Forced shutdown after timeout");
    process.exit(1);
  }, 30000);
}
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

// Memory monitoring - warn if heap grows too large
const MEMORY_WARNING_THRESHOLD_MB = 1024; // 1GB
const MEMORY_CRITICAL_THRESHOLD_MB = 1536; // 1.5GB
setInterval(() => {
  const usage = process.memoryUsage();
  const heapUsedMB = Math.round(usage.heapUsed / 1024 / 1024);
  const heapTotalMB = Math.round(usage.heapTotal / 1024 / 1024);
  const rssMB = Math.round(usage.rss / 1024 / 1024);
  
  if (heapUsedMB > MEMORY_CRITICAL_THRESHOLD_MB) {
    log.system.error({ heapUsedMB, heapTotalMB, rssMB }, "CRITICAL: Memory usage exceeded critical threshold");
    // Could trigger garbage collection if --expose-gc flag is used
    if (global.gc) {
      global.gc();
      log.system.info("Forced garbage collection");
    }
  } else if (heapUsedMB > MEMORY_WARNING_THRESHOLD_MB) {
    log.system.warn({ heapUsedMB, heapTotalMB, rssMB }, "WARNING: High memory usage");
  }
}, 60000); // Check every minute

// Health check endpoint with detailed status
function saveSettings() {
  if (!FIREBASE_ADMIN_READY) {
    try {
      const redacted = JSON.parse(JSON.stringify(sysSettings));
      atomicWriteFileSync(SETTINGS_PATH, JSON.stringify(redacted, null, 2));
    } catch (err) {
      console.error("Failed to save settings:", err.message);
    }
  }
  mirrorStoreToFirebase(FIREBASE_STORE_PATHS.settings, sysSettings, "settings");
}

function syncAllPersistentStoresToFirebase() {
  if (!FIREBASE_ADMIN_READY) return;
  mirrorStoreToFirebase(FIREBASE_STORE_PATHS.profiles, localProfileStore, "profiles");
  mirrorStoreToFirebase(FIREBASE_STORE_PATHS.jobs, localJobStore, "jobs");
  mirrorStoreToFirebase(FIREBASE_STORE_PATHS.membershipRequests, membershipRequestStore, "membershipRequests");
  mirrorStoreToFirebase(FIREBASE_STORE_PATHS.settings, sysSettings, "settings");
}
// ── Structured Logging (Pino) ───────────────────────────────────────────────
const logger = pino({
  level: process.env.LOG_LEVEL || "info",
  transport: process.env.NODE_ENV !== "production" ? {
    target: "pino-pretty",
    options: { colorize: true, translateTime: "HH:MM:ss Z", ignore: "pid,hostname" }
  } : undefined,
  base: { service: "netcdf-studio", version: "2.0.0" }
});

// Child loggers for different contexts
const log = {
  api: logger.child({ context: "api" }),
  auth: logger.child({ context: "auth" }),
  job: logger.child({ context: "job" }),
  storage: logger.child({ context: "storage" }),
  correction: logger.child({ context: "correction" }),
  system: logger.child({ context: "system" }),
  security: logger.child({ context: "security" }),
  python: logger.child({ context: "python" })
};

// Global error handler for uncaught exceptions
process.on("uncaughtException", (err) => {
  log.system.fatal({ err: err.message, stack: err.stack }, "Uncaught exception - shutting down");
  gracefulShutdown("UNCAUGHT_EXCEPTION");
});

process.on("unhandledRejection", (reason, promise) => {
  log.system.error({ reason: String(reason) }, "Unhandled rejection at:", promise);
});

// ── App setup ─────────────────────────────────────────────────────────────
const app = express();
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        "'unsafe-inline'", // Required for inline scripts in templates
        "https://www.gstatic.com", // Firebase UI
        "https://www.googleapis.com", // Firebase
        "https://apis.google.com", // Google Identity Services
      ],
      styleSrc: [
        "'self'",
        "'unsafe-inline'", // Required for inline styles
        "https://fonts.googleapis.com",
      ],
      fontSrc: [
        "'self'",
        "https://fonts.gstatic.com",
      ],
      imgSrc: [
        "'self'",
        "data:", // Base64 encoded images
        "https:", // External images (maps, etc.)
      ],
      connectSrc: [
        "'self'",
        "https://www.googleapis.com", // Firebase
        "https://identitytoolkit.googleapis.com", // Firebase Auth
        "https://securetoken.googleapis.com", // Firebase Auth
        "https://firestore.googleapis.com", // Firestore
        "*.firebaseio.com", // Firebase Realtime Database
        "https://www.gstatic.com", // Firebase source maps
      ],
      frameSrc: [
        "'self'",
        "https://accounts.google.com", // Google Sign-In
        "https://*.firebaseapp.com", // Firebase authentication popups
      ],
      workerSrc: ["'self'"], // For Firebase workers
      objectSrc: ["'none'"],
      upgradeInsecureRequests: [],
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: false, // required for Firebase signInWithPopup (popup needs window.opener)
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  noSniff: true,
  frameguard: { action: "deny" },
  xssFilter: true
}));
app.set("trust proxy", 1);

// Request ID middleware for tracing
const QUIET_URL_RE = /^\/api\/health$|^\/shared\/|^\/dashboard\/manifest\.json|^\/sw\.js|^\/icons\/|^\/shared\/webfonts\//;
app.use((req, res, next) => {
  req.id = req.headers["x-request-id"] || uuidv4().slice(0, 8);
  res.setHeader("X-Request-ID", req.id);
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    if (QUIET_URL_RE.test(req.originalUrl.split("?")[0])) return;
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    // Strip HMAC download tokens from the logged URL — they are valid for 6 h
    // and replaying a logged token would bypass auth on the download route.
    const safeUrl = req.originalUrl.replace(/([?&])t=[^&]*/g, "$1t=REDACTED");
    log.api.info({
      reqId: req.id,
      method: req.method,
      url: safeUrl,
      status: res.statusCode,
      durationMs: Math.round(durationMs),
      ip: req.ip,
      userAgent: req.get("user-agent")?.slice(0, 200)
    }, "HTTP request");
  });
  next();
});
const server = createServer(app);

// ── Rate Limiting (Tiered) ──────────────────────────────────────────────────
// Strict limiter for auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 attempts per 15 min
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many authentication attempts. Please try again later.", code: "RATE_LIMITED" },
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  skipSuccessfulRequests: false,
  skipFailedRequests: false
});

// Standard API limiter
const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 120, // 120 requests per minute
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again later.", code: "RATE_LIMITED" },
  keyGenerator: (req) => ipKeyGenerator(req.user?.uid || req.ip)
});

// Stricter limiter for heavy operations
const heavyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20, // 20 heavy operations per hour
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many heavy operations. Please wait before trying again.", code: "RATE_LIMITED" },
  keyGenerator: (req) => ipKeyGenerator(req.user?.uid || req.ip)
});

// Admin operations limiter - tighter control for sensitive admin actions
const adminLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 30, // 30 admin operations per minute
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many admin requests. Please slow down.", code: "RATE_LIMITED" },
  keyGenerator: (req) => ipKeyGenerator(req.user?.uid || req.ip)
});

// Apply limiters
app.use("/api/auth/", authLimiter);
app.use("/api/membership/request", authLimiter);
// Heavy subprocess-spawning routes — 20 per hour per user
app.use("/api/upload",                       heavyLimiter);
app.use("/api/convert",                      heavyLimiter);
app.use("/api/corrections/apply",            heavyLimiter);
app.use("/api/datasets",                     heavyLimiter); // /api/datasets/:id/corrections
app.use("/api/jobs/restart",                 heavyLimiter);
// Admin operations - stricter rate limiting
app.use("/api/admin/users",                  adminLimiter);
app.use("/api/admin/settings",               adminLimiter);
app.use("/api/sources/era5/request",         heavyLimiter);
app.use("/api/sources/cmip6/request",        heavyLimiter);
app.use("/api/sources/cmip6/gee/request",    heavyLimiter);
app.use("/api/sources/esgf/request",         heavyLimiter);
app.use("/api/sources/aws/request",          heavyLimiter);
// Note: /api/corrections/execute route does not exist (was never implemented)
app.use("/api/", apiLimiter);

// Derive allowed origins dynamically from PUBLIC_BASE_URL so domain
// changes require only an env var update, not a code change.
const _publicOrigin = PUBLIC_BASE_URL || "";
let _publicHost = "";
if (_publicOrigin) {
  try {
    const _rawUrl = _publicOrigin.includes("://") ? _publicOrigin : `https://${_publicOrigin}`;
    _publicHost = new URL(_rawUrl).hostname;
  } catch {
    // Bare hostname without protocol — strip any path/port and use directly
    _publicHost = _publicOrigin.replace(/^https?:\/\//, "").split(/[/:]/)[0];
  }
}
// CORS allowed origins - expliciant allowlist of domains
// Security Note: All subdomains (app, admin, docs, doc) are automatically trusted.
// If any subdomain is compromised, it could make authenticated requests to other subdomains.
// Consider using explicit subdomain allowlist in high-security deployments.
const ALLOWED_ORIGINS = [
  ...(  _publicOrigin ? [
    _publicOrigin,
    // The logged-in app is served on app.* and is the PRIMARY Socket.IO client —
    // without this entry realtime job/progress updates are refused there.
    `https://app.${_publicHost}`,
    `https://admin.${_publicHost}`,
    `https://docs.${_publicHost}`,
    `https://doc.${_publicHost}`,
  ] : []),
  "http://localhost:3000",
].filter(Boolean);

const io = new Server(server, {
  cors: { 
    origin: ALLOWED_ORIGINS, 
    credentials: true,
    methods: ["GET", "POST"]
  },
  maxHttpBufferSize: 1e8, // 100 MB
  pingTimeout: 60000,
  pingInterval: 25000
});

// Separate namespace for compute nodes. Namespaces have independent middleware
// chains in Socket.IO, so agents authenticate with a node token and never touch
// the Firebase user auth on "/" — a node is not a user and must not be able to
// join user or job rooms.
//
// CORS is deliberately absent here: agents are CLI processes, not browsers, so
// there is no Origin to allow and nothing to relax.
const agentNamespace = io.of("/agent");

// Extend timeouts to handle very large file uploads (up to 5 GB) through
// a reverse proxy (Coolify/Traefik). Without this, Node's default keep-alive
// of 5 s causes the proxy to receive a 502 mid-upload for large files.
const UPLOAD_TIMEOUT_MS = 6 * 60 * 60 * 1000; // 6 hours
server.setTimeout(UPLOAD_TIMEOUT_MS);
server.requestTimeout = UPLOAD_TIMEOUT_MS;
server.keepAliveTimeout = UPLOAD_TIMEOUT_MS;
server.headersTimeout = UPLOAD_TIMEOUT_MS + 5000;

// ── Compression for faster API responses ────────────────────────────────────
app.use(compression({
  threshold: 1024,
  level: 6,
  filter: (req, res) => {
    if (req.headers["x-no-compression"]) return false;
    return compression.filter(req, res);
  }
}));

// ── CORS Configuration ──────────────────────────────────────────────────────
// Per-request cors so we can derive the allowed root domain from Host header
// when PUBLIC_BASE_URL is not configured in the deployment env.
app.use((req, res, next) => {
  const reqHost = String(req.headers.host || "").split(":")[0].toLowerCase();
  // Root domain: last two labels (e.g. "soumalya.in" from "admin.netcdfstudio.soumalya.in")
  const rootDomain = reqHost.split(".").slice(-2).join(".");

  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
      if (origin.match(/^https?:\/\/(([^./]+\.)?localhost)(:\d+)?$/)) return callback(null, true);
      // Allow any subdomain of the same root domain as the inbound Host header.
      // This makes CORS work even when PUBLIC_BASE_URL is not set.
      try {
        const originHost = new URL(origin).hostname;
        const originRoot = originHost.split(".").slice(-2).join(".");
        if (originRoot === rootDomain && rootDomain.includes(".")) return callback(null, true);
      } catch { /* ignore malformed origin */ }
      log.security.warn({ origin, ip: "unknown" }, "CORS blocked origin");
      callback(new Error("Not allowed by CORS"));
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Device", "X-Request-ID"],
    credentials: true,
    maxAge: 86400,
  })(req, res, next);
});

// Block probes for sensitive files (.env, config files, backups, etc.)
// These return the SPA shell with 200 via the static fallback — this early
// middleware ensures they always get a 404 before reaching any static handler.
app.use((req, res, next) => {
  const p = decodeURIComponent(req.path).toLowerCase();
  if (
    /\.env(\.|$)/.test(p) ||
    /(^|\/)\.git(\/|$)/.test(p) ||
    /(^|\/)\.htaccess$/.test(p) ||
    /\.(bak|backup|swp|orig|sql|dump|log)$/.test(p) ||
    /(^|\/)(wp-admin|wp-login|phpmyadmin|actuator|\.well-known\/cgit)/.test(p)
  ) {
    return res.status(404).end();
  }
  next();
});

// Body parsing with size limits
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

app.use(cookieSession({
  name: "imdaa_session",
  keys: [SERVER_SECRET],
  maxAge: 7 * 24 * 60 * 60 * 1000,
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  // Note: sameSite: "strict" would be more secure but breaks cross-site navigation
  // from email links and external references. "lax" provides good CSRF protection
  // while maintaining usability. For admin sessions, consider separate strict cookies.
}));

// Request logging ring buffer (powers /api/admin/middleware/logs)
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    const status = res.statusCode;
    const _p = req.path;
    const category =
      _p.startsWith("/api/admin/nodes")     ? "nodes"      :
      _p.startsWith("/api/admin/disk")      ? "storage"    :
      _p.startsWith("/api/storage")         ? "storage"    :
      _p.startsWith("/api/admin/users")     ? "users"      :
      _p.startsWith("/api/admin/member")    ? "membership" :
      _p.startsWith("/api/admin/job")       ? "jobs"       :
      _p.startsWith("/api/convert")         ? "convert"    :
      _p.startsWith("/api/admin")           ? "admin"      :
      _p.startsWith("/api/auth")            ? "auth"       :
      _p.startsWith("/api")                 ? "api"        : "static";
    const entry = {
      id: start + "_" + Math.random().toString(36).slice(2, 7),
      ts: new Date(start).toISOString(),
      method: req.method,
      path: req.path,
      status,
      ms: Date.now() - start,
      uid: req.user?.uid || null,
      ip: req.ip,
      level: status >= 500 ? "error" : status >= 400 ? "warn" : "info",
      category,
    };
    middlewareLogs.push(entry);
    if (middlewareLogs.length > MIDDLEWARE_LOG_LIMIT)
      middlewareLogs.splice(0, middlewareLogs.length - MIDDLEWARE_LOG_LIMIT);
  });
  next();
});

// Security: Prevent parameter pollution
app.use((req, res, next) => {
  // Limit query parameter count
  if (Object.keys(req.query).length > 50) {
    return res.status(400).json({ error: "Too many query parameters", code: "PARAM_POLLUTION" });
  }
  next();
});

// Enforce BOTH the per-plan upload cap and the remaining storage quota.
//
// Both checks run on Content-Length before the body is read, so an oversized
// upload is refused without writing anything to disk — which is the whole point
// on a 100 GB volume. multer's own fileSize limit is only a backstop; it cannot
// vary per request.
async function enforceStorageQuota(req, res, next) {
  if (!req.user) return next();

  const contentLength = parseInt(req.get("Content-Length"), 10);

  // A request with no valid Content-Length (e.g. Transfer-Encoding: chunked)
  // would otherwise skip the entire quota + per-plan cap check, letting a user
  // stream past their plan up to the multer fileSize backstop. Browsers and
  // curl always send Content-Length for uploads on these endpoints, so a missing
  // one is anomalous — require it rather than wave the request through.
  if (!Number.isFinite(contentLength) || contentLength <= 0) {
    return res.status(411).json({
      error: "Length Required: uploads must declare a Content-Length.",
      code: "length_required",
    });
  }

  const fmt = (b) => b >= 1073741824 ? (b / 1073741824).toFixed(2) + "GB" : b >= 1048576 ? (b / 1048576).toFixed(2) + "MB" : (b / 1024).toFixed(2) + "KB";

  const policy = getUserPolicySnapshot(req.user);

  // 1. Per-plan upload cap. Checked first because it is the limit the user was
  //    told about, so it produces the message they can act on.
  const uploadLimit = policy.uploadLimit || 0;
  if (uploadLimit > 0 && contentLength > uploadLimit) {
    return res.status(413).json({
      error: `Upload too large (${fmt(contentLength)}). Your ${policy.membership?.label || "current"} plan allows up to ${fmt(uploadLimit)} per upload.`,
      code: "upload_limit_exceeded",
      uploadLimit,
      limit: fmt(uploadLimit),
    });
  }

  // 2. Remaining storage, at 80% of what is free so a job still has room to
  //    write its output.
  const storageLimit = policy.storageLimit || 0;
  const usedStorage = await getUserStorageUsage(req.user);
  const availableStorage = storageLimit - usedStorage;
  const maxSize = Math.floor(availableStorage * 0.8);

  if (maxSize > 0 && contentLength > maxSize) {
    return res.status(413).json({
      error: `Request too large (${fmt(contentLength)}). Max allowed: ${fmt(maxSize)} (80% of available storage).`,
      code: "storage_quota_exceeded",
      available: fmt(availableStorage),
      limit: fmt(maxSize)
    });
  }
  next();
}

// API routes will be registered here later in the file, 
// but we ensure they are prioritized over static files.

// ── In-memory job store ───────────────────────────────────────────────────
const jobs = Object.create(null);

// Self-Healing: Reset stuck jobs from previous session.
//
// Queue-aware: with a queue, a job can legitimately be enqueued before a restart
// and processed after it, so "in-flight at boot" no longer implies "orphaned".
// We only force-fail jobs that Redis does not know about. Without a queue the
// original behaviour applies unchanged — nothing can survive a restart.
async function cleanupStuckJobs() {
  console.log("🔍 [SYSTEM] Checking for orphaned background jobs...");
  let repaired = 0;
  let preserved = 0;

  for (const uid in localJobStore) {
    for (const jobId in localJobStore[uid]) {
      const job = localJobStore[uid][jobId];
      // "downloading"/"authenticating" are ERA5/CMIP6/GEE phases — without them a
      // download interrupted by a redeploy stays pinned forever and is never repaired.
      if (!["queued", "peeking", "converting", "processing", "uploaded", "downloading", "authenticating"].includes(job.status)) continue;

      if (isQueueEnabled()) {
        let pending = false;
        try {
          pending = await isJobPending(jobId);
        } catch (_) {
          pending = false; // on doubt, fall through to the safe repair path
        }
        if (pending) {
          // Still owned by the queue — it will run. Leave it alone.
          preserved++;
          continue;
        }
      }

      job.status = "interrupted";
      job.updatedAt = Date.now();
      job.errors = job.errors || [];
      if (!job.errors.some((e) => e.includes("redeploy"))) {
        job.errors.push("Process interrupted by server redeploy/restart. You can safely restart or delete this request.");
      }
      // Also patch the live in-memory entry if it was loaded before cleanup ran
      if (jobs[jobId]) {
        jobs[jobId].status = "interrupted";
        jobs[jobId].updatedAt = job.updatedAt;
        jobs[jobId].errors = job.errors;
      }
      repaired++;
    }
  }

  if (preserved > 0) {
    console.log(`⏳ [SYSTEM] Left ${preserved} queued job(s) untouched — still owned by the queue.`);
  }
  if (repaired > 0) {
    console.log(`✅ [SYSTEM] Repaired ${repaired} stuck job(s).`);
    saveLocalJobStore();
  }
}

// The in-memory `jobs` map is a live working set, not a database. Every settled
// job left in it is a permanent leak — a server running for weeks accumulates
// thousands, each pinning its full snapshot in the heap. Terminal jobs are
// already force-persisted to localJobStore, and both listUserJobs() and
// loadOwnedJob() transparently read from disk and rehydrate on demand, so
// dropping a settled job from memory is invisible to the user. We keep freshly
// settled jobs around briefly so the dashboard's live socket updates still land
// on an in-memory object before it's reclaimed.
const JOB_EVICT_AFTER_MS = 30 * 60 * 1000;
const SETTLED_JOB_STATUSES = new Set(["done", "error", "cancelled", "interrupted"]);

function evictSettledJobs() {
  const cutoff = Date.now() - JOB_EVICT_AFTER_MS;
  let evicted = 0;
  for (const [jobId, job] of Object.entries(jobs)) {
    if (!job || !SETTLED_JOB_STATUSES.has(job.status)) continue;
    if ((job.updatedAt || 0) > cutoff) continue;
    // Never drop the only copy: if the disk store hasn't caught this job yet
    // (e.g. one hydrated from an older store), force a snapshot and leave it for
    // the next pass so a later status read can always rehydrate it.
    if (job.uid && !localJobStore[job.uid]?.[jobId]) {
      void persistJobSnapshot(jobId, { force: true });
      continue;
    }
    delete jobs[jobId];
    evicted++;
  }
  if (evicted > 0) {
    console.log(`🧹 [SYSTEM] Evicted ${evicted} settled job(s) from memory (retained on disk).`);
  }
}
setInterval(evictSettledJobs, 10 * 60 * 1000).unref?.();

bootstrapScientificModules();

// ── Data Retention Policy (30 Days) ───────────────────────────────────────

function now() {
  return Date.now();
}

function cleanProfileText(value, maxLength = 240) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function cleanProfileMultiline(value, maxLength = 600) {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, maxLength);
}

function splitDisplayName(displayName) {
  const cleanName = cleanProfileText(displayName, 120);
  if (!cleanName) {
    return { firstName: "", lastName: "" };
  }
  const parts = cleanName.split(" ").filter(Boolean);
  return {
    firstName: parts.shift() || "",
    lastName: parts.join(" "),
  };
}

function normalizeProfilePayload(rawProfile = {}, fallbackUser = {}, existingProfile = null) {
  const existing = existingProfile || {};
  const fallbackName = splitDisplayName(
    rawProfile.fullName ||
    existing.fullName ||
    fallbackUser.displayName ||
    ""
  );

  const firstName = cleanProfileText(
    rawProfile.firstName ?? existing.firstName ?? fallbackName.firstName,
    80
  );
  const lastName = cleanProfileText(
    rawProfile.lastName ?? existing.lastName ?? fallbackName.lastName,
    80
  );
  const fullName = cleanProfileText(
    [firstName, lastName].filter(Boolean).join(" ") ||
    rawProfile.fullName ||
    existing.fullName ||
    fallbackUser.displayName ||
    "",
    160
  );

  return {
    firstName,
    lastName,
    fullName,
    email: cleanProfileText(
      fallbackUser.email || existing.email || rawProfile.email || "",
      160
    ).toLowerCase(),
    phone: cleanProfileText(rawProfile.phone ?? existing.phone, 40),
    organization: cleanProfileText(rawProfile.organization ?? existing.organization, 200),
    purpose: cleanProfileMultiline(rawProfile.purpose ?? existing.purpose, 600),
    background: cleanProfileText(rawProfile.background ?? existing.background, 120),
    createdAt: existing.createdAt || rawProfile.createdAt || now(),
    updatedAt: now(),
  };
}

async function loadUserProfileRecord(user) {
  let profile = localProfileStore[user.uid] ? { ...localProfileStore[user.uid] } : null;

  if (FIREBASE_ADMIN_READY && user.authType === "firebase") {
    try {
      const snap = await db.ref(`profiles/${user.uid}`).once("value");
      if (snap.exists()) {
        const fbData = snap.val() || {};
        profile = { ...(profile || {}), ...fbData };
        if (!localProfileStore[user.uid] || !localProfileStore[user.uid].membershipStatus) {
          localProfileStore[user.uid] = { ...(localProfileStore[user.uid] || {}), ...fbData };
        }
      }
    } catch (err) {
      console.warn("Profile lookup fallback to local store:", err.message);
    }
  }

  return normalizeProfilePayload(profile || {}, user, profile);
}

async function persistUserProfileRecord(user, incomingProfile = {}) {
  const existingRaw = localProfileStore[user.uid] ? { ...localProfileStore[user.uid] } : {};
  const existing = await loadUserProfileRecord(user);
  const normalizedProfile = normalizeProfilePayload(incomingProfile, user, existing);
  const profile = {
    ...existingRaw,
    ...normalizedProfile,
  };

  localProfileStore[user.uid] = profile;
  saveLocalProfileStore();

  if (FIREBASE_ADMIN_READY && user.authType === "firebase") {
    try {
      await db.ref(`profiles/${user.uid}`).set(clonePlain(profile));
    } catch (err) {
      console.warn("Profile sync failed, continuing with local store:", err.message);
    }
  }

  return profile;
}

function normalizeAdminStatusValue(raw) {
  const value = String(raw || "ACTIVE").trim().toUpperCase();
  if (["SUSPENDED", "REVIEW", "PENDING"].includes(value)) {
    return value;
  }
  return "ACTIVE";
}

function normalizeAdminRoleValue(raw) {
  const value = String(raw || "user").trim().toLowerCase();
  return value === "admin" ? "admin" : "user";
}

function normalizeAdminSubscriptionValue(raw) {
  const value = String(raw || "NONE").trim().toUpperCase();
  if (value === "FREE") {
    return "NONE";
  }
  // Accept any plan that exists in the membership catalog, plus the legacy fixed set
  if (Object.prototype.hasOwnProperty.call(DEFAULT_MEMBERSHIP_CATALOG, value) || value === "NONE") {
    return value;
  }
  return "NONE";
}

function normalizeMembershipStatusValue(raw) {
  const value = String(raw || "NONE").trim().toUpperCase();
  if (["PENDING", "ACTIVE", "EXPIRED", "DECLINED", "DISCUSSION", "CANCELLED"].includes(value)) {
    return value;
  }
  return "NONE";
}

function getMembershipPlans() {
  return sysSettings?.memberships?.plans || {};
}

function getMembershipConfig() {
  return sysSettings?.memberships?.config || {
    defaultTermDays: DEFAULT_MEMBERSHIP_TERM_DAYS,
  };
}

function getMembershipPlan(planId) {
  const normalizedId = normalizeMembershipPlanId(planId);
  if (!normalizedId) return null;
  return getMembershipPlans()[normalizedId] || null;
}

function serializeMembershipPlan(plan) {
  if (!plan) return null;
  return {
    ...plan,
    storageLimitGb: gigabytesFromBytes(plan.storageLimit),
    uploadLimitMb: Number.isFinite(Number(plan.uploadLimit)) && Number(plan.uploadLimit) > 0
      ? Math.round(Number(plan.uploadLimit) / (1024 * 1024))
      : null,
    allowedSources: plan.allowedSources || ["upload"],
    sourceLimits: plan.sourceLimits ?? {},
  };
}

function formatMembershipPriceLabel(plan) {
  if (!plan) return "Discussion required";
  if (plan.priceLabel) return plan.priceLabel;
  if (Number.isFinite(Number(plan.monthlyPriceInr)) && Number(plan.monthlyPriceInr) > 0) {
    return `Rs. ${Math.round(Number(plan.monthlyPriceInr))} / month`;
  }
  return plan.discussionRequired ? "Discussion required" : "Custom";
}

function normalizeMembershipRequestStatus(raw) {
  const value = String(raw || "PENDING").trim().toUpperCase();
  if (["PENDING", "APPROVED", "DECLINED", "EXPIRED", "CANCELLED"].includes(value)) {
    return value;
  }
  return "PENDING";
}

function getMembershipRequestRecord(requestId) {
  if (!requestId || !membershipRequestStore[requestId]) {
    return null;
  }
  const raw = membershipRequestStore[requestId] || {};
  const plan = getMembershipPlan(raw.requestedPlanId || raw.membershipPlan || raw.planId);
  const planId = plan?.id || normalizeMembershipPlanId(raw.requestedPlanId || raw.membershipPlan || raw.planId);
  const requestedStorage = Number(raw.requestedStorageLimit);
  const requestedThreads = Number(raw.requestedThreadLimit);
  const finalStorage = Number(raw.finalStorageLimit);
  const finalThreads = Number(raw.finalThreadLimit);

  return {
    id: raw.id || requestId,
    uid: String(raw.uid || "").trim(),
    fullName: cleanProfileText(raw.fullName, 160),
    email: cleanProfileText(raw.email, 160).toLowerCase(),
    phone: cleanProfileText(raw.phone, 40),
    background: cleanProfileText(raw.background, 120),
    purpose: cleanProfileMultiline(raw.purpose, 600),
    requestedPlanId: planId || null,
    requestedPlanLabel: cleanProfileText(raw.requestedPlanLabel, 80) || plan?.label || planId || "Membership",
    requestedStorageLimit: Number.isFinite(requestedStorage) && requestedStorage > 0
      ? Math.round(requestedStorage)
      : plan?.storageLimit || null,
    requestedThreadLimit: Number.isFinite(requestedThreads) && requestedThreads >= 0
      ? Math.round(requestedThreads)
      : plan?.threadLimit ?? null,
    discussionRequired: raw.discussionRequired === true || plan?.discussionRequired === true,
    monthlyPriceInr: Number.isFinite(Number(raw.monthlyPriceInr))
      ? Math.round(Number(raw.monthlyPriceInr))
      : plan?.monthlyPriceInr ?? null,
    priceLabel: cleanProfileText(raw.priceLabel, 80) || formatMembershipPriceLabel(plan),
    status: normalizeMembershipRequestStatus(raw.status),
    
    adminNote: cleanProfileMultiline(raw.adminNote, 500),
    createdAt: Number(raw.createdAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0,
    approvedAt: Number(raw.approvedAt) || 0,
    expiresAt: Number(raw.expiresAt) || 0,
    approvedByUid: cleanProfileText(raw.approvedByUid, 160),
    finalStorageLimit: Number.isFinite(finalStorage) && finalStorage > 0 ? Math.round(finalStorage) : null,
    finalThreadLimit: Number.isFinite(finalThreads) && finalThreads >= 0 ? Math.round(finalThreads) : null,
  };
}

function listMembershipRequests(filterFn = null) {
  const requests = Object.keys(membershipRequestStore)
    .map(requestId => getMembershipRequestRecord(requestId))
    .filter(Boolean);
  const filtered = typeof filterFn === "function" ? requests.filter(filterFn) : requests;
  return filtered.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

function listMembershipRequestsForUser(uid) {
  return listMembershipRequests(request => request.uid === uid);
}
function getUserMembershipSnapshot(userOrUid) {
  const uid = typeof userOrUid === "string" ? userOrUid : userOrUid?.uid;
  const profile = uid ? (localProfileStore[uid] || {}) : {};
  const planFromProfile = normalizeMembershipPlanId(profile.membershipPlan || profile.subscription);
  const latestRequest = uid ? listMembershipRequestsForUser(uid)[0] || null : null;
  const requestFromProfile = profile.membershipRequestId ? getMembershipRequestRecord(profile.membershipRequestId) : null;
  const effectiveRequest = requestFromProfile || latestRequest;

  let state = normalizeMembershipStatusValue(profile.membershipStatus);
  let planId = planFromProfile;
  const expiresAt = Number(profile.membershipExpiresAt) || 0;
  const approvedAt = Number(profile.membershipApprovedAt) || 0;
  const requestedAt = Number(profile.membershipRequestedAt) || effectiveRequest?.createdAt || 0;

  if (state === "NONE" && effectiveRequest?.status === "PENDING") {
    state = "PENDING";
  }

  if (!planId && effectiveRequest?.requestedPlanId) {
    planId = effectiveRequest.requestedPlanId;
  }

  if (state === "ACTIVE" && expiresAt > 0 && expiresAt <= Date.now()) {
    state = "EXPIRED";
  }

  if (state === "PENDING" && effectiveRequest?.status && effectiveRequest.status !== "PENDING") {
    state = effectiveRequest.status === "APPROVED" ? "ACTIVE" : effectiveRequest.status;
  }

  const plan = planId ? getMembershipPlan(planId) : null;
  const canProcess = state === "ACTIVE";
  const label = plan?.label || (planId ? `${planId} Membership` : "No active membership");

  return {
    state,
    isActive: canProcess,
    canProcess,
    needsSelection: state === "NONE" || state === "EXPIRED" || state === "DECLINED" || state === "CANCELLED",
    isPending: state === "PENDING" || state === "DISCUSSION",
    planId: planId || null,
    label,
    plan: serializeMembershipPlan(plan),
    requestId: effectiveRequest?.id || cleanProfileText(profile.membershipRequestId, 160) || null,
    requestedAt,
    approvedAt,
    expiresAt,
    priceLabel: cleanProfileText(profile.membershipPriceLabel, 80) || formatMembershipPriceLabel(plan),
    monthlyPriceInr: Number.isFinite(Number(profile.membershipPriceInr))
      ? Math.round(Number(profile.membershipPriceInr))
      : plan?.monthlyPriceInr ?? null,
    requestedPlanId: effectiveRequest?.requestedPlanId || null,
    requestedPlanLabel: effectiveRequest?.requestedPlanLabel || "",
    discussionRequired: plan?.discussionRequired === true || effectiveRequest?.discussionRequired === true,
    activeRequest: effectiveRequest,
  };
}

function getUserPolicySnapshot(userOrUid) {
  const uid = typeof userOrUid === "string" ? userOrUid : userOrUid?.uid;
  const profile = uid ? (localProfileStore[uid] || {}) : {};
  const membership = getUserMembershipSnapshot(uid);
  const parsedStorageLimit = Number(profile.storageLimit);
  const parsedUploadLimit = Number(profile.uploadLimit);
  const parsedThreadLimit = Number(profile.threadLimit);
  const planStorageLimit = Number(membership.plan?.storageLimit);
  const planUploadLimit = Number(membership.plan?.uploadLimit);
  const planThreadLimit = Number(membership.plan?.threadLimit);
  const canProcess = membership.canProcess === true;

  const effectiveStorageLimit = canProcess
    ? Number.isFinite(parsedStorageLimit) && parsedStorageLimit > 0
      ? Math.round(parsedStorageLimit)
      : Number.isFinite(planStorageLimit) && planStorageLimit > 0
        ? Math.round(planStorageLimit)
        : USER_STORAGE_LIMIT
    : 0;
  const effectiveThreadLimit = canProcess
    ? Number.isFinite(parsedThreadLimit) && parsedThreadLimit > 0
      ? Math.max(1, Math.min(32, Math.round(parsedThreadLimit)))
      : Number.isFinite(planThreadLimit) && planThreadLimit > 0
        ? Math.max(1, Math.min(32, Math.round(planThreadLimit)))
        : DEFAULT_THREAD_LIMIT
    : 0;

  // Per-user override beats the plan, which beats the hard ceiling. 0 means
  // "no membership", and the upload cap must collapse to 0 with it — otherwise
  // a lapsed account could still push a 2 GB file onto the disk.
  const effectiveUploadLimit = canProcess
    ? Number.isFinite(parsedUploadLimit) && parsedUploadLimit > 0
      ? Math.round(parsedUploadLimit)
      : Number.isFinite(planUploadLimit) && planUploadLimit > 0
        ? Math.round(planUploadLimit)
        : MAX_UPLOAD_BYTES_CEILING
    : 0;

  // Per-user allowedSources override (set by admin) beats the plan's default.
  const effectiveAllowedSources = canProcess
    ? (Array.isArray(profile.allowedSources) && profile.allowedSources.length > 0
        ? profile.allowedSources
        : membership.plan?.allowedSources || ["upload"])
    : ["upload"];
  const effectiveSourceLimits = canProcess
    ? (membership.plan?.sourceLimits ?? {})
    : {};

  return {
    status: normalizeAdminStatusValue(profile.status),
    role: normalizeAdminRoleValue(profile.role),
    subscription: membership.planId || normalizeAdminSubscriptionValue(profile.subscription),
    storageLimit: effectiveStorageLimit,
    uploadLimit: effectiveUploadLimit,
    threadLimit: effectiveThreadLimit,
    allowedSources: effectiveAllowedSources,
    sourceLimits: effectiveSourceLimits,
    membership,
  };
}

function pushPolicyToUser(uid) {
  try {
    const policy = getUserPolicySnapshot(uid);
    io.to(userRoom(uid)).emit("policy_updated", { policy });
  } catch (_) {}
}

function sanitizeAdminProfileUpdates(existing = {}, updates = {}) {
  const next = { ...existing };

  const shouldNormalizeProfile = [
    "displayName",
    "fullName",
    "firstName",
    "lastName",
    "email",
    "phone",
    "organization",
    "background",
    "purpose",
  ].some(key => Object.prototype.hasOwnProperty.call(updates, key));

  if (shouldNormalizeProfile) {
    const normalized = normalizeProfilePayload(
      { ...existing, ...updates },
      {
        email: updates.email || existing.email || "",
        displayName:
          updates.displayName ||
          updates.fullName ||
          existing.displayName ||
          existing.fullName ||
          "",
      },
      existing
    );

    next.firstName = normalized.firstName;
    next.lastName = normalized.lastName;
    next.fullName = normalized.fullName;
    next.displayName = normalized.fullName;
    next.email = normalized.email;
    next.phone = normalized.phone;
    next.organization = normalized.organization;
    next.background = normalized.background;
    next.purpose = normalized.purpose;
    next.createdAt = existing.createdAt || normalized.createdAt || now();
    next.updatedAt = now();
  }

  if (Object.prototype.hasOwnProperty.call(updates, "status")) {
    next.status = normalizeAdminStatusValue(updates.status);
  }

  if (Object.prototype.hasOwnProperty.call(updates, "role")) {
    next.role = normalizeAdminRoleValue(updates.role);
  }

  if (Object.prototype.hasOwnProperty.call(updates, "subscription")) {
    next.subscription = normalizeAdminSubscriptionValue(updates.subscription);
  }

  if (Object.prototype.hasOwnProperty.call(updates, "storageLimit")) {
    const parsed = Number(updates.storageLimit);
    if (Number.isFinite(parsed) && parsed > 0) {
      next.storageLimit = Math.round(parsed);
    }
  }

  if (Object.prototype.hasOwnProperty.call(updates, "threadLimit")) {
    const parsed = Number(updates.threadLimit);
    if (Number.isFinite(parsed) && parsed > 0) {
      next.threadLimit = Math.max(1, Math.min(32, Math.round(parsed)));
    }
  }

  if (Object.prototype.hasOwnProperty.call(updates, "allowedSources")) {
    const VALID_SOURCES = ["upload", "era5", "cmip6", "aws", "esgf"];
    if (updates.allowedSources === null || updates.allowedSources === undefined) {
      delete next.allowedSources;
    } else if (Array.isArray(updates.allowedSources)) {
      const cleaned = updates.allowedSources.filter(s => VALID_SOURCES.includes(s));
      next.allowedSources = cleaned.length > 0 ? cleaned : ["upload"];
    }
  }

  next.updatedAt = now();
  next.createdAt = existing.createdAt || next.createdAt || now();
  return next;
}

function defaultOutputFilename(sourceName = "output.zip") {
  const base = String(sourceName || "output")
    .replace(/\.[^/.]+$/, "")
    .trim();
  return `${base || "output"}.csv`;
}

function sanitizeOutputFilename(rawName, fallbackSourceName = "output.zip") {
  const candidate = String(rawName || "").trim();
  const normalized = (candidate || defaultOutputFilename(fallbackSourceName))
    .replace(/[\\/]+/g, "_")
    .replace(/["'`<>]+/g, "_")
    .replace(/[\x00-\x1f\x7f]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const base = normalized.replace(/\.[^/.]+$/, "").trim() || "output";
  return `${base}.csv`;
}

function resolveModuleStorageDir(metadata) {
  const ownerPaths = getStoragePaths(metadata.ownerUid);
  if (metadata.ownerUid === "system-admin") {
    return path.join(ROOT, "correction");
  }
  return metadata.isShared ? path.join(GLOBAL_DIR, "modules") : ownerPaths.corrected;
}

function resolveModuleScriptPath(metadata) {
  if (!metadata?.script?.internalName) return null;
  return path.join(resolveModuleStorageDir(metadata), metadata.script.internalName);
}

function resolveModuleTheoryPath(metadata) {
  if (!metadata?.theory?.internalName) return null;
  return path.join(resolveModuleStorageDir(metadata), metadata.theory.internalName);
}

function inspectModuleAggregationSchema(modulePath) {
  if (!modulePath || !fs.existsSync(modulePath)) return null;

  // Security: Validate module path is within allowed directories
  const resolvedPath = path.resolve(modulePath);
  const allowedRoots = [
    path.join(ROOT, "correction"),
    STORAGE_ROOT,
  ];

  const isAllowed = allowedRoots.some(root => {
    const resolvedRoot = path.resolve(root);
    return resolvedPath.startsWith(resolvedRoot + path.sep);
  });

  if (!isAllowed) {
    console.error(`[SECURITY] Module path outside allowed directories: ${modulePath}`);
    return null;
  }

  // Security: Ensure path doesn't contain traversal attempts
  if (modulePath.includes('..') || modulePath.includes('\0')) {
    console.error(`[SECURITY] Invalid module path (traversal attempt): ${modulePath}`);
    return null;
  }

  try {
    const stat = fs.statSync(modulePath);
    const cacheKey = `${modulePath}:${stat.mtimeMs}`;
    if (moduleSchemaCache.has(cacheKey)) {
      return moduleSchemaCache.get(cacheKey);
    }

    const result = spawnSync(PYTHON_BIN, [INSPECT_MODULE_PY, "--module_path", modulePath], {
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
      timeout: 15_000,
    });

    if (result.error) {
      console.warn("Module schema inspection failed:", result.error.message);
      return null;
    }

    const payload = JSON.parse((result.stdout || "{}").trim() || "{}");
    const schema = payload.aggregationSchema || null;
    if (schema) {
      moduleSchemaCache.set(cacheKey, schema);
    }
    return schema;
  } catch (err) {
    console.warn("Module schema inspection failed:", err.message);
    return null;
  }
}

function attachModuleSchema(metadata) {
  if (!metadata) return metadata;
  const modulePath = resolveModuleScriptPath(metadata);
  const aggregationSchema = inspectModuleAggregationSchema(modulePath);
  return aggregationSchema ? { ...metadata, aggregationSchema } : { ...metadata };
}

function canUserAccessModule(user, metadata) {
  if (!user || !metadata) return false;
  if (metadata.isShared) return true;
  return metadata.ownerUid === user.uid;
}

function sanitizeAttachmentFilename(rawName, fallback = "download.bin") {
  const candidate = String(rawName || fallback || "download.bin")
    .replace(/[\\/]+/g, "_")
    .replace(/["'`<>]+/g, "_")
    .replace(/[\x00-\x1f\x7f]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return candidate || fallback;
}

function buildAttachmentDisposition(filename, fallback = "download.bin") {
  const safeName = sanitizeAttachmentFilename(filename, fallback);
  const asciiName = safeName.replace(/[^a-zA-Z0-9._ -]/g, "_");
  const encodedName = encodeURIComponent(safeName)
    .replace(/['()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/\*/g, "%2A");

  return {
    safeName,
    header: `attachment; filename="${asciiName.replace(/"/g, "")}"; filename*=UTF-8''${encodedName}`,
  };
}

function buildDownloadDisposition(filename) {
  return buildAttachmentDisposition(
    sanitizeOutputFilename(filename, filename),
    "download.csv"
  );
}

async function syncToS3(localPath) {
  if (!fileBackend?.isS3 || !localPath) return;
  try {
    const key = fileBackend.toKey(localPath);
    await fileBackend.put(key, localPath);
    console.log(`[S3] Synced ${key}`);
  } catch (err) {
    console.error(`[S3] Sync failed for ${localPath}: ${err.message}`);
  }
}

async function putJsonToS3(s3Key, obj) {
  if (!fileBackend?.isS3) return;
  try {
    await fileBackend.putBuffer(s3Key, Buffer.from(JSON.stringify(obj, null, 2)), "application/json");
    console.log(`[S3] Wrote ${s3Key}`);
  } catch (err) {
    console.error(`[S3] putBuffer failed for ${s3Key}: ${err.message}`);
  }
}

async function deleteFromS3(localPath) {
  if (!fileBackend?.isS3 || !localPath) return;
  try {
    const key = fileBackend.toKey(localPath);
    await fileBackend.delete(key);
  } catch (err) {
    console.error(`[S3] Delete failed for ${localPath}: ${err.message}`);
  }
}

/**
 * Delete the stored object for a local path BEFORE touching metadata.
 *
 * A failure here must propagate: callers report it instead of removing the
 * meta.json entry, so the file stays visible in the dashboard and can be
 * retried. Deleting the metadata first would claim success while the object
 * lives on in the bucket forever.
 */
async function deleteRemoteObject(localPath) {
  if (!fileBackend?.isS3 || !localPath) return;
  const key = fileBackend.toKey(localPath);
  await fileBackend.delete(key);
}

// Serve a landing/SEO HTML file with %%DOC_URL%% replaced by the configured
// docs subdomain (DOC_DOMAIN env var → APP_DOMAIN fallback → hardcoded default).
function sendTemplatedLanding(res, filePath) {
  fs.readFile(filePath, "utf8", (err, html) => {
    if (err) return res.status(err.code === "ENOENT" ? 404 : 500).end();
    res.type("html").send(
      html.replaceAll("%%DOC_URL%%", DOC_URL)
          .replaceAll("%%APP_URL%%", PUBLIC_BASE_URL)
    );
  });
}

function sendFileDownload(res, filePath, filename, contentType = "application/octet-stream") {
  const stat = statIfExists(filePath);
  if (!stat) {
    if (fileBackend?.isS3) return sendFileDownloadFromS3(res, filePath, filename, contentType);
    return false;
  }

  const isGzipped = filePath.endsWith(GZ_SUFFIX);
  const presentedName = isGzipped ? logicalOutputName(filename || filePath) : filename;

  const { safeName, header } = buildAttachmentDisposition(presentedName);
  res.setHeader(
    "Access-Control-Expose-Headers",
    "Content-Disposition, X-Download-Filename, Content-Type, Content-Length, Content-Encoding"
  );
  res.setHeader("Content-Disposition", header);
  res.setHeader("X-Download-Filename", safeName);
  res.setHeader("Content-Type", contentType);
  if (isGzipped) {
    res.setHeader("Content-Encoding", "gzip");
    res.removeHeader("Content-Length");
  } else {
    res.setHeader("Content-Length", stat.size);
  }
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const stream = fs.createReadStream(filePath);
  stream.on("error", (err) => {
    console.error("Download stream failed:", err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: "Download failed." });
      return;
    }
    res.destroy(err);
  });
  stream.pipe(res);
  return true;
}

async function sendFileDownloadFromS3(res, filePath, filename, contentType) {
  const key = fileBackend.toKey(filePath);
  const s3Stat = await fileBackend.stat(key);
  if (!s3Stat) return false;

  const isGzipped = filePath.endsWith(GZ_SUFFIX);
  const presentedName = isGzipped ? logicalOutputName(filename || filePath) : filename;

  if (isGzipped) {
    const { safeName, header } = buildAttachmentDisposition(presentedName);
    res.setHeader("Access-Control-Expose-Headers",
      "Content-Disposition, X-Download-Filename, Content-Type, Content-Encoding");
    res.setHeader("Content-Disposition", header);
    res.setHeader("X-Download-Filename", safeName);
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Encoding", "gzip");
    res.removeHeader("Content-Length");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const stream = await fileBackend.get(key);
    stream.pipe(res);
    return true;
  }

  const url = await fileBackend.getSignedUrl(key);
  if (url) {
    res.redirect(302, url);
    return true;
  }
  return false;
}

function sendCsvDownload(res, filePath, filename) {
  return sendFileDownload(res, filePath, filename, "text/csv; charset=utf-8");
}

function getPreviewRowLimit(rawValue) {
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(parsed)) return 12;
  return Math.max(3, Math.min(parsed, 50));
}

async function readCsvPreview(filePath, maxRows = 12) {
  const maxLines = maxRows + 1;
  const MAX_LINE_BYTES = 1024 * 1024; // 1 MB per line max
  const isGz = filePath && filePath.endsWith(GZ_SUFFIX);
  let raw;
  if (fs.existsSync(filePath)) {
    raw = fs.createReadStream(filePath);
  } else if (fileBackend?.isS3) {
    const key = fileBackend.toKey(filePath);
    if (!(await fileBackend.exists(key))) return { previewText: "", truncated: false, displayedRows: 0 };
    raw = await fileBackend.get(key);
  } else {
    return { previewText: "", truncated: false, displayedRows: 0 };
  }
  const stream = isGz ? raw.pipe(zlib.createGunzip()) : raw;
  stream.setEncoding("utf8");
  const rl = readline.createInterface({
    input: stream,
    crlfDelay: Infinity,
  });

  const lines = [];
  let truncated = false;
  let totalBytes = 0;
  const MAX_PREVIEW_BYTES = 5 * 1024 * 1024; // 5 MB total preview cap

  try {
    for await (const line of rl) {
      const lineBytes = Buffer.byteLength(line, "utf8");
      if (lineBytes > MAX_LINE_BYTES) {
        lines.push(line.slice(0, MAX_LINE_BYTES) + "... [truncated]");
        truncated = true;
        break;
      }
      totalBytes += lineBytes;
      if (totalBytes > MAX_PREVIEW_BYTES) {
        truncated = true;
        break;
      }
      lines.push(line);
      if (lines.length > maxLines) {
        truncated = true;
        break;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
    if (isGz) raw.destroy();
  }

  if (lines.length > maxLines) {
    lines.length = maxLines;
  }

  return {
    previewText: lines.join("\n"),
    truncated,
    displayedRows: Math.max(0, lines.length - 1),
  };
}

async function countCsvRows(filePath) {
  return new Promise((resolve) => {
    let count = 0;
    let hasData = false;
    const raw = fs.createReadStream(filePath);
    const stream = filePath.endsWith(GZ_SUFFIX) ? raw.pipe(zlib.createGunzip()) : raw;
    stream.on("data", chunk => {
      hasData = true;
      for (let i = 0; i < chunk.length; i++) {
        if (chunk[i] === 0x0a) count++;
      }
    });
    stream.on("end", () => {
      resolve(hasData ? count : 0);
    });
    stream.on("error", () => resolve(0));
  });
}

async function sendCsvPreview(res, filePath, filename, maxRows = 12) {
  const stat = statIfExists(filePath);
  if (!stat) return false;

  const { safeName } = buildDownloadDisposition(filename);
  // Run preview read and total row count in parallel
  const [preview, rawLineCount] = await Promise.all([
    readCsvPreview(filePath, maxRows),
    countCsvRows(filePath),
  ]);
  // rawLineCount = newlines. Header line + data rows. Subtract 1 for header.
  const totalRows = Math.max(preview.displayedRows, rawLineCount > 0 ? rawLineCount - 1 : 0);

  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.json({
    filename: safeName,
    size: stat.size,
    maxRows,
    totalRows,
    ...preview,
  });
  return true;
}

function resolveCorrectionResultPath(userPaths, runId, rawFilename) {
  const decodedName = decodeStorageFilename(rawFilename);
  if (!decodedName) return null;
  const tempPath = path.join(userPaths.root, `run_${runId}`, "output", decodedName);
  if (fs.existsSync(tempPath)) {
    return { filePath: tempPath, storageLabel: "temp" };
  }

  const permPath = path.join(userPaths.corrected, decodedName);
  if (fs.existsSync(permPath)) {
    return { filePath: permPath, storageLabel: "perm" };
  }

  // Search dataset-based storage: datasets/<datasetId>/corrections/<filename>
  if (userPaths.datasets && fs.existsSync(userPaths.datasets)) {
    try {
      const datasetDirs = fs.readdirSync(userPaths.datasets);
      for (const datasetId of datasetDirs) {
        const datasetCorrPath = path.join(userPaths.datasets, datasetId, "corrections", decodedName);
        if (fs.existsSync(datasetCorrPath)) {
          return { filePath: datasetCorrPath, storageLabel: "dataset" };
        }
      }
    } catch {}
  }

  return null;
}

function userRoom(uid) {
  return `user:${uid}`;
}

function jobRoom(jobId) {
  return `job:${jobId}`;
}

function getBearerToken(source) {
  if (typeof source !== "string") return null;
  const value = source.trim();
  if (!value) return null;
  if (value.toLowerCase().startsWith("bearer ")) {
    return value.slice(7).trim() || null;
  }
  return value;
}

function makeAuthError(status, message, code = "") {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

async function verifyFirebaseToken(token) {
  if (FIREBASE_ADMIN_READY) {
    try {
      const decoded = await admin.auth().verifyIdToken(token);
      return {
        uid: decoded.uid,
        email: decoded.email || null,
        emailVerified: decoded.email_verified === true,
        displayName: decoded.name || decoded.displayName || null,
        authType: "firebase",
        deviceId: null,
      };
    } catch {
      throw makeAuthError(401, "Your session expired. Please sign in again.");
    }
  }

  return verifyFirebaseTokenWithPublicCerts(token);
}

async function resolveRequestUser(req) {
  const token = getBearerToken(req.headers.authorization);

  if (token) {
    return await verifyFirebaseToken(token);
  }

  // No credentials → anonymous. requireAuth rejects anonymous on endpoints
  // that require sign-in; public endpoints tolerate it.
  return {
    uid: "anonymous",
    email: null,
    authType: "anonymous",
  };
}

async function resolveSocketUser(auth = {}) {
  const token = getBearerToken(auth.token);

  if (token) {
    try {
      return await verifyFirebaseToken(token);
    } catch (err) {
      console.warn("⚠️  Socket token invalid, rejecting.");
    }
  }

  throw new Error("Authentication required for realtime updates.");
}

async function requireAuth(req, res, next) {
  try {
    const user = await resolveRequestUser(req);

    if (!user || user.uid === "anonymous" || user.uid === "guest-researcher") {
      throw makeAuthError(401, "Sign in to continue.");
    }

    req.user = user;
    const policy = getUserPolicySnapshot(user);

    if (policy.role !== "admin" && policy.status === "SUSPENDED") {
      throw makeAuthError(403, "Your account is suspended. Please contact the administrator.");
    }

    const membershipBypassPaths = new Set([
      "/api/profile",
      "/api/membership/status",
      "/api/membership/request",
      "/api/membership/catalog",
    ]);

    if (policy.role !== "admin" && !policy.membership.canProcess && !membershipBypassPaths.has(req.path)) {
      const membershipState = policy.membership.state;
      const errorCode = membershipState === "PENDING"
        ? "membership_pending"
        : membershipState === "EXPIRED"
          ? "membership_expired"
          : "membership_required";
      const message = membershipState === "PENDING"
        ? "Your membership request is pending admin approval. Complete the approval flow to unlock processing."
        : membershipState === "EXPIRED"
          ? "Your membership has expired. Renew or choose a new membership plan to continue."
          : "Choose an active membership plan to continue using the protected workspace.";
      throw makeAuthError(403, message, errorCode);
    }

    req.policy = policy;
    next();
  } catch (err) {
    const membership = req?.user?.uid ? getUserPolicySnapshot(req.user).membership : null;
    res.status(err.status || 500).json({ error: err.message, code: err.code || "", membership });
  }
}

function requireSourceAccess(sourceId) {
  return (req, res, next) => {
    const allowed = req.policy?.allowedSources || ["upload"];
    if (allowed.includes(sourceId)) return next();
    const label = DATA_SOURCE_REGISTRY[sourceId]?.label || sourceId;
    res.status(403).json({
      error: `${label} is not available on your current plan. Upgrade to unlock this data source.`,
      code: "source_not_allowed",
      sourceId,
    });
  };
}

async function identifyUser(req, res, next) {
  try {
    req.user = await resolveRequestUser(req);
    next();
  } catch {
    req.user = { uid: "anonymous", authType: "anonymous" };
    next();
  }
}

// ── Secure One-Time Download Tokens ───────────────────────────────────────
function generateDownloadToken(runId, filename, creatorUid) {
  const expiry = Date.now() + 6 * 60 * 60 * 1000; // 6 hours
  const data = `${runId}:${filename}:${creatorUid}:${expiry}`;
  const signature = createHmac("sha256", SERVER_SECRET).update(data).digest("hex");
  return `${expiry}.${creatorUid}.${signature}`;
}

function verifyDownloadToken(runId, filename, token) {
  if (!token) return null;
  try {
    const [expiry, creatorUid, signature] = token.split(".");
    if (Date.now() > parseInt(expiry, 10)) return null;
    
    const data = `${runId}:${filename}:${creatorUid}:${expiry}`;
    const expected = createHmac("sha256", SERVER_SECRET).update(data).digest("hex");
    const sigBuf = Buffer.from(signature, "hex");
      const expBuf = Buffer.from(expected, "hex");
      if (sigBuf.length !== expBuf.length) return null;
      return timingSafeEqual(sigBuf, expBuf) ? creatorUid : null;
  } catch {
    return null;
  }
}

// ── Third-party credentials (CDS / Copernicus) ────────────────────────────
// Researchers bring their own Copernicus personal access token. It is stored
// encrypted at rest and handed to the worker through the environment, never
// through argv — anything sharing the container can read another process's
// command line out of /proc, but not its environment.
//
// AES-256-GCM rather than a bare cipher so tampering with the stored blob is
// detected on decrypt instead of yielding garbage that gets sent to CDS.
const CREDENTIAL_KEY_LABEL = "imdaa:credential:v1";

function credentialKey() {
  // Derived, not SERVER_SECRET itself, so this key is domain-separated from
  // the HMAC used for download tokens.
  return createHash("sha256").update(`${SERVER_SECRET}|${CREDENTIAL_KEY_LABEL}`).digest();
}

function encryptSecret(plaintext) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", credentialKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: enc.toString("base64"),
  };
}

/**
 * Returns null rather than throwing on any failure.
 *
 * The common cause is not tampering but a rotated or ephemeral SERVER_SECRET:
 * in dev mode the secret is regenerated each boot, so every previously
 * stored token becomes undecryptable. Callers treat null as "no token on file"
 * and ask the user to re-enter it, which is the correct outcome either way.
 */
function decryptSecret(blob) {
  if (!blob?.iv || !blob?.tag || !blob?.data) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", credentialKey(), Buffer.from(blob.iv, "base64"));
    decipher.setAuthTag(Buffer.from(blob.tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(blob.data, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

function credentialsPath(uid) {
  const paths = getStoragePaths(uid);
  return paths ? path.join(paths.root, "credentials.json") : null;
}

async function readCredentials(uid) {
  if (FIREBASE_ADMIN_READY) {
    try {
      const snap = await db.ref(`credentials/${uid}`).once("value");
      const val = snap.val();
      if (val && typeof val === "object") return val;
    } catch (err) {
      log.system.warn(`[CREDENTIALS] Firebase read failed for ${uid}: ${err.message}`);
    }
  }
  const file = credentialsPath(uid);
  if (!file || !fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) || {};
  } catch (err) {
    log.system.warn(`[CREDENTIALS] Unreadable store for ${uid}: ${err.message}`);
    return {};
  }
}

async function writeCredentials(uid, store) {
  if (FIREBASE_ADMIN_READY) {
    try {
      await db.ref(`credentials/${uid}`).set(store);
    } catch (err) {
      log.system.warn(`[CREDENTIALS] Firebase write failed for ${uid}: ${err.message}`);
    }
  }
  if (!FIREBASE_ADMIN_READY) {
    const file = credentialsPath(uid);
    if (!file) throw new Error("No storage path for user.");
    atomicWriteFileSync(file, JSON.stringify(store, null, 2), { mode: 0o600 });
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* best effort — some volume drivers ignore chmod */
    }
  }
}

async function getCdsToken(uid, session) {
  const token = decryptSecret((await readCredentials(uid)).cds?.secret);
  if (token) return token;
  return session?.cdsToken || null;
}

async function setCdsToken(uid, token, session) {
  const store = await readCredentials(uid);
  store.cds = {
    secret: encryptSecret(token),
    last4: String(token).slice(-4),
    updatedAt: now(),
  };
  await writeCredentials(uid, store);
  if (session) session.cdsToken = token;
}

async function clearCdsToken(uid, session) {
  const store = await readCredentials(uid);
  delete store.cds;
  await writeCredentials(uid, store);
  if (session) delete session.cdsToken;
}

// ── GEE per-user OAuth credentials ─────────────────────────────────────────

async function storeGeeCredentials(uid, clientId, clientSecret, refreshToken, project, asset) {
  const store = await readCredentials(uid);
  store.gee = {
    clientId,
    clientSecret,
    refreshToken,
    project: project || null,
    asset: asset || null,
    updatedAt: now(),
  };
  await writeCredentials(uid, store);
}

async function clearGeeCredentials(uid) {
  const store = await readCredentials(uid);
  delete store.gee;
  await writeCredentials(uid, store);
}

// GEE credential helpers end here.

function getZipPaths(jobId, jobLike = {}) {
  const paths = getStoragePaths(jobLike.uid);

  // 1. Try zipFiles[] — verify each path exists, try to reconstruct stale ones
  if (Array.isArray(jobLike.zipFiles) && jobLike.zipFiles.length > 0) {
    const resolvedPaths = [];
    for (const f of jobLike.zipFiles) {
      // Direct path still valid
      if (f.path && statIfExists(f.path)) {
        resolvedPaths.push(f.path);
        continue;
      }
      // Stale path — try to find the file by its stored name in dataset source folders
      const storedName = (f.storageName || f.name) ? path.basename(f.storageName || f.name) : null;
      let found = false;
      if (storedName && paths) {
        const datasetsDir = paths.datasets;
        if (datasetsDir && fs.existsSync(datasetsDir)) {
          try {
            for (const dsId of fs.readdirSync(datasetsDir)) {
              const candidate = path.join(datasetsDir, dsId, "source", storedName);
              if (statIfExists(candidate)) { resolvedPaths.push(candidate); found = true; break; }
            }
          } catch (_) {}
        }
        // Also try uploads/ folder
        if (!found) {
          const uploadCandidate = path.join(paths.uploads, storedName);
          if (statIfExists(uploadCandidate)) { resolvedPaths.push(uploadCandidate); found = true; }
        }
      }
      // If still not found, keep the original stale path so the caller sees it missing
      if (!found && f.path) resolvedPaths.push(f.path);
    }
    if (resolvedPaths.length > 0) return resolvedPaths;
  }

  // 2. Try explicit zipPath
  if (jobLike.zipPath && statIfExists(jobLike.zipPath)) return [jobLike.zipPath];

  if (!paths) return [];

  // 3. Try dataset source folder first (new upload flow stores ZIPs here)
  if (jobLike.datasetId && jobLike.uploadName) {
    const datasetPaths = getDatasetPaths(jobLike.uid, jobLike.datasetId);
    if (datasetPaths) {
      const datasetSourcePath = path.join(datasetPaths.source, jobLike.uploadName);
      if (statIfExists(datasetSourcePath)) return [datasetSourcePath];
    }
  }

  // 4. Try scanning ALL dataset source folders for this uploadName (stale datasetId)
  if (jobLike.uploadName) {
    const datasetsDir = paths.datasets;
    if (datasetsDir && fs.existsSync(datasetsDir)) {
      try {
        for (const dsId of fs.readdirSync(datasetsDir)) {
          const candidate = path.join(datasetsDir, dsId, "source", jobLike.uploadName);
          if (statIfExists(candidate)) return [candidate];
        }
      } catch (_) {}
    }
  }

  // 5. Fall back to uploads/ folder (old upload flow)
  if (jobLike.uploadName) return [path.join(paths.uploads, jobLike.uploadName)];
  const fallbackExt = jobLike.uploadExt || path.extname(jobLike.filename || "") || ".zip";
  return [path.join(paths.uploads, `${jobId}${fallbackExt}`)];
}

function getZipPath(jobId, jobLike = {}) {
  const allPaths = getZipPaths(jobId, jobLike);
  // Prefer the first path that actually exists
  const existing = allPaths.find(p => statIfExists(p));
  return existing || (allPaths.length > 0 ? allPaths[0] : null);
}


// ── Compressed outputs ────────────────────────────────────────────────────
// CSVs are stored gzipped: climate output compresses roughly 4x, which is the
// difference between a 100 GB volume holding 100 GB of results and ~400 GB.
//
// The job record keeps the LOGICAL ".csv" name throughout. Only the bytes on
// disk carry ".gz", and resolution happens here so that stat, delete, download
// and inventory all keep working through the single existing accessor rather
// than each learning about compression.
const GZ_SUFFIX = ".gz";

/** The real file for a logical path: compressed form first, then plain. */
function resolveStoredFile(logicalPath) {
  if (!logicalPath) return null;
  if (!logicalPath.endsWith(GZ_SUFFIX)) {
    const gz = logicalPath + GZ_SUFFIX;
    if (fs.existsSync(gz)) return gz;
  }
  return fs.existsSync(logicalPath) ? logicalPath : null;
}

/** Strip the storage-level .gz so users always see and save a .csv. */
function logicalOutputName(filePath) {
  const base = path.basename(filePath || "");
  return base.endsWith(GZ_SUFFIX) ? base.slice(0, -GZ_SUFFIX.length) : base;
}

/**
 * Get the output path for a job.
 * In S3 mode, returns the local staging path (which is where the job expects output).
 * The actual output may be in S3 - use getOutputFileSize() for actual file stats.
 */
function getOutputPath(jobId, jobLike = {}) {
  const declared = resolveStoredFile(jobLike.outputPath);
  if (declared) return declared;

  const paths = getStoragePaths(jobLike.uid);
  if (!paths) return null;

  // NEW: Check for dataset-based output path first
  if (jobLike.datasetId) {
    const datasetPaths = getDatasetPaths(jobLike.uid, jobLike.datasetId);
    if (datasetPaths) {
      const finalName = jobLike.outputFilename || `${jobId}_wide.csv`;
      const datasetOutputPath = path.join(datasetPaths.processed, finalName);
      return resolveStoredFile(datasetOutputPath) || datasetOutputPath;
    }
  }

  if (jobLike.runId && jobLike.outputFilename) {
    const correctionResult = resolveCorrectionResultPath(paths, jobLike.runId, jobLike.outputFilename);
    if (correctionResult?.filePath) {
      return correctionResult.filePath;
    }
  }

  // Try multiple naming fallbacks for backward compatibility
  const suffixes = [
    jobLike.outputFilename,
    `${jobId}_wide.csv`,
    `${jobId}.csv`,
    `${jobId}.zip`,
    "result.csv",
    "output.csv"
  ].filter(Boolean);

  for (const s of suffixes) {
    const found = resolveStoredFile(path.join(paths.processed, s));
    if (found) return found;
  }

  // Final fallback (expected path for new jobs)
  const finalName = jobLike.outputFilename || `${jobId}_wide.csv`;
  return path.join(paths.processed, finalName);
}

function statIfExists(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      return fs.statSync(filePath);
    }
  } catch {
    // Ignore filesystem races.
  }
  return null;
}

/** Returns the byte size of a file, checking local disk first then S3. */
async function getOutputFileSize(localPath) {
  const local = statIfExists(localPath);
  if (local) return local.size;
  if (fileBackend?.isS3 && localPath) {
    try {
      const s3Stat = await fileBackend.stat(fileBackend.toKey(localPath));
      return s3Stat?.size || 0;
    } catch { /* fall through */ }
  }
  return 0;
}

function cloneArray(value) {
  return Array.isArray(value) ? [...value] : [];
}

function cloneObject(value) {
  if (!value || typeof value !== "object") return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
}

function normalizeCorrectionMeta(rawMeta = null) {
  if (!rawMeta || typeof rawMeta !== "object") return null;

  const sourceBucket = ["processed", "corrected", "external"].includes(rawMeta.sourceBucket)
    ? rawMeta.sourceBucket
    : null;
  const aggregations = Array.isArray(rawMeta.aggregations)
    ? rawMeta.aggregations
      .map((agg) => ({
        temporal: cleanProfileText(agg?.temporal, 40),
        types: Array.isArray(agg?.types)
          ? agg.types.map((type) => cleanProfileText(type, 40)).filter(Boolean)
          : [],
      }))
      .filter((agg) => agg.temporal && agg.types.length)
    : [];

  const meta = {
    sourceBucket,
    sourceStorageName: cleanProfileText(rawMeta.sourceStorageName, 220),
    sourceDisplayName: cleanProfileText(rawMeta.sourceDisplayName, 220),
    sourceJobId: cleanProfileText(rawMeta.sourceJobId, 120),
    sourceArchiveName: cleanProfileText(rawMeta.sourceArchiveName, 220),
    sourceArchiveStorageName: cleanProfileText(rawMeta.sourceArchiveStorageName, 220),
    parentProcessedStorageName: cleanProfileText(rawMeta.parentProcessedStorageName, 220),
    variableHeader: cleanProfileText(rawMeta.variableHeader, 220),
    moduleId: cleanProfileText(rawMeta.moduleId, 120),
    moduleLabel: cleanProfileText(rawMeta.moduleLabel, 160),
    frequency: cleanProfileText(rawMeta.frequency, 40),
    outputPrefix: cleanProfileText(rawMeta.outputPrefix, 120),
    aggregations,
  };

  const hasValue = Object.values(meta).some((value) => {
    if (Array.isArray(value)) return value.length > 0;
    return Boolean(value);
  });

  return hasValue ? meta : null;
}

// ── Region selection ──────────────────────────────────────────────────────
// A job's spatial scope. `points` mode is the original behaviour; the legacy
// spatialFilters/distanceThreshold fields stay on the wire so saved jobs and
// the existing dashboard JS keep working untouched.
const REGION_MODES = ["all", "points", "bbox", "geojson"];

function normalizeRegion(region, fallback = {}) {
  const legacyPoints = Array.isArray(fallback.spatialFilters) ? fallback.spatialFilters : [];
  const legacyThreshold = Number(fallback.distanceThreshold) || 50;

  // No explicit region: synthesize one from the legacy fields so downstream
  // code has exactly one shape to reason about.
  if (!region || typeof region !== "object") {
    return legacyPoints.length > 0
      ? { mode: "points", points: legacyPoints, thresholdKm: legacyThreshold, bbox: null, regionId: null, gridStepDeg: null }
      : { mode: "all", points: [], thresholdKm: legacyThreshold, bbox: null, regionId: null, gridStepDeg: null };
  }

  const mode = REGION_MODES.includes(region.mode) ? region.mode : "all";
  const points = Array.isArray(region.points)
    ? region.points
        .map((p) => ({ lat: Number(p?.lat), lon: Number(p?.lon) }))
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
    : [];

  let bbox = null;
  if (region.bbox && typeof region.bbox === "object") {
    const north = Number(region.bbox.north);
    const south = Number(region.bbox.south);
    const east = Number(region.bbox.east);
    const west = Number(region.bbox.west);
    if ([north, south, east, west].every(Number.isFinite)) {
      bbox = { north, south, east, west };
    }
  }

  const gridStepDeg = Number(region.gridStepDeg);

  return {
    mode,
    points,
    thresholdKm: Number(region.thresholdKm) || legacyThreshold,
    bbox,
    regionId: isValidUuid(region.regionId) ? region.regionId : null,
    gridStepDeg: Number.isFinite(gridStepDeg) && gridStepDeg > 0 ? gridStepDeg : null,
  };
}

/**
 * Sanitize the grid summary Python reports from a peek.
 *
 * Every field is coerced and range-checked because this object is persisted,
 * mirrored to RTDB and echoed to the browser. Returns null unless the two
 * fields the UI cannot work without — nLat and nLon — are both present, so a
 * partial grid degrades to "estimate unavailable" instead of rendering a
 * confident cell count built from undefined.
 */
function normalizeGrid(grid) {
  if (!grid || typeof grid !== "object") return null;

  const nLat = Number(grid.nLat);
  const nLon = Number(grid.nLon);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLon) || nLat < 1 || nLon < 1) return null;

  const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
  const nTime = Number(grid.nTime);

  return {
    latName: typeof grid.latName === "string" ? grid.latName.slice(0, 64) : null,
    lonName: typeof grid.lonName === "string" ? grid.lonName.slice(0, 64) : null,
    nLat: Math.round(nLat),
    nLon: Math.round(nLon),
    resLatDeg: num(grid.resLatDeg),
    resLonDeg: num(grid.resLonDeg),
    south: num(grid.south),
    north: num(grid.north),
    west: num(grid.west),
    east: num(grid.east),
    lonConvention: grid.lonConvention === "0-360" ? "0-360" : "-180-180",
    nTime: Number.isFinite(nTime) && nTime > 0 ? Math.round(nTime) : null,
  };
}

// Validate a normalized region. Returns an array of human-readable errors.
function validateRegion(region, { maxBboxAreaDeg2 = Infinity } = {}) {
  const errors = [];
  if (!region) return ["Region is required."];

  if (region.mode === "points") {
    if (!region.points.length) errors.push("Points mode requires at least one point.");
    if (region.points.length > 1000) errors.push("Too many points (max 1000).");
    region.points.forEach((p, i) => {
      if (p.lat < -90 || p.lat > 90) errors.push(`Point ${i + 1}: latitude must be between -90 and 90.`);
      if (p.lon < -180 || p.lon > 180) errors.push(`Point ${i + 1}: longitude must be between -180 and 180.`);
    });
    if (!(region.thresholdKm > 0) || region.thresholdKm > 5000) {
      errors.push("Distance threshold must be between 0 and 5000 km.");
    }
  } else if (region.mode === "bbox") {
    if (!region.bbox) {
      errors.push("Bounding box mode requires north, south, east and west.");
    } else {
      const { north, south, east, west } = region.bbox;
      if (south >= north) errors.push("Bounding box south must be less than north.");
      // east < west is NOT an error: it means the box crosses the antimeridian
      // (e.g. west=170, east=-170 over the Pacific), which python/region.py
      // handles with an OR instead of an AND. Only east === west is degenerate.
      if (east === west) errors.push("Bounding box east and west must differ.");
      if (south < -90 || north > 90) errors.push("Bounding box latitudes must be between -90 and 90.");
      if (west < -180 || west > 180 || east < -180 || east > 180) {
        errors.push("Bounding box longitudes must be between -180 and 180.");
      }
      // Width measured the way the box is actually walked, west to east, so a
      // dateline-crossing box is charged for the 20 degrees it covers rather
      // than the 340 it would appear to span.
      const width = east > west ? east - west : 360 - west + east;
      const areaDeg2 = Math.abs((north - south) * width);
      if (areaDeg2 > maxBboxAreaDeg2) {
        errors.push(
          `Bounding box is too large for your plan (${areaDeg2.toFixed(0)} deg² requested, limit ${maxBboxAreaDeg2} deg²).`
        );
      }
    }
  } else if (region.mode === "geojson") {
    if (!region.regionId) errors.push("Uploaded-region mode requires a valid regionId.");
  }

  return errors;
}

// ── Uploaded region geometry storage ───────────────────────────────────────
/**
 * storage/users/<UID>/regions/<region-id>/
 *   geometry.geojson | geometry.zip   - exactly as uploaded
 *   meta.json                         - inspect_region() output + original name
 *
 * Regions live under the user's own root so the same ownership check that
 * guards uploads guards geometries: a regionId from user A cannot resolve to a
 * path under user B.
 */
function getRegionPaths(uid, regionId) {
  if (!uid || !regionId) return null;
  // Same guard as getDatasetPaths: regionId reaches the filesystem, so a
  // traversal here would read arbitrary files. Callers additionally check
  // isValidUuid(), but this must not depend on that.
  if (typeof regionId !== "string" || regionId.includes("..") || regionId.includes("/") || regionId.includes("\\")) {
    console.error(`[SECURITY] Attempted path traversal in regionId: ${regionId}`);
    return null;
  }
  const root = path.join(STORAGE_ROOT, "users", uid, "regions", regionId);
  return { root, meta: path.join(root, "meta.json") };
}

/**
 * Resolve a stored regionId to the geometry file on disk, or null.
 * Returns null rather than throwing so callers can produce their own error.
 */
async function resolveRegionFile(uid, regionId) {
  const paths = getRegionPaths(uid, regionId);
  if (!paths) return null;

  // Try local disk first
  if (fs.existsSync(paths.root)) {
    for (const name of ["geometry.geojson", "geometry.zip"]) {
      const candidate = path.join(paths.root, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }

  // S3 fallback: download to temp so Python can read it
  if (fileBackend?.isS3) {
    for (const name of ["geometry.geojson", "geometry.zip"]) {
      const candidate = path.join(paths.root, name);
      const key = fileBackend.toKey(candidate);
      if (await fileBackend.exists(key)) {
        fs.mkdirSync(paths.root, { recursive: true });
        const stream = await fileBackend.get(key);
        const { pipeline: pipelineAsync } = await import("stream/promises");
        await pipelineAsync(stream, fs.createWriteStream(candidate));
        return candidate;
      }
    }
  }
  return null;
}

function hydratePersistedJob(jobId, persisted, user) {
  const uid = user.uid;
  const authType = user.authType;
  return {
    id: jobId,
    uid: uid,
    authType: authType,
    deviceId: persisted.deviceId || user.deviceId || null,
    filename: persisted.filename || "Untitled.zip",
    outputFilename: sanitizeOutputFilename(
      persisted.outputFilename,
      persisted.filename || "Untitled.zip"
    ),
    status: persisted.status || "unknown",
    mode: persisted.mode || "online",
    timestamp: persisted.timestamp || now(),
    updatedAt: persisted.updatedAt || persisted.timestamp || now(),
    zipPath: getZipPath(jobId, { ...persisted, uid }),
    zipFiles: Array.isArray(persisted.zipFiles) ? persisted.zipFiles : [],
    allZips: Array.isArray(persisted.allZips) ? persisted.allZips : [],
    uploadName: persisted.uploadName || path.basename(getZipPath(jobId, { ...persisted, uid }) || ""),
    uploadExt: persisted.uploadExt || path.extname(persisted.uploadName || persisted.filename || "") || ".zip",
    uploadSize: persisted.uploadSize || 0,
    outputPath: getOutputPath(jobId, { ...persisted, uid }),
    percent: persisted.percent || 0,
    progress: persisted.done || 0,
    done: persisted.done || 0,
    total: persisted.total || 0,
    size: persisted.size || 0,
    threads: Math.max(1, Math.round(Number(persisted.threads) || DEFAULT_THREAD_LIMIT)),
    errors: cloneArray(persisted.errors),
    columns: cloneArray(persisted.columns),
    variants: cloneArray(persisted.variants),
    peekRows: Array.isArray(persisted.peekRows) ? persisted.peekRows : null,
    grid: normalizeGrid(persisted.grid),
    diagnosticCols: cloneArray(persisted.diagnosticCols),
    sourceJobId: persisted.sourceJobId || null,
    runId: persisted.runId || null,
    files: cloneArray(persisted.files),
    correctionMeta: normalizeCorrectionMeta(persisted.correctionMeta),
    spatialFilters: Array.isArray(persisted.spatialFilters) ? persisted.spatialFilters : [],
    distanceThreshold: persisted.distanceThreshold || 50,
    // datasetId MUST be restored: getZipPaths() and getOutputPath() both branch
    // on it, so losing it makes a rehydrated job resolve its CSV to a different
    // path than a live one and skips addFileToDataset() after conversion.
    datasetId: persisted.datasetId || null,
    kind: persisted.kind || "convert",
    jobType: persisted.jobType || null,
    region: normalizeRegion(persisted.region, persisted),
    source: persisted.source || null,
    phase: persisted.phase || null,
    executor: persisted.executor || "server",
    executorName: persisted.executorName || null,
    retainSource: persisted.retainSource === true,
    sourceReclaimedAt: persisted.sourceReclaimedAt || null,
    etaSeconds: Number.isFinite(persisted.etaSeconds) ? persisted.etaSeconds : null,
    throughput: Number.isFinite(persisted.throughput) ? persisted.throughput : null,
    cancelledBy: persisted.cancelledBy || null,
    cancelReason: persisted.cancelReason || null,
    cdsRequestId: persisted.cdsRequestId || null,
    queuePosition: null, // live-only; recomputed from Redis, never trusted from disk
  };
}

async function listUserJobs(user) {
  let records = { ...(localJobStore[user.uid] || {}) };

  if (FIREBASE_ADMIN_READY && user.authType === "firebase") {
    const snap = await db.ref(`jobs/${user.uid}`).once("value");
    records = { ...records, ...(snap.val() || {}) };
  }

  for (const [jobId, job] of Object.entries(jobs)) {
    if (job.uid === user.uid) {
      records[jobId] = { ...records[jobId], ...job };
    }
  }

  return records;
}

async function loadOwnedJob(user, jobId, { hydrate = true } = {}) {
  const liveJob = jobs[jobId];
  if (liveJob && liveJob.uid === user.uid) {
    return liveJob;
  }

  if (FIREBASE_ADMIN_READY && user.authType === "firebase") {
    const snap = await db.ref(`jobs/${user.uid}/${jobId}`).once("value");
    const persisted = snap.val();
    if (persisted) {
      if (!hydrate) return persisted;

      const hydrated = hydratePersistedJob(jobId, persisted, user);
      jobs[jobId] = hydrated;
      return hydrated;
    }
  }

  const persisted = localJobStore[user.uid]?.[jobId];
  if (!persisted) return null;
  if (!hydrate) return persisted;

  const hydrated = hydratePersistedJob(jobId, persisted, user);
  jobs[jobId] = hydrated;
  return hydrated;
}

function serializeJob(jobId, jobLike) {
  // For multi-file uploads, sum sizes of ALL zip files (not just the first)
  let zipSize = 0;
  if (Array.isArray(jobLike.zipFiles) && jobLike.zipFiles.length > 0) {
    zipSize = jobLike.zipFiles.reduce((sum, f) => {
      const s = statIfExists(f.path);
      return sum + (s?.size || f.size || 0);
    }, 0);
  }
  if (!zipSize) {
    const zipStat = statIfExists(getZipPath(jobId, jobLike));
    zipSize = zipStat?.size || 0;
  }
  // Use uploadSize as a floor so the total is never understated
  zipSize = Math.max(zipSize, jobLike.uploadSize || 0);

  const csvStat = statIfExists(getOutputPath(jobId, jobLike));
  const csvSize = csvStat?.size || jobLike.size || 0;

  const done = Number.isFinite(jobLike.done)
    ? jobLike.done
    : Number.isFinite(jobLike.progress)
      ? jobLike.progress
      : 0;
  const total = Number.isFinite(jobLike.total) ? jobLike.total : 0;
  const percent = Number.isFinite(jobLike.percent)
    ? jobLike.percent
    : total > 0
      ? Math.round((done / total) * 100)
      : 0;

  return {
    id: jobId,
    uid: jobLike.uid || null,
    authType: jobLike.authType || null,
    filename: jobLike.filename || "Untitled.zip",
    outputFilename: sanitizeOutputFilename(
      jobLike.outputFilename,
      jobLike.filename || "Untitled.zip"
    ),
    jobType: jobLike.jobType || jobLike.source?.type || (isCorrectionJob(jobLike) ? "correction" : "conversion"),
    status: jobLike.status || "unknown",
    mode: jobLike.mode || "online",
    timestamp: jobLike.timestamp || 0,
    updatedAt: jobLike.updatedAt || jobLike.timestamp || 0,
    percent,
    done,
    total,
    csvSize,
    zipSize,
    uploadSize: jobLike.uploadSize || zipSize || 0,
    totalSize: csvSize + zipSize,
    threads: Math.max(1, Math.round(Number(jobLike.threads) || DEFAULT_THREAD_LIMIT)),
    hasCsv: csvSize > 0,
    hasZip: zipSize > 0 || (jobLike.uploadSize || 0) > 0 || (Array.isArray(jobLike.allZips) && jobLike.allZips.length > 0),
    deviceId: jobLike.deviceId || null,
    uploadName: jobLike.uploadName || null,
    allZips: Array.isArray(jobLike.allZips) ? jobLike.allZips : [],
    sourceJobId: jobLike.sourceJobId || null,
    runId: jobLike.runId || null,
    files: cloneArray(jobLike.files),
    correctionMeta: normalizeCorrectionMeta(jobLike.correctionMeta),
    errors: cloneArray(jobLike.errors),
    columns: cloneArray(jobLike.columns),
    variants: cloneArray(jobLike.variants),
    spatialFilters: Array.isArray(jobLike.spatialFilters) ? jobLike.spatialFilters : [],
    distanceThreshold: jobLike.distanceThreshold || 50,
    datasetId: jobLike.datasetId || null,
    kind: jobLike.kind || "convert",
    region: normalizeRegion(jobLike.region, jobLike),
    grid: normalizeGrid(jobLike.grid),
    source: jobLike.source || null,
    phase: jobLike.phase || null,
    queuePosition: Number.isFinite(jobLike.queuePosition) ? jobLike.queuePosition : null,
    etaSeconds: Number.isFinite(jobLike.etaSeconds) ? jobLike.etaSeconds : null,
    throughput: Number.isFinite(jobLike.throughput) ? jobLike.throughput : null,
    // Where this ran. "server" or "node"; the name is shown so a user can tell
    // a slow job on a laptop from a slow job here.
    executor: jobLike.executor || "server",
    executorName: jobLike.executorName || null,
    retainSource: jobLike.retainSource === true,
    sourceReclaimedAt: jobLike.sourceReclaimedAt || null,
    cancelledBy: jobLike.cancelledBy || null,
    cancelReason: jobLike.cancelReason || null,
  };
}

// ── Job snapshot persistence ──────────────────────────────────────────────
// saveLocalJobStore() rewrites the ENTIRE pretty-printed store synchronously and
// mirrors it to Firebase, and persistJobSnapshot() additionally does an RTDB
// set(). Progress events fire many times a second, so unthrottled this pegs the
// event loop. We coalesce: at most one write per job per PERSIST_THROTTLE_MS,
// with an immediate flush whenever something a client must not miss changes
// (status, phase, or terminal state).
const PERSIST_THROTTLE_MS = 2000;
const lastPersistAt = new Map();
const pendingPersistTimers = new Map();
const lastPersistSignature = new Map();

function jobPersistSignature(job) {
  return `${job.status || ""}|${job.phase || ""}`;
}

function buildJobPersistPayload(job) {
  return {
    status: job.status,
    filename: job.filename,
    outputFilename: sanitizeOutputFilename(job.outputFilename, job.filename),
    mode: job.mode,
    timestamp: job.timestamp,
    updatedAt: job.updatedAt || now(),
    percent: job.percent || 0,
    done: job.done || 0,
    total: job.total || 0,
    threads: Math.max(1, Math.round(Number(job.threads) || DEFAULT_THREAD_LIMIT)),
    size: job.size || 0,
    uploadName: job.uploadName || null,
    zipFiles: Array.isArray(job.zipFiles) ? job.zipFiles : [],
    allZips: Array.isArray(job.allZips) ? job.allZips : [],
    uploadExt: job.uploadExt || null,
    uploadSize: job.uploadSize || 0,
    authType: job.authType || null,
    jobType: job.jobType || job.source?.type || (isCorrectionJob(job) ? "correction" : "conversion"),
    deviceId: job.deviceId || null,
    errors: cloneArray(job.errors),
    columns: cloneArray(job.columns),
    variants: cloneArray(job.variants),
    spatialFilters: Array.isArray(job.spatialFilters) ? job.spatialFilters : [],
    distanceThreshold: job.distanceThreshold || 50,
    peekRows: Array.isArray(job.peekRows) ? job.peekRows : null,
    grid: normalizeGrid(job.grid),
    diagnosticCols: cloneArray(job.diagnosticCols),
    sourceJobId: job.sourceJobId || null,
    runId: job.runId || null,
    files: cloneArray(job.files),
    correctionMeta: normalizeCorrectionMeta(job.correctionMeta),
    // Was previously dropped here, which broke dataset-relative path resolution
    // for any job that outlived a restart. See hydratePersistedJob().
    datasetId: job.datasetId || null,
    kind: job.kind || "convert",
    region: normalizeRegion(job.region, job),
    source: job.source || null,
    phase: job.phase || null,
    executor: job.executor || "server",
    executorName: job.executorName || null,
    retainSource: job.retainSource === true,
    sourceReclaimedAt: job.sourceReclaimedAt || null,
    etaSeconds: Number.isFinite(job.etaSeconds) ? job.etaSeconds : null,
    throughput: Number.isFinite(job.throughput) ? job.throughput : null,
    cdsRequestId: job.cdsRequestId || null,
  };
}

async function writeJobSnapshot(jobId) {
  const job = jobs[jobId];
  if (!job) return;

  lastPersistAt.set(jobId, Date.now());
  lastPersistSignature.set(jobId, jobPersistSignature(job));

  const payload = buildJobPersistPayload(job);

  localJobStore[job.uid] = localJobStore[job.uid] || {};
  localJobStore[job.uid][jobId] = payload;
  saveLocalJobStore();

  if (FIREBASE_ADMIN_READY && job.authType === "firebase") {
    await db.ref(`jobs/${job.uid}/${jobId}`).set(clonePlain(payload));
  }
}

async function persistJobSnapshot(jobId, { force = false } = {}) {
  const job = jobs[jobId];
  if (!job) {
    return;
  }

  const signature = jobPersistSignature(job);
  const signatureChanged = lastPersistSignature.get(jobId) !== signature;

  // Always flush immediately on status/phase transitions and terminal states —
  // those must survive a crash even if they land inside the throttle window.
  if (force || signatureChanged) {
    const timer = pendingPersistTimers.get(jobId);
    if (timer) {
      clearTimeout(timer);
      pendingPersistTimers.delete(jobId);
    }
    await writeJobSnapshot(jobId);
    return;
  }

  const elapsed = Date.now() - (lastPersistAt.get(jobId) || 0);
  if (elapsed >= PERSIST_THROTTLE_MS) {
    await writeJobSnapshot(jobId);
    return;
  }

  // Inside the window: schedule a single trailing write so the final progress
  // value is never lost, and coalesce any further calls into it.
  if (!pendingPersistTimers.has(jobId)) {
    const timer = setTimeout(() => {
      pendingPersistTimers.delete(jobId);
      void writeJobSnapshot(jobId);
    }, PERSIST_THROTTLE_MS - elapsed);
    if (typeof timer.unref === "function") timer.unref();
    pendingPersistTimers.set(jobId, timer);
  }
}

function forgetJobPersistState(jobId) {
  const timer = pendingPersistTimers.get(jobId);
  if (timer) clearTimeout(timer);
  pendingPersistTimers.delete(jobId);
  lastPersistAt.delete(jobId);
  lastPersistSignature.delete(jobId);
}

async function removePersistedJob(job) {
  if (!job) {
    return;
  }

  // Cancel any in-flight throttled write first, otherwise a trailing timer can
  // fire after deletion and resurrect the record we just removed.
  forgetJobPersistState(job.id);

  if (localJobStore[job.uid]?.[job.id]) {
    delete localJobStore[job.uid][job.id];
    if (Object.keys(localJobStore[job.uid]).length === 0) {
      delete localJobStore[job.uid];
    }
    saveLocalJobStore({ immediate: true }); // deletion must land on disk immediately
  }

  if (FIREBASE_ADMIN_READY && job.authType === "firebase") {
    await db.ref(`jobs/${job.uid}/${job.id}`).remove();
  }
}

function emitJobUpdate(jobId) {
  const job = jobs[jobId];
  if (!job) return;

  const payload = serializeJob(jobId, job);
  io.to(userRoom(job.uid)).emit("job_update", payload);
  io.to(jobRoom(jobId)).emit("job_update", payload);
}

// In-memory ring buffer: last 300 log lines per job (admin log viewer)
const JOB_LOG_MAX = 300;
const jobLogBuffer = new Map(); // jobId -> [{ts, level, message}]

function appendJobLog(jobId, level, message) {
  if (!jobId || !message) return;
  let buf = jobLogBuffer.get(jobId);
  if (!buf) { buf = []; jobLogBuffer.set(jobId, buf); }
  buf.push({ ts: Date.now(), level, message: String(message).slice(0, 512) });
  if (buf.length > JOB_LOG_MAX) buf.splice(0, buf.length - JOB_LOG_MAX);
}

function emitJobEvent(jobId, event, payload) {
  io.to(jobRoom(jobId)).emit(event, payload);
  // Capture to admin log buffer
  if (event === "phase" && payload?.phase) {
    appendJobLog(jobId, "phase", `Phase → ${payload.phase}`);
  } else if (event === "info" && payload?.message) {
    appendJobLog(jobId, "info", payload.message);
  } else if (event === "error" && payload?.message) {
    appendJobLog(jobId, "error", payload.message);
  } else if (event === "progress" && payload?.message) {
    appendJobLog(jobId, "progress", payload.message);
  } else if (event === "done") {
    appendJobLog(jobId, "done", "Job completed successfully.");
  }
}

function emitJobRemoved(job) {
  if (!job) return;
  io.to(userRoom(job.uid)).emit("job_removed", { id: job.id });
}

function sortByRecent(a, b) {
  return (b.updatedAt || b.timestamp || 0) - (a.updatedAt || a.timestamp || 0);
}

function getUserJobSnapshot(user, jobId, jobLike) {
  const liveJob = jobs[jobId];
  if (liveJob && liveJob.uid === user.uid) {
    return liveJob;
  }

  const hydrated = hydratePersistedJob(jobId, jobLike, user);
  jobs[jobId] = hydrated;
  return hydrated;
}

async function loadHydratedUserJobsMap(user) {
  const rawJobs = await listUserJobs(user);
  const hydratedJobs = {};

  for (const [jobId, jobLike] of Object.entries(rawJobs)) {
    hydratedJobs[jobId] = getUserJobSnapshot(user, jobId, jobLike);
  }

  return hydratedJobs;
}

function listStoredDataFiles(dirPath, allowedExtensions = []) {
  if (!dirPath || !fs.existsSync(dirPath)) return [];

  const normalizedExts = allowedExtensions.map((ext) => ext.toLowerCase());
  return fs.readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      // Report the LOGICAL name: "result.csv.gz" on disk is "result.csv" to
      // every caller. Without this, path.extname() sees ".gz", the bucket's
      // ".csv" filter rejects it, and gzipped outputs vanish from the Files
      // tab entirely — while still existing on disk and counting against quota.
      const storedName = entry.name;
      const name = logicalOutputName(storedName);
      return { name, storedName, filePath: path.join(dirPath, storedName) };
    })
    .filter((entry) => {
      if (!normalizedExts.length) return true;
      return normalizedExts.includes(path.extname(entry.name).toLowerCase());
    })
    .map((entry) => {
      const stat = statIfExists(entry.filePath);
      return stat ? { ...entry, stat } : null;
    })
    .filter(Boolean);
}

function buildStorageFileId(bucket, filename) {
  return `${bucket}:${Buffer.from(String(filename || ""), "utf8").toString("base64url")}`;
}

function getStorageBucketConfig(bucket) {
  const buckets = {
    uploads: {
      bucket: "uploads",
      dirKey: "uploads",
      extensions: [".zip"],
      kind: "upload",
      contentType: "application/zip",
    },
    processed: {
      bucket: "processed",
      dirKey: "processed",
      extensions: [".csv"],
      kind: "processed",
      contentType: "text/csv; charset=utf-8",
    },
    corrected: {
      bucket: "corrected",
      dirKey: "corrected",
      extensions: [".csv"],
      kind: "corrected",
      contentType: "text/csv; charset=utf-8",
    },
    datasets: {
      bucket: "datasets",
      dirKey: "datasets",
      extensions: [".zip", ".csv"],
      kind: "dataset",
      contentType: "application/octet-stream",
    },
  };

  return buckets[bucket] || null;
}

// ── Input Validation Helpers ────────────────────────────────────────────────
function isValidUuid(str) {
  if (typeof str !== "string" || !str.trim()) return false;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(str);
}

function isSafePathComponent(str) {
  if (typeof str !== "string" || !str.trim()) return false;
  // Must not contain path separators, parent directory traversal, or null bytes
  if (str.includes("/") || str.includes("\\") || str.includes("..") || str.includes("\0")) {
    return false;
  }
  // Additional protection against URL-encoded traversal attempts
  const decoded = decodeURIComponent(str);
  if (decoded.includes("/") || decoded.includes("\\") || decoded.includes("..") || decoded.includes("\0")) {
    return false;
  }
  return true;
}

// ── Input Validation Middleware ─────────────────────────────────────────────
/**
 * Validates and sanitizes request body for common attack vectors
 * @param {Object} schema - Validation schema with field definitions
 * @returns {Function} Express middleware
 */
function validateBody(schema) {
  return (req, res, next) => {
    try {
      const errors = [];
      const sanitized = {};

      for (const [field, rules] of Object.entries(schema)) {
        const value = req.body?.[field];

        // Required check
        if (rules.required && (value === undefined || value === null || value === "")) {
          errors.push(`Field '${field}' is required.`);
          continue;
        }

        // Skip validation if field is not provided and not required
        if (value === undefined || value === null) {
          continue;
        }

        // Type validation
        if (rules.type === "string") {
          if (typeof value !== "string") {
            errors.push(`Field '${field}' must be a string.`);
            continue;
          }
          const trimmed = value.trim();
          if (rules.minLength !== undefined && trimmed.length < rules.minLength) {
            errors.push(`Field '${field}' must be at least ${rules.minLength} characters.`);
            continue;
          }
          if (rules.maxLength !== undefined && trimmed.length > rules.maxLength) {
            errors.push(`Field '${field}' must not exceed ${rules.maxLength} characters.`);
            continue;
          }
          if (rules.pattern && !rules.pattern.test(trimmed)) {
            errors.push(`Field '${field}' has invalid format.`);
            continue;
          }
          // Sanitize: remove null bytes, limit length
          sanitized[field] = trimmed.slice(0, rules.maxLength || 10000).replace(/\0/g, "");
        } else if (rules.type === "number") {
          const num = Number(value);
          if (!Number.isFinite(num)) {
            errors.push(`Field '${field}' must be a valid number.`);
            continue;
          }
          if (rules.min !== undefined && num < rules.min) {
            errors.push(`Field '${field}' must be at least ${rules.min}.`);
            continue;
          }
          if (rules.max !== undefined && num > rules.max) {
            errors.push(`Field '${field}' must not exceed ${rules.max}.`);
            continue;
          }
          sanitized[field] = num;
        } else if (rules.type === "boolean") {
          sanitized[field] = Boolean(value);
        } else if (rules.type === "array") {
          if (!Array.isArray(value)) {
            errors.push(`Field '${field}' must be an array.`);
            continue;
          }
          if (rules.minLength !== undefined && value.length < rules.minLength) {
            errors.push(`Field '${field}' must have at least ${rules.minLength} items.`);
            continue;
          }
          if (rules.maxLength !== undefined && value.length > rules.maxLength) {
            errors.push(`Field '${field}' must not have more than ${rules.maxLength} items.`);
            continue;
          }
          // Recursively validate array items if itemSchema provided
          if (rules.itemSchema) {
            const validatedItems = [];
            for (const item of value) {
              if (typeof item !== "object" || item === null) {
                errors.push(`Field '${field}' items must be objects.`);
                break;
              }
              const itemErrors = validateObject(item, rules.itemSchema);
              if (itemErrors.length > 0) {
                errors.push(...itemErrors.map(e => `Field '${field}' item: ${e}`));
                break;
              }
              validatedItems.push(item);
            }
            if (errors.length === 0) sanitized[field] = validatedItems;
          } else {
            sanitized[field] = value;
          }
        } else if (rules.type === "object") {
          if (typeof value !== "object" || value === null || Array.isArray(value)) {
            errors.push(`Field '${field}' must be an object.`);
            continue;
          }
          if (rules.schema) {
            const objErrors = validateObject(value, rules.schema);
            if (objErrors.length > 0) {
              errors.push(...objErrors.map(e => `Field '${field}': ${e}`));
              continue;
            }
          }
          sanitized[field] = value;
        }
      }

      if (errors.length > 0) {
        return res.status(400).json({ error: "Validation failed", details: errors });
      }

      req.validatedBody = sanitized;
      next();
    } catch (err) {
      console.error("Validation middleware error:", err);
      res.status(500).json({ error: "Internal validation error" });
    }
  };
}

function validateObject(obj, schema) {
  const errors = [];
  for (const [field, rules] of Object.entries(schema)) {
    const value = obj[field];
    if (rules.required && (value === undefined || value === null || value === "")) {
      errors.push(`Field '${field}' is required.`);
      continue;
    }
    if (value === undefined || value === null) continue;
    if (rules.type === "string" && typeof value !== "string") {
      errors.push(`Field '${field}' must be a string.`);
    } else if (rules.type === "number" && !Number.isFinite(Number(value))) {
      errors.push(`Field '${field}' must be a valid number.`);
    } else if (rules.type === "boolean" && typeof value !== "boolean") {
      errors.push(`Field '${field}' must be a boolean.`);
    } else if (rules.type === "array" && !Array.isArray(value)) {
      errors.push(`Field '${field}' must be an array.`);
    }
    if (rules.pattern && typeof value === "string" && !rules.pattern.test(value)) {
      errors.push(`Field '${field}' has invalid format.`);
    }
  }
  return errors;
}

// Common validation schemas
const VALIDATION_SCHEMAS = {
  // Spatial filter point
  spatialFilterPoint: {
    lat: { type: "number", required: true, min: -90, max: 90 },
    lon: { type: "number", required: true, min: -180, max: 180 }
  },
  // Convert request
  convert: {
    variants: { type: "array", required: true, minLength: 1, maxLength: 100, itemSchema: { type: "string", maxLength: 200 } },
    threads: { type: "number", required: false, min: 1, max: 32 },
    outputName: { type: "string", required: false, maxLength: 255, pattern: /^[^<>:"/\\|?*\x00-\x1F]*$/ },
    spatialFilters: { type: "array", required: false, maxLength: 1000, itemSchema: { type: "object", schema: { lat: { type: "number", required: true, min: -90, max: 90 }, lon: { type: "number", required: true, min: -180, max: 180 } } } },
    distanceThreshold: { type: "number", required: false, min: 0.1, max: 5000 }
  },
  // Peek request (empty body)
  peek: {},
  // Job cancel/restart
  jobAction: {},
  // Profile update
  profile: {
    firstName: { type: "string", required: false, maxLength: 80 },
    lastName: { type: "string", required: false, maxLength: 80 },
    phone: { type: "string", required: false, maxLength: 40 },
    background: { type: "string", required: false, maxLength: 120 },
    purpose: { type: "string", required: false, maxLength: 600 }
  },
  // Membership request
  membershipRequest: {
    requestedPlanId: { type: "string", required: true, pattern: /^(PRO|MAX|ENTERPRISE)$/ },
    fullName: { type: "string", required: true, minLength: 2, maxLength: 160 },
    email: { type: "string", required: true, maxLength: 160, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
    phone: { type: "string", required: false, maxLength: 40 },
    background: { type: "string", required: false, maxLength: 120 },
    purpose: { type: "string", required: true, minLength: 10, maxLength: 600 },
    requestedStorageLimit: { type: "number", required: false, min: 1 },
    requestedThreadLimit: { type: "number", required: false, min: 0, max: 32 }
  },
  // Admin user update
  adminUserUpdate: {
    status: { type: "string", required: false, pattern: /^(ACTIVE|SUSPENDED|REVIEW|PENDING)$/ },
    role: { type: "string", required: false, pattern: /^(user|admin)$/ },
    subscription: { type: "string", required: false, pattern: /^(NONE|PRO|MAX|ENTERPRISE)$/ },
    storageLimit: { type: "number", required: false, min: 0 },
    threadLimit: { type: "number", required: false, min: 0, max: 32 }
  }
};

// Middleware factory for common schemas
function validate(schemaName) {
  const schema = VALIDATION_SCHEMAS[schemaName];
  if (!schema) {
    throw new Error(`Unknown validation schema: ${schemaName}`);
  }
  return validateBody(schema);
}

// Sanitize string input (for query params, headers, etc.)
function sanitizeString(str, maxLength = 1000) {
  if (typeof str !== "string") return "";
  return str.trim().slice(0, maxLength).replace(/[\0\r\n]/g, "");
}

// Validate UUID format
function validateUuid(uuid) {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(uuid);
}

// Validate email format
function validateEmail(email) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

function sanitizeDatasetId(datasetId) {
  if (!isValidUuid(datasetId)) return null;
  return datasetId.toLowerCase();
}

function sanitizeJobId(jobId) {
  if (typeof jobId !== "string" || !jobId.trim()) return null;
  // Job IDs should be alphanumeric with hyphens, no path separators
  if (jobId.includes("..") || jobId.includes("/") || jobId.includes("\\")) return null;
  return jobId.trim();
}

function decodeStorageFilename(rawFilename) {
  if (typeof rawFilename !== "string" || !rawFilename.trim()) return null;

  let decodedName = rawFilename.trim();
  try {
    decodedName = decodeURIComponent(decodedName);
  } catch {
    decodedName = rawFilename.trim();
  }

  if (
    decodedName !== path.basename(decodedName) ||
    decodedName.includes("/") ||
    decodedName.includes("\\")
  ) {
    return null;
  }

  return decodedName;
}

function resolveOwnedStorageFile(user, bucket, rawFilename) {
  const bucketConfig = getStorageBucketConfig(bucket);
  if (!bucketConfig) return null;

  const filename = decodeStorageFilename(rawFilename);
  if (!filename) return null;

  const ext = path.extname(filename).toLowerCase();
  if (bucketConfig.extensions.length && !bucketConfig.extensions.includes(ext)) {
    return null;
  }

  const userPaths = getStoragePaths(user.uid);
  const dirPath = userPaths?.[bucketConfig.dirKey];
  if (!dirPath) return null;

  // Resolve to the compressed form when that is what is on disk. Callers ask
  // for the logical "result.csv" — which is also what the inventory lists and
  // what the extension whitelist above validates — while storage holds
  // "result.csv.gz". Without this the Files tab 404s on every gzipped output.
  const requested = path.join(dirPath, filename);
  const filePath = resolveStoredFile(requested) || requested;

  return {
    ...bucketConfig,
    filename,
    filePath,
  };
}

function matchesUploadFile(jobId, job, storageName) {
  return (
    job.uploadName === storageName ||
    getZipPaths(jobId, job).some(p => path.basename(p) === storageName)
  );
}

function matchesProcessedFile(jobId, job, storageName) {
  if (!storageName) return false;
  if (job.runId) return false;
  const outputPath = getOutputPath(jobId, job);
  return (
    job.outputFilename === storageName ||
    path.basename(outputPath || "") === storageName
  );
}

function matchesCorrectedFile(jobId, job, storageName) {
  if (!storageName) return false;

  const listedFiles = Array.isArray(job.files) ? job.files : [];
  if (listedFiles.includes(storageName)) return true;
  if (job.outputFilename === storageName && job.runId) return true;
  return false;
}

function getRelatedStorageJobs(bucket, storageName, hydratedJobs) {
  const matcher = bucket === "uploads"
    ? matchesUploadFile
    : bucket === "corrected"
      ? matchesCorrectedFile
      : matchesProcessedFile;

  return Object.entries(hydratedJobs)
    .filter(([jobId, job]) => matcher(jobId, job, storageName))
    .map(([jobId, job]) => ({ id: jobId, ...job }))
    .sort(sortByRecent);
}

function summarizeStorageStatus(bucket, relatedJobs = []) {
  if (bucket === "uploads") {
    const activeJob = relatedJobs.find((job) => ["queued", "peeking", "converting"].includes(job.status));
    if (activeJob) {
      return {
        status: activeJob.status,
        percent: activeJob.percent || 0,
        relatedJobId: activeJob.id,
      };
    }

    const recentJob = relatedJobs[0];
    return {
      status: recentJob?.status === "error"
        ? "error"
        : recentJob?.status === "cancelled"
          ? "cancelled"
          : recentJob?.status === "peeked"
            ? "peeked"
            : "uploaded",
      percent: recentJob?.percent || 0,
      relatedJobId: recentJob?.id || null,
    };
  }

  const recentJob = relatedJobs[0];
  const status = recentJob && ["converting", "peeking"].includes(recentJob.status)
    ? recentJob.status
    : "done";

  return {
    status,
    percent: status === "done" ? 100 : (recentJob?.percent || 0),
    relatedJobId: recentJob?.id || null,
  };
}

function resolveRootSourceJob(job, hydratedJobs = {}) {
  let currentJob = job || null;
  const seen = new Set();

  while (currentJob?.sourceJobId && hydratedJobs[currentJob.sourceJobId] && !seen.has(currentJob.sourceJobId)) {
    seen.add(currentJob.sourceJobId);
    currentJob = hydratedJobs[currentJob.sourceJobId];
  }

  return currentJob || job || null;
}

async function buildUserFileInventory(user, hydratedJobs = {}) {
  const userPaths = getStoragePaths(user.uid);
  if (!userPaths) return [];

  // In S3 mode, skip local directory listing — files are stored in S3 bucket
  // and will be listed via job metadata and S3 stat calls later.
  // In local mode, list from local directories.
  if (!isLocalStorageMode()) return [];

  const bucketSequence = ["uploads", "processed", "corrected"];
  const inventory = [];

  for (const bucket of bucketSequence) {
    const bucketConfig = getStorageBucketConfig(bucket);
    const dirPath = userPaths[bucketConfig.dirKey];
    if (!fs.existsSync(dirPath)) continue;

    const storedFiles = listStoredDataFiles(dirPath, bucketConfig.extensions);

    for (const entry of storedFiles) {
      const relatedJobs = getRelatedStorageJobs(bucket, entry.name, hydratedJobs);
      const statusSummary = summarizeStorageStatus(bucket, relatedJobs);
      const primaryJob = relatedJobs[0] || null;
      const rootJob = primaryJob ? resolveRootSourceJob(primaryJob, hydratedJobs) : null;
      const correctionMeta = normalizeCorrectionMeta(primaryJob?.correctionMeta);
      const downloadName = bucket === "uploads"
        ? (primaryJob?.filename || entry.name)
        : entry.name;
      const encodedStorageName = encodeURIComponent(entry.name);
      const encodedDownloadName = encodeURIComponent(downloadName);
      const updatedAt = Math.max(
        entry.stat.mtimeMs || 0,
        primaryJob?.updatedAt || 0,
        primaryJob?.timestamp || 0
      );

      inventory.push({
        id: buildStorageFileId(bucket, entry.name),
        bucket,
        kind: bucketConfig.kind,
        storageName: entry.name,
        filename: bucket === "uploads"
          ? (primaryJob?.filename || entry.name)
          : (primaryJob?.filename || null),
        outputFilename: bucket === "uploads" ? null : entry.name,
        sourceFilename: primaryJob?.filename || null,
        archiveStorageName: bucket === "uploads"
          ? entry.name
          : (correctionMeta?.sourceArchiveStorageName || rootJob?.uploadName || primaryJob?.uploadName || null),
        archiveFilename: bucket === "uploads"
          ? (primaryJob?.filename || entry.name)
          : (correctionMeta?.sourceArchiveName || rootJob?.filename || primaryJob?.filename || null),
        status: statusSummary.status,
        percent: statusSummary.percent,
        timestamp: primaryJob?.timestamp || entry.stat.mtimeMs || now(),
        updatedAt,
        size: entry.stat.size,
        zipSize: bucket === "uploads" ? entry.stat.size : 0,
        csvSize: bucket === "uploads" ? 0 : entry.stat.size,
        totalSize: entry.stat.size,
        hasZip: bucket === "uploads",
        hasCsv: bucket !== "uploads",
        runId: primaryJob?.runId || null,
        allZips: Array.isArray(primaryJob?.allZips) ? primaryJob.allZips : [],
        relatedJobId: statusSummary.relatedJobId,
        files: Array.isArray(primaryJob?.files) ? [...primaryJob.files] : [],
        correctionMeta,
        downloadUrl: `/api/storage/download/${bucket}/${encodedStorageName}?name=${encodedDownloadName}`,
        previewUrl: bucket === "uploads"
          ? null
          : `/api/storage/preview/${bucket}/${encodedStorageName}?name=${encodedDownloadName}`,
        deleteUrl: `/api/storage/${bucket}/${encodedStorageName}`,
      });
    }
  }

  // Scan datasets folder (nested structure: datasets/<id>/{source,processed,corrections})
  const datasetsDir = userPaths.datasets;
  if (fs.existsSync(datasetsDir)) {
    try {
      const datasetIds = fs.readdirSync(datasetsDir);
      for (const datasetId of datasetIds) {
        const datasetPath = path.join(datasetsDir, datasetId);
        if (!fs.statSync(datasetPath).isDirectory()) continue;

        // Scan source, processed, corrections subfolders
        const subFolders = ["source", "processed", "corrections"];
        for (const subFolder of subFolders) {
          const subFolderPath = path.join(datasetPath, subFolder);
          if (!fs.existsSync(subFolderPath)) continue;

          const subBucket = subFolder === "source" ? "uploads" : (subFolder === "processed" ? "processed" : "corrected");
          const bucketConfig = getStorageBucketConfig("datasets");

          try {
            const files = fs.readdirSync(subFolderPath);
            for (const fileName of files) {
              const filePath = path.join(subFolderPath, fileName);
              if (!fs.statSync(filePath).isFile()) continue;

              const stat = fs.statSync(filePath);
              const ext = path.extname(fileName).toLowerCase();

              // Skip files with extensions not in our list
              if (![".zip", ".csv"].includes(ext)) continue;

              // Map to existing bucket types for frontend compatibility
              const bucketType = subFolder === "source" ? "uploads" : (subFolder === "processed" ? "processed" : "corrected");

              // Skip if already counted by the old-bucket scan (different id, same file)
              if (inventory.some(e => e.storageName === fileName && e.bucket === bucketType)) continue;

              inventory.push({
                id: `dataset_${datasetId}_${subFolder}_${fileName}`,
                bucket: bucketType, // Use existing bucket types for frontend compatibility
                kind: subFolder,
                storageName: fileName,
                datasetId,
                datasetFolder: subFolder,
                filename: fileName,
                outputFilename: subFolder !== "source" ? fileName : null,
                sourceFilename: null,
                archiveStorageName: null,
                archiveFilename: null,
                status: "stored",
                percent: 100,
                timestamp: stat.mtimeMs || now(),
                updatedAt: stat.mtimeMs || now(),
                size: stat.size,
                zipSize: subFolder === "source" ? stat.size : 0,
                csvSize: subFolder !== "source" ? stat.size : 0,
                totalSize: stat.size,
                hasZip: subFolder === "source",
                hasCsv: subFolder !== "source",
                runId: null,
                allZips: [],
                relatedJobId: null,
                files: [],
                correctionMeta: null,
                downloadUrl: `/api/storage/download/datasets/${encodeURIComponent(datasetId)}/${subFolder}/${encodeURIComponent(fileName)}?name=${encodeURIComponent(fileName)}`,
                previewUrl: subFolder !== "source" ? `/api/storage/preview/datasets/${encodeURIComponent(datasetId)}/${subFolder}/${encodeURIComponent(fileName)}?name=${encodeURIComponent(fileName)}` : null,
                deleteUrl: `/api/datasets/${encodeURIComponent(datasetId)}/files/${subFolder}/${encodeURIComponent(fileName)}`,
              });
            }
          } catch { /* skip unreadable subfolder */ }
        }
      }
    } catch { /* skip unreadable datasets folder */ }
  }

  // H-6: In S3 mode the local paths above return nothing — files live in the
  // bucket.  Supplement the inventory from the job store (uploads + outputs) and
  // Firebase dataset metadata so quota is always accurate, even for users whose
  // jobs have been pruned.  Both sections are deduplicated against entries that
  // the local-path scan may have found (e.g. in a mixed dev setup).
  if (fileBackend?.isS3) {
    for (const [jobId, job] of Object.entries(hydratedJobs)) {
      if (!job) continue;
      if (job.uploadName) {
        const encodedName = encodeURIComponent(job.uploadName);
        const displayName = job.filename || job.uploadName;
        const entryId = buildStorageFileId("uploads", job.uploadName);
        if (inventory.some(e => e.id === entryId)) continue;
        inventory.push({
          id: entryId,
          bucket: "uploads",
          kind: "uploads",
          storageName: job.uploadName,
          datasetId: job.datasetId || null,
          datasetFolder: job.datasetId ? "source" : null,
          filename: displayName,
          outputFilename: null,
          sourceFilename: null,
          archiveStorageName: job.uploadName,
          archiveFilename: displayName,
          status: job.status === "error" ? "error" : "stored",
          percent: 100,
          timestamp: job.timestamp || now(),
          updatedAt: job.updatedAt || job.timestamp || now(),
          size: job.uploadSize || 0,
          zipSize: job.uploadSize || 0,
          csvSize: 0,
          totalSize: job.uploadSize || 0,
          hasZip: true,
          hasCsv: false,
          runId: null,
          allZips: Array.isArray(job.allZips) ? job.allZips : [],
          relatedJobId: jobId,
          files: Array.isArray(job.files) ? [...job.files] : [],
          correctionMeta: null,
          downloadUrl: `/api/storage/download/uploads/${encodedName}?name=${encodeURIComponent(displayName)}`,
          previewUrl: null,
          deleteUrl: `/api/storage/uploads/${encodedName}`,
        });
      }
      if (job.outputFilename && job.status !== "error") {
        const encodedOut = encodeURIComponent(job.outputFilename);
        const bucket = job.correctionMeta ? "corrected" : "processed";
        const outId = buildStorageFileId(bucket, job.outputFilename);
        if (inventory.some(e => e.id === outId)) continue;
        inventory.push({
          id: outId,
          bucket,
          kind: bucket,
          storageName: job.outputFilename,
          datasetId: job.datasetId || null,
          datasetFolder: job.correctionMeta ? "corrections" : "processed",
          filename: job.filename || null,
          outputFilename: job.outputFilename,
          sourceFilename: job.filename || null,
          archiveStorageName: job.uploadName || null,
          archiveFilename: job.filename || null,
          status: "stored",
          percent: 100,
          timestamp: job.updatedAt || job.timestamp || now(),
          updatedAt: job.updatedAt || job.timestamp || now(),
          size: job.size || 0,
          zipSize: 0,
          csvSize: job.size || 0,
          totalSize: job.size || 0,
          hasZip: false,
          hasCsv: true,
          runId: job.runId || null,
          allZips: [],
          relatedJobId: jobId,
          files: Array.isArray(job.files) ? [...job.files] : [],
          correctionMeta: normalizeCorrectionMeta(job.correctionMeta),
          downloadUrl: `/api/storage/download/${bucket}/${encodedOut}?name=${encodedOut}`,
          previewUrl: `/api/storage/preview/${bucket}/${encodedOut}?name=${encodedOut}`,
          deleteUrl: `/api/storage/${bucket}/${encodedOut}`,
        });
      }
    }

    const fbDatasets = await listDatasetMetaFromFirebase(user.uid);
    if (fbDatasets && typeof fbDatasets === "object") {
      for (const [dsId, meta] of Object.entries(fbDatasets)) {
        if (!meta?.files) continue;
        for (const [subFolder, fileList] of Object.entries(meta.files)) {
          if (!Array.isArray(fileList)) continue;
          const bucketType = subFolder === "source" ? "uploads" : (subFolder === "processed" ? "processed" : "corrected");
          for (const fileName of fileList) {
            if (!fileName || typeof fileName !== "string") continue;
            const entryId = `dataset_${dsId}_${subFolder}_${fileName}`;
            if (inventory.some(e => e.id === entryId || (e.storageName === fileName && e.bucket === bucketType))) continue;
            inventory.push({
              id: entryId,
              bucket: bucketType,
              kind: subFolder,
              storageName: fileName,
              datasetId: dsId,
              datasetFolder: subFolder,
              filename: fileName,
              outputFilename: subFolder !== "source" ? fileName : null,
              sourceFilename: null,
              archiveStorageName: null,
              archiveFilename: null,
              status: "stored",
              percent: 100,
              timestamp: meta.updatedAt || meta.createdAt || now(),
              updatedAt: meta.updatedAt || meta.createdAt || now(),
              size: 0,
              zipSize: subFolder === "source" ? 0 : 0,
              csvSize: subFolder !== "source" ? 0 : 0,
              totalSize: 0,
              hasZip: subFolder === "source",
              hasCsv: subFolder !== "source",
              runId: null,
              allZips: [],
              relatedJobId: null,
              files: [],
              correctionMeta: null,
              downloadUrl: `/api/storage/download/datasets/${encodeURIComponent(dsId)}/${subFolder}/${encodeURIComponent(fileName)}?name=${encodeURIComponent(fileName)}`,
              previewUrl: subFolder !== "source" ? `/api/storage/preview/datasets/${encodeURIComponent(dsId)}/${subFolder}/${encodeURIComponent(fileName)}?name=${encodeURIComponent(fileName)}` : null,
              deleteUrl: `/api/datasets/${encodeURIComponent(dsId)}/files/${subFolder}/${encodeURIComponent(fileName)}`,
            });
          }
        }
      }
    }
  }

  if (fileBackend?.isS3) {
    const pendingSizes = inventory.filter(e => !e.size);
    if (pendingSizes.length > 0) {
      const uid = user.uid;
      await Promise.all(pendingSizes.map(async (entry) => {
        try {
          let s3Key;
          if (entry.datasetId && entry.datasetFolder) {
            s3Key = `users/${uid}/datasets/${entry.datasetId}/${entry.datasetFolder}/${entry.storageName}`;
          } else if (entry.bucket === "uploads") {
            s3Key = `users/${uid}/uploads/${entry.storageName}`;
          } else if (entry.bucket === "processed") {
            s3Key = `users/${uid}/outputs/${entry.storageName}`;
          } else if (entry.bucket === "corrected") {
            s3Key = `users/${uid}/corrected/${entry.storageName}`;
          }
          if (!s3Key) return;
          const stat = await fileBackend.stat(s3Key);
          if (stat && stat.size) {
            entry.size = stat.size;
            entry.totalSize = stat.size;
            if (entry.hasZip) entry.zipSize = stat.size;
            if (entry.hasCsv) entry.csvSize = stat.size;
          }
        } catch { /* S3 stat failed — keep 0 */ }
      }));
    }
  }

  return inventory.sort(sortByRecent);
}

async function buildUserDashboardPayload(user) {
  pruneExpiredCorrectionRunDirs(user);
  const hydratedJobs = await loadHydratedUserJobsMap(user);
  const jobsList = Object.entries(hydratedJobs)
    .map(([jobId, job]) => serializeJob(jobId, job))
    .sort(sortByRecent);
  const files = await buildUserFileInventory(user, hydratedJobs);
  const used = files.reduce((total, file) => total + (file.size || 0), 0);
  const policy = getUserPolicySnapshot(user);

  return {
    jobs: jobsList,
    files,
    policy,
    quota: {
      used,
      limit: policy.storageLimit,
    },
  };
}

// 30-second TTL cache for per-user storage usage so the admin overview does
// not block the event loop with N sequential full-payload builds.
const _storageUsageCache = new Map(); // uid → { value, expiresAt }
const STORAGE_USAGE_TTL_MS = 30_000;

async function getUserStorageUsage(user) {
  const cached = _storageUsageCache.get(user.uid);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const payload = await buildUserDashboardPayload(user);
  const value = payload.quota.used;
  _storageUsageCache.set(user.uid, { value, expiresAt: Date.now() + STORAGE_USAGE_TTL_MS });
  return value;
}

function pruneExpiredCorrectionRunDirs(user, maxAgeMs = 5 * 60 * 1000) {
  const userPaths = getStoragePaths(user.uid);
  if (!userPaths?.root || !fs.existsSync(userPaths.root)) return;

  const cutoff = now() - maxAgeMs;
  const entries = fs.readdirSync(userPaths.root, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("run_")) continue;
    const runId = entry.name.slice(4);
    if (!runId || activeCorrectionRuns.has(runId)) continue;

    const runPath = path.join(userPaths.root, entry.name);
    const stat = statIfExists(runPath);
    if (!stat || stat.mtimeMs > cutoff) continue;

    fs.rmSync(runPath, { recursive: true, force: true });
  }
}

async function syncDeletedStorageFile(user, bucket, storageName, hydratedJobs = null) {
  const userPaths = getStoragePaths(user.uid);
  const jobsMap = hydratedJobs || await loadHydratedUserJobsMap(user);

  for (const [jobId, job] of Object.entries(jobsMap)) {
    if (bucket === "uploads" && matchesUploadFile(jobId, job, storageName)) {
      const hasOutput = Boolean(statIfExists(getOutputPath(jobId, job)));
      const hasCorrectionFiles = Array.isArray(job.files) && job.files.length > 0;

      if (!hasOutput && !job.runId && !hasCorrectionFiles) {
        await removePersistedJob(job);
        delete jobs[jobId];
        emitJobRemoved(job);
        continue;
      }

      markJob(jobId, {
        zipPath: null,
        uploadName: null,
        uploadSize: 0,
      });
      await persistJobSnapshot(jobId);
      emitJobUpdate(jobId);
      continue;
    }

    if (bucket === "processed" && matchesProcessedFile(jobId, job, storageName)) {
      markJob(jobId, {
        size: 0,
      });
      await persistJobSnapshot(jobId);
      emitJobUpdate(jobId);
      continue;
    }

    if (bucket === "corrected" && matchesCorrectedFile(jobId, job, storageName)) {
      const remainingFiles = cloneArray(job.files).filter((name) => name !== storageName);
      const nextOutputName = job.outputFilename === storageName
        ? (remainingFiles[0] || null)
        : job.outputFilename;

      if (!nextOutputName && remainingFiles.length === 0) {
        await removePersistedJob(job);
        delete jobs[jobId];
        emitJobRemoved(job);
        continue;
      }

      markJob(jobId, {
        files: remainingFiles,
        outputFilename: nextOutputName || job.outputFilename,
        outputPath: nextOutputName ? path.join(userPaths.corrected, nextOutputName) : null,
        size: nextOutputName
          ? statIfExists(path.join(userPaths.corrected, nextOutputName))?.size || 0
          : 0,
      });
      await persistJobSnapshot(jobId);
      emitJobUpdate(jobId);
    }
  }
}

async function shouldDeleteUpload(user, uploadName, excludingJobId) {
  if (!uploadName) return true;
  const allJobs = await listUserJobs(user);

  for (const [jobId, jobLike] of Object.entries(allJobs)) {
    if (jobId === excludingJobId) continue;
    if ((jobLike.uploadName || null) === uploadName) {
      return false;
    }
  }

  return true;
}

function deleteIfExists(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.error("Delete failed:", err.message);
  }
  void deleteFromS3(filePath);
}

function ensureJobArrays(job) {
  if (!Array.isArray(job.errors)) job.errors = [];
  if (!Array.isArray(job.columns)) job.columns = [];
  if (!Array.isArray(job.variants)) job.variants = [];
  if (!Array.isArray(job.diagnosticCols)) job.diagnosticCols = [];
}

function markJob(jobId, patch) {
  const job = jobs[jobId];
  if (!job) return null;

  ensureJobArrays(job);
  Object.assign(job, patch, { updatedAt: now() });
  return job;
}

// ── Python worker bridge ──────────────────────────────────────────────────
/**
 * Spawn a Python worker and stream its newline-delimited JSON events to onEvent.
 *
 * @param {string[]} args      argv for worker_entry.py
 * @param {Function} onEvent   called once per parsed stdout line
 * @param {string?}  jobId     enables cancellation via engineBus
 * @param {object}   extraEnv  extra environment variables for the child.
 *
 * extraEnv exists so SECRETS NEVER TRAVEL IN ARGV. Anything in `args` is
 * visible in `ps` to every process in the container; a CDS token or an Earth
 * Engine key passed that way leaks to any co-tenant code. Put credentials here.
 */
function spawnPython(args, onEvent, jobId = null, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON_BIN, [WORKER_PY, ...args], {
      env: { ...process.env, NETCDF_TEMP_DIR: PYTHON_TEMP_DIR, ...extraEnv },
    });

    let cancelled = false;
    let closed = false;
    let killTimer = null;
    let buffer = "";

    const handleCommand = (cmd) => {
      if (cmd !== "cancel" || cancelled) return;
      cancelled = true;
      proc.kill("SIGTERM");
      // Escalate to SIGKILL if the worker ignores SIGTERM — a worker blocked in a
      // C extension (netCDF4/xarray) or a network syscall (GEE/CDS/ESGF) will not
      // honour SIGTERM, and without this the cancel only flips job STATE while the
      // process lives on holding CPU/sockets. This is what makes the auth-timeout
      // and delete/cleanup cancels actually stop the work.
      killTimer = setTimeout(() => {
        if (!closed) { try { proc.kill("SIGKILL"); } catch { /* already gone */ } }
      }, 5000);
      if (typeof killTimer.unref === "function") killTimer.unref();

      const job = jobs[jobId];
      if (!job) return;

      markJob(jobId, { status: "cancelled" });
      deleteIfExists(getOutputPath(jobId, job));
      job.size = 0;
      void persistJobSnapshot(jobId);
      emitJobUpdate(jobId);
    };

    const commandListener = (cmd) => handleCommand(cmd);
    if (jobId) {
      engineBus.on(`cmd:${jobId}`, commandListener);
    }

    proc.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        try {
          onEvent(JSON.parse(trimmed));
        } catch {
          onEvent({ event: "info", message: trimmed });
        }
      }
    });

    proc.stderr.on("data", (chunk) => {
      const message = chunk.toString().trim();
      if (!message) return;

      console.error("[python stderr]", message);
      if (jobId) {
        // Always capture stderr into the admin log buffer so crash tracebacks
        // are visible even when the process exits before emitting any JSON events.
        for (const line of message.split("\n")) {
          const trimmedLine = line.trim();
          if (trimmedLine) appendJobLog(jobId, "error", `STDERR: ${trimmedLine}`);
        }
        if (/error|exception/i.test(message)) {
          emitJobEvent(jobId, "info", { message: `STDERR: ${message.split("\n")[0]}` });
        }
      }
    });

    proc.on("error", (err) => {
      closed = true;
      if (killTimer) clearTimeout(killTimer);
      if (jobId) engineBus.off(`cmd:${jobId}`, commandListener);
      reject(err);
    });

    proc.on("close", (code, signal) => {
      closed = true;
      if (killTimer) clearTimeout(killTimer);
      if (jobId) engineBus.off(`cmd:${jobId}`, commandListener);

      if (cancelled) {
        resolve({ cancelled: true, code, signal });
        return;
      }

      if (code === 0) {
        resolve({ cancelled: false, code, signal });
        return;
      }

      reject(
        new Error(
          signal
            ? `Python exited due to signal ${signal}`
            : `Python exited with code ${code}`
        )
      );
    });
  });
}

// ── Remote execution on compute nodes ─────────────────────────────────────
// spawnPython() above and spawnRemote() below are two implementations of ONE
// contract: given worker arguments, stream parsed JSON events to onEvent and
// resolve {cancelled, code, signal}. Because the contract is identical, the
// queue, ETA, Socket.IO and persistence layers cannot tell the difference and
// need no changes — which is the whole reason nodes were built behind this
// function rather than beside it.

const NODE_JOB_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

/** Short-lived, per-job, per-node, per-purpose credential. Same HMAC pattern as download tokens. */
function generateNodeJobToken(jobId, nodeId, purpose) {
  const expiry = Date.now() + NODE_JOB_TOKEN_TTL_MS;
  const data = `${jobId}:${nodeId}:${purpose}:${expiry}`;
  const signature = createHmac("sha256", SERVER_SECRET).update(data).digest("hex");
  return `${expiry}.${signature}`;
}

function verifyNodeJobToken(jobId, nodeId, purpose, token) {
  if (!token || typeof token !== "string") return false;
  const [expiryRaw, signature] = token.split(".");
  const expiry = Number(expiryRaw);
  if (!Number.isFinite(expiry) || Date.now() > expiry) return false;

  const expected = createHmac("sha256", SERVER_SECRET)
    .update(`${jobId}:${nodeId}:${purpose}:${expiry}`)
    .digest("hex");
  const a = Buffer.from(String(signature || ""), "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Rewrite worker arguments so they refer to the NODE's filesystem, not ours.
 *
 * Paths are replaced with placeholders rather than sent raw, because the node
 * stages inputs into its own temp directory and has no access to (and no
 * business knowing) our storage layout. The node substitutes its local paths
 * back in before exec. Anything not recognised as an input or the output is
 * passed through untouched.
 */
function buildRemoteSpec(args) {
  const remoteArgs = [...args];
  const inputs = [];
  let outputName = null;

  for (let i = 0; i < remoteArgs.length; i++) {
    if (remoteArgs[i] === "--zip") {
      // --zip takes one or more paths until the next flag.
      let j = i + 1;
      while (j < remoteArgs.length && !String(remoteArgs[j]).startsWith("--")) {
        inputs.push({ index: inputs.length, path: remoteArgs[j], name: path.basename(remoteArgs[j]) });
        remoteArgs[j] = `@@INPUT${inputs.length - 1}@@`;
        j++;
      }
      i = j - 1;
    } else if (remoteArgs[i] === "--output") {
      outputName = path.basename(remoteArgs[i + 1] || "output.csv");
      remoteArgs[i + 1] = "@@OUTPUT@@";
      i++;
    }
  }

  return { remoteArgs, inputs, outputName };
}

/** Where a completed remote job's output should land locally. */
const pendingRemoteOutputs = new Map(); // jobId -> { localPath, nodeId }

function spawnRemote(nodeId, args, onEvent, jobId, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const socketId = nodeRegistry.getSocketId(nodeId);
    if (!socketId) {
      reject(new Error(`Node ${nodeId} is no longer connected.`));
      return;
    }

    const { remoteArgs, inputs, outputName } = buildRemoteSpec(args);
    const localOutput = args[args.indexOf("--output") + 1] || null;
    if (localOutput) pendingRemoteOutputs.set(jobId, { localPath: localOutput, nodeId });

    const base = PUBLIC_BASE_URL || "";
    const spec = {
      jobId,
      args: remoteArgs,
      // Credentials travel here, over the authenticated socket, and are held in
      // the agent's memory only — never written to the node's disk, never in
      // its argv. Same rule as the local path.
      env: extraEnv,
      inputs: inputs.map((input) => ({
        index: input.index,
        name: input.name,
        url: `${base}/api/node/job/${encodeURIComponent(jobId)}/input/${input.index}` +
             `?node=${encodeURIComponent(nodeId)}&token=${encodeURIComponent(generateNodeJobToken(jobId, nodeId, "input"))}`,
      })),
      output: outputName
        ? {
            name: outputName,
            url: `${base}/api/node/job/${encodeURIComponent(jobId)}/output` +
                 `?node=${encodeURIComponent(nodeId)}&token=${encodeURIComponent(generateNodeJobToken(jobId, nodeId, "output"))}`,
          }
        : null,
    };

    let settled = false;
    let cancelled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      engineBus.off(`cmd:${jobId}`, commandListener);
      agentNamespace.off(`result:${jobId}`, resultListener);
      nodeRegistry.releaseJob(nodeId, jobId);
      pendingRemoteOutputs.delete(jobId);
      fn(value);
    };

    function commandListener(cmd) {
      if (cmd !== "cancel" || cancelled) return;
      cancelled = true;
      // Tell the node to stop; it will confirm with a result message.
      agentNamespace.to(socketId).emit("cancel_job", { jobId });

      const job = jobs[jobId];
      if (job) {
        markJob(jobId, { status: "cancelled" });
        deleteIfExists(getOutputPath(jobId, job));
        job.size = 0;
        void persistJobSnapshot(jobId);
        emitJobUpdate(jobId);
      }
      finish(resolve, { cancelled: true, code: null, signal: "SIGTERM" });
    }

    function resultListener(payload) {
      if (payload?.type === "event") {
        try {
          onEvent(payload.event);
        } catch (err) {
          log.system.error(`[NODE] onEvent failed for ${jobId}: ${err.message}`);
        }
        return;
      }
      if (payload?.type === "complete") {
        finish(resolve, { cancelled: Boolean(payload.cancelled), code: payload.code ?? 0, signal: null });
        return;
      }
      if (payload?.type === "failed") {
        finish(reject, new Error(payload.error || `Node ${nodeId} failed the job.`));
      }
    }

    engineBus.on(`cmd:${jobId}`, commandListener);
    agentNamespace.on(`result:${jobId}`, resultListener);

    nodeRegistry.assignJob(nodeId, jobId);
    agentNamespace.to(socketId).emit("run_job", spec);
    log.system.info(`[NODE] Dispatched ${jobId} to ${nodeId}`);
  });
}

/**
 * Run worker arguments wherever they belong.
 *
 * Falling back to the VPS is always safe and is the answer whenever the remote
 * path is unavailable or fails to start — a node going away must never turn
 * into a failed job for the researcher.
 */
async function runWorker(args, onEvent, jobId = null, extraEnv = {}, opts = {}) {
  // Without a public origin a node cannot fetch input or return output, so
  // remote dispatch is not merely degraded — it cannot work. Stay local.
  const canDispatchRemotely = Boolean(jobId && PUBLIC_BASE_URL);

  const nodeId = canDispatchRemotely
    ? nodeRegistry.chooseNode({
        kind: opts.kind,
        inputBytes: opts.inputBytes || 0,
        transfersInput: opts.transfersInput !== false,
      })
    : null;

  if (!nodeId) return spawnPython(args, onEvent, jobId, extraEnv);

  try {
    markJob(jobId, { executor: "node", executorNodeId: nodeId, executorName: nodeRegistry.getNode(nodeId)?.name || nodeId });
    emitJobUpdate(jobId);
    return await spawnRemote(nodeId, args, onEvent, jobId, extraEnv);
  } catch (err) {
    // The node died, refused, or never answered. Anything already emitted is
    // superseded by the local run, which starts from scratch.
    log.system.warn(`[NODE] ${nodeId} failed ${jobId} (${err.message}); retrying on the server.`);
    markJob(jobId, { executor: "server", executorNodeId: null, executorName: null });
    emitJobUpdate(jobId);
    return spawnPython(args, onEvent, jobId, extraEnv);
  }
}

async function ensureLocalZips(zipPaths) {
  if (!fileBackend?.isS3 || !zipPaths.length) return zipPaths;
  const localPaths = [];
  for (const virtualPath of zipPaths) {
    const key = fileBackend.toKey(virtualPath);
    const localDir = path.dirname(virtualPath);
    fs.mkdirSync(localDir, { recursive: true });
    const stream = await fileBackend.get(key);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    fs.writeFileSync(virtualPath, Buffer.concat(chunks));
    localPaths.push(virtualPath);
  }
  return localPaths;
}

function cleanupLocalZips(zipPaths) {
  if (!fileBackend?.isS3) return;
  for (const p of zipPaths) {
    try { fs.unlinkSync(p); } catch (_) {}
  }
}

/** Total bytes of a job's input archives — drives the remote-dispatch threshold. */
function getZipBytes(zipPaths) {
  if (!Array.isArray(zipPaths)) return 0;
  return zipPaths.reduce((total, p) => total + (statIfExists(p)?.size || 0), 0);
}

async function runPeek(jobId) {
  const job = jobs[jobId];
  if (!job) return;

  let localZips = [];
  try {
    const zipPaths = getZipPaths(jobId, job);
    if (!zipPaths.length) throw new Error("No ZIP files found for peeking.");
    localZips = await ensureLocalZips(zipPaths);

    await runWorker(
      ["--mode", "peek", "--zip", ...localZips],
      (evt) => {
        const currentJob = jobs[jobId];
        if (!currentJob) return;

        ensureJobArrays(currentJob);

        if (evt.event === "peek_result") {
          evt.grid = normalizeGrid(evt.grid);
        }

        emitJobEvent(jobId, evt.event, evt);

        if (evt.event === "peek_result") {
          currentJob.peekRows = evt.rows;
          currentJob.grid = evt.grid;
          currentJob.status = "peeked";
        } else if (evt.event === "error") {
          currentJob.status = "error";
          if (!currentJob.errors.includes(evt.message)) currentJob.errors.push(evt.message);
        }

        currentJob.updatedAt = now();
        void persistJobSnapshot(jobId, {
          force: ["peeked", "error", "cancelled"].includes(currentJob.status),
        });
        emitJobUpdate(jobId);
      },
      jobId,
      {},
      { kind: "peek", inputBytes: getZipBytes(localZips) }
    );

    const currentJob = jobs[jobId];
    if (currentJob && !["error", "cancelled"].includes(currentJob.status)) {
      markJob(jobId, { status: "peeked" });
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
    }
  } catch (err) {
    const currentJob = jobs[jobId];
    if (!currentJob) return;

    ensureJobArrays(currentJob);
    currentJob.status = "error";
    if (!currentJob.errors.includes(err.message)) {
      currentJob.errors.push(err.message);
    }
    currentJob.updatedAt = now();
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
    emitJobEvent(jobId, "error", { message: err.message });
  } finally {
    cleanupLocalZips(localZips);
  }
}

/**
 * Translate a stored region into the shape the Python worker expects.
 *
 * The wire/persistence format carries `regionId` (opaque, safe to hand to a
 * browser); python/region.py needs `path` (a real file). Resolution happens
 * here, at spawn time, and is scoped to the job's own uid — so a job cannot
 * reference another user's geometry even if its persisted regionId were tampered
 * with. Throws rather than silently degrading to the whole globe: a polygon job
 * that quietly returns every grid cell is a wrong answer, not a partial one.
 */
async function resolveRegionForWorker(region, uid) {
  if (!region || region.mode !== "geojson") return region;

  const geometryPath = await resolveRegionFile(uid, region.regionId);
  if (!geometryPath) {
    throw new Error(
      "The uploaded region for this job is no longer available. Re-upload the Shapefile or GeoJSON and run it again."
    );
  }

  // regionId is dropped: the worker has no use for it, and keeping both would
  // invite a future reader into wondering which one is authoritative.
  const { regionId: _regionId, ...rest } = region;
  return { ...rest, path: geometryPath };
}

async function runConvert(jobId, variants, outputPath, threads = 4, spatialFilters = null, distanceThreshold = 50.0, region = null) {
  const job = jobs[jobId];
  if (!job) return;

  markJob(jobId, {
    status: "converting",
    variants,
    outputPath,
    spatialFilters,
    distanceThreshold,
    region,
    done: 0,
    total: 0,
    percent: 0,
  });
  await persistJobSnapshot(jobId);
  emitJobUpdate(jobId);

  let localZips = [];
  try {
    const zipPaths = getZipPaths(jobId, job);
    if (!zipPaths.length) throw new Error("No ZIP files found for conversion.");
    localZips = await ensureLocalZips(zipPaths);

    const pythonArgs = [
      "--mode", "convert",
      "--job-id", jobId,
      "--zip", ...localZips,
      "--variants", variants.join(","),
      "--output", outputPath,
      "--threads", String(Math.max(1, Number(threads) || 1)),
    ];

    if (spatialFilters && spatialFilters.length > 0) {
      pythonArgs.push("--filters", JSON.stringify(spatialFilters));
      pythonArgs.push("--threshold", String(distanceThreshold || 50.0));
    }

    if (region && region.mode && region.mode !== "all") {
      pythonArgs.push("--region", JSON.stringify(await resolveRegionForWorker(region, job.uid)));
    }

    const result = await runWorker(
      pythonArgs,
      (evt) => {
        const currentJob = jobs[jobId];
        if (!currentJob) return;

        ensureJobArrays(currentJob);
        emitJobEvent(jobId, evt.event, evt);

        if (evt.event === "start") {
          currentJob.total = evt.total || 0;
          currentJob.done = 0;
          currentJob.percent = 0;
          currentJob.phase = "converting";
          resetEta(currentJob);
        } else if (evt.event === "diagnostic") {
          currentJob.diagnosticCols = Array.isArray(evt.columns) ? evt.columns : [];
        } else if (evt.event === "phase") {
          currentJob.phase = evt.phase || currentJob.phase;
        } else if (evt.event === "progress") {
          currentJob.done = evt.done || 0;
          currentJob.progress = evt.done || 0;
          currentJob.total = evt.total || 0;
          currentJob.percent = evt.total
            ? Math.round((evt.done / evt.total) * 100)
            : 0;
          currentJob.phase = currentJob.phase || "converting";
          updateEta(currentJob, currentJob.done, currentJob.total);
        } else if (evt.event === "done") {
          currentJob.columns = cloneArray(evt.columns);
          currentJob.errors = Array.isArray(evt.errors) ? evt.errors : [];
          currentJob.status = "done";
          currentJob.done = currentJob.total || currentJob.done;
          currentJob.percent = 100;
          currentJob.phase = null;
          resetEta(currentJob);
        } else if (evt.event === "error") {
          currentJob.status = "error";
          if (!currentJob.errors.includes(evt.message)) currentJob.errors.push(evt.message);
          currentJob.phase = null;
          resetEta(currentJob);
        }

        currentJob.updatedAt = now();
        void persistJobSnapshot(jobId, {
          force: ["done", "error", "cancelled"].includes(currentJob.status),
        });
        emitJobUpdate(jobId);
      },
      jobId,
      {},
      { kind: "convert", inputBytes: getZipBytes(localZips) }
    );

    const currentJob = jobs[jobId];
    if (!currentJob) return;

    if (result.cancelled || currentJob.status === "cancelled") {
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      return;
    }

    const storedOutput = resolveStoredFile(outputPath) || outputPath;
    currentJob.size = await getOutputFileSize(storedOutput);

    if (currentJob.status !== "error") {
      currentJob.status = "done";
      currentJob.percent = 100;
      currentJob.done = currentJob.total || currentJob.done;

      if (currentJob.datasetId && currentJob.outputFilename) {
        try {
          await addFileToDataset(currentJob.uid, currentJob.datasetId, "processed", currentJob.outputFilename);
          console.log(`[DATASET] Added output ${currentJob.outputFilename} to dataset ${currentJob.datasetId}`);
        } catch (e) {
          console.error(`[DATASET] Failed to update dataset:`, e.message);
        }
      }

      void syncToS3(storedOutput);
    }

    currentJob.updatedAt = now();
    currentJob.phase = null;
    resetEta(currentJob);
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
  } catch (err) {
    const currentJob = jobs[jobId];
    if (!currentJob) return;

    ensureJobArrays(currentJob);
    if (currentJob.status !== "cancelled") {
      currentJob.status = "error";
      if (!currentJob.errors.includes(err.message)) {
        currentJob.errors.push(err.message);
      }
      currentJob.updatedAt = now();
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      emitJobEvent(jobId, "error", { message: err.message });
    }
  } finally {
    cleanupLocalZips(localZips);
  }
}

// Bounds a job's initial handshake phase — the window before a remote service
// has accepted the request (ERA5's `submitting` CDS POST, CMIP6-ESGF's
// `resolving` federated search). If the worker is still sitting in that phase
// after `timeoutMs`, we cancel it and fail the job with a legible message. This
// is the ERA5/CMIP6 analog of the GEE `authenticating` timeout in
// runCmip6GeeDownload — and, like it, we deliberately bound ONLY the handshake:
// once the request is accepted, a CDS queue wait or a live file download is
// legitimately long-running and must never be killed here. The caller drives it
// by feeding every worker event through maybeClear(); the guard disarms the
// moment the worker reports it has moved past the guarded phase.
function guardHandshakePhase(jobId, guardedPhase, timeoutMs, errMessage) {
  let timer = setTimeout(() => {
    const currentJob = jobs[jobId];
    if (currentJob?.phase !== guardedPhase) return;
    // Stamp reason before bus emit so handleCommand preserves it
    if (currentJob) { currentJob.cancelledBy = "timeout"; currentJob.cancelReason = errMessage; }
    appendJobLog(jobId, "error", `TIMEOUT: ${errMessage}`);
    // Ask the worker to stop; spawnPython escalates SIGTERM→SIGKILL for the
    // C-extension/network blocks that cause these hangs in the first place.
    engineBus.emit(`cmd:${jobId}`, "cancel");
    setTimeout(() => {
      const j = jobs[jobId];
      if (j && j.phase === guardedPhase) {
        j.status = "error";
        j.phase = null;
        j.errors = Array.isArray(j.errors) ? j.errors : [];
        if (!j.errors.includes(errMessage)) j.errors.push(errMessage);
        j.updatedAt = now();
        void persistJobSnapshot(jobId, { force: true });
        emitJobUpdate(jobId);
      }
    }, 5000);
  }, timeoutMs);
  if (typeof timer.unref === "function") timer.unref();
  return {
    clear() { if (timer) { clearTimeout(timer); timer = null; } },
    maybeClear(evt) {
      if (!timer) return;
      const movedPast =
        (evt.event === "phase" && evt.phase && evt.phase !== guardedPhase) ||
        evt.event === "start" ||
        evt.event === "progress" ||
        evt.event === "done" ||
        evt.event === "error";
      if (movedPast) { clearTimeout(timer); timer = null; }
    },
  };
}

// ── ERA5 downloads (Copernicus CDS) ───────────────────────────────────────
/**
 * Run an ERA5 request end to end: download from CDS, then convert.
 *
 * Deliberately mirrors runConvert's event handling rather than sharing it. The
 * two differ in exactly one interesting way — ERA5 spends most of its life in
 * a phase with no item count, because CDS gives no progress hook — and the
 * `phase` branch below is what makes that legible instead of looking hung.
 */
async function runEra5Download(jobId, payload = {}) {
  const job = jobs[jobId];
  if (!job) return;

  const { source, outputPath, threads = 2 } = payload;

  markJob(jobId, {
    status: "downloading",
    phase: "submitting",
    outputPath,
    done: 0,
    total: 0,
    percent: 0,
  });
  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  try {
    const token = await getCdsToken(job.uid);
    if (!token) {
      throw new Error(
        "No Copernicus token on file. Add your CDS personal access token in Settings, then retry."
      );
    }

    // Resolve region geometry: the persisted source carries regionId (safe for
    // the browser), but Python needs a real file path. resolveRegionForWorker
    // handles "geojson" mode, is a no-op for bbox/points/all.
    const resolvedSource = { ...source };
    if (resolvedSource.region) {
      resolvedSource.region = await resolveRegionForWorker(resolvedSource.region, job.uid);
    }

    // The spec goes through argv; the TOKEN goes through the environment. argv
    // is readable via /proc by anything sharing the container, the environment
    // is not — see spawnPython's extraEnv parameter.
    const pythonArgs = [
      "--mode", "era5-download",
      "--job-id", jobId,
      "--source", JSON.stringify(resolvedSource),
      "--output", outputPath,
      "--threads", String(Math.max(1, Number(threads) || 1)),
    ];

    // Bound only the CDS submission handshake. A stuck token or an unreachable
    // CDS endpoint hangs here with no events; the queue wait that follows is
    // legitimately unbounded, so the guard disarms the instant CDS responds.
    const handshakeGuard = guardHandshakePhase(
      jobId,
      "submitting",
      10 * 60 * 1000,
      "Copernicus did not accept the request in time. Check your CDS token in Settings and that your dataset licence is accepted, then retry."
    );

    const result = await runWorker(
      pythonArgs,
      (evt) => {
        const currentJob = jobs[jobId];
        if (!currentJob) return;

        ensureJobArrays(currentJob);
        emitJobEvent(jobId, evt.event, evt);
        handshakeGuard.maybeClear(evt);

        if (evt.event === "phase") {
          currentJob.phase = evt.phase || currentJob.phase;
          // Status follows the phase so the dashboard's job list reads
          // correctly without having to interpret phase names itself.
          currentJob.status = evt.phase === "converting" ? "converting" : "downloading";
          // The CDS queue wait is unbounded and unobservable, so any ETA
          // carried over from a previous phase is a lie. Drop it and let the
          // conversion phase build a fresh one from real item counts.
          resetEta(currentJob);
        } else if (evt.event === "start") {
          currentJob.total = evt.total || 0;
          currentJob.done = 0;
          currentJob.percent = 0;
          currentJob.phase = "converting";
          currentJob.status = "converting";
          resetEta(currentJob);
        } else if (evt.event === "diagnostic") {
          currentJob.diagnosticCols = Array.isArray(evt.columns) ? evt.columns : [];
        } else if (evt.event === "progress") {
          currentJob.done = evt.done || 0;
          currentJob.progress = evt.done || 0;
          currentJob.total = evt.total || 0;
          currentJob.percent = evt.total ? Math.round((evt.done / evt.total) * 100) : 0;
          updateEta(currentJob, currentJob.done, currentJob.total);
        } else if (evt.event === "done") {
          currentJob.columns = cloneArray(evt.columns);
          currentJob.errors = Array.isArray(evt.errors) ? evt.errors : [];
          currentJob.status = "done";
          currentJob.done = currentJob.total || currentJob.done;
          currentJob.percent = 100;
          currentJob.phase = null;
          resetEta(currentJob);
        } else if (evt.event === "cds_request_id") {
          currentJob.cdsRequestId = evt.requestId || null;
        } else if (evt.event === "error") {
          currentJob.status = "error";
          if (!currentJob.errors.includes(evt.message)) currentJob.errors.push(evt.message);
          currentJob.phase = null;
          resetEta(currentJob);
        }

        currentJob.updatedAt = now();
        void persistJobSnapshot(jobId, {
          force: ["done", "error", "cancelled"].includes(currentJob.status) || evt.event === "phase" || evt.event === "cds_request_id",
        });
        emitJobUpdate(jobId);
      },
      jobId,
      // Never argv.
      { CDS_API_TOKEN: token, ...(CDS_API_URL ? { CDS_API_URL } : {}) },
      // transfersInput: false — an ERA5 job pulls from Copernicus directly, so
      // nothing crosses our uplink on the way in and only the much smaller CSV
      // comes back. This is the case where a home machine is genuinely a win,
      // so the archive size threshold must not veto it.
      { kind: "download", transfersInput: false }
    );
    handshakeGuard.clear();

    const currentJob = jobs[jobId];
    if (!currentJob) return;

    if (result.cancelled || currentJob.status === "cancelled") {
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      return;
    }

    // The worker writes the gzipped form, so stat the file that actually
    // exists rather than the logical .csv name we handed it.
    const storedOutput = resolveStoredFile(outputPath) || outputPath;
    currentJob.size = await getOutputFileSize(storedOutput);

    if (currentJob.status !== "error") {
      currentJob.status = "done";
      currentJob.percent = 100;
      currentJob.done = currentJob.total || currentJob.done;
      void syncToS3(storedOutput);
    }

    currentJob.updatedAt = now();
    currentJob.phase = null;
    resetEta(currentJob);
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
  } catch (err) {
    const currentJob = jobs[jobId];
    if (!currentJob) return;

    ensureJobArrays(currentJob);
    if (currentJob.status !== "cancelled") {
      currentJob.status = "error";
      if (!currentJob.errors.includes(err.message)) {
        currentJob.errors.push(err.message);
      }
      currentJob.updatedAt = now();
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      emitJobEvent(jobId, "error", { message: err.message });
    }
  }
}

// ── CMIP6 downloads (ESGF) ────────────────────────────────────────────────
async function runCmip6Download(jobId, payload = {}) {
  const job = jobs[jobId];
  if (!job) return;

  const { source, outputPath, threads = 2 } = payload;

  markJob(jobId, {
    status: "downloading",
    phase: "resolving",
    outputPath,
    done: 0,
    total: 0,
    percent: 0,
  });
  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  try {
    const resolvedSource = { ...source };
    if (resolvedSource.region) {
      resolvedSource.region = await resolveRegionForWorker(resolvedSource.region, job.uid);
    }

    const pythonArgs = [
      "--mode", "cmip6-download",
      "--job-id", jobId,
      "--source", JSON.stringify(resolvedSource),
      "--output", outputPath,
      "--threads", String(Math.max(1, Number(threads) || 1)),
    ];

    // Bound only the ESGF resolve step — the federated index search that hangs
    // when a node is down. Once files start downloading, the guard disarms and
    // the transfer runs to completion however long it legitimately takes.
    const handshakeGuard = guardHandshakePhase(
      jobId,
      "resolving",
      10 * 60 * 1000,
      "ESGF did not respond in time while looking up this dataset. Its index nodes may be down — try again later or pick a different source."
    );

    const result = await runWorker(
      pythonArgs,
      (evt) => {
        const currentJob = jobs[jobId];
        if (!currentJob) return;

        ensureJobArrays(currentJob);
        emitJobEvent(jobId, evt.event, evt);
        handshakeGuard.maybeClear(evt);

        if (evt.event === "phase") {
          currentJob.phase = evt.phase || currentJob.phase;
          currentJob.status = evt.phase === "converting" ? "converting" : "downloading";
          resetEta(currentJob);
        } else if (evt.event === "start") {
          currentJob.total = evt.total || 0;
          currentJob.done = 0;
          currentJob.percent = 0;
          currentJob.phase = "converting";
          currentJob.status = "converting";
          resetEta(currentJob);
        } else if (evt.event === "diagnostic") {
          currentJob.diagnosticCols = Array.isArray(evt.columns) ? evt.columns : [];
        } else if (evt.event === "progress") {
          currentJob.done = evt.done || 0;
          currentJob.progress = evt.done || 0;
          currentJob.total = evt.total || 0;
          currentJob.percent = evt.total ? Math.round((evt.done / evt.total) * 100) : 0;
          updateEta(currentJob, currentJob.done, currentJob.total);
        } else if (evt.event === "done") {
          currentJob.columns = cloneArray(evt.columns);
          currentJob.errors = Array.isArray(evt.errors) ? evt.errors : [];
          currentJob.status = "done";
          currentJob.done = currentJob.total || currentJob.done;
          currentJob.percent = 100;
          currentJob.phase = null;
          resetEta(currentJob);
        } else if (evt.event === "error") {
          currentJob.status = "error";
          if (!currentJob.errors.includes(evt.message)) currentJob.errors.push(evt.message);
          currentJob.phase = null;
          resetEta(currentJob);
        }

        currentJob.updatedAt = now();
        void persistJobSnapshot(jobId, {
          force: ["done", "error", "cancelled"].includes(currentJob.status) || evt.event === "phase",
        });
        emitJobUpdate(jobId);
      },
      jobId,
      {},
      { kind: "download", transfersInput: false }
    );
    handshakeGuard.clear();

    const currentJob = jobs[jobId];
    if (!currentJob) return;

    if (result.cancelled || currentJob.status === "cancelled") {
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      return;
    }

    const storedOutput = resolveStoredFile(outputPath) || outputPath;
    currentJob.size = await getOutputFileSize(storedOutput);

    if (currentJob.status !== "error") {
      currentJob.status = "done";
      currentJob.percent = 100;
      currentJob.done = currentJob.total || currentJob.done;
      void syncToS3(storedOutput);
    }

    currentJob.updatedAt = now();
    currentJob.phase = null;
    resetEta(currentJob);
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
  } catch (err) {
    const currentJob = jobs[jobId];
    if (!currentJob) return;

    ensureJobArrays(currentJob);
    if (currentJob.status !== "cancelled") {
      currentJob.status = "error";
      if (!currentJob.errors.includes(err.message)) {
        currentJob.errors.push(err.message);
      }
      currentJob.updatedAt = now();
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      emitJobEvent(jobId, "error", { message: err.message });
    }
  }
}

// ── AWS Open Data downloads ────────────────────────────────────────────────
async function runAwsDownload(jobId, payload = {}) {
  const job = jobs[jobId];
  if (!job) return;

  const { source, outputPath, threads = 2 } = payload;

  markJob(jobId, {
    status: "downloading",
    phase: "downloading",
    outputPath,
    done: 0,
    total: 0,
    percent: 0,
  });
  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  try {
    const resolvedSource = { ...source };
    if (resolvedSource.region) {
      resolvedSource.region = await resolveRegionForWorker(resolvedSource.region, job.uid);
    }

    const pythonArgs = [
      "--mode", "aws-download",
      "--job-id", jobId,
      "--source", JSON.stringify(resolvedSource),
      "--output", outputPath,
      "--threads", String(Math.max(1, Number(threads) || 1)),
    ];

    const result = await runWorker(
      pythonArgs,
      (evt) => {
        const currentJob = jobs[jobId];
        if (!currentJob) return;

        ensureJobArrays(currentJob);
        emitJobEvent(jobId, evt.event, evt);

        if (evt.event === "phase") {
          currentJob.phase = evt.phase || currentJob.phase;
          currentJob.status = evt.phase === "converting" ? "converting" : "downloading";
          resetEta(currentJob);
        } else if (evt.event === "start") {
          currentJob.total = evt.total || 0;
          currentJob.done = 0;
          currentJob.percent = 0;
          currentJob.phase = "converting";
          currentJob.status = "converting";
          resetEta(currentJob);
        } else if (evt.event === "diagnostic") {
          currentJob.diagnosticCols = Array.isArray(evt.columns) ? evt.columns : [];
        } else if (evt.event === "progress") {
          currentJob.done = evt.done || 0;
          currentJob.progress = evt.done || 0;
          currentJob.total = evt.total || 0;
          currentJob.percent = evt.total ? Math.round((evt.done / evt.total) * 100) : 0;
          updateEta(currentJob, currentJob.done, currentJob.total);
        } else if (evt.event === "done") {
          currentJob.columns = cloneArray(evt.columns);
          currentJob.errors = Array.isArray(evt.errors) ? evt.errors : [];
          currentJob.status = "done";
          currentJob.done = currentJob.total || currentJob.done;
          currentJob.percent = 100;
          currentJob.phase = null;
          resetEta(currentJob);
        } else if (evt.event === "error") {
          currentJob.status = "error";
          if (!currentJob.errors.includes(evt.message)) currentJob.errors.push(evt.message);
          currentJob.phase = null;
          resetEta(currentJob);
        }

        currentJob.updatedAt = now();
        void persistJobSnapshot(jobId, {
          force: ["done", "error", "cancelled"].includes(currentJob.status) || evt.event === "phase",
        });
        emitJobUpdate(jobId);
      },
      jobId,
      {},
      { kind: "download", transfersInput: false }
    );

    const currentJob = jobs[jobId];
    if (!currentJob) return;

    if (result.cancelled || currentJob.status === "cancelled") {
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      return;
    }

    const storedOutput = resolveStoredFile(outputPath) || outputPath;
    currentJob.size = await getOutputFileSize(storedOutput);

    if (currentJob.status !== "error") {
      currentJob.status = "done";
      currentJob.percent = 100;
      currentJob.done = currentJob.total || currentJob.done;
      void syncToS3(storedOutput);
    }

    currentJob.updatedAt = now();
    currentJob.phase = null;
    resetEta(currentJob);
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
  } catch (err) {
    const currentJob = jobs[jobId];
    if (!currentJob) return;

    ensureJobArrays(currentJob);
    if (currentJob.status !== "cancelled") {
      currentJob.status = "error";
      if (!currentJob.errors.includes(err.message)) {
        currentJob.errors.push(err.message);
      }
      currentJob.updatedAt = now();
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      emitJobEvent(jobId, "error", { message: err.message });
    }
  }
}

// ── CMIP6 downloads (GEE / NASA NEX-GDDP-CMIP6) ──────────────────────────
async function runCmip6GeeDownload(jobId, payload = {}) {
  const job = jobs[jobId];
  if (!job) return;

  const { source, outputPath, threads = 2 } = payload;

  markJob(jobId, {
    status: "downloading",
    phase: "authenticating",
    outputPath,
    done: 0,
    total: 0,
    percent: 0,
  });
  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  try {
    if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
      throw new Error("CMIP6 downloads are not configured — server has no service account with Earth Engine access.");
    }

    const resolvedSource = { ...source };
    if (resolvedSource.region) {
      resolvedSource.region = await resolveRegionForWorker(resolvedSource.region, job.uid);
    }

    const pythonArgs = [
      "--mode", "cmip6-gee-download",
      "--job-id", jobId,
      "--source", JSON.stringify(resolvedSource),
      "--output", outputPath,
      "--threads", String(Math.max(1, Number(threads) || 1)),
    ];

    // Determine GEE credentials to use: per-user OAuth if available, else server service account
    const jobCredentials = await readCredentials(job.uid);
    const hasUserGee = Boolean(
      jobCredentials?.gee?.clientId &&
      jobCredentials?.gee?.clientSecret &&
      jobCredentials?.gee?.refreshToken
    );

    const extraEnv = {
      GEE_PROJECT: FIREBASE_PROJECT_ID || "",
    };

    if (hasUserGee) {
      // Use user's OAuth credentials
      extraEnv.GEE_CLIENT_ID = jobCredentials.gee.clientId;
      extraEnv.GEE_CLIENT_SECRET = jobCredentials.gee.clientSecret;
      extraEnv.GEE_REFRESH_TOKEN = jobCredentials.gee.refreshToken;
    } else if (serviceAccount?.client_email && serviceAccount?.private_key) {
      // Fallback to server's service account
      extraEnv.GEE_SERVICE_ACCOUNT_EMAIL = serviceAccount.client_email;
      extraEnv.GEE_SERVICE_ACCOUNT_KEY = serviceAccount.private_key;
    }

    const result = await runWorker(
      pythonArgs,
      (evt) => {
        const currentJob = jobs[jobId];
        if (!currentJob) return;

        ensureJobArrays(currentJob);
        emitJobEvent(jobId, evt.event, evt);

        if (evt.event === "phase") {
          currentJob.phase = evt.phase || currentJob.phase;
          currentJob.status =
            evt.phase === "converting" ? "converting"
            : evt.phase === "authenticating" ? "downloading"
            : "downloading";
          resetEta(currentJob);
        } else if (evt.event === "start") {
          currentJob.total = evt.total || 0;
          currentJob.done = 0;
          currentJob.percent = 0;
          currentJob.phase = "converting";
          currentJob.status = "converting";
          resetEta(currentJob);
        } else if (evt.event === "diagnostic") {
          currentJob.diagnosticCols = Array.isArray(evt.columns) ? evt.columns : [];
        } else if (evt.event === "progress") {
          currentJob.done = evt.done || 0;
          currentJob.progress = evt.done || 0;
          currentJob.total = evt.total || 0;
          currentJob.percent = evt.total ? Math.round((evt.done / evt.total) * 100) : 0;
          updateEta(currentJob, currentJob.done, currentJob.total);
        } else if (evt.event === "done") {
          currentJob.columns = cloneArray(evt.columns);
          currentJob.errors = Array.isArray(evt.errors) ? evt.errors : [];
          currentJob.status = "done";
          currentJob.done = currentJob.total || currentJob.done;
          currentJob.percent = 100;
          currentJob.phase = null;
          resetEta(currentJob);
        } else if (evt.event === "error") {
          currentJob.status = "error";
          if (!currentJob.errors.includes(evt.message)) currentJob.errors.push(evt.message);
          currentJob.phase = null;
          resetEta(currentJob);
        }

        currentJob.updatedAt = now();
        void persistJobSnapshot(jobId, {
          force: ["done", "error", "cancelled"].includes(currentJob.status) || evt.event === "phase",
        });
        emitJobUpdate(jobId);
      },
      jobId,
      extraEnv,
      { kind: "download", transfersInput: false }
    );

    const currentJob = jobs[jobId];
    if (!currentJob) return;

    if (result.cancelled || currentJob.status === "cancelled") {
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      return;
    }

    const storedOutput = resolveStoredFile(outputPath) || outputPath;
    currentJob.size = await getOutputFileSize(storedOutput);

    if (currentJob.status !== "error") {
      currentJob.status = "done";
      currentJob.percent = 100;
      currentJob.done = currentJob.total || currentJob.done;
      void syncToS3(storedOutput);
    }

    currentJob.updatedAt = now();
    currentJob.phase = null;
    resetEta(currentJob);
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
  } catch (err) {
    const currentJob = jobs[jobId];
    if (!currentJob) return;

    ensureJobArrays(currentJob);
    if (currentJob.status !== "cancelled") {
      currentJob.status = "error";
      if (!currentJob.errors.includes(err.message)) {
        currentJob.errors.push(err.message);
      }
      currentJob.updatedAt = now();
      currentJob.phase = null;
      resetEta(currentJob);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      emitJobEvent(jobId, "error", { message: err.message });
    }
  }
}

// ── Profile store helper wrappers (used by admin resource management routes) ─
function loadProfileFromStore(uid) {
  return uid ? (localProfileStore[uid] ? { ...localProfileStore[uid] } : null) : null;
}
function saveProfileToStore(profile) {
  if (!profile?.uid) return;
  localProfileStore[profile.uid] = profile;
  saveLocalProfileStore({ skipFirebase: true });
}
async function syncProfileToFirebase(profile) {
  if (!FIREBASE_ADMIN_READY || !profile?.uid) return;
  mirrorStoreToFirebase(`profiles/${profile.uid}`, profile, `profile:${profile.uid}`);
}
function loadAllProfiles() {
  return Object.values(localProfileStore);
}
function getMembershipForProfile(profile) {
  return getUserMembershipSnapshot(profile);
}

// ── Health & Readiness ──────────────────────────────────────────────────────
let _cachedPyVersion = null;

// Cached MinIO bucket storage metrics — refreshed every 5 minutes in S3 mode.
const _minioStorageCache = { usedBytes: 0, totalBytes: 0, ts: 0 };
const MINIO_CACHE_TTL_MS = 5 * 60 * 1000;

async function refreshMinioStorageCache() {
  if (!S3_ENABLED || !S3_ACCESS_KEY) return;
  try {
    const { createHmac } = await import("node:crypto");
    const hdr = Buffer.from(JSON.stringify({ alg: "HS512", typ: "JWT" })).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const pay = Buffer.from(JSON.stringify({ exp: now + 60, sub: S3_ACCESS_KEY, iss: "prometheus" })).toString("base64url");
    const sig = createHmac("sha512", S3_SECRET_KEY).update(`${hdr}.${pay}`).digest("base64url");
    const token = `${hdr}.${pay}.${sig}`;
    const endpoint = new URL(S3_ENDPOINT);
    const candidates = [
      `${S3_ENDPOINT}/minio/v2/metrics/bucket`,
      `http://host.docker.internal:9000/minio/v2/metrics/bucket`,
      `http://${endpoint.hostname}:9000/minio/v2/metrics/bucket`,
    ];
    const reMetric = (name, bucket) =>
      new RegExp(`^${name}\\{[^}]*bucket="${bucket}"[^}]*\\}\\s+([\\d.eE+\\-]+)`, "m");
    for (const url of candidates) {
      try {
        const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
        if (!r.ok) continue;
        const text = await r.text();
        const used  = Number((text.match(reMetric("minio_bucket_usage_total_bytes", S3_BUCKET)) || [])[1]) || 0;
        const total = Number((text.match(reMetric("minio_bucket_quota_total_bytes", S3_BUCKET)) || [])[1]) || 0;
        _minioStorageCache.usedBytes  = used;
        _minioStorageCache.totalBytes = total > 0 ? total : (S3_BUCKET_QUOTA_BYTES || 0);
        _minioStorageCache.ts = Date.now();
        return;
      } catch { /* try next candidate */ }
    }
    // Fallback: sum object sizes
    if (fileBackend?.list) {
      const objects = await fileBackend.list("").catch(() => []);
      _minioStorageCache.usedBytes  = objects.reduce((s, o) => s + (o.size || 0), 0);
      _minioStorageCache.totalBytes = S3_BUCKET_QUOTA_BYTES || 0;
      _minioStorageCache.ts = Date.now();
    }
  } catch { /* cache stays stale */ }
}

// Kick off an initial refresh shortly after boot, then every 5 minutes.
if (S3_ENABLED) {
  setTimeout(() => refreshMinioStorageCache(), 10_000);
  setInterval(() => refreshMinioStorageCache(), MINIO_CACHE_TTL_MS).unref?.();
}

// Public health endpoint - minimal info for load balancers and monitoring
app.get("/api/health", async (_req, res) => {
  const memUsage = process.memoryUsage();
  const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
  const storageAvailable = fs.existsSync(STORAGE_ROOT);
  const isHealthy = storageAvailable && heapUsedMB < 2048; // 2GB heap limit

  res.status(isHealthy ? 200 : 503).json({
    ok: isHealthy,
    status: isHealthy ? "healthy" : "degraded",
    version: "2.0.0",
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

// Detailed health endpoint - requires authentication to prevent info disclosure
app.get("/api/admin/system/health", requireAdmin, async (_req, res) => {
  let pyVersion = _cachedPyVersion || "Unknown";
  if (!_cachedPyVersion) {
    try {
      const { execFileSync } = await import("child_process");
      _cachedPyVersion = execFileSync(PYTHON_BIN, ["--version"], { timeout: 5000 }).toString().trim();
      pyVersion = _cachedPyVersion;
    } catch {
      // Ignore python version lookup failures.
    }
  }

  const memUsage = process.memoryUsage();
  const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
  const storageAvailable = fs.existsSync(STORAGE_ROOT);

  res.json({
    ok: storageAvailable && heapUsedMB < 2048,
    mode: "online",
    version: "2.0.0",
    node: process.version,
    python: pyVersion,
    cores: os.cpus().length,
    uptime: Math.floor(process.uptime()),
    memory: {
      heapUsedMB,
      heapTotalMB: Math.round(memUsage.heapTotal / 1024 / 1024),
      rssMB: Math.round(memUsage.rss / 1024 / 1024),
      externalMB: Math.round(memUsage.external / 1024 / 1024)
    },
    storage: S3_ENABLED
      ? { backend: "s3", endpoint: process.env.S3_ENDPOINT || "S3", bucket: process.env.S3_BUCKET || "",
          usedBytes: _minioStorageCache.usedBytes, totalBytes: _minioStorageCache.totalBytes }
      : { backend: "local", root: STORAGE_ROOT, available: storageAvailable },
    authConfigured:
      FIREBASE_ADMIN_READY ||
      FIREBASE_TOKEN_VERIFICATION_READY,
    firebase: FIREBASE_ADMIN_READY ? "connected" : "disconnected",
    activeJobs: Object.keys(jobs).length,
    activeCorrectionRuns: activeCorrectionRuns.size,
    pid: process.pid,
    timestamp: new Date().toISOString()
  });
});

// Kubernetes-style readiness probe
app.get("/api/ready", async (_req, res) => {
  const memUsage = process.memoryUsage();
  const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
  const storageAvailable = fs.existsSync(STORAGE_ROOT);
  const pythonAvailable = _cachedPyVersion !== null || await checkPythonAvailable();
  
  const ready = storageAvailable && heapUsedMB < 2048 && pythonAvailable && !isShuttingDown;
  
  res.status(ready ? 200 : 503).json({
    ready,
    checks: {
      storage: storageAvailable,
      memory: heapUsedMB < 2048,
      python: pythonAvailable,
      shuttingDown: isShuttingDown
    }
  });
});

async function checkPythonAvailable() {
  try {
    const { execFileSync } = await import("child_process");
    execFileSync(PYTHON_BIN, ["-c", "import xarray, pandas, netCDF4"], { timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

// ── Service Health Checks ─────────────────────────────────────────────────────
// Each check returns { ok, status, detail } where status is "ok"|"warn"|"err".
const _svcHealthCache = { ts: 0, result: null };
const SVC_HEALTH_TTL_MS = 25_000;

async function checkServicesHealth() {
  if (_svcHealthCache.result && Date.now() - _svcHealthCache.ts < SVC_HEALTH_TTL_MS) {
    return _svcHealthCache.result;
  }

  const { execFileSync } = await import("child_process");
  const pyCheck = (importStr) => {
    try { execFileSync(PYTHON_BIN, ["-c", importStr], { timeout: 8000 }); return true; }
    catch { return false; }
  };
  const httpHead = async (url) => {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      const r = await fetch(url, { method: "HEAD", signal: ctrl.signal });
      clearTimeout(t);
      return r.ok || r.status < 500;
    } catch { return false; }
  };

  const [
    convOk,
    era5Ok,
    cmip6Ok,
    awsOk,
    esgfOk,
  ] = await Promise.all([
    Promise.resolve(pyCheck("import xarray, pandas, netCDF4, scipy")),
    Promise.resolve(pyCheck("import cdsapi")),
    Promise.resolve(pyCheck("import ee, google.oauth2.credentials")),
    Promise.resolve(pyCheck("import boto3")),
    httpHead("https://esgf-node.llnl.gov/esg-search/search?limit=0&format=application%2Fsolr%2Bjson"),
  ]);

  const storageOk = fs.existsSync(STORAGE_ROOT);
  const corrActive = activeCorrectionRuns.size;

  const result = {
    upload:     { ok: convOk && storageOk, status: convOk && storageOk ? "ok" : "err",
                  detail: convOk ? storageOk ? "Conversion pipeline ready" : "Storage unavailable" : "Python packages missing" },
    era5:       { ok: era5Ok, status: era5Ok ? "ok" : "warn",
                  detail: era5Ok ? "cdsapi installed · CDS token per-user" : "cdsapi not installed" },
    cmip6:      { ok: cmip6Ok, status: cmip6Ok ? "ok" : "warn",
                  detail: cmip6Ok ? "earthengine-api installed · GEE per-user" : "earthengine-api not installed" },
    aws:        { ok: awsOk, status: awsOk ? "ok" : "err",
                  detail: awsOk ? "boto3 installed · anonymous S3 access" : "boto3 not installed" },
    esgf:       { ok: esgfOk, status: esgfOk ? "ok" : "warn",
                  detail: esgfOk ? "LLNL search node reachable" : "ESGF search node unreachable" },
    correction: { ok: convOk, status: convOk ? corrActive > 0 ? "warn" : "ok" : "err",
                  detail: convOk ? corrActive > 0 ? `${corrActive} run${corrActive > 1 ? "s" : ""} active` : "Idle · ready" : "Correction modules missing" },
  };

  _svcHealthCache.result = result;
  _svcHealthCache.ts = Date.now();
  return result;
}

app.get("/api/admin/services/health", requireAdmin, async (_req, res) => {
  try {
    const services = await checkServicesHealth();
    res.json({ ok: true, services, checkedAt: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ ok: false, error: safeErrorMessage(err, "Health check failed") });
  }
});

// ── Public Documentation Endpoints ────────────────────────────────────
app.get("/api/docs/correction-engine", async (_req, res) => {
  try {
    const docsPath = path.join(ROOT, "correction_engine_docs.md");
    if (!fs.existsSync(docsPath)) {
      return res.status(404).type("text/plain").send("Documentation not found.");
    }
    const md = fs.readFileSync(docsPath, "utf-8");
    res.type("text/markdown").send(md);
  } catch (err) {
    res.status(500).type("text/plain").send("Error loading documentation.");
  }
});

app.get("/api/docs/units", async (_req, res) => {
  res.json(sysSettings.units || []);
});
// ── Upload ZIP (Supports Multiple) ─────────────────────────────────────────
app.post("/api/upload", requireAuth, enforceStorageQuota, async (req, res) => {
  const user = req.user;
  const storageUsed = await getUserStorageUsage(user);
  const policy = getUserPolicySnapshot(user);

  if (storageUsed >= policy.storageLimit) {
    return res.status(403).json({
      error: `Storage quota exceeded.`,
    });
  }

  const jobId = uuidv4();
  req._imdaaJobId = jobId;
  req._imdaaDatasetId = uuidv4();

  upload.array("files")(req, res, async (err) => {
    if (err) {
      console.error("Upload error:", err);
      return res.status(400).json({ error: err.message });
    }

    const files = req.files || [];
    if (!files.length) {
      return res.status(400).json({ error: "No files uploaded." });
    }

    try {
      const firstFile = files[0];
      const originalName =
        (typeof req.headers["x-filename"] === "string" &&
          req.headers["x-filename"].trim()) ||
        firstFile.originalname ||
        "Untitled.zip";

      const createdAt = now();
      const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);

      const datasetId = req._imdaaDatasetId;
      const datasetPaths = getDatasetPaths(user.uid, datasetId);

      const movedFiles = [];
      if (fileBackend?.isS3) {
        // multer-s3 already streamed files to S3 — just record keys
        for (const f of files) {
          const storageName = path.basename(f.key);
          movedFiles.push({
            path: fileBackend.toPath(f.key),
            name: f.originalname,
            storageName,
            size: f.size,
          });
        }
      } else {
        // Local mode: create dirs and move files
        [datasetPaths.source, datasetPaths.processed, datasetPaths.corrections].forEach(dir => {
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        });
        for (const f of files) {
          const uploadFilename = path.basename(f.path);
          const destPath = path.join(datasetPaths.source, uploadFilename);
          if (fs.existsSync(f.path)) {
            fs.renameSync(f.path, destPath);
          }
          movedFiles.push({
            path: destPath,
            name: f.originalname,
            storageName: uploadFilename,
            size: f.size,
          });
        }
      }

      const firstMoved = movedFiles[0];

      // Create dataset metadata listing all source files
      const datasetMeta = {
        id: datasetId,
        name: originalName.replace(/\.\w+$/, ""),
        createdAt,
        updatedAt: createdAt,
        sourceFile: firstMoved.storageName,
        jobId,
        files: { source: movedFiles.map(f => f.storageName), processed: [], corrections: [] },
        relationships: { sourceToProcessed: [], sourceToCorrections: [] },
      };
      if (fileBackend?.isS3) {
        const metaKey = fileBackend.toKey(datasetPaths.meta);
        await putJsonToS3(metaKey, datasetMeta);
      } else {
        atomicWriteFileSync(datasetPaths.meta, JSON.stringify(datasetMeta, null, 2));
      }
      mirrorDatasetMeta(user.uid, datasetId, datasetMeta);

      jobs[jobId] = {
        id: jobId,
        uid: user.uid,
        authType: user.authType,
        deviceId: user.deviceId || null,
        filename: movedFiles.length > 1 ? `Batch: ${originalName} (+${movedFiles.length - 1} more)` : originalName,
        outputFilename: sanitizeOutputFilename(null, originalName),
        status: "uploaded",
        mode: "online",
        timestamp: createdAt,
        updatedAt: createdAt,
        zipFiles: movedFiles,   // each with its own correct path, name, storageName, size
        uploadName: firstMoved.storageName,
        allZips: movedFiles.map(f => ({ name: f.name, storage: f.storageName })),
        uploadExt: path.extname(firstFile.originalname) || ".zip",
        uploadSize: totalSize,
        outputPath: getOutputPath(jobId),
        datasetId,
        percent: 0,
        done: 0,
        total: 0,
        size: 0,
        errors: [],
        columns: [],
        variants: [],
        peekRows: null,
        diagnosticCols: [],
        sourceJobId: null,
      };


      await persistJobSnapshot(jobId);

      emitJobUpdate(jobId);

      res.json({
        jobId,
        job: serializeJob(jobId, jobs[jobId]),
        quota: {
          used: storageUsed + totalSize,
          limit: policy.storageLimit,
        },
      });
    } catch (uploadErr) {
      console.error("Upload job initialization failed:", uploadErr);
      res.status(500).json({
        error: uploadErr.message || "Upload failed.",
      });
    }
  });
});

// ── Chunked upload: receive one chunk ────────────────────────────────────────
// Each chunk is a separate POST. The final chunk triggers assembly + job creation
// and returns the same { jobId, job, quota } shape as /api/upload.
app.post("/api/upload/chunk/:uploadId", requireAuth, (req, res, next) => {
  _chunkUpload.single("chunk")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res) => {
  const user = req.user;
  const uploadId = (req.params.uploadId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  const chunkIndex = parseInt(req.body.chunkIndex, 10);
  const totalChunks = parseInt(req.body.totalChunks, 10);
  const filename = (req.body.filename || "upload.zip").replace(/[^\w.\- ]/g, "_").slice(0, 255);
  const fileSize = parseInt(req.body.fileSize, 10) || 0;

  if (!uploadId || !req.file || isNaN(chunkIndex) || isNaN(totalChunks) || totalChunks < 1) {
    if (req.file) try { fs.unlinkSync(req.file.path); } catch (_) {}
    return res.status(400).json({ error: "Invalid chunk request." });
  }

  const chunkDir = path.join(os.tmpdir(), "netcdf-chunks", uploadId);
  const chunkPath = path.join(chunkDir, `chunk-${String(chunkIndex).padStart(6, "0")}`);
  try {
    fs.renameSync(req.file.path, chunkPath);
  } catch (e) {
    return res.status(500).json({ error: "Failed to store chunk." });
  }

  // First chunk: validate quota against total file size
  // Note: Chunk size is also validated by multer at 60 MB per chunk (line 1692)
  // This provides consistent validation across both chunked and regular uploads
  if (!_chunkSessions.has(uploadId)) {
    const policy = getUserPolicySnapshot(user);
    const uploadLimit = policy.uploadLimit || 0;
    if (uploadLimit > 0 && fileSize > uploadLimit) {
      try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch (_) {}
      return res.status(413).json({ error: `File too large for your plan (limit ${(uploadLimit / 1048576).toFixed(0)} MB).` });
    }
    const storageUsed = await getUserStorageUsage(user);
    const storageLimit = policy.storageLimit || 0;
    const available = storageLimit - storageUsed;
    if (available > 0 && fileSize > Math.floor(available * 0.8)) {
      try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch (_) {}
      return res.status(413).json({ error: "Not enough storage space for this file." });
    }
    _chunkSessions.set(uploadId, {
      uid: user.uid,
      filename,
      fileSize,
      totalChunks,
      chunkDir,
      receivedCount: 0,
      storageUsed,
      createdAt: Date.now(),
    });
  }

  const session = _chunkSessions.get(uploadId);
  if (session.uid !== user.uid) {
    return res.status(403).json({ error: "Forbidden." });
  }

  session.receivedCount++;

  if (session.receivedCount < totalChunks) {
    return res.json({ received: true, chunkIndex, remaining: totalChunks - session.receivedCount });
  }

  // All chunks received — assemble then run the normal upload pipeline
  try {
    const assembledPath = path.join(chunkDir, "assembled");
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(assembledPath);
      ws.on("error", reject);
      (async () => {
        for (let i = 0; i < totalChunks; i++) {
          const cp = path.join(chunkDir, `chunk-${String(i).padStart(6, "0")}`);
          await new Promise((res2, rej2) => {
            const rs = fs.createReadStream(cp);
            rs.on("error", rej2);
            rs.on("end", res2);
            rs.pipe(ws, { end: false });
          });
        }
        ws.end();
      })().catch(reject);
      ws.on("finish", resolve);
    });

    const jobId = uuidv4();
    const datasetId = uuidv4();
    const createdAt = now();
    const totalSize = fileSize || fs.statSync(assembledPath).size;
    const datasetPaths = getDatasetPaths(user.uid, datasetId);
    const movedFiles = [];

    if (fileBackend?.isS3) {
      const safeName = session.filename.replace(/[^\w.-]/g, "_");
      const destFilename = `${Date.now()}-${safeName}`;
      const s3Key = `users/${user.uid}/datasets/${datasetId}/source/${destFilename}`;
      await fileBackend.put(s3Key, assembledPath);
      movedFiles.push({
        path: fileBackend.toPath(s3Key),
        name: session.filename,
        storageName: destFilename,
        size: totalSize,
      });
    } else {
      [datasetPaths.source, datasetPaths.processed, datasetPaths.corrections].forEach(dir => {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      });
      const safeName = session.filename.replace(/[^\w.-]/g, "_");
      const destFilename = `${Date.now()}-${safeName}`;
      const destPath = path.join(datasetPaths.source, destFilename);
      fs.renameSync(assembledPath, destPath);
      movedFiles.push({ path: destPath, name: session.filename, storageName: destFilename, size: totalSize });
    }

    try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch (_) {}
    _chunkSessions.delete(uploadId);

    const firstMoved = movedFiles[0];
    const datasetMeta = {
      id: datasetId,
      name: session.filename.replace(/\.\w+$/, ""),
      createdAt,
      updatedAt: createdAt,
      sourceFile: firstMoved.storageName,
      jobId,
      files: { source: movedFiles.map(f => f.storageName), processed: [], corrections: [] },
      relationships: { sourceToProcessed: [], sourceToCorrections: [] },
    };

    if (fileBackend?.isS3) {
      const metaKey = fileBackend.toKey(datasetPaths.meta);
      await putJsonToS3(metaKey, datasetMeta);
    } else {
      atomicWriteFileSync(datasetPaths.meta, JSON.stringify(datasetMeta, null, 2));
    }
    mirrorDatasetMeta(user.uid, datasetId, datasetMeta);

    jobs[jobId] = {
      id: jobId,
      uid: user.uid,
      authType: user.authType,
      deviceId: user.deviceId || null,
      filename: session.filename,
      outputFilename: sanitizeOutputFilename(null, session.filename),
      status: "uploaded",
      mode: "online",
      timestamp: createdAt,
      updatedAt: createdAt,
      zipFiles: movedFiles,
      uploadName: firstMoved.storageName,
      allZips: movedFiles.map(f => ({ name: f.name, storage: f.storageName })),
      uploadExt: path.extname(session.filename) || ".zip",
      uploadSize: totalSize,
      outputPath: getOutputPath(jobId),
      datasetId,
      percent: 0,
      done: 0,
      total: 0,
      size: 0,
      errors: [],
      columns: [],
      variants: [],
      peekRows: null,
      diagnosticCols: [],
      sourceJobId: null,
    };

    await persistJobSnapshot(jobId);
    emitJobUpdate(jobId);

    const policy = getUserPolicySnapshot(user);
    res.json({
      jobId,
      job: serializeJob(jobId, jobs[jobId]),
      quota: { used: session.storageUsed + totalSize, limit: policy.storageLimit },
    });
  } catch (err) {
    console.error("Chunk assembly failed:", err);
    try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch (_) {}
    _chunkSessions.delete(uploadId);
    res.status(500).json({ error: safeErrorMessage(err, "Assembly failed.") });
  }
});

// ── Reuse an existing uploaded ZIP as a fresh job ────────────────────────
app.post("/api/reuse/:jobId", requireAuth, async (req, res) => {
  const sourceJob = await loadOwnedJob(req.user, req.params.jobId);
  if (!sourceJob) {
    res.status(404).json({ error: "Source archive not found." });
    return;
  }

  const existingZipPaths = getZipPaths(sourceJob.id, sourceJob).filter(p => statIfExists(p));
  if (!existingZipPaths.length) {
    res.status(400).json({ error: "The selected source ZIP is no longer available on the server." });
    return;
  }

  const newJobId = uuidv4();
  const createdAt = now();

  // Rebuild zipFiles[] using only the paths we confirmed exist on disk
  const resolvedZipFiles = existingZipPaths.map((p, i) => {
    const original = Array.isArray(sourceJob.zipFiles) && sourceJob.zipFiles[i];
    return { path: p, name: original?.name || path.basename(p), size: statIfExists(p)?.size || original?.size || 0 };
  });

  jobs[newJobId] = {
    id: newJobId,
    uid: req.user.uid,
    authType: req.user.authType,
    deviceId: req.user.deviceId || sourceJob.deviceId || null,
    filename: sourceJob.filename,
    outputFilename: sanitizeOutputFilename(null, sourceJob.filename),
    status: "uploaded",
    mode: "online",
    timestamp: createdAt,
    updatedAt: createdAt,
    zipFiles: resolvedZipFiles,
    allZips: Array.isArray(sourceJob.allZips) ? sourceJob.allZips : [],
    uploadName: sourceJob.uploadName,
    uploadExt: sourceJob.uploadExt || path.extname(sourceJob.filename || "") || ".zip",
    uploadSize: sourceJob.uploadSize || resolvedZipFiles.reduce((s, f) => s + f.size, 0),
    outputPath: getOutputPath(newJobId),
    percent: 0,
    done: 0,
    total: 0,
    size: 0,
    errors: [],
    columns: [],
    variants: [],
    peekRows: null,
    diagnosticCols: [],
    sourceJobId: sourceJob.id,
  };

  await persistJobSnapshot(newJobId);
  emitJobUpdate(newJobId);

  res.json({
    jobId: newJobId,
    job: serializeJob(newJobId, jobs[newJobId]),
  });

});

// ── Reuse multiple existing uploaded ZIPs as a single batch job ──────────
app.post("/api/reuse-batch", requireAuth, async (req, res) => {
  // Support both { jobIds: [...] } and a single { jobId: "..." } for compat
  let rawIds = req.body?.jobIds;
  if (!rawIds && req.body?.jobId) rawIds = [req.body.jobId];
  if (typeof rawIds === "string") rawIds = [rawIds];

  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    console.warn("[reuse-batch] Bad request body:", JSON.stringify(req.body));
    return res.status(400).json({ error: "jobIds array is required. Send { jobIds: [id1, id2, ...] }" });
  }
  if (rawIds.length > 20) {
    return res.status(400).json({ error: "Too many archives selected (max 20)." });
  }

  const sourceJobs = [];
  for (const rawId of rawIds) {
    // Parse "jobId:fileIndex" synthetic IDs from individually-expanded archive entries
    const rawIdStr = String(rawId || "").trim();
    const colonIdx = rawIdStr.lastIndexOf(":");
    const hasIndex = colonIdx > 0 && !isNaN(parseInt(rawIdStr.slice(colonIdx + 1)));
    const jobId = hasIndex ? rawIdStr.slice(0, colonIdx) : rawIdStr;
    const fileIndex = hasIndex ? parseInt(rawIdStr.slice(colonIdx + 1)) : null;

    const job = await loadOwnedJob(req.user, jobId);
    if (!job) return res.status(404).json({ error: `Archive not found: ${rawIdStr}` });

    let zipPaths;
    if (fileIndex !== null && Array.isArray(job.zipFiles) && job.zipFiles[fileIndex]) {
      // Specific file from a multi-file upload
      const specificPath = job.zipFiles[fileIndex].path;
      zipPaths = specificPath && statIfExists(specificPath) ? [specificPath] : [];
      // Path stale — scan filesystem for the stored filename
      if (!zipPaths.length) {
        const storedName = job.allZips?.[fileIndex]?.storage || path.basename(specificPath || "");
        if (storedName) {
          const userPaths = getStoragePaths(job.uid);
          if (userPaths?.datasets && fs.existsSync(userPaths.datasets)) {
            for (const dsId of fs.readdirSync(userPaths.datasets)) {
              const candidate = path.join(userPaths.datasets, dsId, "source", storedName);
              if (statIfExists(candidate)) { zipPaths = [candidate]; break; }
            }
          }
        }
      }
    } else {
      // Single-file job or no index — use all zip paths
      zipPaths = getZipPaths(job.id, job).filter(p => p && statIfExists(p));
    }

    if (!zipPaths.length) {
      return res.status(400).json({ error: `ZIP no longer available: ${job.allZips?.[fileIndex]?.name || job.filename || rawIdStr}` });
    }
    sourceJobs.push({ job, zipPaths, fileIndex });

  }

  const newJobId = uuidv4();
  const createdAt = now();
  const firstJob = sourceJobs[0].job;

  // Flatten all zip paths from all selected source jobs
  const allNewZipFiles = sourceJobs.flatMap(({ job: sj, zipPaths: zps, fileIndex: fi }) =>
    zps.map(zp => ({
      path: zp,
      name: (fi !== null && sj.allZips?.[fi]?.name) ? sj.allZips[fi].name : path.basename(zp),
      storageName: path.basename(zp),   // actual filename on disk for stale-path lookup
      size: statIfExists(zp)?.size || 0,
    }))
  );

  const totalUploadSize = allNewZipFiles.reduce((sum, f) => sum + (f.size || 0), 0)
    || sourceJobs.reduce((sum, { job: sj }) => sum + (sj.uploadSize || 0), 0);

  // Enforce quota — same rules as enforceStorageQuota middleware
  const fmt = (b) => b >= 1073741824 ? (b / 1073741824).toFixed(2) + "GB" : b >= 1048576 ? (b / 1048576).toFixed(2) + "MB" : (b / 1024).toFixed(2) + "KB";
  const policy = getUserPolicySnapshot(req.user);
  const uploadLimit = policy.uploadLimit || 0;
  if (uploadLimit > 0 && totalUploadSize > uploadLimit) {
    return res.status(413).json({
      error: `Batch too large (${fmt(totalUploadSize)}). Your ${policy.membership?.label || "current"} plan allows up to ${fmt(uploadLimit)} per upload.`,
      code: "upload_limit_exceeded",
    });
  }
  const storageLimit = policy.storageLimit || 0;
  const usedStorage = await getUserStorageUsage(req.user);
  const availableStorage = storageLimit - usedStorage;
  const maxSize = Math.floor(availableStorage * 0.8);
  if (maxSize > 0 && totalUploadSize > maxSize) {
    return res.status(413).json({
      error: `Not enough storage for this batch (need ${fmt(totalUploadSize)}, have ${fmt(maxSize)} available).`,
      code: "storage_exhausted",
    });
  }

  // Use individual file names in label when files were individually selected
  const firstFileName = sourceJobs[0].fileIndex !== null
    ? (sourceJobs[0].job.allZips?.[sourceJobs[0].fileIndex]?.name || firstJob.filename)
    : firstJob.filename;
  const batchLabel = allNewZipFiles.length === 1
    ? firstFileName
    : `Batch: ${firstFileName} (+${allNewZipFiles.length - 1} more)`;


  jobs[newJobId] = {
    id: newJobId,
    uid: req.user.uid,
    authType: req.user.authType,
    deviceId: req.user.deviceId || firstJob.deviceId || null,
    filename: batchLabel,
    outputFilename: sanitizeOutputFilename(null, firstJob.filename),
    status: "uploaded",
    mode: "online",
    timestamp: createdAt,
    updatedAt: createdAt,
    zipFiles: allNewZipFiles,
    uploadName: firstJob.uploadName,
    uploadExt: firstJob.uploadExt || path.extname(firstJob.filename || "") || ".zip",
    uploadSize: totalUploadSize,
    outputPath: getOutputPath(newJobId),
    allZips: allNewZipFiles.map(f => ({ name: f.name, storage: f.name })),
    percent: 0,
    done: 0,
    total: 0,
    size: 0,
    errors: [],
    columns: [],
    variants: [],
    peekRows: null,
    diagnosticCols: [],
    sourceJobId: firstJob.id,
    sourceJobIds: sourceJobs.map(({ job: sj }) => sj.id),
  };

  await persistJobSnapshot(newJobId);
  emitJobUpdate(newJobId);

  res.json({
    jobId: newJobId,
    job: serializeJob(newJobId, jobs[newJobId]),
  });
});

// ── Job inventory (used by Requests + Files tabs) ────────────────────────
app.get(["/api/files", "/api/files/:uid", "/api/jobs"], requireAuth, async (req, res) => {
  try {
    const payload = await buildUserDashboardPayload(req.user);
    console.log(`[DEBUG /api/jobs] uid=${req.user.uid} files=${payload.files.length} quota.used=${payload.quota.used}`);
    res.json({ ok: true, ...payload });
  } catch (err) {
    console.error("Failed to build job inventory:", err.message);
    res.status(500).json({ error: "Failed to load your files." });
  }
});

// ── Node Installation Scripts ─────────────────────────────────────────────
// Universal auto-installer (recommended)
app.get("/netcdf-studio-node.sh", (req, res) => {
  const scriptPath = path.join(__dirname, "..", "scripts", "netcdf-studio-node.sh");
  if (fs.existsSync(scriptPath)) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", 'inline; filename="netcdf-studio-node.sh"');
    fs.createReadStream(scriptPath).pipe(res);
  } else {
    res.status(404).send("Installation script not found");
  }
});

// Legacy scripts (still available)
app.get("/install-node.sh", (req, res) => {
  const scriptPath = path.join(__dirname, "..", "scripts", "install-node.sh");
  if (fs.existsSync(scriptPath)) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", 'inline; filename="install-node.sh"');
    fs.createReadStream(scriptPath).pipe(res);
  } else {
    res.status(404).send("Installation script not found");
  }
});

app.get("/install-node-quick.sh", (req, res) => {
  const scriptPath = path.join(__dirname, "..", "scripts", "install-node-quick.sh");
  if (fs.existsSync(scriptPath)) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", 'inline; filename="install-node-quick.sh"');
    fs.createReadStream(scriptPath).pipe(res);
  } else {
    res.status(404).send("Quick installation script not found");
  }
});

app.get("/verify-node.sh", (req, res) => {
  const scriptPath = path.join(__dirname, "..", "scripts", "verify-node.sh");
  if (fs.existsSync(scriptPath)) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", 'inline; filename="verify-node.sh"');
    fs.createReadStream(scriptPath).pipe(res);
  } else {
    res.status(404).send("Verification script not found");
  }
});

// ── Trigger peek ──────────────────────────────────────────────────────────
app.post("/api/peek/:jobId", requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadOwnedJob(req.user, jobId);

  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  if (!getZipPaths(jobId, job).length) {
    res.status(400).json({ error: "No ZIP uploaded yet." });
    return;
  }

  markJob(jobId, { status: "peeking" });
  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  res.json({ ok: true, jobId, job: serializeJob(jobId, jobs[jobId]) });
  void enqueue("peek", jobId, {}, { uid: req.user.uid });
});

// ── Trigger conversion ────────────────────────────────────────────────────
app.post("/api/convert/:jobId", requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadOwnedJob(req.user, jobId);
  const policy = getUserPolicySnapshot(req.user);

  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  if (!getZipPaths(jobId, job).length) {
    res.status(400).json({ error: "No ZIP uploaded yet." });
    return;
  }

  const variants = Array.isArray(req.body.variants)
    ? req.body.variants.filter((value) => typeof value === "string" && value.trim())
    : [];
  const outputFilename = sanitizeOutputFilename(
    req.body.outputName,
    job.filename || "output.zip"
  );

  if (!variants.length) {
    res.status(400).json({ error: "Select at least one variant." });
    return;
  }

  // 🚨 DUPLICATE JOB GUARD — prevents two concurrent POSTs for the same jobId
  // from both passing the existence check and racing to write the same output.
  if (_activeConvertJobs.has(jobId)) {
    return res.status(409).json({ error: "CONVERT_IN_PROGRESS", message: "Conversion for this job is already in progress." });
  }
  _activeConvertJobs.add(jobId);

  // 🚨 DUPLICATE FILE CHECK (RESEARCHER PROTECTION)
  const paths = getStoragePaths(req.user.uid);
  const finalOutputPath = path.join(paths.processed, outputFilename);

  if (fs.existsSync(finalOutputPath)) {
    _activeConvertJobs.delete(jobId);
    return res.status(409).json({
      error: "FILE_EXISTS",
      message: `A file named "${outputFilename}" already exists in your processed directory. Please choose a different name to avoid overwriting your data.`
    });
  }

  const requestedThreads = Math.max(1, Math.round(Number(req.body.threads) || policy.threadLimit));
  const allocatedThreads = Math.min(requestedThreads, policy.threadLimit);

  // Normalize the spatial scope once. `region` is the new contract; the legacy
  // spatialFilters/distanceThreshold fields still work and are synthesized into
  // points mode by normalizeRegion().
  // Clamp distanceThreshold to schema bounds (0.1–5000 km) to avoid insane values
  const rawDistanceThreshold = Number(req.body.distanceThreshold) || 50;
  const distanceThreshold = Math.max(0.1, Math.min(rawDistanceThreshold, 5000));
  const region = normalizeRegion(req.body.region, {
    spatialFilters: req.body.spatialFilters,
    distanceThreshold,
  });
  // No maxBboxAreaDeg2 here, deliberately. On an uploaded archive a bounding box
  // can only ever SHRINK the output relative to mode "all", and the upload
  // already passed enforceStorageQuota — so an area cap would reject requests
  // that are strictly cheaper than ones already allowed. The cap belongs on the
  // ERA5 path, where the bbox drives how much data gets downloaded.
  const regionErrors = validateRegion(region);
  if (regionErrors.length) {
    res.status(400).json({ error: regionErrors.join(" ") });
    return;
  }

  markJob(jobId, {
    status: isQueueEnabled() ? "queued" : "converting",
    outputPath: finalOutputPath,
    outputFilename,
    threads: allocatedThreads,
    variants,
    spatialFilters: req.body.spatialFilters,
    distanceThreshold,
    region,
    // Opt-out of source reclaim. Default false: after a successful conversion
    // the archive is dead weight, and on a 100 GB volume keeping every one
    // forever is what fills the disk.
    retainSource: req.body?.retainSource === true,
    kind: "convert",
    phase: isQueueEnabled() ? "queued" : "converting",
    done: 0,
    total: 0,
    percent: 0,
  });
  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  const { queued, position } = await enqueue(
    "convert",
    jobId,
    {
      variants,
      outputPath: finalOutputPath,
      threads: allocatedThreads,
      spatialFilters: req.body.spatialFilters,
      distanceThreshold: req.body.distanceThreshold,
      region,
    },
    { uid: req.user.uid }
  );

  if (queued && Number.isFinite(position)) {
    markJob(jobId, { queuePosition: position });
    emitJobUpdate(jobId);
  }

  _activeConvertJobs.delete(jobId);
  res.json({
    ok: true,
    jobId,
    job: serializeJob(jobId, jobs[jobId]),
    policy,
    queued,
    queuePosition: position,
  });
});

// ── ERA5 requests (Copernicus CDS) ────────────────────────────────────────
// Mounted at /api/sources/... and NOT /api/download/..., which already has
// /api/download/:jobId — a route there would be shadowed by it.

// ERA5 reanalysis is published on a 0.25 degree grid, single- and
// pressure-level alike. Used for the pre-flight size estimate.
const ERA5_RES_DEG = 0.25;
const ERA5_GLOBAL_CELLS = 721 * 1440;

// A CSV cell costs far more than the 4 bytes of the float behind it: a decimal
// rendering plus a separator. Measured against real IMDAA output rather than
// assumed, and deliberately an over-estimate — telling a researcher their job
// is too big when it would just fit is recoverable; running them out of storage
// 8 GB into a download is not.
const CSV_BYTES_PER_VALUE = 12;
const CSV_BYTES_PER_ROW_OVERHEAD = 40; // timestamp + lat + lon columns

// An absolute ceiling on a single ERA5 request, independent of the plan.
//
// The plan-relative check below is skipped whenever storageLimit is 0, which is
// the case for admin and unlimited accounts — so without this, forgetting a
// bounding box on a one-year request (≈470 GB of CSV) would be accepted and
// enqueued. No legitimate single request approaches this, and a deployment that
// genuinely needs more can raise it.
const ERA5_MAX_CSV_BYTES = Number(process.env.ERA5_MAX_CSV_BYTES) > 0
  ? Number(process.env.ERA5_MAX_CSV_BYTES)
  : 50 * 1024 * 1024 * 1024;

/** Timesteps, grid cells and projected CSV size for an ERA5 request. */
function estimateEra5Output(spec) {
  const start = Date.parse(`${spec.dateStart}T00:00:00Z`);
  const end = Date.parse(`${spec.dateEnd}T00:00:00Z`);
  const days = Math.floor((end - start) / 86400000) + 1;
  const hours = Array.isArray(spec.hours) && spec.hours.length ? spec.hours.length : 24;
  const levels = Math.max(1, (spec.levels || []).length);
  const timesteps = days * hours;

  let cells = ERA5_GLOBAL_CELLS;
  const bbox = spec.region?.bbox;
  if (bbox) {
    const latSpan = Math.max(0, bbox.north - bbox.south);
    // Walked west to east, so a dateline-crossing box is charged for the width
    // it covers rather than 360 minus it — same rule as the dashboard estimate.
    const lonSpan = bbox.east >= bbox.west ? bbox.east - bbox.west : 360 - bbox.west + bbox.east;
    cells = (Math.floor(latSpan / ERA5_RES_DEG) + 1) * (Math.floor(lonSpan / ERA5_RES_DEG) + 1);
    cells = Math.min(cells, ERA5_GLOBAL_CELLS);
  }

  const variables = (spec.variables || []).length;
  const rows = timesteps * cells;
  const columns = variables * levels;
  const csvBytes = rows * (CSV_BYTES_PER_ROW_OVERHEAD + columns * CSV_BYTES_PER_VALUE);
  const gzBytes = Math.round(csvBytes / 4);

  return { days, hours, timesteps, cells, rows, columns, csvBytes, gzBytes };
}

/**
 * Mirror of the validation in python/sources/era5.py.
 *
 * Duplicated on purpose: this one exists to reject a bad request in
 * milliseconds, before a worker is spawned and before a slot in the Copernicus
 * queue is consumed. The Python copy is the one that actually guards the
 * download, since the worker is also reachable directly.
 */
function validateEra5Spec(spec) {
  const errors = [];
  const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim());

  const variables = Array.isArray(spec?.variables)
    ? spec.variables.filter((v) => typeof v === "string" && v.trim())
    : [];
  if (!variables.length) errors.push("Select at least one ERA5 variable.");
  if (variables.length > 50) errors.push("Too many variables (max 50 per request).");

  if (!isDate(spec?.dateStart)) errors.push("dateStart must be a date in YYYY-MM-DD form.");
  if (!isDate(spec?.dateEnd)) errors.push("dateEnd must be a date in YYYY-MM-DD form.");

  if (isDate(spec?.dateStart) && isDate(spec?.dateEnd)) {
    const start = Date.parse(`${spec.dateStart}T00:00:00Z`);
    const end = Date.parse(`${spec.dateEnd}T00:00:00Z`);
    if (Number.isNaN(start) || Number.isNaN(end)) {
      errors.push("dateStart and dateEnd must be real calendar dates.");
    } else {
      if (end < start) errors.push("dateEnd must not be before dateStart.");
      // ERA5 trails real time by about five days. Without this check the user
      // waits in the CDS queue only to receive nothing.
      if (start > Date.now()) {
        errors.push("dateStart is in the future; ERA5 is a reanalysis of the past.");
      }
    }
  }

  if (spec?.hours !== undefined && spec?.hours !== null) {
    if (!Array.isArray(spec.hours) || !spec.hours.length) {
      errors.push("Select at least one hour, or omit hours to request all 24.");
    } else if (!spec.hours.every((h) => typeof h === "string" && /^\d{2}:\d{2}$/.test(h))) {
      errors.push("Hours must be in HH:MM form.");
    }
  }

  if (spec?.levels !== undefined && spec?.levels !== null) {
    if (!Array.isArray(spec.levels)) {
      errors.push("Pressure levels must be a list.");
    } else if (!spec.levels.every((l) => Number.isFinite(Number(l)) && Number(l) > 0)) {
      errors.push("Pressure levels must be positive numbers (hPa).");
    }
  }

  return errors;
}

app.post("/api/sources/era5/request", requireAuth, requireSourceAccess("era5"), async (req, res) => {
  const policy = getUserPolicySnapshot(req.user);

  // Region first: the bbox feeds the size estimate, so an invalid one must not
  // reach the arithmetic below.
  const region = normalizeRegion(req.body?.region, {});
  const regionErrors = validateRegion(region);
  if (regionErrors.length) {
    res.status(400).json({ error: regionErrors.join(" ") });
    return;
  }

  // Points mode makes no sense as a DOWNLOAD scope: CDS subsets by rectangle,
  // so a point list would download the whole globe and then discard almost all
  // of it. Say so rather than silently accepting it.
  if (region.mode === "points") {
    res.status(400).json({
      error:
        "ERA5 downloads are requested by bounding box or uploaded boundary. " +
        "Point filtering applies when converting, not when downloading.",
    });
    return;
  }

  const spec = {
    variables: req.body?.variables,
    dateStart: req.body?.dateStart,
    dateEnd: req.body?.dateEnd,
    hours: req.body?.hours ?? null,
    levels: req.body?.levels ?? null,
    region,
  };

  const specErrors = validateEra5Spec(spec);
  if (specErrors.length) {
    res.status(400).json({ error: specErrors.join(" ") });
    return;
  }

  const maxYears = policy.sourceLimits?.era5?.maxYears;
  if (Number.isFinite(maxYears) && maxYears > 0) {
    const y0 = new Date(spec.dateStart).getFullYear();
    const y1 = new Date(spec.dateEnd).getFullYear();
    const span = y1 - y0 + 1;
    if (span > maxYears) {
      return res.status(403).json({
        error: `Your plan allows up to ${maxYears} years per ERA5 request, but this covers ${span} years. Narrow the date range or upgrade your plan.`,
        code: "source_limit_exceeded",
        sourceId: "era5",
      });
    }
  }

  // ── Pre-flight size check ───────────────────────────────────────────────
  // Before anything is submitted, not after. Discovering a quota breach part
  // way through a multi-gigabyte download wastes the user's CDS queue slot and
  // leaves a partial file behind.
  const estimate = estimateEra5Output(spec);
  const storageLimit = policy.storageLimit || 0;
  const fmt = (b) =>
    b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB`
      : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB`
        : `${Math.round(b / 1024)} KB`;

  // Absolute ceiling first: it applies even to accounts with no storage limit,
  // which the plan-relative check below cannot cover.
  if (estimate.csvBytes > ERA5_MAX_CSV_BYTES) {
    res.status(413).json({
      error:
        `This request would produce about ${fmt(estimate.csvBytes)} of CSV, above the ` +
        `${fmt(ERA5_MAX_CSV_BYTES)} per-request ceiling. ` +
        (estimate.cells >= ERA5_GLOBAL_CELLS
          ? "It covers the whole globe — set a bounding box, or narrow the date range."
          : "Narrow the date range, the hours, or the variable list."),
      estimate: { ...estimate, csvBytesHuman: fmt(estimate.csvBytes), gzBytesHuman: fmt(estimate.gzBytes) },
      ceiling: ERA5_MAX_CSV_BYTES,
    });
    return;
  }

  if (storageLimit > 0) {
    const used = await getUserStorageUsage(req.user);
    // 80% of what is left, matching enforceStorageQuota's headroom rule so the
    // two paths cannot disagree about what fits.
    const budget = Math.floor((storageLimit - used) * 0.8);
    if (estimate.csvBytes > budget) {
      res.status(413).json({
        error:
          `This request would produce about ${fmt(estimate.csvBytes)} of CSV ` +
          `(${estimate.rows.toLocaleString()} rows × ${estimate.columns} data column(s)), ` +
          `but only ${fmt(Math.max(0, budget))} of your storage is available. ` +
          "Narrow the bounding box, the date range, or the hours requested.",
        estimate: { ...estimate, csvBytesHuman: fmt(estimate.csvBytes), gzBytesHuman: fmt(estimate.gzBytes) },
        available: Math.max(0, budget),
      });
      return;
    }
  }

  const jobId = uuidv4();
  const createdAt = now();
  const label = `ERA5 ${spec.variables.length} var · ${spec.dateStart}..${spec.dateEnd}`;
  const outputFilename = sanitizeOutputFilename(
    req.body?.outputName,
    `era5_${spec.dateStart}_${spec.dateEnd}.zip`
  );
  const paths = getStoragePaths(req.user.uid);
  const outputPath = path.join(paths.processed, outputFilename);

  if (fs.existsSync(outputPath)) {
    res.status(409).json({
      error: "FILE_EXISTS",
      message: `A file named "${outputFilename}" already exists in your processed directory.`,
    });
    return;
  }

  const threads = Math.max(1, Math.min(Number(req.body?.threads) || policy.threadLimit, policy.threadLimit));

  jobs[jobId] = {
    id: jobId,
    uid: req.user.uid,
    authType: req.user.authType,
    deviceId: req.user.deviceId || null,
    filename: label,
    outputFilename,
    outputPath,
    kind: "download",
    jobType: "era5",
    status: isQueueEnabled() ? "queued" : "downloading",
    phase: isQueueEnabled() ? "queued" : "submitting",
    mode: "online",
    timestamp: createdAt,
    updatedAt: createdAt,
    source: { type: "era5", ...spec },
    region,
    threads,
    estimate,
    attribution: COPERNICUS_ATTRIBUTION,
    percent: 0,
    done: 0,
    total: 0,
    size: 0,
    errors: [],
    columns: [],
    variants: [],
    peekRows: null,
    diagnosticCols: [],
  };

  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  const { queued, position } = await enqueue(
    "download",
    jobId,
    // Attribution travels with the request so server.js stays the single source
    // of the wording; the worker writes it beside the CSV rather than keeping a
    // second copy that could drift.
    {
      source: { type: "era5", ...spec, attribution: COPERNICUS_ATTRIBUTION },
      outputPath,
      threads,
    },
    { uid: req.user.uid }
  );

  if (queued && Number.isFinite(position)) {
    markJob(jobId, { queuePosition: position });
    emitJobUpdate(jobId);
  }

  res.json({
    ok: true,
    jobId,
    job: serializeJob(jobId, jobs[jobId]),
    estimate: { ...estimate, csvBytesHuman: fmt(estimate.csvBytes), gzBytesHuman: fmt(estimate.gzBytes) },
    attribution: COPERNICUS_ATTRIBUTION,
    queued,
    queuePosition: position,
  });
});

/** Size estimate without submitting anything — drives the wizard's live readout. */
app.post("/api/sources/era5/estimate", requireAuth, requireSourceAccess("era5"), async (req, res) => {
  const region = normalizeRegion(req.body?.region, {});
  const regionErrors = validateRegion(region);
  const spec = {
    variables: req.body?.variables,
    dateStart: req.body?.dateStart,
    dateEnd: req.body?.dateEnd,
    hours: req.body?.hours ?? null,
    levels: req.body?.levels ?? null,
    region,
  };
  const errors = [...regionErrors, ...validateEra5Spec(spec)];
  if (errors.length) {
    res.status(400).json({ error: errors.join(" ") });
    return;
  }

  const policy = getUserPolicySnapshot(req.user);
  const used = policy.storageLimit ? await getUserStorageUsage(req.user) : 0;
  const estimate = estimateEra5Output(spec);

  res.json({
    ok: true,
    estimate,
    available: policy.storageLimit ? Math.max(0, Math.floor((policy.storageLimit - used) * 0.8)) : null,
    // Reported so the UI can warn before submit rather than after a 413. Applies
    // even when `available` is null.
    ceiling: ERA5_MAX_CSV_BYTES,
    attribution: COPERNICUS_ATTRIBUTION,
  });
});

// ── CMIP6 requests (ESGF) ────────────────────────────────────────────────
const CMIP6_ATTRIBUTION =
  "CMIP6 model output obtained from the Earth System Grid Federation (ESGF). " +
  "Use of this data is subject to the CMIP6 Terms of Use: " +
  "https://pcmdi.llnl.gov/CMIP6/TermsOfUse/TermsOfUse6-1.html";

const CMIP6_MAX_CSV_BYTES = Number(process.env.CMIP6_MAX_CSV_BYTES) > 0
  ? Number(process.env.CMIP6_MAX_CSV_BYTES)
  : 50 * 1024 * 1024 * 1024;

const _ESGF_ID_RE = /^CMIP6\.[A-Za-z0-9_\-.]+$/i;
const _URL_RE = /^https?:\/\//i;

function validateCmip6Spec(spec) {
  const errors = [];
  const id = (spec?.dataset_id || "").trim();
  const url = (spec?.file_url || "").trim();
  if (!id && !url) {
    errors.push("Provide a CMIP6 dataset instance ID or a direct HTTPS file URL.");
  }
  if (id && !_ESGF_ID_RE.test(id)) {
    errors.push(
      "Dataset ID must start with 'CMIP6.' followed by dot-separated facets."
    );
  }
  if (url && !_URL_RE.test(url)) {
    errors.push("File URL must start with http:// or https://.");
  }
  if (url && !url.toLowerCase().endsWith(".nc")) {
    errors.push("File URL must point to a .nc (NetCDF) file.");
  }
  return errors;
}

/**
 * Resolve a CMIP6 dataset ID to its file list without submitting a job.
 * Used by the dashboard to show the user what files they are about to download.
 */
app.post("/api/sources/cmip6/resolve", requireAuth, requireSourceAccess("cmip6"), async (req, res) => {
  const id = (req.body?.dataset_id || "").trim();
  if (!id) {
    return res.status(400).json({ error: "dataset_id is required." });
  }
  if (!_ESGF_ID_RE.test(id)) {
    return res.status(400).json({
      error: "Dataset ID must start with 'CMIP6.' followed by dot-separated facets.",
    });
  }

  // Spawn a lightweight Python process to hit the ESGF search API. This keeps
  // Node free of a Python-shaped HTTP client and reuses the exact same resolve
  // logic the download worker uses, so the two cannot disagree.
  try {
    const resolveScript = `
import json, sys
sys.path.insert(0, '${path.join(ROOT, "python")}')
from sources.cmip6 import resolve_dataset_id, Cmip6Error
try:
    files = resolve_dataset_id(${JSON.stringify(id)})
    print(json.dumps({"ok": True, "files": files}))
except Cmip6Error as e:
    print(json.dumps({"ok": False, "error": str(e)}))
except Exception as e:
    print(json.dumps({"ok": False, "error": f"Unexpected: {e}"}))
`.trim();

    const { execFile } = await import("child_process");
    const output = await new Promise((resolve, reject) => {
      execFile(
        PYTHON_BIN,
        ["-c", resolveScript],
        { timeout: 30000, env: { ...process.env } },
        (err, stdout) => {
          if (err && !stdout) return reject(err);
          resolve(stdout || "{}");
        }
      );
    });

    const data = JSON.parse(output.trim().split("\n").pop() || "{}");
    if (!data.ok) {
      return res.status(400).json({ error: data.error || "Could not resolve dataset." });
    }

    const totalBytes = (data.files || []).reduce((s, f) => s + (f.size || 0), 0);
    res.json({
      ok: true,
      files: data.files || [],
      fileCount: (data.files || []).length,
      totalBytes,
    });
  } catch (err) {
    res.status(500).json({ error: safeErrorMessage(err, "Resolution failed.") });
  }
});

app.post("/api/sources/cmip6/request", requireAuth, requireSourceAccess("cmip6"), async (req, res) => {
  const policy = getUserPolicySnapshot(req.user);

  const spec = {
    dataset_id: (req.body?.dataset_id || "").trim(),
    file_url: (req.body?.file_url || "").trim(),
    region: normalizeRegion(req.body?.region, {}),
  };

  const specErrors = [
    ...validateCmip6Spec(spec),
    ...validateRegion(spec.region),
  ];
  if (specErrors.length) {
    return res.status(400).json({ error: specErrors.join(" ") });
  }

  const jobId = uuidv4();
  const createdAt = now();
  const label = spec.dataset_id
    ? `CMIP6 ${spec.dataset_id.split(".").slice(2, 6).join(".")}`
    : `CMIP6 ${path.basename((spec.file_url || "").split("?")[0])}`;
  const outputFilename = sanitizeOutputFilename(
    req.body?.outputName,
    `cmip6_${Date.now()}.zip`
  );
  const paths = getStoragePaths(req.user.uid);
  const outputPath = path.join(paths.processed, outputFilename);

  if (fs.existsSync(outputPath)) {
    return res.status(409).json({
      error: "FILE_EXISTS",
      message: `A file named "${outputFilename}" already exists in your processed directory.`,
    });
  }

  if (policy.storageLimit > 0) {
    const used = await getUserStorageUsage(req.user);
    const budget = Math.floor((policy.storageLimit - used) * 0.8);
    if (budget <= 0) {
      return res.status(413).json({
        error: "Storage quota reached. Free up space before starting a new download.",
      });
    }
  }

  const threads = Math.max(1, Math.min(Number(req.body?.threads) || policy.threadLimit, policy.threadLimit));

  jobs[jobId] = {
    id: jobId,
    uid: req.user.uid,
    authType: req.user.authType,
    deviceId: req.user.deviceId || null,
    filename: label,
    outputFilename,
    outputPath,
    kind: "download",
    jobType: "cmip6",
    status: isQueueEnabled() ? "queued" : "downloading",
    phase: isQueueEnabled() ? "queued" : "resolving",
    mode: "online",
    timestamp: createdAt,
    updatedAt: createdAt,
    source: { type: "cmip6", ...spec },
    region: spec.region,
    threads,
    attribution: CMIP6_ATTRIBUTION,
    percent: 0,
    done: 0,
    total: 0,
    size: 0,
    errors: [],
    columns: [],
    variants: [],
    peekRows: null,
    diagnosticCols: [],
  };

  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  const { queued, position } = await enqueue(
    "download",
    jobId,
    {
      source: { type: "cmip6", ...spec, attribution: CMIP6_ATTRIBUTION },
      outputPath,
      threads,
    },
    { uid: req.user.uid }
  );

  if (queued && Number.isFinite(position)) {
    markJob(jobId, { queuePosition: position });
    emitJobUpdate(jobId);
  }

  res.json({
    ok: true,
    jobId,
    job: serializeJob(jobId, jobs[jobId]),
    attribution: CMIP6_ATTRIBUTION,
    queued,
    queuePosition: position,
  });
});

// ── ESGF requests (direct ESGF download, distinct from GEE-based CMIP6) ─────
//
// These endpoints mirror /api/sources/cmip6/* but are gated with
// requireSourceAccess("esgf") and stamp jobs with source.type = "esgf" so that
// the queue dispatcher routes them to runCmip6Download (which calls the
// cmip6-download Python worker, i.e. sources/cmip6.py). This reuses all of
// the ESGF search + download logic without duplicating any Python code.

app.post("/api/sources/esgf/resolve", requireAuth, requireSourceAccess("esgf"), async (req, res) => {
  const id = (req.body?.dataset_id || "").trim();
  if (!id) {
    return res.status(400).json({ error: "dataset_id is required." });
  }
  if (!_ESGF_ID_RE.test(id)) {
    return res.status(400).json({
      error: "Dataset ID must start with 'CMIP6.' followed by dot-separated facets.",
    });
  }

  try {
    const resolveScript = `
import json, sys
sys.path.insert(0, '${path.join(ROOT, "python")}')
from sources.cmip6 import resolve_dataset_id, Cmip6Error
try:
    files = resolve_dataset_id(${JSON.stringify(id)})
    print(json.dumps({"ok": True, "files": files}))
except Cmip6Error as e:
    print(json.dumps({"ok": False, "error": str(e)}))
except Exception as e:
    print(json.dumps({"ok": False, "error": f"Unexpected: {e}"}))
`.trim();

    const { execFile } = await import("child_process");
    const output = await new Promise((resolve, reject) => {
      execFile(
        PYTHON_BIN,
        ["-c", resolveScript],
        { timeout: 30000, env: { ...process.env } },
        (err, stdout) => {
          if (err && !stdout) return reject(err);
          resolve(stdout || "{}");
        }
      );
    });

    const data = JSON.parse(output.trim().split("\n").pop() || "{}");
    if (!data.ok) {
      return res.status(400).json({ error: data.error || "Could not resolve dataset." });
    }

    const totalBytes = (data.files || []).reduce((s, f) => s + (f.size || 0), 0);
    res.json({
      ok: true,
      files: data.files || [],
      fileCount: (data.files || []).length,
      totalBytes,
    });
  } catch (err) {
    res.status(500).json({ error: safeErrorMessage(err, "Resolution failed.") });
  }
});

app.post("/api/sources/esgf/request", requireAuth, requireSourceAccess("esgf"), async (req, res) => {
  const policy = getUserPolicySnapshot(req.user);

  const spec = {
    dataset_id: (req.body?.dataset_id || "").trim(),
    file_url: (req.body?.file_url || "").trim(),
    region: normalizeRegion(req.body?.region, {}),
  };

  const specErrors = [
    ...validateCmip6Spec(spec),
    ...validateRegion(spec.region),
  ];
  if (specErrors.length) {
    return res.status(400).json({ error: specErrors.join(" ") });
  }

  const jobId = uuidv4();
  const createdAt = now();
  const label = spec.dataset_id
    ? `ESGF ${spec.dataset_id.split(".").slice(2, 6).join(".")}`
    : `ESGF ${path.basename((spec.file_url || "").split("?")[0])}`;
  const outputFilename = sanitizeOutputFilename(
    req.body?.outputName,
    `esgf_${Date.now()}.zip`
  );
  const paths = getStoragePaths(req.user.uid);
  const outputPath = path.join(paths.processed, outputFilename);

  if (fs.existsSync(outputPath)) {
    return res.status(409).json({
      error: "FILE_EXISTS",
      message: `A file named "${outputFilename}" already exists in your processed directory.`,
    });
  }

  if (policy.storageLimit > 0) {
    const used = await getUserStorageUsage(req.user);
    const budget = Math.floor((policy.storageLimit - used) * 0.8);
    if (budget <= 0) {
      return res.status(413).json({
        error: "Storage quota reached. Free up space before starting a new download.",
      });
    }
  }

  const threads = Math.max(1, Math.min(Number(req.body?.threads) || policy.threadLimit, policy.threadLimit));

  jobs[jobId] = {
    id: jobId,
    uid: req.user.uid,
    authType: req.user.authType,
    deviceId: req.user.deviceId || null,
    filename: label,
    outputFilename,
    outputPath,
    kind: "download",
    jobType: "esgf",
    status: isQueueEnabled() ? "queued" : "downloading",
    phase: isQueueEnabled() ? "queued" : "resolving",
    mode: "online",
    timestamp: createdAt,
    updatedAt: createdAt,
    source: { type: "esgf", ...spec },
    region: spec.region,
    threads,
    attribution: CMIP6_ATTRIBUTION,
    percent: 0,
    done: 0,
    total: 0,
    size: 0,
    errors: [],
    columns: [],
    variants: [],
    peekRows: null,
    diagnosticCols: [],
  };

  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  const { queued, position } = await enqueue(
    "download",
    jobId,
    {
      source: { type: "esgf", ...spec, attribution: CMIP6_ATTRIBUTION },
      outputPath,
      threads,
    },
    { uid: req.user.uid }
  );

  if (queued && Number.isFinite(position)) {
    markJob(jobId, { queuePosition: position });
    emitJobUpdate(jobId);
  }

  res.json({
    ok: true,
    jobId,
    job: serializeJob(jobId, jobs[jobId]),
    attribution: CMIP6_ATTRIBUTION,
    queued,
    queuePosition: position,
  });
});

// ── AWS Open Data requests ─────────────────────────────────────────────────

const AWS_ATTRIBUTION =
  "ERA5 data obtained from the AWS Open Data Registry, hosted by ECMWF. " +
  "Licensed under the Copernicus Licence to Use Copernicus Products v1.2. " +
  "Neither the European Commission nor ECMWF is responsible for any use of " +
  "the Copernicus information or data it contains.";

const AWS_DATASETS = {
  "era5-pds": {
    id: "era5-pds",
    label: "ERA5 Reanalysis (ECMWF)",
    date_min: "1979-01",
    date_max: "2024-12",
    vars: [
      { id: "air_pressure_at_mean_sea_level", label: "Mean Sea Level Pressure" },
      { id: "air_temperature_at_2_metres", label: "2m Temperature" },
      { id: "dew_point_temperature_at_2_metres", label: "2m Dewpoint Temperature" },
      { id: "eastward_wind_at_10_metres", label: "10m U Wind (Eastward)" },
      { id: "northward_wind_at_10_metres", label: "10m V Wind (Northward)" },
      { id: "precipitation_amount_1hour_Accumulation", label: "Total Precipitation" },
      { id: "surface_air_pressure", label: "Surface Air Pressure" },
      { id: "sea_surface_temperature", label: "Sea Surface Temperature" },
      { id: "skin_temperature", label: "Skin Temperature" },
      { id: "air_temperature_at_2_metres_1hour_Maximum", label: "2m Temperature (Max)" },
      { id: "air_temperature_at_2_metres_1hour_Minimum", label: "2m Temperature (Min)" },
      {
        id: "integral_wrt_time_of_surface_direct_downwelling_shortwave_flux_in_air_1hour_Accumulation",
        label: "Surface Solar Radiation",
      },
      { id: "snow_density", label: "Snow Density" },
      { id: "snow_depth", label: "Snow Depth" },
    ],
  },
};

app.get("/api/sources/aws/catalog", requireAuth, requireSourceAccess("aws"), (req, res) => {
  res.json({ ok: true, datasets: AWS_DATASETS });
});

function validateAwsSpec(spec) {
  const errors = [];
  const dsId = (spec?.dataset || "era5-pds").trim();
  if (!AWS_DATASETS[dsId]) {
    errors.push(`Unknown dataset '${dsId}'.`);
    return errors;
  }
  const ds = AWS_DATASETS[dsId];
  const vars = Array.isArray(spec?.variables) ? spec.variables : [];
  if (vars.length === 0) {
    errors.push("Select at least one variable.");
  }
  const validVarIds = new Set(ds.vars.map(v => v.id));
  const badVars = vars.filter(v => !validVarIds.has(v));
  if (badVars.length) {
    errors.push(`Unknown variable(s): ${badVars.join(", ")}`);
  }
  const start = (spec?.dateStart || "").trim();
  const end = (spec?.dateEnd || "").trim();
  if (!start || !end) {
    errors.push("dateStart and dateEnd are required (YYYY-MM).");
  } else if (start > end) {
    errors.push("dateStart must be before or equal to dateEnd.");
  }
  return errors;
}

app.post("/api/sources/aws/request", requireAuth, requireSourceAccess("aws"), async (req, res) => {
  const policy = getUserPolicySnapshot(req.user);

  const spec = {
    dataset: (req.body?.dataset || "era5-pds").trim(),
    variables: Array.isArray(req.body?.variables) ? req.body.variables : [],
    dateStart: (req.body?.dateStart || "").trim(),
    dateEnd: (req.body?.dateEnd || "").trim(),
    region: normalizeRegion(req.body?.region, {}),
  };

  const specErrors = [
    ...validateAwsSpec(spec),
    ...validateRegion(spec.region),
  ];
  if (specErrors.length) {
    return res.status(400).json({ error: specErrors.join(" ") });
  }

  const jobId = uuidv4();
  const createdAt = now();
  const dsLabel = AWS_DATASETS[spec.dataset]?.label || spec.dataset;
  const label = `AWS ${dsLabel} · ${spec.dateStart}–${spec.dateEnd}`;
  const outputFilename = sanitizeOutputFilename(
    req.body?.outputName,
    `aws_${spec.dataset.replace(/-pds$/, "")}_${Date.now()}.zip`
  );
  const paths = getStoragePaths(req.user.uid);
  const outputPath = path.join(paths.processed, outputFilename);

  if (fs.existsSync(outputPath)) {
    return res.status(409).json({
      error: "FILE_EXISTS",
      message: `A file named "${outputFilename}" already exists in your processed directory.`,
    });
  }

  if (policy.storageLimit > 0) {
    const used = await getUserStorageUsage(req.user);
    const budget = Math.floor((policy.storageLimit - used) * 0.8);
    if (budget <= 0) {
      return res.status(413).json({
        error: "Storage quota reached. Free up space before starting a new download.",
      });
    }
  }

  const threads = Math.max(1, Math.min(Number(req.body?.threads) || policy.threadLimit, policy.threadLimit));

  jobs[jobId] = {
    id: jobId,
    uid: req.user.uid,
    authType: req.user.authType,
    deviceId: req.user.deviceId || null,
    filename: label,
    outputFilename,
    outputPath,
    kind: "download",
    jobType: "aws",
    status: isQueueEnabled() ? "queued" : "downloading",
    phase: isQueueEnabled() ? "queued" : "downloading",
    mode: "online",
    timestamp: createdAt,
    updatedAt: createdAt,
    source: { type: "aws", ...spec },
    region: spec.region,
    threads,
    attribution: AWS_ATTRIBUTION,
    percent: 0,
    done: 0,
    total: 0,
    size: 0,
    errors: [],
    columns: [],
    variants: [],
    peekRows: null,
    diagnosticCols: [],
  };

  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  const { queued, position } = await enqueue(
    "download",
    jobId,
    {
      source: { type: "aws", ...spec, attribution: AWS_ATTRIBUTION },
      outputPath,
      threads,
    },
    { uid: req.user.uid }
  );

  if (queued && Number.isFinite(position)) {
    markJob(jobId, { queuePosition: position });
    emitJobUpdate(jobId);
  }

  res.json({
    ok: true,
    jobId,
    job: serializeJob(jobId, jobs[jobId]),
    attribution: AWS_ATTRIBUTION,
    queued,
    queuePosition: position,
  });
});

// ── CMIP6 via GEE request ──────────────────────────────────────────────────

const GEE_MODELS = [
  "ACCESS-CM2","ACCESS-ESM1-5","BCC-CSM2-MR","CESM2","CESM2-WACCM",
  "CMCC-CM2-SR5","CMCC-ESM2","CNRM-CM6-1","CNRM-ESM2-1","CanESM5",
  "EC-Earth3","EC-Earth3-Veg-LR","FGOALS-g3","GFDL-CM4","GFDL-ESM4",
  "GISS-E2-1-G","HadGEM3-GC31-LL","HadGEM3-GC31-MM","IITM-ESM","INM-CM4-8",
  "INM-CM5-0","IPSL-CM6A-LR","KACE-1-0-G","KIOST-ESM","MIROC-ES2L",
  "MIROC6","MPI-ESM1-2-HR","MPI-ESM1-2-LR","MRI-ESM2-0","NESM3",
  "NorESM2-LM","NorESM2-MM","TaiESM1","UKESM1-0-LL","BCC-ESM1",
];

const GEE_VARIABLES = ["tas","tasmax","tasmin","pr","hurs","huss","psl","rlds","rsds","sfcWind"];

const GEE_CMIP6_ATTRIBUTION =
  "CMIP6 climate projections from NASA NEX-GDDP-CMIP6 via Google Earth Engine. " +
  "Subject to the NASA Earth Science Data and Information Policy and the " +
  "CMIP6 Terms of Use: https://pcmdi.llnl.gov/CMIP6/TermsOfUse/TermsOfUse6-1.html";

function validateCmip6GeeSpec(spec) {
  const errors = [];
  if (!Array.isArray(spec.models) || spec.models.length === 0) {
    errors.push("Select at least one CMIP6 model.");
  } else {
    const bad = spec.models.filter(m => !GEE_MODELS.includes(m));
    if (bad.length) errors.push(`Unknown model(s): ${bad.join(", ")}. Choose from the supported NEX-GDDP models.`);
  }
  const validScenarios = ["historical", "ssp245", "ssp585"];
  if (!spec.scenario || !validScenarios.includes(spec.scenario)) {
    errors.push("Scenario must be one of: historical, ssp245, ssp585.");
  }
  if (!Array.isArray(spec.variables) || spec.variables.length === 0) {
    errors.push("Select at least one variable.");
  } else {
    const bad = spec.variables.filter(v => !GEE_VARIABLES.includes(v));
    if (bad.length) errors.push(`Unknown variable(s): ${bad.join(", ")}.`);
  }
  if (!spec.dateStart || !/^\d{4}-\d{2}-\d{2}$/.test(spec.dateStart)) {
    errors.push("A valid start date (YYYY-MM-DD) is required.");
  }
  if (!spec.dateEnd || !/^\d{4}-\d{2}-\d{2}$/.test(spec.dateEnd)) {
    errors.push("A valid end date (YYYY-MM-DD) is required.");
  }
  if (spec.dateStart && spec.dateEnd && spec.dateStart > spec.dateEnd) {
    errors.push("Start date must be before end date.");
  }
  return errors;
}

app.post("/api/sources/cmip6/gee/request", requireAuth, requireSourceAccess("cmip6"), async (req, res) => {
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return res.status(503).json({
      error: "CMIP6 downloads are not configured on this server. The administrator needs to set up a service account with Earth Engine access.",
    });
  }

  const policy = getUserPolicySnapshot(req.user);

  const rawModels = Array.isArray(req.body?.models) ? req.body.models
    : typeof req.body?.model === "string" && req.body.model.trim() ? [req.body.model.trim()]
    : [];
  const spec = {
    models: [...new Set(rawModels.map(m => String(m).trim()).filter(Boolean))],
    scenario: (req.body?.scenario || "").trim(),
    variables: Array.isArray(req.body?.variables) ? req.body.variables : [],
    dateStart: (req.body?.dateStart || "").trim(),
    dateEnd: (req.body?.dateEnd || "").trim(),
    region: normalizeRegion(req.body?.region, {}),
    project: FIREBASE_PROJECT_ID,
  };

  const specErrors = [
    ...validateCmip6GeeSpec(spec),
    ...validateRegion(spec.region),
  ];
  if (specErrors.length) {
    return res.status(400).json({ error: specErrors.join(" ") });
  }

  const maxModels = policy.sourceLimits?.cmip6?.maxModels;
  if (Number.isFinite(maxModels) && maxModels > 0 && spec.models.length > maxModels) {
    return res.status(403).json({
      error: `Your plan allows up to ${maxModels} CMIP6 models per request, but you selected ${spec.models.length}. Remove some models or upgrade your plan.`,
      code: "source_limit_exceeded",
      sourceId: "cmip6",
    });
  }

  if (policy.storageLimit > 0) {
    const used = await getUserStorageUsage(req.user);
    const budget = Math.floor((policy.storageLimit - used) * 0.8);
    if (budget <= 0) {
      return res.status(413).json({
        error: "Storage quota reached. Free up space before starting a new download.",
      });
    }
  }

  const jobId = uuidv4();
  const createdAt = now();
  const modelLabel = spec.models.length <= 3
    ? spec.models.join(", ")
    : `${spec.models.length} models`;
  const label = `CMIP6 GEE · ${modelLabel} · ${spec.scenario} · ${spec.variables.join(",")}`;
  const outputFilename = sanitizeOutputFilename(
    req.body?.outputName,
    `cmip6_gee_${Date.now()}.zip`
  );
  const paths = getStoragePaths(req.user.uid);
  const outputPath = path.join(paths.processed, outputFilename);

  if (fs.existsSync(outputPath)) {
    return res.status(409).json({
      error: "FILE_EXISTS",
      message: `A file named "${outputFilename}" already exists in your processed directory.`,
    });
  }

  const threads = Math.max(1, Math.min(Number(req.body?.threads) || policy.threadLimit, policy.threadLimit));

  jobs[jobId] = {
    id: jobId,
    uid: req.user.uid,
    authType: req.user.authType,
    deviceId: req.user.deviceId || null,
    filename: label,
    outputFilename,
    outputPath,
    kind: "download",
    jobType: "cmip6-gee",
    status: isQueueEnabled() ? "queued" : "downloading",
    phase: isQueueEnabled() ? "queued" : "authenticating",
    mode: "online",
    timestamp: createdAt,
    updatedAt: createdAt,
    source: { type: "cmip6-gee", ...spec, attribution: GEE_CMIP6_ATTRIBUTION },
    region: spec.region,
    threads,
    attribution: GEE_CMIP6_ATTRIBUTION,
    percent: 0,
    done: 0,
    total: 0,
    size: 0,
    errors: [],
    columns: [],
    variants: [],
    peekRows: null,
    diagnosticCols: [],
  };

  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  const { queued, position } = await enqueue(
    "download",
    jobId,
    {
      source: { type: "cmip6-gee", ...spec, attribution: GEE_CMIP6_ATTRIBUTION },
      outputPath,
      threads,
    },
    { uid: req.user.uid }
  );

  if (queued && Number.isFinite(position)) {
    markJob(jobId, { queuePosition: position });
    emitJobUpdate(jobId);
  }

  res.json({
    ok: true,
    jobId,
    job: serializeJob(jobId, jobs[jobId]),
    attribution: GEE_CMIP6_ATTRIBUTION,
    queued,
    queuePosition: position,
  });
});

// ── Uploaded region geometry (Shapefile / GeoJSON) ────────────────────────
// Parsed in PYTHON, not Node, on purpose: shapely/pyogrio already have to be
// installed for masking, so reusing them here avoids vendoring a second,
// JS shapefile parser that could disagree with the one doing the actual work.
const REGION_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
const REGION_ALLOWED_EXTENSIONS = new Set([".geojson", ".json", ".zip"]);

const regionStorage = (S3_ENABLED && _multerS3Module)
  ? _multerS3Module({
      s3: _uploadS3Client,
      bucket: S3_BUCKET,
      contentType: _multerS3Module.AUTO_CONTENT_TYPE,
      key: function (req, file, cb) {
        const uid = req.user?.uid;
        if (!uid) return cb(new Error("Unauthorized"));
        const regionId = req.generatedRegionId;
        const ext = path.extname(file.originalname || "").toLowerCase();
        const filename = ext === ".zip" ? "geometry.zip" : "geometry.geojson";
        cb(null, `users/${uid}/regions/${regionId}/${filename}`);
      },
    })
  : multer.diskStorage({
      destination: async function (req, _file, cb) {
        try {
          const user = await resolveRequestUser(req);
          if (!user || !user.uid) return cb(new Error("Unauthorized: cannot determine user for region upload."));
          const regionId = req.generatedRegionId || uuidv4();
          req.generatedRegionId = regionId;
          const paths = getRegionPaths(user.uid, regionId);
          if (!paths) return cb(new Error("Invalid region identifier."));
          fs.mkdirSync(paths.root, { recursive: true });
          cb(null, paths.root);
        } catch (err) {
          cb(err);
        }
      },
      filename: function (_req, file, cb) {
        const ext = path.extname(file.originalname || "").toLowerCase();
        cb(null, ext === ".zip" ? "geometry.zip" : "geometry.geojson");
      },
    });

const uploadRegion = multer({
  storage: regionStorage,
  limits: { fileSize: REGION_UPLOAD_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (!REGION_ALLOWED_EXTENSIONS.has(ext)) {
      return cb(new Error("Region must be a .geojson, .json, or a .zip containing a shapefile."));
    }
    cb(null, true);
  },
});

app.post(
  "/api/region/upload",
  requireAuth,
  (req, _res, next) => {
    req.generatedRegionId = uuidv4();
    next();
  },
  (req, res, next) => {
    uploadRegion.single("region")(req, res, (err) => {
      if (!err) return next();
      if (fileBackend?.isS3 && req.file?.key) {
        fileBackend.delete(req.file.key).catch(() => {});
      } else if (!fileBackend?.isS3) {
        const paths = getRegionPaths(req.user?.uid, req.generatedRegionId);
        if (paths) fs.rmSync(paths.root, { recursive: true, force: true });
      }

      const tooLarge = err.code === "LIMIT_FILE_SIZE";
      res.status(400).json({
        error: tooLarge
          ? `Region file is larger than ${Math.round(REGION_UPLOAD_MAX_BYTES / (1024 * 1024))} MB. Simplify the geometry and try again.`
          : err.message || "Region upload failed.",
      });
    });
  },
  async (req, res) => {
    const uid = req.user.uid;
    const regionId = req.generatedRegionId;
    const paths = getRegionPaths(uid, regionId);

    if (!req.file || !paths) {
      res.status(400).json({ error: "No region file was received." });
      return;
    }

    let tempInspectPath = null;
    const cleanup = () => {
      if (tempInspectPath) try { fs.unlinkSync(tempInspectPath); } catch {}
      if (fileBackend?.isS3) {
        fileBackend.delete(req.file.key).catch(() => {});
      } else {
        fs.rmSync(paths.root, { recursive: true, force: true });
      }
    };

    try {
      let inspectFilePath;
      if (fileBackend?.isS3) {
        const ext = path.extname(req.file.key);
        tempInspectPath = path.join(os.tmpdir(), `region-inspect-${regionId}${ext}`);
        const stream = await fileBackend.get(req.file.key);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        fs.writeFileSync(tempInspectPath, Buffer.concat(chunks));
        inspectFilePath = tempInspectPath;
      } else {
        inspectFilePath = req.file.path;
      }

      let info = null;
      let workerError = null;
      try {
        await spawnPython(
          ["--mode", "region-inspect", "--region-file", inspectFilePath],
          (evt) => {
            if (evt.event === "region_info") info = evt;
            else if (evt.event === "error") workerError = evt.message || null;
          }
        );
      } catch (spawnErr) {
        if (!workerError) workerError = spawnErr.message;
      }

      if (tempInspectPath) { try { fs.unlinkSync(tempInspectPath); } catch {} tempInspectPath = null; }

      if (workerError) {
        cleanup();
        res.status(400).json({ error: workerError });
        return;
      }

      if (!info || !info.bbox) {
        cleanup();
        res.status(400).json({ error: "Could not read a usable geometry from that file." });
        return;
      }

      const storedFile = fileBackend?.isS3 ? path.basename(req.file.key) : path.basename(req.file.path);
      const meta = {
        regionId,
        uid,
        originalName: req.file.originalname || "region",
        storedFile,
        sizeBytes: req.file.size || 0,
        bbox: info.bbox,
        featureCount: info.featureCount ?? null,
        geometryType: info.geometryType || null,
        areaDeg2: info.areaDeg2 ?? null,
        uploadedAt: now(),
      };
      if (fileBackend?.isS3) {
        const metaKey = fileBackend.toKey(paths.meta);
        await putJsonToS3(metaKey, meta);
      } else {
        atomicWriteFileSync(paths.meta, JSON.stringify(meta, null, 2));
      }
      mirrorRegionMeta(uid, regionId, meta);

      res.json({
        ok: true,
        region: { mode: "geojson", regionId },
        info: { ...meta, outline: Array.isArray(info.outline) ? info.outline : [] },
      });
    } catch (err) {
      cleanup();
      log.api.warn({ uid, regionId, err: err.message }, "Region upload rejected");
      res.status(400).json({ error: err.message || "Could not read the region file." });
    }
  }
);

app.get("/api/region/:regionId", requireAuth, async (req, res) => {
  const { regionId } = req.params;
  if (!isValidUuid(regionId)) {
    res.status(400).json({ error: "Invalid region identifier." });
    return;
  }

  const paths = getRegionPaths(req.user.uid, regionId);
  if (paths && fs.existsSync(paths.meta)) {
    try {
      res.json({ ok: true, info: JSON.parse(fs.readFileSync(paths.meta, "utf8")) });
      return;
    } catch { /* fall through to Firebase */ }
  }

  const fbMeta = await readRegionMetaFromFirebase(req.user.uid, regionId);
  if (fbMeta) {
    res.json({ ok: true, info: fbMeta });
    return;
  }

  res.status(404).json({ error: "Region not found." });
});

app.delete("/api/region/:regionId", requireAuth, (req, res) => {
  const { regionId } = req.params;
  if (!isValidUuid(regionId)) {
    res.status(400).json({ error: "Invalid region identifier." });
    return;
  }

  const paths = getRegionPaths(req.user.uid, regionId);
  if (!paths || !fs.existsSync(paths.root)) {
    res.status(404).json({ error: "Region not found." });
    return;
  }

  fs.rmSync(paths.root, { recursive: true, force: true });
  if (fileBackend?.isS3) void fileBackend.deletePrefix(fileBackend.toKey(paths.root));
  deleteRegionMetaFromFirebase(req.user.uid, regionId);
  res.json({ ok: true });
});

// ── Live job status ───────────────────────────────────────────────────────
app.get("/api/status/:jobId", requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadOwnedJob(req.user, jobId);

  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  res.json({
    ...serializeJob(jobId, job),
    peekRows: Array.isArray(job.peekRows) ? job.peekRows : [],
    diagnosticCols: cloneArray(job.diagnosticCols),
  });
});

function isCorrectionJob(job) {
  return !!(job.correctionMeta || job.runId);
}

// ── Cancel active job ─────────────────────────────────────────────────────
app.post("/api/jobs/restart/:jobId", requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadOwnedJob(req.user, jobId);
  const policy = getUserPolicySnapshot(req.user);

  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  // Only restart if it's in a terminable/interrupted/error state
  const restartable = ["interrupted", "error", "cancelled", "done", "uploaded"].includes(job.status);
  if (!restartable) {
    res.status(400).json({ error: "Job is already running or cannot be restarted." });
    return;
  }

  if (isCorrectionJob(job)) {
    return res.json({ ok: false, error: "Correction jobs cannot be restarted directly. Please re-apply the correction module from the original processed CSV in the Corrections page.", jobType: "correction" });
  }

  const allocatedThreads = Math.max(1, Math.min(policy.threadLimit, Math.round(Number(job.threads) || policy.threadLimit)));
  const outputPath = getOutputPath(jobId, job);

  // Download jobs (ERA5, CMIP6, CMIP6-GEE)
  if (job.kind === "download") {
    if (!job.source || !outputPath) {
      return res.status(400).json({ error: "Missing download metadata (source or output path) for restart." });
    }
    markJob(jobId, {
      status: isQueueEnabled() ? "queued" : "downloading",
      done: 0, percent: 0, error: null, errors: [],
      phase: isQueueEnabled() ? "queued" : "submitting",
      cancelledBy: null, cancelReason: null,
    });
    resetEta(jobs[jobId]);
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);

    const { queued, position } = await enqueue(
      "download", jobId,
      { source: job.source, outputPath, threads: allocatedThreads },
      { uid: job.uid || req.user.uid }
    );
    if (queued) { markJob(jobId, { queuePosition: position }); emitJobUpdate(jobId); }
    return res.json({ ok: true, queued, queuePosition: position });
  }

  // Conversion jobs
  const variants = job.variants || [];
  if (!variants.length || !outputPath) {
    return res.status(400).json({ error: "Missing conversion metadata (variants or output path) for restart." });
  }

  markJob(jobId, {
    status: isQueueEnabled() ? "queued" : "converting",
    done: 0, percent: 0, error: null, errors: [],
    phase: isQueueEnabled() ? "queued" : "converting",
    threads: allocatedThreads, cancelledBy: null, cancelReason: null,
  });
  resetEta(jobs[jobId]);
  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  const region = normalizeRegion(job.region, job);
  const { queued, position } = await enqueue(
    "convert", jobId,
    { variants, outputPath, threads: allocatedThreads, spatialFilters: job.spatialFilters, distanceThreshold: job.distanceThreshold, region },
    { uid: job.uid || req.user.uid }
  );
  if (queued) { markJob(jobId, { queuePosition: position }); emitJobUpdate(jobId); }
  res.json({ ok: true, queued, queuePosition: position });
});

app.post("/api/job/:jobId/cancel", requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadOwnedJob(req.user, jobId);

  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  // "downloading"/"authenticating" are active worker phases too — omitting them
  // meant an orphaned (post-restart) download could neither be marked interrupted
  // here nor stopped, because the emit below hits a zero-listener bus.
  const activeStatuses = ["peeking", "converting", "downloading", "authenticating"];
  const idleStatuses   = ["peeked", "uploaded", "interrupted"];

  // Queued but not yet started: drop it from the queue. Must be checked BEFORE
  // the engineBus paths — a waiting job has no listener, so it would otherwise
  // fall through to a no-op emit and stay "queued" forever.
  if (await removeIfWaiting(jobId)) {
    markJob(jobId, { status: "cancelled", phase: null, queuePosition: null, updatedAt: Date.now(), cancelledBy: "user", cancelReason: "Cancelled by user (was queued)" });
    resetEta(jobs[jobId]);
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
    return res.json({ ok: true, jobId, message: "Queued job cancelled before it started." });
  }

  // Idle jobs have no running process — cancel directly
  if (idleStatuses.includes(job.status) || job.status === "queued") {
    markJob(jobId, { status: "cancelled", phase: null, queuePosition: null, updatedAt: Date.now(), cancelledBy: "user", cancelReason: "Cancelled by user" });
    resetEta(jobs[jobId]);
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
    return res.json({ ok: true, jobId, message: "Job cancelled." });
  }

  // Detect orphaned active jobs (worker crashed / server restarted)
  const listeners = engineBus.listenerCount(`cmd:${jobId}`);
  if (listeners === 0 && activeStatuses.includes(job.status)) {
    markJob(jobId, { status: "interrupted", phase: null, updatedAt: Date.now(), cancelledBy: "system", cancelReason: "Force-cancelled: background worker was inactive (possible server restart)" });
    job.errors = job.errors || [];
    job.errors.push("Job force-cancelled: Background worker was inactive.");
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
    return res.json({ ok: true, jobId, message: "Orphaned job marked as interrupted." });
  }

  // Active job with a live worker — signal it via bus
  if (jobs[jobId]) { jobs[jobId].cancelledBy = "user"; jobs[jobId].cancelReason = "Cancelled by user"; }
  engineBus.emit(`cmd:${jobId}`, "cancel");
  res.json({ ok: true, jobId });
});


// ── Download CSV result ───────────────────────────────────────────────────
app.get(["/api/download/:jobId", "/api/download/:jobId/:filename"], requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadOwnedJob(req.user, jobId);

  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  const targetPath = getOutputPath(jobId, job);
  if (!statIfExists(targetPath)) {
    res.status(404).json({ error: "Output not found." });
    return;
  }

  let downloadName = req.params.filename;
  if (!downloadName && job.outputFilename) {
    downloadName = sanitizeOutputFilename(job.outputFilename, job.filename);
  }
  if (!downloadName && job.filename) {
    downloadName = sanitizeOutputFilename(null, job.filename);
  }
  if (!downloadName) {
    downloadName = `${jobId}.csv`;
  }

  if (!sendCsvDownload(res, targetPath, downloadName)) {
    res.status(500).json({ error: "Download failed." });
  }
});

// ── Return saved peek rows for a job (used to resume peeked job) ───────────
app.get("/api/peek-result/:jobId", requireAuth, async (req, res) => {
  const job = await loadOwnedJob(req.user, req.params.jobId);
  if (!job) return res.status(404).json({ error: "Job not found." });
  if (!Array.isArray(job.peekRows) || job.peekRows.length === 0) {
    return res.status(404).json({ error: "No peek data available for this job." });
  }
  // grid rides along so a resumed job can still size a bbox selection. It is
  // nullable by design — an archive peeked before grid capture existed, or one
  // with a curvilinear grid, has none, and the client degrades to no estimate.
  res.json({ rows: job.peekRows, grid: normalizeGrid(job.grid) });
});

// ── Preview CSV result ─────────────────────────────────────────────────────
app.get(["/api/preview/:jobId", "/api/preview/:jobId/:filename"], requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadOwnedJob(req.user, jobId);

  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  const targetPath = getOutputPath(jobId, job);
  if (!statIfExists(targetPath)) {
    res.status(404).json({ error: "Output not found." });
    return;
  }

  let previewName = req.params.filename;
  if (!previewName && job.outputFilename) {
    previewName = sanitizeOutputFilename(job.outputFilename, job.filename);
  }
  if (!previewName && job.filename) {
    previewName = sanitizeOutputFilename(null, job.filename);
  }
  if (!previewName) {
    previewName = `${jobId}.csv`;
  }

  try {
    const sent = await sendCsvPreview(res, targetPath, previewName, getPreviewRowLimit(req.query.rows));
    if (!sent) {
      res.status(404).json({ error: "Output not found." });
    }
  } catch (err) {
    console.error("Preview failed:", err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: "Preview failed." });
    }
  }
});

// ── Admin Authorization Middleware ──────────────────────────────────────────
async function requireAdmin(req, res, next) {
  try {
    const user = await resolveRequestUser(req);
    if (!user || !user.uid) return res.status(401).json({ error: "Unauthorized." });

    const profile = localProfileStore[user.uid] || {};
    const userEmail = String(user.email || "").toLowerCase().trim();
    const role = normalizeAdminRoleValue(profile.role);

    // Grant admin if email is in ADMIN_EMAILS list OR if role is already admin.
    // Both paths require a Firebase-verified email to prevent impersonation via
    // unverified Email/Password signups.
    const emailIsAdmin = ADMIN_EMAILS.includes(userEmail) && user.emailVerified === true;
    const roleIsAdmin  = role === "admin" && user.emailVerified === true;
    if (emailIsAdmin || roleIsAdmin) {
      req.user = user;
      req.profile = { ...profile, role };

      if (shouldLogAdminAuthAttempt(user.uid, userEmail)) {
        console.log(`[ADMIN_AUTH] Verified admin access for: ${userEmail} (UID: ${user.uid})`);
      }

      // Auto-promotion from ADMIN_EMAILS (requires audit trail)
      if (role !== "admin" && emailIsAdmin) {
          const promotionEvent = {
            ts: Date.now(),
            type: "auto_promotion",
            reason: "ADMIN_EMAILS_match",
            ip: req.ip || "unknown",
            userAgent: req.get("user-agent") || "unknown",
          };

          console.warn(`[ADMIN_AUTH] ⚠️  AUTO-PROMOTION: ${userEmail} promoted to admin via ADMIN_EMAILS`);
          console.warn(`[ADMIN_AUTH] Promoted by: ${promotionEvent.ip} at ${new Date().toISOString()}`);

          profile.role = "admin";
          profile.status = normalizeAdminStatusValue(profile.status);
          profile.email = userEmail;

          // Store promotion history for audit trail
          if (!profile.adminPromotions) profile.adminPromotions = [];
          profile.adminPromotions.push(promotionEvent);

          saveLocalProfileStore();

          // Log to admin audit log
          logAdminAction({ user, ip: req.ip }, "auto_promotion", {
            email: userEmail,
            reason: "ADMIN_EMAILS_match",
          });
      }
      return next();
    }
    
    console.warn(`[ADMIN_AUTH] Access Denied for: ${userEmail}`);
    res.status(403).json({ error: "Forbidden: Admin access required." });
  } catch (err) {
    console.error(`[ADMIN_AUTH] Error:`, err.message);
    res.status(500).json({ error: "Auth verification failed." });
  }
}

// ── Admin Audit Logger ────────────────────────────────────────────────────
function logAdminAction(req, action, details = {}) {
  const entry = {
    ts: Date.now(),
    uid: req.user?.uid || "unknown",
    action,
    details,
    ip: req.ip,
  };
  adminAuditLog.push(entry);
  if (adminAuditLog.length > ADMIN_AUDIT_LOG_LIMIT) {
    adminAuditLog.splice(0, adminAuditLog.length - ADMIN_AUDIT_LOG_LIMIT);
  }
  // Omit email from stdout logs (GDPR/PII concern); uid is sufficient for tracing
  log.system.info({ adminAudit: { ...entry, uid: entry.uid } }, `[ADMIN_AUDIT] ${action}`);
}

// ── Admin APIs ────────────────────────────────────────────────────────────

app.get("/api/admin/verify", requireAdmin, (req, res) => {
  res.json({ ok: true, role: "admin", user: req.user });
});

app.get("/api/admin/audit-log", requireAdmin, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const entries = adminAuditLog.slice(-limit).reverse();
  res.json({ ok: true, entries });
});

function buildAdminStatsSnapshot() {
  const liveJobs = Object.values(jobs);
  const requests = listAdminRequestRecords();
  const userIds = collectAdminUserIds();
  const activeStatuses = new Set(["queued", "uploaded", "peeked", "peeking", "converting"]);
  const failedStatuses = new Set(["failed", "error", "interrupted", "cancelled"]);

  const users = userIds.map(uid => buildAdminUserView(uid, requests.filter(request => request.uid === uid)));
  const userCount = users.length;

  // Calculate total storage used
  let totalStorageUsed = 0;
  let storageTotalBytes = 0;

  if (S3_ENABLED) {
    // S3 mode: use the MinIO metrics cache for accurate bucket usage/quota
    totalStorageUsed = _minioStorageCache.usedBytes || requests.reduce((acc, r) => acc + (Number(r.size) || 0), 0);
    storageTotalBytes = _minioStorageCache.totalBytes || 0;
  } else {
    const storageRoot = STORAGE_ROOT;
    if (fs.existsSync(storageRoot)) {
      const calculateDirSize = (dirPath) => {
        let size = 0;
        try {
          const files = fs.readdirSync(dirPath);
          for (const file of files) {
            const filePath = path.join(dirPath, file);
            try {
              const stat = fs.statSync(filePath);
              if (stat.isFile()) {
                size += stat.size;
              } else if (stat.isDirectory()) {
                size += calculateDirSize(filePath);
              }
            } catch { /* skip */ }
          }
        } catch { /* skip */ }
        return size;
      };
      const usersDir = path.join(storageRoot, "users");
      if (fs.existsSync(usersDir)) {
        totalStorageUsed = calculateDirSize(usersDir);
      }
    }
    // Disk capacity for bar percentage
    try {
      const vfs = fs.statfsSync(STORAGE_ROOT);
      storageTotalBytes = vfs.blocks * vfs.bsize;
    } catch { /* unavailable on some platforms */ }
  }

  const storageUsedGb = (totalStorageUsed / (1024 ** 3)).toFixed(2);

  const cpuLoadPct = parseFloat((os.loadavg()[0] * 100 / os.cpus().length).toFixed(1));
  const ramUsedBytes = os.totalmem() - os.freemem();
  const ramTotalBytes = os.totalmem();
  const activeWorkerCount = liveJobs.filter(j => ["converting", "peeking"].includes(j.status)).length;
  const pendingApprovals = Object.values(membershipRequestStore || {}).filter(r => r?.status === "PENDING").length;

  return {
    activeUsers: new Set(liveJobs.map(j => j.uid)).size,
    totalUsers: userCount,
    queuedJobs: liveJobs.filter(j => j.status === "queued").length,
    processingJobs: liveJobs.filter(j => j.status === "converting" || j.status === "peeking").length,
    totalRequests: requests.length,
    activeRequests: requests.filter(request => activeStatuses.has(String(request.status || "").toLowerCase())).length,
    failedRequests: requests.filter(request => failedStatuses.has(String(request.status || "").toLowerCase())).length,
    completedRequests: requests.filter(request => String(request.status || "").toLowerCase() === "done").length,
    suspendedUsers: users.filter(user => user.status === "SUSPENDED").length,
    adminUsers: users.filter(user => user.roleKey === "admin").length,
    noMembershipUsers: users.filter(user => user.subscription === "NONE").length,
    proUsers: users.filter(user => user.subscription === "PRO").length,
    maxUsers: users.filter(user => user.subscription === "MAX").length,
    enterpriseUsers: users.filter(user => user.subscription === "ENTERPRISE").length,
    pendingMembershipUsers: users.filter(user => user.membershipStatus === "PENDING").length,
    expiredMembershipUsers: users.filter(user => user.membershipStatus === "EXPIRED").length,
    pendingApprovals,
    quotaDefault: USER_STORAGE_LIMIT,
    // System metrics — exact field names the client reads
    cpuUsage: cpuLoadPct,
    ramUsedBytes,
    ramTotalBytes,
    activeWorkers: activeWorkerCount,
    maxLocalWorkers: parseInt(process.env.QUEUE_CONCURRENCY || "2", 10),
    storageUsedBytes: totalStorageUsed,
    storageTotalBytes,
    storageUsedGb: parseFloat(storageUsedGb),
    // Legacy string fields kept for backward compat
    serverLoad: `${cpuLoadPct}%`,
    ramUsage: `${(ramUsedBytes / (1024 ** 3)).toFixed(1)}GB`,
    ramTotal: `${(ramTotalBytes / (1024 ** 3)).toFixed(1)}GB`,
    cpuCount: os.cpus().length,
    storageUsed: totalStorageUsed,
    storageUnit: "GB"
  };
}

app.get("/api/admin/overview-bundle", requireAdmin, async (req, res) => {
  const requests = listAdminRequestRecords().slice(0, 200);
  const membership = buildMembershipOverview();
  const stats = buildAdminStatsSnapshot();
  res.json({ ok: true, stats, requests, membership });
});

app.get("/api/admin/membership/overview", requireAdmin, (req, res) => {
  res.json({ ok: true, ...buildMembershipOverview() });
});

app.put("/api/admin/membership/plans/:planId", requireAdmin, (req, res) => {
  const planId = normalizeMembershipPlanId(req.params.planId);
  if (!planId) {
    return res.status(404).json({ error: "Membership plan not found." });
  }

  const currentPlan = getMembershipPlan(planId) || DEFAULT_MEMBERSHIP_CATALOG[planId];
  const nextPlan = normalizeMembershipPlanRecord(planId, {
    ...currentPlan,
    ...(req.body || {}),
  });
  sysSettings.memberships.plans[planId] = nextPlan;
  saveSettings();
  logAdminAction(req, "membership.plan.update", { planId });
  res.json({ ok: true, plan: serializeMembershipPlan(nextPlan) });
});

app.delete("/api/admin/membership/plans/:planId", requireAdmin, (req, res) => {
  const planId = normalizeMembershipPlanId(req.params.planId);
  if (!planId) return res.status(404).json({ error: "Membership plan not found." });
  if (planId === "FREE") return res.status(400).json({ error: "The FREE plan cannot be deleted." });
  const current = getMembershipPlan(planId) || DEFAULT_MEMBERSHIP_CATALOG[planId];
  sysSettings.memberships.plans[planId] = normalizeMembershipPlanRecord(planId, { ...current, active: false });
  saveSettings();
  logAdminAction(req, "membership.plan.update", { planId, deleted: true });
  res.json({ ok: true });
});

app.put("/api/admin/membership/config", requireAdmin, (req, res) => {
  const parsedTermDays = Number(req.body?.defaultTermDays);
  sysSettings.memberships.config = {
    paymentLink: String(req.body?.paymentLink || getMembershipConfig().paymentLink || ""),
    defaultTermDays: Number.isFinite(parsedTermDays) && parsedTermDays > 0
      ? Math.min(3650, Math.round(parsedTermDays))
      : getMembershipConfig().defaultTermDays || DEFAULT_MEMBERSHIP_TERM_DAYS,
  };
  saveSettings();
  logAdminAction(req, "membership.config.update", { defaultTermDays: sysSettings.memberships.config.defaultTermDays });
  res.json({ ok: true, config: getMembershipConfig() });
});


app.post("/api/admin/membership/requests/:requestId/approve", requireAdmin, async (req, res) => {
  try {
    const request = await approveMembershipRequest(req.params.requestId, req.body || {}, req.user);
    logAdminAction(req, "membership.request.approve", { requestId: req.params.requestId, uid: request.uid });
    pushPolicyToUser(request.uid);
    const userRequests = listAdminRequestRecords().filter(record => record.uid === request.uid);
    const user = buildAdminUserView(request.uid, userRequests);
    res.json({ ok: true, request: serializeMembershipRequestForClient(request), user });
  } catch (err) {
    res.status(400).json({ error: err.message || "Failed to approve membership request." });
  }
});

app.post("/api/admin/membership/requests/:requestId/decline", requireAdmin, async (req, res) => {
  try {
    const request = await declineMembershipRequest(req.params.requestId, req.body?.adminNote || "", req.user);
    logAdminAction(req, "membership.request.decline", { requestId: req.params.requestId, uid: request.uid });
    pushPolicyToUser(request.uid);
    const userRequests = listAdminRequestRecords().filter(record => record.uid === request.uid);
    const user = buildAdminUserView(request.uid, userRequests);
    res.json({ ok: true, request: serializeMembershipRequestForClient(request), user });
  } catch (err) {
    res.status(400).json({ error: err.message || "Failed to decline membership request." });
  }
});

// M-20: Bulk approve/decline membership requests
app.post("/api/admin/membership/requests/bulk-approve", requireAdmin, async (req, res) => {
  try {
    const { requestIds, approval = {} } = req.body;
    if (!Array.isArray(requestIds) || requestIds.length === 0) {
      return res.status(400).json({ error: "requestIds array is required." });
    }
    if (requestIds.length > 50) {
      return res.status(400).json({ error: "Maximum 50 requests per bulk action." });
    }

    const results = { approved: [], failed: [] };
    for (const requestId of requestIds) {
      try {
        const request = await approveMembershipRequest(requestId, approval, req.user);
        logAdminAction(req, "membership.request.approve", { requestId, uid: request.uid, bulk: true });
        pushPolicyToUser(request.uid);
        results.approved.push({ requestId, uid: request.uid });
      } catch (err) {
        results.failed.push({ requestId, error: err.message });
      }
    }

    res.json({ ok: true, ...results });
  } catch (err) {
    res.status(500).json({ error: safeErrorMessage(err, "Bulk approve failed.") });
  }
});

app.post("/api/admin/membership/requests/bulk-decline", requireAdmin, async (req, res) => {
  try {
    const { requestIds, adminNote = "" } = req.body;
    if (!Array.isArray(requestIds) || requestIds.length === 0) {
      return res.status(400).json({ error: "requestIds array is required." });
    }
    if (requestIds.length > 50) {
      return res.status(400).json({ error: "Maximum 50 requests per bulk action." });
    }

    const results = { declined: [], failed: [] };
    for (const requestId of requestIds) {
      try {
        const request = await declineMembershipRequest(requestId, adminNote, req.user);
        logAdminAction(req, "membership.request.decline", { requestId, uid: request.uid, bulk: true });
        pushPolicyToUser(request.uid);
        results.declined.push({ requestId, uid: request.uid });
      } catch (err) {
        results.failed.push({ requestId, error: err.message });
      }
    }

    res.json({ ok: true, ...results });
  } catch (err) {
    res.status(500).json({ error: safeErrorMessage(err, "Bulk decline failed.") });
  }
});

app.post("/api/admin/membership/users/:uid/expire", requireAdmin, async (req, res) => {
  try {
    const membership = await expireMembershipForUser(req.params.uid, req.body?.adminNote || "", req.user?.uid || "");
    logAdminAction(req, "membership.expire", { targetUid: req.params.uid });
    pushPolicyToUser(req.params.uid);
    const userRequests = listAdminRequestRecords().filter(record => record.uid === req.params.uid);
    const user = buildAdminUserView(req.params.uid, userRequests);
    res.json({ ok: true, membership, user });
  } catch (err) {
    res.status(400).json({ error: err.message || "Failed to expire membership." });
  }
});

function collectAdminUserIds() {
  const ids = new Set(Object.keys(localProfileStore));

  Object.keys(localJobStore).forEach(uid => ids.add(uid));
  Object.values(membershipRequestStore).forEach(request => {
    if (request?.uid) {
      ids.add(request.uid);
    }
  });

  Object.values(jobs).forEach(job => {
    if (job?.uid) {
      ids.add(job.uid);
    }
  });

  return Array.from(ids);
}

function listAdminRequestRecords() {
  const records = [];
  const seen = new Set();

  for (const [id, job] of Object.entries(jobs)) {
    const serialized = serializeJob(id, job);
    serialized._isLive = true;
    records.push(serialized);
    seen.add(id);
  }

  for (const [uid, userJobs] of Object.entries(localJobStore)) {
    for (const [id, job] of Object.entries(userJobs || {})) {
      if (seen.has(id)) continue;
      const serialized = serializeJob(id, { ...job, uid });
      serialized._isLive = false;
      records.push(serialized);
    }
  }

  records.sort(sortByRecent);
  return records;
}

function buildAdminUserView(uid, requests = []) {
  const profile = localProfileStore[uid] || {};
  const policy = getUserPolicySnapshot(uid);
  const membership = policy.membership || {};
  const activeStatuses = new Set(["queued", "uploaded", "peeked", "peeking", "converting"]);
  const failedStatuses = new Set(["failed", "error", "interrupted", "cancelled"]);
  const lastActivityAt = requests.reduce((latest, request) => {
    const candidate = Number(request.updatedAt || request.timestamp || 0);
    return candidate > latest ? candidate : latest;
  }, Number(profile.updatedAt || profile.createdAt || 0));
  const displayName =
    profile.displayName ||
    profile.fullName ||
    [profile.firstName, profile.lastName].filter(Boolean).join(" ") ||
    "User";

  // Calculate actual storage used by scanning user's directory
  const calculateUserStorage = () => {
    const userRoot = path.join(STORAGE_ROOT, "users", uid);
    let totalSize = 0;

    const scanDir = (dirPath) => {
      try {
        if (!fs.existsSync(dirPath)) return;
        const items = fs.readdirSync(dirPath);
        for (const item of items) {
          const itemPath = path.join(dirPath, item);
          try {
            const stat = fs.statSync(itemPath);
            if (stat.isFile()) {
              totalSize += stat.size;
            } else if (stat.isDirectory()) {
              scanDir(itemPath);
            }
          } catch { /* skip */ }
        }
      } catch { /* skip */ }
    };

    scanDir(userRoot);
    return totalSize;
  };

  const storageUsed = calculateUserStorage();

  return {
    uid,
    displayName,
    fullName: profile.fullName || displayName,
    email: profile.email || "—",
    phone: profile.phone || "",
    background: profile.background || "",
    purpose: profile.purpose || "",
    createdAt: profile.createdAt || 0,
    updatedAt: profile.updatedAt || 0,
    lastActivityAt,
    status: policy.status,
    role: policy.role.toUpperCase(),
    roleKey: policy.role,
    subscription: policy.subscription,
    membershipStatus: membership.state || "NONE",
    membershipLabel: membership.label || "No active membership",
    membershipPlanId: membership.planId || null,
    membershipRequestId: membership.requestId || null,
    membershipExpiresAt: membership.expiresAt || 0,
    membershipRequestedAt: membership.requestedAt || 0,
    membershipApprovedAt: membership.approvedAt || 0,
    membershipPriceLabel: membership.priceLabel || "",
    storageLimit: policy.storageLimit,
    storageLimitGb: policy.storageLimit ? Math.round(policy.storageLimit / (1024 ** 3) * 10) / 10 : null,
    storageUsed,
    storageUsedGb: Math.round(storageUsed / (1024 ** 3) * 100) / 100,
    storagePercent: policy.storageLimit ? Math.round((storageUsed / policy.storageLimit) * 100) : null,
    threadLimit: policy.threadLimit,
    allowedSources: Array.isArray(profile.allowedSources) && profile.allowedSources.length > 0
      ? profile.allowedSources
      : null,
    planAllowedSources: membership.plan?.allowedSources || ["upload"],
    effectiveAllowedSources: policy.allowedSources || ["upload"],
    sourceLimits: policy.sourceLimits || {},
    requestCount: requests.length,
    activeRequests: requests.filter(request => activeStatuses.has(String(request.status || "").toLowerCase())).length,
    failedRequests: requests.filter(request => failedStatuses.has(String(request.status || "").toLowerCase())).length,
    completedRequests: requests.filter(request => String(request.status || "").toLowerCase() === "done").length,
  };
}

async function persistAdminProfileChanges(uid, updates = {}) {
  const existing = localProfileStore[uid] || {};
  const next = sanitizeAdminProfileUpdates(existing, updates);
  localProfileStore[uid] = next;
  saveLocalProfileStore();

  if (FIREBASE_ADMIN_READY) {
    try {
      await db.ref(`profiles/${uid}`).update(next);
    } catch (err) {
      console.warn("Admin profile sync failed, continuing with local store:", err.message);
    }
  }

  return next;
}

async function persistMembershipProfileState(uid, updates = {}) {
  const existing = localProfileStore[uid] || {};
  const next = { ...existing };

  Object.entries(updates || {}).forEach(([key, value]) => {
    if (value === undefined) {
      return;
    }
    if (value === null) {
      delete next[key];
      return;
    }
    next[key] = value;
  });

  next.updatedAt = now();
  next.createdAt = existing.createdAt || next.createdAt || now();

  localProfileStore[uid] = next;
  saveLocalProfileStore();

  if (FIREBASE_ADMIN_READY) {
    try {
      await db.ref(`profiles/${uid}`).set(clonePlain(next));
    } catch (err) {
      console.warn("Membership profile sync failed, continuing with local store:", err.message);
    }
  }

  return next;
}

function serializeMembershipRequestForClient(request) {
  if (!request) return null;
  return {
    ...request,
    requestedStorageLimitGb: gigabytesFromBytes(request.requestedStorageLimit),
    finalStorageLimitGb: gigabytesFromBytes(request.finalStorageLimit),
  };
}

function buildPublicMembershipCatalog() {
  return Object.values(getMembershipPlans())
    .filter(plan => plan.active !== false)
    .map(serializeMembershipPlan)
    .sort((a, b) => {
      const aDiscussion = a?.discussionRequired === true ? 1 : 0;
      const bDiscussion = b?.discussionRequired === true ? 1 : 0;
      if (aDiscussion !== bDiscussion) return aDiscussion - bDiscussion;
      return (Number(a?.monthlyPriceInr) || 0) - (Number(b?.monthlyPriceInr) || 0);
    });
}

async function createMembershipRequest(user, payload = {}) {
  const planId = normalizeMembershipPlanId(payload.planId);
  const plan = getMembershipPlan(planId);
  if (!plan || plan.active === false) {
    throw new Error("Selected membership plan is not available.");
  }

  const currentMembership = getUserMembershipSnapshot(user.uid);
  if (currentMembership.isActive) {
    throw new Error("You already have an active membership.");
  }

  const existingProfile = await loadUserProfileRecord(user);
  const normalizedProfile = normalizeProfilePayload({
    firstName: payload.firstName ?? existingProfile.firstName,
    lastName: payload.lastName ?? existingProfile.lastName,
    fullName: payload.fullName ?? existingProfile.fullName,
    phone: payload.phone ?? existingProfile.phone,
    background: payload.background ?? existingProfile.background,
    purpose: payload.purpose ?? existingProfile.purpose,
  }, user, { ...(localProfileStore[user.uid] || {}), ...existingProfile });

  const fullName = cleanProfileText(
    payload.fullName ||
    normalizedProfile.fullName ||
    [normalizedProfile.firstName, normalizedProfile.lastName].filter(Boolean).join(" "),
    160
  );
  const phone = cleanProfileText(payload.phone ?? normalizedProfile.phone, 40);
  const background = cleanProfileText(payload.background ?? normalizedProfile.background, 120);
  const purpose = cleanProfileMultiline(payload.purpose ?? normalizedProfile.purpose, 600);

  if (!fullName) {
    throw new Error("Your name is required for membership approval.");
  }
  if (!phone) {
    throw new Error("Your phone number is required for membership approval.");
  }

  const existingPending = listMembershipRequestsForUser(user.uid)
    .find(request => request.status === "PENDING");
  const requestId = existingPending?.id || uuidv4();
  const timestamp = now();
  const requestRecord = {
    id: requestId,
    uid: user.uid,
    fullName,
    email: cleanProfileText(user.email || normalizedProfile.email || "", 160).toLowerCase(),
    phone,
    background,
    purpose,
    requestedPlanId: plan.id,
    requestedPlanLabel: plan.label,
    requestedStorageLimit: plan.storageLimit,
    requestedThreadLimit: plan.threadLimit,
    discussionRequired: plan.discussionRequired === true,
    monthlyPriceInr: plan.monthlyPriceInr,
    priceLabel: formatMembershipPriceLabel(plan),
    status: "PENDING",
    createdAt: existingPending?.createdAt || timestamp,
    updatedAt: timestamp,
    approvedAt: 0,
    expiresAt: 0,
    approvedByUid: "",
    finalStorageLimit: null,
    finalThreadLimit: null,
    adminNote: "",
  };
    
  membershipRequestStore[requestId] = requestRecord;
  saveMembershipRequestStore();

  await persistMembershipProfileState(user.uid, {
    ...normalizedProfile,
    displayName: normalizedProfile.fullName,
    email: cleanProfileText(user.email || normalizedProfile.email || "", 160).toLowerCase(),
    subscription: plan.id,
    membershipPlan: plan.id,
    membershipStatus: "PENDING",
    membershipRequestId: requestId,
    membershipRequestedAt: requestRecord.createdAt,
    membershipApprovedAt: null,
    membershipExpiresAt: null,
    membershipPriceInr: plan.monthlyPriceInr,
    membershipPriceLabel: formatMembershipPriceLabel(plan),
  });

  return getMembershipRequestRecord(requestId);
}

async function approveMembershipRequest(requestId, approval = {}, adminUser = null) {
  const request = getMembershipRequestRecord(requestId);
  if (!request) {
    throw new Error("Membership request not found.");
  }
  if (request.status !== "PENDING") {
    throw new Error("Membership request is no longer pending.");
  }

  const plan = getMembershipPlan(request.requestedPlanId);
  if (!plan) {
    throw new Error("Membership plan configuration is missing.");
  }

  const parsedStorageLimit = Number(approval.storageLimit);
  const parsedThreadLimit = Number(approval.threadLimit);
  const effectiveStorageLimit = Number.isFinite(parsedStorageLimit) && parsedStorageLimit > 0
    ? Math.round(parsedStorageLimit)
    : plan.storageLimit;
  const effectiveThreadLimit = Number.isFinite(parsedThreadLimit) && parsedThreadLimit > 0
    ? Math.max(1, Math.min(32, Math.round(parsedThreadLimit)))
    : plan.threadLimit;

  if ((!effectiveStorageLimit || effectiveStorageLimit <= 0 || !effectiveThreadLimit || effectiveThreadLimit <= 0) && plan.discussionRequired) {
    throw new Error("Enterprise approvals require storage and thread limits.");
  }

  const termDays = Math.max(1, Math.min(3650, Math.round(Number(approval.termDays) || getMembershipConfig().defaultTermDays || DEFAULT_MEMBERSHIP_TERM_DAYS)));
  const approvedAt = now();
  const expiresAt = approvedAt + termDays * 24 * 60 * 60 * 1000;
  const nextRecord = {
    ...request,
    status: "APPROVED",
    updatedAt: approvedAt,
    approvedAt,
    expiresAt,
    approvedByUid: adminUser?.uid || "",
    finalStorageLimit: effectiveStorageLimit,
    finalThreadLimit: effectiveThreadLimit,
    adminNote: cleanProfileMultiline(approval.adminNote, 500),
  };
  membershipRequestStore[requestId] = nextRecord;
  saveMembershipRequestStore();

  await persistMembershipProfileState(request.uid, {
    subscription: plan.id,
    membershipPlan: plan.id,
    membershipStatus: "ACTIVE",
    membershipRequestId: request.id,
    membershipRequestedAt: request.createdAt,
    membershipApprovedAt: approvedAt,
    membershipExpiresAt: expiresAt,
    membershipPriceInr: request.monthlyPriceInr,
    membershipPriceLabel: request.priceLabel,
    storageLimit: effectiveStorageLimit,
    threadLimit: effectiveThreadLimit,
  });

  return getMembershipRequestRecord(requestId);
}

async function declineMembershipRequest(requestId, adminNote = "", adminUser = null) {
  const request = getMembershipRequestRecord(requestId);
  if (!request) {
    throw new Error("Membership request not found.");
  }
  if (request.status !== "PENDING") {
    throw new Error("Membership request is no longer pending.");
  }

  const timestamp = now();
  membershipRequestStore[requestId] = {
    ...request,
    status: "DECLINED",
    updatedAt: timestamp,
    approvedByUid: adminUser?.uid || "",
    adminNote: cleanProfileMultiline(adminNote, 500),
  };
  saveMembershipRequestStore();

  await persistMembershipProfileState(request.uid, {
    membershipStatus: "DECLINED",
    membershipRequestId: request.id,
    membershipRequestedAt: request.createdAt,
    membershipApprovedAt: null,
    membershipExpiresAt: null,
    membershipPriceInr: request.monthlyPriceInr,
    membershipPriceLabel: request.priceLabel,
    subscription: "NONE",
    membershipPlan: null,
    storageLimit: null,
    threadLimit: null,
  });

  return getMembershipRequestRecord(requestId);
}

async function expireMembershipForUser(uid, note = "", actorUid = "") {
  const profile = localProfileStore[uid] || {};
  const membership = getUserMembershipSnapshot(uid);
  if (!membership.planId && membership.state !== "ACTIVE") {
    return getUserMembershipSnapshot(uid);
  }

  await persistMembershipProfileState(uid, {
    membershipStatus: "EXPIRED",
    membershipExpiresAt: now(),
    membershipPriceLabel: profile.membershipPriceLabel || membership.priceLabel || "",
    storageLimit: null,
    threadLimit: null,
  });

  if (membership.requestId && membershipRequestStore[membership.requestId]) {
    membershipRequestStore[membership.requestId] = {
      ...membershipRequestStore[membership.requestId],
      status: "EXPIRED",
      updatedAt: now(),
      approvedByUid: actorUid || membershipRequestStore[membership.requestId].approvedByUid || "",
      adminNote: cleanProfileMultiline(note, 500),
    };
    saveMembershipRequestStore();
  }

  return getUserMembershipSnapshot(uid);
}

function buildMembershipOverview() {
  const requests = listMembershipRequests();
  const adminRequests = listAdminRequestRecords();
  const requestsByUser = new Map();
  adminRequests.forEach(request => {
    if (!request?.uid) return;
    const bucket = requestsByUser.get(request.uid) || [];
    bucket.push(request);
    requestsByUser.set(request.uid, bucket);
  });
  const users = collectAdminUserIds().map(uid => buildAdminUserView(uid, requestsByUser.get(uid) || []));
  const activeUsers = users.filter(user => user.membershipStatus === "ACTIVE");
  const expiredUsers = users.filter(user => user.membershipStatus === "EXPIRED");

  // Per-plan enrollment: total = all users ever assigned that plan; active definition differs by tier.
  // FREE → active means logged in within last 30 days (engagement proxy).
  // Paid plans → active means membership state is still ACTIVE.
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  const nowMs = Date.now();
  const enrollmentByPlan = {};
  users.forEach(user => {
    const planId = user.membershipPlanId;
    if (!planId) return;
    if (!enrollmentByPlan[planId]) enrollmentByPlan[planId] = { total: 0, active: 0 };
    enrollmentByPlan[planId].total++;
    if (planId === "FREE") {
      if (user.membershipStatus === "ACTIVE" && user.lastActivityAt && (nowMs - user.lastActivityAt) < THIRTY_DAYS_MS) {
        enrollmentByPlan[planId].active++;
      }
    } else if (user.membershipStatus === "ACTIVE") {
      enrollmentByPlan[planId].active++;
    }
  });

  return {
    plans: buildPublicMembershipCatalog(),
    config: getMembershipConfig(),
    requests: requests.map(serializeMembershipRequestForClient),
    activeUsers,
    expiredUsers,
    enrollmentByPlan,
    summary: {
      pending: requests.filter(request => request.status === "PENDING").length,
      approved: requests.filter(request => request.status === "APPROVED").length,
      declined: requests.filter(request => request.status === "DECLINED").length,
      expired: expiredUsers.length,
      active: activeUsers.length,
      none: users.filter(user => ["NONE", "DECLINED", "CANCELLED"].includes(user.membershipStatus)).length,
    },
  };
}

async function loadAdminJob(jobId, { hydrate = true } = {}) {
  const liveJob = jobs[jobId];
  if (liveJob) {
    return liveJob;
  }

  for (const [uid, userJobs] of Object.entries(localJobStore)) {
    if (!userJobs?.[jobId]) continue;
    const persisted = userJobs[jobId];
    if (!hydrate) {
      return { ...persisted, id: jobId, uid };
    }

    const hydrated = hydratePersistedJob(jobId, persisted, {
      uid,
      authType: persisted.authType || null,
      deviceId: persisted.deviceId || null,
    });
    jobs[jobId] = hydrated;
    return hydrated;
  }

  return null;
}

app.get("/api/admin/stats", requireAdmin, async (req, res) => {
  res.json(buildAdminStatsSnapshot());
});

app.get("/api/admin/jobs/:jobId/logs", requireAdmin, (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId] || null;
  const logs = jobLogBuffer.get(jobId) || [];
  res.json({
    ok: true,
    jobId,
    status: job?.status || null,
    phase: job?.phase || null,
    cancelledBy: job?.cancelledBy || null,
    cancelReason: job?.cancelReason || null,
    percent: job?.percent ?? null,
    errors: job?.errors || [],
    logs,
  });
});

app.get("/api/admin/disk", requireAdmin, async (req, res) => {
  // Node disk: what each connected node last reported
  const nodeDisk = nodeRegistry.listNodes().map(n => ({
    id: n.id,
    name: n.name,
    online: n.online,
    roles: n.roles,
    freeDiskBytes: n.liveCapabilities?.freeDiskBytes ?? null,
    totalMemBytes: n.liveCapabilities?.totalMemBytes ?? null,
    cores: n.liveCapabilities?.cores ?? null,
    lastSeenAt: n.lastSeenAt ?? null,
  }));

  if (fileBackend?.isS3) {
    const userCount = (() => { try { return loadAllProfiles().length; } catch { return 0; } })();

    // MinIO Prometheus JWT bearer token (HS512, iss="prometheus")
    const minioPrometheusJWT = async () => {
      const { createHmac } = await import("node:crypto");
      const hdr = Buffer.from(JSON.stringify({ alg: "HS512", typ: "JWT" })).toString("base64url");
      const now = Math.floor(Date.now() / 1000);
      const pay = Buffer.from(JSON.stringify({ exp: now + 60, sub: S3_ACCESS_KEY, iss: "prometheus" })).toString("base64url");
      const sig = createHmac("sha512", S3_SECRET_KEY).update(`${hdr}.${pay}`).digest("base64url");
      return `${hdr}.${pay}.${sig}`;
    };

    // Parse a single metric value from Prometheus text format
    const parsePromMetric = (text, name, bucket) => {
      const re = new RegExp(`^${name}\\{[^}]*bucket="${bucket}"[^}]*\\}\\s+([\\d.eE+\\-]+)`, "m");
      const m = text.match(re);
      return m ? Number(m[1]) : null;
    };

    // Fetch MinIO Prometheus bucket metrics — try configured endpoint then direct host fallback
    const fetchPrometheusMetrics = async () => {
      const token = await minioPrometheusJWT();
      const authHeader = { Authorization: `Bearer ${token}` };
      const endpoint = new URL(S3_ENDPOINT);
      // Candidate URLs: configured endpoint first, then direct port-9000 on same host (bypasses proxy)
      const candidates = [
        { url: `${S3_ENDPOINT}/minio/v2/metrics/bucket`, ms: 12000 },
        { url: `http://host.docker.internal:9000/minio/v2/metrics/bucket`, ms: 4000 },
        { url: `http://${endpoint.hostname}:9000/minio/v2/metrics/bucket`, ms: 4000 },
      ];
      for (const { url, ms } of candidates) {
        try {
          const res = await fetch(url, { headers: authHeader, signal: AbortSignal.timeout(ms) });
          if (res.ok) { log.system.info({ url }, "MinIO Prometheus OK"); return res.text(); }
          log.system.warn({ url, status: res.status }, "MinIO Prometheus non-OK");
        } catch (e) { log.system.warn({ url, err: e?.message }, "MinIO Prometheus candidate failed"); }
      }
      return null;
    };

    // Fetch usage+quota with hard 8s cap so the card always responds
    let usedBytes = 0;
    let totalQuotaBytes = S3_BUCKET_QUOTA_BYTES || 0;
    if (S3_ACCESS_KEY) {
      await Promise.race([
        (async () => {
          try {
            const text = await fetchPrometheusMetrics();
            if (text) {
              const usage = parsePromMetric(text, "minio_bucket_usage_total_bytes", S3_BUCKET);
              const quota = parsePromMetric(text, "minio_bucket_quota_total_bytes", S3_BUCKET);
              if (usage !== null) usedBytes = usage;
              if (quota !== null && quota > 0) totalQuotaBytes = quota;
              log.system.info({ usedBytes, totalQuotaBytes }, "MinIO Prometheus metrics OK");
              return;
            }
          } catch (e) {
            log.system.warn({ err: e?.message }, "MinIO Prometheus unavailable, falling back to list-objects");
          }
          try {
            const objects = await fileBackend.list("");
            usedBytes = objects.reduce((sum, o) => sum + (o.size || 0), 0);
            log.system.info({ usedBytes }, "Bucket size from list-objects");
          } catch (e2) { log.system.warn({ err: e2?.message }, "list-objects unavailable"); }
        })(),
        new Promise(resolve => setTimeout(resolve, 20000)),
      ]);
    }

    const availableBytes = totalQuotaBytes > 0 ? Math.max(0, totalQuotaBytes - usedBytes) : 0;
    const usedPct = totalQuotaBytes > 0 ? parseFloat(((usedBytes / totalQuotaBytes) * 100).toFixed(1)) : 0;

    // Keep the shared cache in sync with the freshest data
    _minioStorageCache.usedBytes  = usedBytes;
    _minioStorageCache.totalBytes = totalQuotaBytes;
    _minioStorageCache.ts = Date.now();

    return res.json({
      ok: true,
      s3: {
        bucket: S3_BUCKET,
        endpoint: S3_ENDPOINT,
        userCount,
        usedBytes,
        totalQuotaBytes,
        availableBytes,
        usedPct,
        bucketQuotaSet: totalQuotaBytes > 0,
      },
      primary: null, mounts: [], nodes: nodeDisk,
    });
  }

  // Local mode: system primary storage mount
  const primary = getDiskUsage(STORAGE_ROOT);

  let mounts = [];
  try {
    const { execFile } = await import("child_process");
    const dfOutput = await new Promise((resolve, reject) => {
      execFile("df", ["-P", "-k"], { timeout: 5000 }, (err, stdout) => {
        if (err) reject(err); else resolve(stdout);
      });
    });
    mounts = dfOutput
      .split("\n")
      .slice(1)
      .filter(Boolean)
      .map(line => {
        const parts = line.trim().split(/\s+/);
        const [filesystem, blocks1k, used1k, avail1k, pct, mountPoint] = parts;
        const total = Number(blocks1k) * 1024;
        const used  = Number(used1k) * 1024;
        const free  = Number(avail1k) * 1024;
        const usedPercent = total > 0 ? (used / total) * 100 : 0;
        return { filesystem, mountPoint, total, used, free, usedPercent: parseFloat(usedPercent.toFixed(1)) };
      })
      .filter(m => m.total > 0);
  } catch {
    // df unavailable
  }

  res.json({ ok: true, primary, mounts, nodes: nodeDisk });
});

app.get("/api/admin/users", requireAdmin, (req, res) => {
  // M-21: Pagination support
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 100), 500);
  const offset = Math.max(0, Number(req.query.offset) || 0);

  const requests = listAdminRequestRecords();
  const requestsByUser = new Map();

  requests.forEach(request => {
    if (!request.uid) return;
    const bucket = requestsByUser.get(request.uid) || [];
    bucket.push(request);
    requestsByUser.set(request.uid, bucket);
  });

  const allUsers = collectAdminUserIds()
    .map(uid => buildAdminUserView(uid, requestsByUser.get(uid) || []))
    .sort((a, b) => {
      const activityDelta = (b.lastActivityAt || 0) - (a.lastActivityAt || 0);
      if (activityDelta !== 0) return activityDelta;
      return String(a.displayName || a.uid).localeCompare(String(b.displayName || b.uid));
    });

  const total = allUsers.length;
  const users = allUsers.slice(offset, offset + limit);

  res.json({ ok: true, total, offset, limit, users });
});

app.get("/api/admin/users/:uid", requireAdmin, (req, res) => {
  const { uid } = req.params;
  if (!collectAdminUserIds().includes(uid)) {
    return res.status(404).json({ error: "User not found." });
  }

  const requests = listAdminRequestRecords().filter(request => request.uid === uid);
  const user = buildAdminUserView(uid, requests);

  res.json({
    ok: true,
    user,
    recentRequests: requests.slice(0, 12),
  });
});

async function handleAdminUserUpdate(req, res) {
  const { uid } = req.params;
  if (!collectAdminUserIds().includes(uid) && !localProfileStore[uid]) {
    return res.status(404).json({ error: "User not found." });
  }

  const oldProfile = localProfileStore[uid] || {};
  const updates = req.body || {};

  // Security: Enhanced audit logging for sensitive field changes
  const sensitiveFields = ["role", "status"];
  const changedSensitiveFields = sensitiveFields.filter(field =>
    updates[field] !== undefined && updates[field] !== oldProfile[field]
  );

  if (changedSensitiveFields.length > 0) {
    const previousValues = {};
    const newValues = {};
    changedSensitiveFields.forEach(field => {
      previousValues[field] = oldProfile[field] || "none";
      newValues[field] = updates[field];
    });

    console.warn(`[ADMIN_AUDIT] ⚠️  Sensitive profile update by admin ${req.user?.email || "unknown"} (UID: ${req.user?.uid})`);
    console.warn(`[ADMIN_AUDIT] Target user: ${uid}`);
    console.warn(`[ADMIN_AUDIT] Changed fields: ${changedSensitiveFields.join(", ")}`);
    console.warn(`[ADMIN_AUDIT] Previous values:`, previousValues);
    console.warn(`[ADMIN_AUDIT] New values:`, newValues);
    console.warn(`[ADMIN_AUDIT] IP: ${req.ip}, User-Agent: ${req.get("user-agent") || "unknown"}`);

    logAdminAction(req, "user.sensitive_update", {
      targetUid: uid,
      fields: changedSensitiveFields,
      previousValues,
      newValues,
      ip: req.ip,
    });
  }

  const profile = await persistAdminProfileChanges(uid, updates);
  logAdminAction(req, "user.update", { targetUid: uid, fields: Object.keys(updates) });
  pushPolicyToUser(uid);
  const requests = listAdminRequestRecords().filter(request => request.uid === uid);
  const user = buildAdminUserView(uid, requests);

  res.json({ ok: true, profile, user });
}

app.post("/api/admin/users/:uid/update", requireAdmin, handleAdminUserUpdate);
app.put("/api/admin/users/:uid", requireAdmin, handleAdminUserUpdate);

// ── User Resource Management ─────────────────────────────────────────────────
// Admin can view and adjust per-user resource limits

// Get user resource limits
app.get("/api/admin/users/:uid/resources", requireAdmin, async (req, res) => {
  const { uid } = req.params;
  const profile = loadProfileFromStore(uid);
  const membership = getMembershipForProfile(profile);

  if (!profile) {
    res.status(404).json({ error: "User not found." });
    return;
  }

  // Get current storage usage
  const storageUsed = await getUserStorageUsage({ uid });

  res.json({
    ok: true,
    user: {
      uid: profile.uid,
      email: profile.email,
      displayName: profile.displayName
    },
    resources: {
      storage: {
        limit: membership.plan?.storageLimit || null,
        used: storageUsed,
        usedGb: Math.round(storageUsed / 1024 / 1024 / 1024 * 10) / 10,
        limitGb: membership.plan?.storageLimit ? Math.round(membership.plan.storageLimit / 1024 / 1024 / 1024 * 10) / 10 : null,
        percent: membership.plan?.storageLimit ? Math.round((storageUsed / membership.plan.storageLimit) * 100) : null
      },
      threads: {
        limit: membership.plan?.threadLimit || null,
        current: membership.plan?.threadLimit || 1
      }
    },
    plan: membership.plan?.id || "NONE",
    membershipEndsAt: membership.expiresAt
  });
});

// Update user resource limits (admin override)
app.put("/api/admin/users/:uid/resources", requireAdmin, async (req, res) => {
  const { uid } = req.params;
  const { storageLimitGb, threadLimit, planId, extendDays } = req.body;

  const profile = loadProfileFromStore(uid);
  if (!profile) {
    res.status(404).json({ error: "User not found." });
    return;
  }

  const existingMembership = getMembershipForProfile(profile);
  let updates = {};

  // Update plan if specified
  if (planId && DEFAULT_MEMBERSHIP_CATALOG[planId]) {
    updates.plan = {
      ...DEFAULT_MEMBERSHIP_CATALOG[planId],
      storageLimit: bytesFromGigabytes(DEFAULT_MEMBERSHIP_CATALOG[planId].storageLimit / (1024 * 1024 * 1024)),
      effectiveFrom: now(),
    };
  }

  // Override specific limits if provided
  if (typeof storageLimitGb === "number" && storageLimitGb > 0) {
    if (!updates.plan) updates.plan = { ...existingMembership.plan };
    updates.plan.storageLimit = bytesFromGigabytes(storageLimitGb);
  }

  if (typeof threadLimit === "number" && threadLimit > 0) {
    if (!updates.plan) updates.plan = { ...existingMembership.plan };
    updates.plan.threadLimit = threadLimit;
  }

  // Extend membership if specified
  if (typeof extendDays === "number" && extendDays > 0) {
    const currentEnd = existingMembership.expiresAt || now();
    updates.expiresAt = currentEnd + (extendDays * 24 * 60 * 60 * 1000);
  }

  // Apply updates to profile
  if (Object.keys(updates).length > 0) {
    const rawMembership = profile.membership || {};
    profile.membership = {
      ...rawMembership,
      ...updates
    };

    saveProfileToStore(profile);
    await syncProfileToFirebase(profile);
    logAdminAction(req, "user.resources.update", { targetUid: uid, storageLimitGb, threadLimit, planId, extendDays });
    pushPolicyToUser(uid);
  }

  const updatedMembership = getMembershipForProfile(profile);
  res.json({
    ok: true,
    message: "User resources updated.",
    resources: {
      storageLimit: updatedMembership.plan?.storageLimit || null,
      threadLimit: updatedMembership.plan?.threadLimit || null,
      plan: updatedMembership.plan?.id || "CUSTOM"
    }
  });
});

// List all user resource usage
app.get("/api/admin/resources/overview", requireAdmin, async (req, res) => {
  const allProfiles = loadAllProfiles();

  const usersWithUsage = await Promise.all(allProfiles.map(async (profile) => {
    const storageUsed = await getUserStorageUsage({ uid: profile.uid });
    const membership = getMembershipForProfile(profile);
    return {
      uid: profile.uid,
      email: profile.email,
      displayName: profile.displayName,
      storageUsed,
      storageUsedGb: Math.round(storageUsed / 1024 / 1024 / 1024 * 10) / 10,
      storageLimitGb: membership.plan?.storageLimit ? Math.round(membership.plan.storageLimit / 1024 / 1024 / 1024 * 10) / 10 : null,
      threadLimit: membership.plan?.threadLimit || 1,
      plan: membership.plan?.id || "NONE",
      membershipActive: membership.active,
      membershipEndsAt: membership.expiresAt
    };
  }));

  // Sort by storage usage descending
  usersWithUsage.sort((a, b) => b.storageUsed - a.storageUsed);

  // Summary stats
  const totalStorage = usersWithUsage.reduce((sum, u) => sum + u.storageUsed, 0);
  const activeUsers = usersWithUsage.filter(u => u.membershipActive).length;

  res.json({
    ok: true,
    users: usersWithUsage,
    summary: {
      totalUsers: usersWithUsage.length,
      activeUsers,
      totalStorageUsedGb: Math.round(totalStorage / 1024 / 1024 / 1024 * 10) / 10,
      avgStoragePerUser: activeUsers > 0 ? Math.round(totalStorage / activeUsers / 1024 / 1024 / 1024 * 10) / 10 : 0
    }
  });
});

app.get("/api/admin/requests", requireAdmin, (req, res) => {
  const requestedLimit = Math.max(1, Math.min(Number(req.query.limit) || 200, 500));
  const query = String(req.query.query || "").trim().toLowerCase();
  const statusFilter = String(req.query.status || "").trim().toLowerCase();
  const typeFilter = String(req.query.type || "").trim().toLowerCase();
  const liveOnly = String(req.query.live || "").toLowerCase() === "true";

  let records = listAdminRequestRecords();

  if (statusFilter) {
    records = records.filter(record => String(record.status || "").toLowerCase() === statusFilter);
  }

  if (typeFilter) {
    records = records.filter(record => String(record.jobType || "").toLowerCase() === typeFilter);
  }

  if (liveOnly) {
    records = records.filter(record => Boolean(record._isLive));
  }

  if (query) {
    records = records.filter(record => {
      const haystack = [
        record.id,
        record.uid,
        record.filename,
        record.outputFilename,
        record.status,
        record.jobType,
        record.mode,
      ].join(" ").toLowerCase();
      return haystack.includes(query);
    });
  }

  res.json(records.slice(0, requestedLimit));
});

app.post("/api/admin/requests/:jobId/cancel", requireAdmin, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadAdminJob(jobId);

  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }

  const status = String(job.status || "").toLowerCase();
  if (["done", "failed", "error", "cancelled", "interrupted"].includes(status)) {
    return res.status(400).json({ error: "Job is no longer active." });
  }

  // Drop it from the queue first if it has not started. Otherwise marking the
  // record cancelled below would leave the Redis entry to run later and
  // resurrect the job.
  const removedFromQueue = await removeIfWaiting(jobId);

  const listeners = engineBus.listenerCount(`cmd:${jobId}`);
  if (removedFromQueue || listeners === 0) {
    // A queued job legitimately has no engineBus listener — only treat a
    // listener-less job as orphaned when it claims to be actively running.
    if (!removedFromQueue && ["peeking", "converting"].includes(status)) {
      job.status = "interrupted";
      job.cancelledBy = "admin";
      job.cancelReason = "Force-cancelled by admin (orphaned job — no active worker)";
      job.updatedAt = Date.now();
      job.errors = Array.isArray(job.errors) ? job.errors : [];
      job.errors.push("Admin force-cancelled an orphaned job with no active worker.");
    } else {
      job.status = "cancelled";
      job.cancelledBy = "admin";
      job.cancelReason = removedFromQueue ? "Cancelled by admin (was queued)" : "Cancelled by admin";
      job.updatedAt = Date.now();
    }
    job.phase = null;
    job.queuePosition = null;
    resetEta(job);

    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);
    return res.json({
      ok: true,
      jobId,
      message: removedFromQueue
        ? "Queued job removed before it started."
        : "Job state updated by admin.",
    });
  }

  if (jobs[jobId]) { jobs[jobId].cancelledBy = "admin"; jobs[jobId].cancelReason = "Cancelled by admin"; }
  engineBus.emit(`cmd:${jobId}`, "cancel");
  logAdminAction(req, "job.cancel", { jobId });
  res.json({ ok: true, jobId, message: "Cancellation signal sent." });
});

app.post("/api/admin/requests/:jobId/restart", requireAdmin, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadAdminJob(jobId);

  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }

  const restartable = ["interrupted", "error", "cancelled", "done", "uploaded", "downloading"].includes(job.status);
  if (!restartable) {
    return res.status(400).json({ error: "Job is already running or cannot be restarted." });
  }

  if (isCorrectionJob(job)) {
    return res.json({ ok: false, error: "Correction jobs cannot be restarted. The user should re-apply the correction from the original processed CSV.", jobType: "correction" });
  }

  const policy = getUserPolicySnapshot(job.uid);
  const allocatedThreads = Math.max(1, Math.min(policy.threadLimit, Math.round(Number(job.threads) || policy.threadLimit)));
  const outputPath = getOutputPath(jobId, job);

  // Download jobs (ERA5, CMIP6, CMIP6-GEE) — re-enqueue with original source spec
  if (job.kind === "download") {
    if (!job.source || !outputPath) {
      return res.status(400).json({ error: "Missing download metadata (source or output path) for restart." });
    }
    markJob(jobId, {
      status: isQueueEnabled() ? "queued" : "downloading",
      done: 0, percent: 0, error: null, errors: [],
      phase: isQueueEnabled() ? "queued" : "submitting",
      cancelledBy: null, cancelReason: null,
    });
    resetEta(jobs[jobId]);
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);

    const { queued, position } = await enqueue(
      "download", jobId,
      { source: job.source, outputPath, threads: allocatedThreads },
      { uid: job.uid || null }
    );
    if (queued) { markJob(jobId, { queuePosition: position }); emitJobUpdate(jobId); }
    return res.json({ ok: true, jobId, queued, queuePosition: position, message: queued ? `Download restart queued (position ${position ?? "?"}).` : "Download restart initiated." });
  }

  // Conversion jobs
  const variants = job.variants || [];
  if (!variants.length || !outputPath) {
    return res.status(400).json({ error: "Missing conversion metadata (variants or output path) for restart." });
  }

  markJob(jobId, {
    status: isQueueEnabled() ? "queued" : "converting",
    done: 0, percent: 0, error: null, errors: [],
    phase: isQueueEnabled() ? "queued" : "converting",
    threads: allocatedThreads,
    cancelledBy: null, cancelReason: null,
  });
  resetEta(jobs[jobId]);
  await persistJobSnapshot(jobId, { force: true });
  emitJobUpdate(jobId);

  const { queued, position } = await enqueue(
    "convert", jobId,
    { variants, outputPath, threads: allocatedThreads, spatialFilters: job.spatialFilters, distanceThreshold: job.distanceThreshold, region: normalizeRegion(job.region, job) },
    { uid: job.uid || null }
  );
  if (queued) { markJob(jobId, { queuePosition: position }); emitJobUpdate(jobId); }
  logAdminAction(req, "job.restart", { jobId, kind: job.kind || "convert" });
  res.json({ ok: true, jobId, queued, queuePosition: position, message: queued ? `Restart queued (position ${position ?? "?"}).` : "Restart initiated." });
});

app.delete("/api/admin/requests/:jobId", requireAdmin, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadAdminJob(jobId);

  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }

  if (job.runId && Array.isArray(job.files) && job.files.length > 0) {
    const userPaths = getStoragePaths(job.uid);
    for (const fileName of job.files) {
      deleteIfExists(path.join(userPaths.corrected, fileName));
      deleteIfExists(path.join(userPaths.root, `run_${job.runId}`, "output", fileName));
    }
  }

  const ownerRef = {
    uid: job.uid,
    authType: job.authType || null,
    deviceId: job.deviceId || null,
  };

  // Cancel any running worker before clearing its files/state (see /api/job DELETE).
  engineBus.emit(`cmd:${jobId}`, "cancel");

  if (await shouldDeleteUpload(ownerRef, job.uploadName, jobId)) {
    getZipPaths(jobId, job).forEach(filePath => deleteIfExists(filePath));
  }
  deleteIfExists(getOutputPath(jobId, job));

  await removePersistedJob(job);
  delete jobs[jobId];
  emitJobRemoved(job);
  logAdminAction(req, "job.delete", { jobId, uid: job.uid });

  res.json({ ok: true, message: "Job files cleared by admin." });
});

app.post("/api/admin/cleanup", requireAdmin, async (req, res) => {
  // `force` now actually does something. Previously this passed {force:true} to
  // a function that took no arguments, so pressing Cleanup did nothing unless
  // something was already 30 days old.
  const report = await runStorageMaintenance({ force: req.body?.force !== false });
  logAdminAction(req, "storage.cleanup", { force: req.body?.force !== false, reclaimedMB: (report.reclaimedBytes / 1048576).toFixed(1) });
  const mb = (report.reclaimedBytes / 1048576).toFixed(1);
  res.json({
    ok: true,
    report,
    message:
      `Reclaimed ${mb} MB — ${report.sourcesReclaimed} source archive(s), ` +
      `${report.jobsPurged} expired job(s), ${report.orphansRemoved} orphan(s), ` +
      `${report.tempRemoved} temp file(s), ${report.evicted} evicted.`,
  });
});

app.get("/api/admin/storage/policy", requireAdmin, (req, res) => {
  res.json({ ok: true, policy: getRetentionPolicy(), disk: getDiskUsage() });
});

app.put("/api/admin/storage/policy", requireAdmin, (req, res) => {
  logAdminAction(req, "storage.policy.update", { fields: Object.keys(req.body || {}) });
  res.json({ ok: true, policy: setRetentionPolicy(req.body || {}) });
});

// ── Storage inventory actions (used by Files tab) ────────────────────────
app.get("/api/storage/download/:bucket/:filename", requireAuth, async (req, res) => {
  const resolved = resolveOwnedStorageFile(req.user, req.params.bucket, req.params.filename);
  if (!resolved) {
    res.status(400).json({ error: "Invalid storage file." });
    return;
  }

  if (!statIfExists(resolved.filePath)) {
    // Before answering "not found", check whether it was archived to a storage
    // node. A cold file is not missing, and telling a researcher their data is
    // gone when it is simply on a sleeping laptop is the worst possible answer.
    const location = nodeRegistry.getFileLocation(
      fileLocationKey(req.user.uid, req.params.bucket, resolved.filename)
    );

    if (location.type === "node") {
      if (location.nodeOnline) {
        try {
          await restoreFileFromNode(req.user.uid, req.params.bucket, resolved.filename);
        } catch (err) {
          res.status(503).json({
            error: `This file is archived on "${location.nodeName}" and could not be retrieved: ${err.message}`,
            code: "archived_restore_failed",
            nodeName: location.nodeName,
          });
          return;
        }
      } else {
        res.status(503).json({
          error: location.nodeMissing
            ? "This file is archived on a storage node that has been removed."
            : `This file is archived on "${location.nodeName}", which is currently offline. It will be retrievable when that machine reconnects.`,
          code: "archived_node_offline",
          nodeName: location.nodeName,
          archived: true,
        });
        return;
      }
    } else {
      res.status(404).json({ error: "File not found." });
      return;
    }
  }

  // Re-resolve: a restore above will have changed what is on disk.
  const finalResolved = resolveOwnedStorageFile(req.user, req.params.bucket, req.params.filename) || resolved;
  const requestedName = sanitizeAttachmentFilename(req.query.name, finalResolved.filename);
  const sent = sendFileDownload(
    res,
    finalResolved.filePath,
    requestedName,
    finalResolved.contentType || "application/octet-stream"
  );

  if (!sent) {
    res.status(500).json({ error: "Download failed." });
  }
});

app.get("/api/storage/inventory", requireAuth, async (req, res) => {
  try {
    const user = req.user;
    const hydratedJobs = await loadHydratedUserJobsMap(user);
    const files = await buildUserFileInventory(user, hydratedJobs);
    res.json(files);
  } catch (err) {
    console.error("[STORAGE] Inventory failed:", err.message);
    res.status(500).json({ error: "Failed to load inventory." });
  }
});

app.get("/api/storage/preview/:bucket/:filename", requireAuth, async (req, res) => {
  const resolved = resolveOwnedStorageFile(req.user, req.params.bucket, req.params.filename);
  if (!resolved) {
    res.status(400).json({ error: "Invalid storage file." });
    return;
  }

  if (resolved.bucket === "uploads") {
    res.status(400).json({ error: "Preview is only available for CSV files." });
    return;
  }

  if (!statIfExists(resolved.filePath)) {
    res.status(404).json({ error: "File not found." });
    return;
  }

  const previewName = sanitizeAttachmentFilename(req.query.name, resolved.filename);

  try {
    const sent = await sendCsvPreview(
      res,
      resolved.filePath,
      previewName,
      getPreviewRowLimit(req.query.rows)
    );
    if (!sent) {
      res.status(404).json({ error: "File not found." });
    }
  } catch (err) {
    console.error("Storage preview failed:", err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: "Preview failed." });
    }
  }
});

// Dataset file download route (for files in datasets folder)
app.get("/api/storage/download/datasets/:datasetId/:folder/:filename", requireAuth, async (req, res) => {
  const { datasetId, folder, filename } = req.params;

  // Validate datasetId format
  const safeDatasetId = sanitizeDatasetId(datasetId);
  if (!safeDatasetId) {
    res.status(400).json({ error: "Invalid dataset ID format." });
    return;
  }

  // Validate folder is one of source/processed/corrections
  if (!["source", "processed", "corrections"].includes(folder)) {
    res.status(400).json({ error: "Invalid dataset folder." });
    return;
  }

  // Validate filename doesn't contain path traversal
  if (!isSafePathComponent(filename)) {
    res.status(400).json({ error: "Invalid filename." });
    return;
  }

  const validExt = folder === "source" ? [".zip"] : [".csv"];
  const ext = path.extname(filename).toLowerCase();
  if (!validExt.includes(ext)) {
    res.status(400).json({ error: "Invalid file type for this folder." });
    return;
  }

  const datasetPaths = getDatasetPaths(req.user.uid, safeDatasetId);
  if (!datasetPaths) {
    res.status(400).json({ error: "Invalid dataset." });
    return;
  }

  const filePath = path.join(datasetPaths[folder], filename);
  if (!statIfExists(filePath)) {
    res.status(404).json({ error: "File not found." });
    return;
  }

  const requestedName = sanitizeAttachmentFilename(req.query.name, filename);
  const contentType = folder === "source" ? "application/zip" : "text/csv; charset=utf-8";

  const sent = sendFileDownload(res, filePath, requestedName, contentType);
  if (!sent) {
    res.status(500).json({ error: "Download failed." });
  }
});

// Dataset file preview route (for CSV files in processed/corrections)
app.get("/api/storage/preview/datasets/:datasetId/:folder/:filename", requireAuth, async (req, res) => {
  const { datasetId, folder, filename } = req.params;

  // Validate datasetId format
  const safeDatasetId = sanitizeDatasetId(datasetId);
  if (!safeDatasetId) {
    res.status(400).json({ error: "Invalid dataset ID format." });
    return;
  }

  // Validate filename doesn't contain path traversal
  if (!isSafePathComponent(filename)) {
    res.status(400).json({ error: "Invalid filename." });
    return;
  }

  if (!["processed", "corrections"].includes(folder)) {
    res.status(400).json({ error: "Preview is only available for CSV files." });
    return;
  }

  const ext = path.extname(filename).toLowerCase();
  if (ext !== ".csv") {
    res.status(400).json({ error: "Preview is only available for CSV files." });
    return;
  }

  const datasetPaths = getDatasetPaths(req.user.uid, safeDatasetId);
  if (!datasetPaths) {
    res.status(400).json({ error: "Invalid dataset." });
    return;
  }

  const filePath = path.join(datasetPaths[folder], filename);
  if (!statIfExists(filePath)) {
    res.status(404).json({ error: "File not found." });
    return;
  }

  const previewName = sanitizeAttachmentFilename(req.query.name, filename);

  try {
    const sent = await sendCsvPreview(res, filePath, previewName, getPreviewRowLimit(req.query.rows));
    if (!sent) {
      res.status(404).json({ error: "File not found." });
    }
  } catch (err) {
    console.error("Dataset preview failed:", err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: "Preview failed." });
    }
  }
});

app.delete("/api/storage/:bucket/:filename", requireAuth, async (req, res) => {
  const resolved = resolveOwnedStorageFile(req.user, req.params.bucket, req.params.filename);
  if (!resolved) {
    res.status(400).json({ error: "Invalid storage file." });
    return;
  }

  // In S3 mode files live in the bucket, not on disk — skip the local stat check.
  const localExists = !!statIfExists(resolved.filePath);
  if (!localExists && !fileBackend?.isS3) {
    res.status(404).json({ error: "File not found." });
    return;
  }

  const hydratedJobs = await loadHydratedUserJobsMap(req.user);
  const relatedJobs = getRelatedStorageJobs(resolved.bucket, resolved.filename, hydratedJobs);
  if (
    resolved.bucket === "uploads" &&
    relatedJobs.some((job) => ["queued", "peeking", "converting"].includes(job.status))
  ) {
    res.status(409).json({
      error: "This ZIP is currently in use by an active request. Cancel or finish that request first.",
    });
    return;
  }

  // Delete from S3 first; only then remove any local copy and sync job state.
  try {
    await deleteRemoteObject(resolved.filePath);
  } catch (err) {
    console.error(`[S3] Storage file delete failed (${resolved.filePath}): ${err.message}`);
    res.status(500).json({ error: "Failed to delete the stored file. Please try again." });
    return;
  }
  deleteIfExists(resolved.filePath);

  if (resolved.bucket === "corrected") {
    for (const job of relatedJobs) {
      if (!job.runId) continue;
      const tempCopy = path.join(getStoragePaths(req.user.uid).root, `run_${job.runId}`, "output", resolved.filename);
      deleteIfExists(tempCopy);
    }
  }

  await syncDeletedStorageFile(req.user, resolved.bucket, resolved.filename, hydratedJobs);

  res.json({
    ok: true,
    removed: {
      bucket: resolved.bucket,
      filename: sanitizeAttachmentFilename(req.query.name, resolved.filename),
    },
  });
});

// ── Dataset Management API ─────────────────────────────────────────────────
// New file management system with relationship tracking and cascade delete

// List all datasets for user
app.get("/api/datasets", requireAuth, async (req, res) => {
  try {
    const datasets = await listDatasets(req.user.uid);
    res.json({ ok: true, datasets });
  } catch (err) {
    console.error("Failed to list datasets:", err.message);
    res.status(500).json({ error: "Failed to list datasets." });
  }
});

// Get dataset details with file relationships
app.get("/api/datasets/:datasetId", requireAuth, async (req, res) => {
  const { datasetId } = req.params;
  const safeDatasetId = sanitizeDatasetId(datasetId);
  if (!safeDatasetId) {
    res.status(400).json({ error: "Invalid dataset ID format." });
    return;
  }

  const userPaths = getStoragePaths(req.user.uid);
  const metaPath = path.join(userPaths.datasets, safeDatasetId, "meta.json");

  let meta = null;
  if (fs.existsSync(metaPath)) {
    try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch { /* fall through */ }
  }
  if (!meta) {
    meta = await readDatasetMetaFromFirebase(req.user.uid, safeDatasetId);
  }
  if (!meta) {
    res.status(404).json({ error: "Dataset not found." });
    return;
  }

  try {
    const getFileDetails = (dir, files) => {
      if (!files || !Array.isArray(files) || !fs.existsSync(dir)) return [];
      return files.map(f => {
        if (!f || typeof f !== "string") return null;
        const filePath = path.join(dir, f);
        try {
          if (!fs.existsSync(filePath)) return null;
          const stat = fs.statSync(filePath);
          return { name: f, size: stat.size, modified: stat.mtimeMs };
        } catch (err) {
          console.error(`[DATASET] Failed to get file details for ${f}:`, err.message);
          return null;
        }
      }).filter(Boolean);
    };

    res.json({
      ok: true,
      dataset: {
        id: meta.id,
        name: meta.name,
        createdAt: meta.createdAt,
        updatedAt: meta.updatedAt,
        sourceFile: meta.sourceFile,
        sourceFiles: getFileDetails(path.join(userPaths.datasets, safeDatasetId, "source"), meta.files?.source),
        processedFiles: getFileDetails(path.join(userPaths.datasets, safeDatasetId, "processed"), meta.files?.processed),
        correctionFiles: getFileDetails(path.join(userPaths.datasets, safeDatasetId, "corrections"), meta.files?.corrections),
        relationships: meta.relationships
      }
    });
  } catch (err) {
    console.error("Failed to get dataset:", err.message);
    res.status(500).json({ error: "Failed to get dataset details." });
  }
});

// Delete entire dataset (cascade delete - removes source + all derived files)
app.delete("/api/datasets/:datasetId", requireAuth, async (req, res) => {
  const { datasetId } = req.params;
  const safeDatasetId = sanitizeDatasetId(datasetId);
  if (!safeDatasetId) {
    res.status(400).json({ error: "Invalid dataset ID format." });
    return;
  }

  const result = await deleteDataset(req.user.uid, safeDatasetId);

  // A storage failure returns { success, error }; a missing dataset returns false.
  if (result === false) {
    res.status(404).json({ error: "Dataset not found or already deleted." });
    return;
  }
  if (!result.success) {
    res.status(500).json({ error: result.error || "Failed to delete the dataset." });
    return;
  }

  res.json({ ok: true, message: "Dataset deleted (all files removed)." });
});

// Delete source file from dataset (cascade deletes all corrections)
app.delete("/api/datasets/:datasetId/source", requireAuth, async (req, res) => {
  const { datasetId } = req.params;
  const safeDatasetId = sanitizeDatasetId(datasetId);
  if (!safeDatasetId) {
    res.status(400).json({ error: "Invalid dataset ID format." });
    return;
  }

  const result = await deleteSourceFromDataset(req.user.uid, safeDatasetId);
  if (!result.success) {
    // 404 = nothing to delete; 500 = storage delete failed, files still present.
    res.status(result.error?.includes("Failed to delete") ? 500 : 404)
      .json({ error: result.error || "Dataset not found." });
    return;
  }

  res.json({
    ok: true,
    message: "Source file deleted. All derived files also removed.",
    deletedFiles: result.deletedFiles
  });
});

// Delete an individual file from a dataset (processed or correction)
app.delete("/api/datasets/:datasetId/files/:subfolder/:filename", requireAuth, async (req, res) => {
  const { datasetId, subfolder, filename } = req.params;
  const safeDatasetId = sanitizeDatasetId(datasetId);
  if (!safeDatasetId) {
    res.status(400).json({ error: "Invalid dataset ID format." });
    return;
  }

  const result = await deleteDatasetFile(req.user.uid, safeDatasetId, subfolder, filename);
  if (!result.success) {
    // 404 = nothing to delete; 500 = storage delete failed, file still present.
    res.status(result.error?.includes("Failed to delete") ? 500 : 404)
      .json({ error: result.error });
    return;
  }

  res.json({ ok: true, message: `File deleted: ${result.deletedFile}` });
});


// Add processed file to dataset
app.post("/api/datasets/:datasetId/processed", requireAuth, async (req, res) => {
  const { datasetId } = req.params;
  const safeDatasetId = sanitizeDatasetId(datasetId);
  if (!safeDatasetId) {
    res.status(400).json({ error: "Invalid dataset ID format." });
    return;
  }

  const { filename } = req.body;
  if (!filename) {
    res.status(400).json({ error: "Filename required." });
    return;
  }

  // Validate filename doesn't contain path traversal
  if (!isSafePathComponent(filename)) {
    res.status(400).json({ error: "Invalid filename." });
    return;
  }

  const meta = await addFileToDataset(req.user.uid, safeDatasetId, "processed", filename);
  if (!meta) {
    res.status(404).json({ error: "Dataset not found." });
    return;
  }

  res.json({ ok: true, message: "File added to dataset.", meta });
});

// Add correction file to dataset
app.post("/api/datasets/:datasetId/corrections", requireAuth, async (req, res) => {
  const { datasetId } = req.params;
  const safeDatasetId = sanitizeDatasetId(datasetId);
  if (!safeDatasetId) {
    res.status(400).json({ error: "Invalid dataset ID format." });
    return;
  }

  const { filename } = req.body;
  if (!filename) {
    res.status(400).json({ error: "Filename required." });
    return;
  }

  // Validate filename doesn't contain path traversal
  if (!isSafePathComponent(filename)) {
    res.status(400).json({ error: "Invalid filename." });
    return;
  }

  const meta = await addFileToDataset(req.user.uid, safeDatasetId, "corrections", filename);
  if (!meta) {
    res.status(404).json({ error: "Dataset not found." });
    return;
  }

  res.json({ ok: true, message: "Correction file added to dataset.", meta });
});

// ── Delete one job ────────────────────────────────────────────────────────
app.delete("/api/job/:jobId", requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadOwnedJob(req.user, jobId);

  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  if (job.runId && Array.isArray(job.files) && job.files.length > 0) {
    const userPaths = getStoragePaths(req.user.uid);
    for (const fileName of job.files) {
      deleteIfExists(path.join(userPaths.corrected, fileName));
      deleteIfExists(path.join(userPaths.root, `run_${job.runId}`, "output", fileName));
    }
  }

  // Stop any running worker BEFORE removing files/state. Without this the worker
  // keeps executing and re-writes its just-deleted output back to disk as an
  // orphan (consuming quota), while its event handlers no-op on the missing job.
  engineBus.emit(`cmd:${jobId}`, "cancel");

  if (await shouldDeleteUpload(req.user, job.uploadName, jobId)) {
    getZipPaths(jobId, job).forEach(p => deleteIfExists(p));
  }
  deleteIfExists(getOutputPath(jobId, job));

  await removePersistedJob(job);
  delete jobs[jobId];
  emitJobRemoved(job);

  res.json({ success: true, message: "Job files cleared from disk." });
});

// ── Cleanup current user's storage ────────────────────────────────────────
app.post("/api/cleanup", requireAuth, async (req, res) => {
  const payload = await buildUserDashboardPayload(req.user);
  const userPaths = getStoragePaths(req.user.uid);
  let removedFiles = 0;

  for (const file of payload.files) {
    const resolved = resolveOwnedStorageFile(req.user, file.bucket, file.storageName);
    if (!resolved) continue;
    if (statIfExists(resolved.filePath)) {
      deleteIfExists(resolved.filePath);
      removedFiles += 1;
    }
  }

  const rootEntries = fs.readdirSync(userPaths.root, { withFileTypes: true });
  for (const entry of rootEntries) {
    if (entry.isDirectory() && entry.name.startsWith("run_")) {
      fs.rmSync(path.join(userPaths.root, entry.name), { recursive: true, force: true });
    }
  }

  const allJobs = await listUserJobs(req.user);
  for (const [jobId, jobLike] of Object.entries(allJobs)) {
    const job = getUserJobSnapshot(req.user, jobId, jobLike);
    // Cancel any running worker first so it doesn't re-create files we just cleared.
    engineBus.emit(`cmd:${jobId}`, "cancel");
    await removePersistedJob(job);
    delete jobs[jobId];
    emitJobRemoved(job);
  }

  if (fileBackend?.isS3) void fileBackend.deletePrefix(fileBackend.toKey(userPaths.root));

  if (FIREBASE_ADMIN_READY) {
    void enqueueFirebaseMirror(() => db.ref(`datasets/${req.user.uid}`).remove(), "cleanup-datasets");
    void enqueueFirebaseMirror(() => db.ref(`regions/${req.user.uid}`).remove(), "cleanup-regions");
  }

  res.json({
    ok: true,
    message: "Your storage was cleared successfully.",
    removed: removedFiles,
  });
});

// ── Research Profile API ───────────────────────────────────────────────────
app.get("/api/profile", requireAuth, async (req, res) => {
  try {
    const profile = await loadUserProfileRecord(req.user);
    const policy = getUserPolicySnapshot(req.user);
    res.json({ ok: true, profile, policy });
  } catch (err) {
    console.error("Failed to load profile:", err.message);
    res.status(500).json({ error: "Failed to load your research profile." });
  }
});

app.put("/api/profile", requireAuth, async (req, res) => {
  try {
    const profile = await persistUserProfileRecord(req.user, req.body || {});
    const policy = getUserPolicySnapshot(req.user);
    res.json({ ok: true, profile, policy });
  } catch (err) {
    console.error("Failed to save profile:", err.message);
    res.status(500).json({ error: "Failed to save your research profile." });
  }
});

// ── Copernicus (CDS) credentials ──────────────────────────────────────────
// The token is write-only from the client's perspective: it can be set and
// cleared, but no route ever returns it. `last4` exists so the user can tell
// which token is on file without the server having to hand it back.

app.get("/api/credentials/cds", requireAuth, async (req, res) => {
  const record = (await readCredentials(req.user.uid)).cds;
  const usable = Boolean(record) && (await getCdsToken(req.user.uid, req.session)) !== null;
  res.json({
    ok: true,
    hasToken: usable,
    last4: usable ? record.last4 || null : null,
    updatedAt: usable ? record.updatedAt || null : null,
    stale: Boolean(record) && !usable,
  });
});

app.put("/api/credentials/cds", requireAuth, async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  if (!token) {
    res.status(400).json({ error: "A Copernicus personal access token is required." });
    return;
  }
  if (token.length > 512) {
    res.status(400).json({ error: "That does not look like a CDS token (too long)." });
    return;
  }
  try {
    await setCdsToken(req.user.uid, token, req.session);
    // Deliberately no token echo, not even truncated beyond last4.
    res.json({ ok: true, hasToken: true, last4: token.slice(-4) });
  } catch (err) {
    log.system.error(`[CREDENTIALS] Failed to store CDS token: ${err.message}`);
    res.status(500).json({ error: "Could not save your Copernicus token." });
  }
});

app.delete("/api/credentials/cds", requireAuth, async (req, res) => {
  try {
    await clearCdsToken(req.user.uid, req.session);
    res.json({ ok: true, hasToken: false });
  } catch (err) {
    log.system.error(`[CREDENTIALS] Failed to clear CDS token: ${err.message}`);
    res.status(500).json({ error: "Could not remove your Copernicus token." });
  }
});

// ── Google Earth Engine — per-user OAuth flow ─────────────────────────────
// Users can provide their own GEE OAuth credentials via web consent flow
// The server uses a service account as fallback.

// GEE OAuth configuration from environment (already defined above)
const GEE_AUTH_URI = "https://accounts.google.com/o/oauth2/auth";
const GEE_TOKEN_URI = "https://oauth2.googleapis.com/token";

// ─── GEE OAuth Redirect (start OAuth flow) ────────────────────────────────
app.get("/api/credentials/gee/oauth/start", requireAuth, (req, res) => {
  if (!GEE_CLIENT_ID || !GEE_CLIENT_SECRET || !GEE_REDIRECT_URI) {
    return res.status(500).json({
      error: "GEE OAuth not configured. Please contact the administrator.",
    });
  }

  // Generate state for CSRF protection
  const state = crypto.randomBytes(16).toString("hex");
  req.session.geeOAuthState = state;
  req.session.geeUserId = req.user.uid;

  const params = new URLSearchParams({
    client_id: GEE_CLIENT_ID,
    redirect_uri: GEE_REDIRECT_URI,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/earthengine",
    access_type: "offline",
    prompt: "consent",
    state: state,
  });

  res.json({ url: `${GEE_AUTH_URI}?${params.toString()}` });
});

// ─── GEE OAuth Callback (handle OAuth response) ───────────────────────────
// This exchanges the authorization code for tokens, then calls Python to
// authenticate with Earth Engine using ee.Authenticate() which saves the
// credentials to ~/.config/earthengine/credentials for that user.
app.get("/api/credentials/gee/oauth/callback", async (req, res) => {
  // Validate state
  const state = req.query.state;
  const sessionState = req.session.geeOAuthState;
  if (!state || !sessionState || state !== sessionState) {
    return res.status(400).json({ error: "Invalid OAuth state (CSRF protection)" });
  }

  const userId = req.session.geeUserId;
  if (!userId) {
    return res.status(400).json({ error: "No user session found" });
  }

  const code = req.query.code;
  if (!code) {
    return res.status(400).json({ error: "No authorization code received" });
  }

  try {
    // Exchange authorization code for tokens
    const response = await fetch(GEE_TOKEN_URI, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: code,
        client_id: GEE_CLIENT_ID,
        client_secret: GEE_CLIENT_SECRET,
        redirect_uri: GEE_REDIRECT_URI,
        grant_type: "authorization_code",
      }),
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.error_description || errData.error || "Token exchange failed");
    }

    const tokens = await response.json();

    // Store the tokens for future use (refresh for long-lived sessions)
    await storeGeeCredentials(userId, GEE_CLIENT_ID, GEE_CLIENT_SECRET, tokens.refresh_token);

    // Now call Python to authenticate with Earth Engine
    // This saves credentials to ~/.config/earthengine/credentials for this user
    const authResult = await runGeeAuthenticate(userId, GEE_CLIENT_ID, GEE_CLIENT_SECRET, tokens.refresh_token);

    // Delete session state
    delete req.session.geeOAuthState;
    delete req.session.geeUserId;

    if (authResult.success) {
      res.redirect("/dashboard?tab=settings#credentials&gee=connected");
    } else {
      console.error(`[GEE OAuth] Authentication failed: ${authResult.error}`);
      res.redirect("/dashboard?tab=settings&gee=error");
    }
  } catch (err) {
    console.error(`[GEE OAuth] Callback error: ${err.message}`);
    res.redirect("/dashboard?tab=settings&gee=error");
  }
});

// ─── Run GEE Authenticate (Python) ────────────────────────────────────────
// Calls Python to run ee.Authenticate() which saves credentials to disk.
async function runGeeAuthenticate(userId, clientId, clientSecret, refreshToken) {
  const { spawnSync } = await import("child_process");
  const path = await import("path");

  const authScript = path.join(ROOT, "python", "gee_auth.py");

  if (!fs.existsSync(authScript)) {
    return { success: false, error: "gee_auth.py script not found" };
  }

  const result = spawnSync(
    PYTHON_BIN,
    [authScript, userId, clientId, clientSecret, refreshToken],
    { env: { ...process.env, HOME: os.homedir() } }
  );

  if (result.error) {
    return { success: false, error: result.error.message };
  }
  if (result.status !== 0) {
    return { success: false, error: result.stderr ? result.stderr.toString() : "Python exited with error" };
  }

  return { success: true };
}

// ─── GEE OAuth status/check ───────────────────────────────────────────────
app.get("/api/credentials/gee", requireAuth, async (req, res) => {
  const configured = Boolean(serviceAccount?.client_email && serviceAccount?.private_key);
  const record = await readCredentials(req.user.uid);
  const hasUserCredentials = Boolean(
    record?.gee?.clientId &&
    record?.gee?.clientSecret &&
    record?.gee?.refreshToken
  );

  res.json({
    ok: true,
    connected: configured,
    project: configured ? FIREBASE_PROJECT_ID : null,
    serverManaged: true,
    userCredentials: hasUserCredentials,
    hasOAuthConfig: Boolean(GEE_CLIENT_ID && GEE_CLIENT_SECRET && GEE_REDIRECT_URI),
  });
});

app.put("/api/credentials/gee", requireAuth, async (req, res) => {
  const { clientId, clientSecret, refreshToken, project, asset } = req.body || {};

  // Check if user already has OAuth tokens stored (from OAuth callback)
  const existing = await readCredentials(req.user.uid);
  const hasStoredTokens = Boolean(
    existing?.gee?.clientId &&
    existing?.gee?.clientSecret &&
    existing?.gee?.refreshToken
  );

  // If no tokens stored yet, require clientId/clientSecret/refreshToken
  if (!hasStoredTokens && (!clientId || !clientSecret || !refreshToken)) {
    res.status(400).json({
      error: "GEE OAuth credentials required. Please provide clientId, clientSecret, and refreshToken, or connect via OAuth first."
    });
    return;
  }

  // Validate project ID format
  if (!project || !/^[a-z][a-z0-9-]*$/i.test(project)) {
    res.status(400).json({
      error: "Invalid GEE Project ID. Must be a valid Google Cloud project ID (alphanumeric, hyphens allowed)."
    });
    return;
  }

  // Validate asset path format: projects/PROJECT/assets/ASSET
  if (!asset || !/^projects\/[^\/]+\/assets\/.+$/.test(asset)) {
    res.status(400).json({
      error: "Invalid GEE Asset Path. Must follow format: projects/PROJECT/assets/ASSET"
    });
    return;
  }

  if (clientId?.length > 512 || clientSecret?.length > 512 || refreshToken?.length > 2048) {
    res.status(400).json({
      error: "Invalid credentials format."
    });
    return;
  }

  try {
    // Use stored tokens or provided tokens
    const finalClientId = clientId || existing.gee.clientId;
    const finalClientSecret = clientSecret || existing.gee.clientSecret;
    const finalRefreshToken = refreshToken || existing.gee.refreshToken;
    // Store user GEE credentials (encrypted)
    await storeGeeCredentials(req.user.uid, finalClientId, finalClientSecret, finalRefreshToken, project, asset);
    res.json({
      ok: true,
      userCredentials: true,
      message: "GEE credentials saved successfully."
    });
  } catch (err) {
    log.system.error(`[CREDENTIALS] Failed to store GEE credentials: ${err.message}`);
    res.status(500).json({ error: "Could not save your GEE credentials." });
  }
});

app.delete("/api/credentials/gee", requireAuth, async (req, res) => {
  try {
    await clearGeeCredentials(req.user.uid);
    res.json({ ok: true, userCredentials: false });
  } catch (err) {
    log.system.error(`[CREDENTIALS] Failed to clear GEE credentials: ${err.message}`);
    res.status(500).json({ error: "Could not remove your GEE credentials." });
  }
});

// ── GEE Project/Asset Validation Endpoint ───────────────────────────────────
app.post("/api/credentials/gee/validate", requireAuth, async (req, res) => {
  const { project, asset } = req.body || {};

  if (!project || !asset) {
    return res.json({ valid: false, error: "Project and Asset are required." });
  }

  // Basic format validation for Project ID and Asset Path
  if (!/^[a-z][a-z0-9-]*$/i.test(project)) {
    return res.json({ valid: false, error: "Invalid Project ID format. Must be alphanumeric with hyphens." });
  }

  if (!/^projects\/[^\/]+\/assets\/.+$/.test(asset)) {
    return res.json({ valid: false, error: "Invalid Asset Path format. Must be: projects/PROJECT/assets/ASSET" });
  }

  // Credentials are stored via OAuth flow which already validates them
  // This endpoint just checks the format of user inputs
  res.json({ valid: true, message: "Project and Asset path formats are valid." });
});

// ── Node job data transfer ────────────────────────────────────────────────
// Authenticated by a signed, short-lived, per-job/per-node/per-purpose token
// rather than a user session: the caller is an agent process, not a browser,
// and its access is scoped to exactly the one job it was handed.

app.get("/api/node/job/:jobId/input/:index", (req, res) => {
  const { jobId, index } = req.params;
  const nodeId = String(req.query.node || "");

  if (!verifyNodeJobToken(jobId, nodeId, "input", req.query.token)) {
    res.status(403).json({ error: "Invalid or expired node token." });
    return;
  }

  const job = jobs[jobId];
  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  const zipPaths = getZipPaths(jobId, job);
  const filePath = zipPaths[Number(index)];
  if (!filePath || !statIfExists(filePath)) {
    res.status(404).json({ error: "Input not found." });
    return;
  }

  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Length", statIfExists(filePath).size);
  fs.createReadStream(filePath).pipe(res);
});

app.post("/api/node/job/:jobId/output", (req, res) => {
  const { jobId } = req.params;
  const nodeId = String(req.query.node || "");

  if (!verifyNodeJobToken(jobId, nodeId, "output", req.query.token)) {
    res.status(403).json({ error: "Invalid or expired node token." });
    return;
  }

  // The destination is chosen by US when the job was dispatched, never by the
  // uploader — otherwise a node could write anywhere on the volume.
  const pending = pendingRemoteOutputs.get(jobId);
  if (!pending || pending.nodeId !== nodeId) {
    res.status(409).json({ error: "No output expected for this job." });
    return;
  }

  // The worker produces gzip; store it under the compressed name so
  // resolveStoredFile() finds it exactly as it would a local run.
  const target = pending.localPath.endsWith(GZ_SUFFIX)
    ? pending.localPath
    : pending.localPath + GZ_SUFFIX;

  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  } catch { /* directory may already exist */ }

  const sink = fs.createWriteStream(target);
  req.pipe(sink);
  sink.on("finish", () => res.json({ ok: true, bytes: statIfExists(target)?.size || 0 }));
  sink.on("error", (err) => {
    log.system.error(`[NODE] Output write failed for ${jobId}: ${err.message}`);
    if (!res.headersSent) res.status(500).json({ error: "Could not store node output." });
  });
});

// ── Cold tier: archive to and restore from storage nodes ──────────────────
// The VPS keeps every file's METADATA regardless of where the bytes are, so the
// Files list is always complete. A cold file whose node is offline produces an
// explicit "archived, node offline" state — never a bare 404, which reads to a
// researcher as data loss.

function fileLocationKey(uid, bucket, filename) {
  return `${uid}/${bucket}/${filename}`;
}

/** Ask a node to pull a file and hold it; on success the local copy is dropped. */
function archiveFileToNode(uid, bucket, filename, nodeId) {
  return new Promise((resolve, reject) => {
    const socketId = nodeRegistry.getSocketId(nodeId);
    if (!socketId) return reject(new Error("Storage node is not connected."));

    const paths = getStoragePaths(uid);
    const bucketConfig = getStorageBucketConfig(bucket);
    if (!paths || !bucketConfig) return reject(new Error("Unknown storage bucket."));

    const requested = path.join(paths[bucketConfig.dirKey], filename);
    const filePath = resolveStoredFile(requested);
    if (!filePath) return reject(new Error("File not found on this server."));

    const key = fileLocationKey(uid, bucket, filename);
    const transferId = `arch_${randomBytes(8).toString("hex")}`;
    const token = generateNodeJobToken(transferId, nodeId, "input");

    const timer = setTimeout(() => {
      agentNamespace.off(`archive:${transferId}`, onDone);
      pendingArchiveReads.delete(transferId);
      reject(new Error("Storage node did not confirm the transfer in time."));
    }, 10 * 60 * 1000);

    function onDone(payload) {
      clearTimeout(timer);
      agentNamespace.off(`archive:${transferId}`, onDone);
      pendingArchiveReads.delete(transferId);
      if (!payload?.ok) return reject(new Error(payload?.error || "Node refused the file."));

      // Only now is the local copy removed. Deleting before the node confirms
      // would risk destroying the only copy if the transfer failed.
      const size = statIfExists(filePath)?.size || 0;
      deleteIfExists(filePath);
      nodeRegistry.setFileLocation(key, { type: "node", nodeId, storedAs: path.basename(filePath), bytes: size });
      resolve({ key, nodeId, bytes: size });
    }

    agentNamespace.on(`archive:${transferId}`, onDone);
    pendingArchiveReads.set(transferId, { filePath, nodeId });
    agentNamespace.to(socketId).emit("store_file", {
      transferId,
      key,
      name: path.basename(filePath),
      url: `${PUBLIC_BASE_URL}/api/node/archive/${transferId}/read?node=${encodeURIComponent(nodeId)}&token=${encodeURIComponent(token)}`,
    });
  });
}

/** Ask a node to send a cold file back; it becomes local again. */
function restoreFileFromNode(uid, bucket, filename) {
  return new Promise((resolve, reject) => {
    const key = fileLocationKey(uid, bucket, filename);
    const loc = nodeRegistry.getFileLocation(key);
    if (loc.type !== "node") return reject(new Error("File is not archived."));
    if (loc.nodeMissing) return reject(new Error(`The storage node holding this file has been removed.`));
    if (!loc.nodeOnline) return reject(new Error(`Storage node "${loc.nodeName}" is offline.`));

    const socketId = nodeRegistry.getSocketId(loc.nodeId);
    if (!socketId) return reject(new Error(`Storage node "${loc.nodeName}" is offline.`));

    const paths = getStoragePaths(uid);
    const bucketConfig = getStorageBucketConfig(bucket);
    const target = path.join(paths[bucketConfig.dirKey], loc.storedAs || filename);

    const transferId = `rest_${randomBytes(8).toString("hex")}`;
    const token = generateNodeJobToken(transferId, loc.nodeId, "output");

    const timer = setTimeout(() => {
      agentNamespace.off(`restore:${transferId}`, onDone);
      pendingRestoreWrites.delete(transferId);
      reject(new Error("Storage node did not return the file in time."));
    }, 10 * 60 * 1000);

    function onDone(payload) {
      clearTimeout(timer);
      agentNamespace.off(`restore:${transferId}`, onDone);
      pendingRestoreWrites.delete(transferId);
      if (!payload?.ok) return reject(new Error(payload?.error || "Node could not return the file."));
      nodeRegistry.setFileLocation(key, { type: "local" });
      resolve({ key, path: target });
    }

    agentNamespace.on(`restore:${transferId}`, onDone);
    pendingRestoreWrites.set(transferId, { target, nodeId: loc.nodeId });
    agentNamespace.to(socketId).emit("fetch_file", {
      transferId,
      key,
      url: `${PUBLIC_BASE_URL}/api/node/archive/${transferId}/write?node=${encodeURIComponent(loc.nodeId)}&token=${encodeURIComponent(token)}`,
    });
  });
}

const pendingArchiveReads = new Map();
const pendingRestoreWrites = new Map();

// Node pulls the bytes it is being asked to archive.
app.get("/api/node/archive/:transferId/read", (req, res) => {
  const { transferId } = req.params;
  const nodeId = String(req.query.node || "");
  if (!verifyNodeJobToken(transferId, nodeId, "input", req.query.token)) {
    return res.status(403).json({ error: "Invalid or expired node token." });
  }
  const pending = pendingArchiveReads.get(transferId);
  if (!pending || pending.nodeId !== nodeId) return res.status(409).json({ error: "No such transfer." });
  if (!statIfExists(pending.filePath)) return res.status(404).json({ error: "File missing." });

  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Length", statIfExists(pending.filePath).size);
  fs.createReadStream(pending.filePath).pipe(res);
});

// Node pushes a restored file back.
app.post("/api/node/archive/:transferId/write", (req, res) => {
  const { transferId } = req.params;
  const nodeId = String(req.query.node || "");
  if (!verifyNodeJobToken(transferId, nodeId, "output", req.query.token)) {
    return res.status(403).json({ error: "Invalid or expired node token." });
  }
  const pending = pendingRestoreWrites.get(transferId);
  if (!pending || pending.nodeId !== nodeId) return res.status(409).json({ error: "No such transfer." });

  try { fs.mkdirSync(path.dirname(pending.target), { recursive: true }); } catch { /* exists */ }
  const sink = fs.createWriteStream(pending.target);
  req.pipe(sink);
  sink.on("finish", () => res.json({ ok: true, bytes: statIfExists(pending.target)?.size || 0 }));
  sink.on("error", (err) => {
    log.system.error(`[COLD] Restore write failed: ${err.message}`);
    if (!res.headersSent) res.status(500).json({ error: "Could not write restored file." });
  });
});

app.post("/api/storage/restore/:bucket/:filename", requireAuth, async (req, res) => {
  const { bucket, filename } = req.params;
  try {
    await restoreFileFromNode(req.user.uid, bucket, decodeStorageFilename(filename));
    res.json({ ok: true, restored: true });
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

app.get("/api/admin/storage/locations", requireAdmin, (req, res) => {
  res.json({ ok: true, locations: nodeRegistry.listFileLocations() });
});

app.post("/api/admin/storage/archive", requireAdmin, async (req, res) => {
  const { uid, bucket, filename } = req.body || {};
  const nodeId = req.body?.nodeId || nodeRegistry.chooseStorageNode();
  if (!uid || !bucket || !filename) return res.status(400).json({ error: "uid, bucket and filename are required." });
  if (!nodeId) return res.status(409).json({ error: "No storage node is online." });
  try {
    res.json({ ok: true, result: await archiveFileToNode(uid, bucket, filename, nodeId) });
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

// ── Admin: node management ────────────────────────────────────────────────

app.get("/api/admin/nodes", requireAdmin, (req, res) => {
  res.json({
    ok: true,
    nodes: nodeRegistry.listNodes(),
    policy: nodeRegistry.getPolicy(),
    // Surfaced so the panel can explain why dispatch is off rather than just
    // showing nodes that never receive work.
    publicBaseUrl: PUBLIC_BASE_URL || null,
    dispatchReady: Boolean(PUBLIC_BASE_URL),
  });
});

app.post("/api/admin/nodes", requireAdmin, (req, res) => {
  const { node, token } = nodeRegistry.createNode({
    name: req.body?.name,
    roles: req.body?.roles,
    concurrency: req.body?.concurrency,
    allowCustomModules: req.body?.allowCustomModules,
  });
  logAdminAction(req, "node.create", { name: req.body?.name });
  res.json({ ok: true, node, token, tokenShownOnce: true });
});

app.put("/api/admin/nodes/:nodeId", requireAdmin, (req, res) => {
  const updated = nodeRegistry.updateNode(req.params.nodeId, req.body || {});
  if (!updated) {
    res.status(404).json({ error: "Node not found." });
    return;
  }
  logAdminAction(req, "node.update", { nodeId: req.params.nodeId });
  res.json({ ok: true, node: updated });
});

app.delete("/api/admin/nodes/:nodeId", requireAdmin, (req, res) => {
  const socketId = nodeRegistry.getSocketId(req.params.nodeId);
  if (!nodeRegistry.deleteNode(req.params.nodeId)) {
    res.status(404).json({ error: "Node not found." });
    return;
  }
  if (socketId) agentNamespace.sockets.get(socketId)?.disconnect(true);
  logAdminAction(req, "node.delete", { nodeId: req.params.nodeId });
  res.json({ ok: true });
});

app.put("/api/admin/nodes-policy", requireAdmin, (req, res) => {
  logAdminAction(req, "node.policy.update", { fields: Object.keys(req.body || {}) });
  res.json({ ok: true, policy: nodeRegistry.setPolicy(req.body || {}) });
});

app.get("/api/membership/catalog", (req, res) => {
  res.json({
    ok: true,
    plans: buildPublicMembershipCatalog(),
    config: getMembershipConfig(),
    sources: DATA_SOURCE_REGISTRY,
  });
});

app.get("/api/membership/status", requireAuth, async (req, res) => {
  try {
    const profile = await loadUserProfileRecord(req.user);
    const policy = getUserPolicySnapshot(req.user);
    const requests = listMembershipRequestsForUser(req.user.uid).map(serializeMembershipRequestForClient);
    res.json({
      ok: true,
      profile,
      policy,
      plans: buildPublicMembershipCatalog(),
      requests,
      activeRequest: requests.find(request => request.status === "PENDING") || requests[0] || null,
      config: getMembershipConfig(),
    });
  } catch (err) {
    res.status(500).json({ error: safeErrorMessage(err, "Failed to load membership status.") });
  }
});

app.post("/api/membership/request", requireAuth, async (req, res) => {
  try {
    const request = await createMembershipRequest(req.user, req.body || {});
    const policy = getUserPolicySnapshot(req.user);
    const serialized = serializeMembershipRequestForClient(request);

    res.json({
      ok: true,
      request: serialized,
      policy,
      message: "Membership request submitted successfully. Pending admin approval.",
    });
  } catch (err) {
    res.status(400).json({ error: err.message || "Failed to submit membership request." });
  }
});

// ── Settings API ──────────────────────────────────────────────────────────
app.get("/api/settings/public", async (req, res) => {
  const safe = {
    units: sysSettings.units || [],
    corrections: (sysSettings.corrections || []).map(c => ({
      id: c.id, label: c.label, isShared: c.isShared, ownerUid: c.ownerUid,
      script: c.script ? { originalName: c.script.originalName } : null,
      theory: c.theory ? { originalName: c.theory.originalName } : null,
      aggregationSchema: c.aggregationSchema || null,
      requiredVariables: c.requiredVariables || null,
      createdAt: c.createdAt,
    })),
    memberships: sysSettings.memberships ? {
      plans: sysSettings.memberships.plans || {},
      config: {
        paymentLink: sysSettings.memberships.config?.paymentLink || "",
        defaultTermDays: sysSettings.memberships.config?.defaultTermDays || 30,
      },
    } : {},
  };
  res.json(safe);
});

app.get("/api/settings", identifyUser, async (req, res) => {
  const user = req.user;
  const myUnits = (sysSettings.units || []).filter(u => u.isShared || u.ownerUid === user.uid);
  const myCorrections = (sysSettings.corrections || []).filter(c => canUserAccessModule(user, c));

  const registry = {
    units: myUnits,
    corrections: myCorrections.map(c => ({
      id: c.id, label: c.label, isShared: c.isShared, ownerUid: c.ownerUid,
      script: c.script ? { originalName: c.script.originalName } : null,
      theory: c.theory ? { originalName: c.theory.originalName } : null,
      aggregationSchema: c.aggregationSchema || null,
      requiredVariables: c.requiredVariables || null,
      createdAt: c.createdAt,
    })),
  };

  res.json({ settings: registry });
});

// Scientific theory for PWA
app.get("/api/corrections/theory/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const metadata = (sysSettings.corrections || []).find(c => c.id === id);

  if (!metadata || !canUserAccessModule(req.user, metadata)) {
    return res.status(404).type("text/plain").send("Theory not found.");
  }

  const theoryPath = resolveModuleTheoryPath(metadata);
  if (!theoryPath || !fs.existsSync(theoryPath)) {
    return res.status(404).type("text/plain").send("Theory file not found on disk.");
  }

  res.type("text/markdown").sendFile(theoryPath);
});

// Validates a unit-conversion formula against a strict mathematical whitelist.
// Allowed: numeric literals, 'x' (the variable), arithmetic operators + - * / ** % //,
// parentheses, spaces, scientific-notation markers e/E, and the whitelisted
// function names that execute_module.py's safe_formula_eval accepts.
// Commas are explicitly rejected — they are the CLI join separator in --unit_formulas.
function validateUnitFormula(formula) {
  if (typeof formula !== "string") return false;
  if (formula.length === 0 || formula.length > 200) return false;
  // Strip whitelisted function names (word-boundary prevents partial matches like "absurd").
  const stripped = formula.replace(/\b(abs|round|min|max|sqrt|log10|log|exp|ceil|floor)\b/g, "");
  // After removing function names, only digits, decimal points, arithmetic
  // operators, parentheses, commas (for multi-arg calls like round(x,2)), spaces,
  // 'x', and 'e'/'E' (scientific notation) may remain. The CLI join separator
  // is \x1f (ASCII Unit Separator) so commas in formulas are safe.
  return /^[\d.+\-*/%() xeE\s,]*$/.test(stripped);
}

function validateUnitString(s, maxLen = 100) {
  return typeof s === "string" && s.trim().length >= 1 && s.length <= maxLen;
}

app.post("/api/settings/units", requireAuth, async (req, res) => {
  const { label, source, target, formula, isShared } = req.body;

  if (!validateUnitString(label) || !validateUnitString(source) || !validateUnitString(target)) {
    return res.status(400).json({ error: "label, source, and target must be non-empty strings (max 100 chars)." });
  }

  if (!validateUnitFormula(formula)) {
    return res.status(400).json({
      error: "Invalid formula. Use only numeric literals, the variable 'x', arithmetic operators (+ - * / ** % //), parentheses, and the functions: abs, round, min, max, sqrt, log, log10, exp, ceil, floor. Commas are not allowed.",
      code: "INVALID_FORMULA",
    });
  }

  // Only admins may create shared units (visible to all users).
  const userEmail = String(req.user.email || "").toLowerCase().trim();
  const isAdmin = (ADMIN_EMAILS.includes(userEmail) && req.user.emailVerified === true)
    || (localProfileStore[req.user.uid]?.role === "admin");
  if (isShared && !isAdmin) {
    return res.status(403).json({ error: "Only admins can create shared unit definitions." });
  }

  const id = uuidv4();
  const newUnit = {
    id,
    label: label.trim(),
    source: source.trim(),
    target: target.trim(),
    formula,
    isShared: !!isShared && isAdmin,
    ownerUid: req.user.uid,
    createdAt: now()
  };

  sysSettings.units.push(newUnit);
  saveSettings();

  res.json({ ok: true, unit: newUnit });
});

app.delete("/api/settings/units/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const user = req.user;

  const unit = sysSettings.units.find(u => u.id === id);
  // M-12: null ownerUid should NOT bypass the ownership check
  // Allow delete only if:
  //   1) Unit exists AND
  //   2) (ownerUid is set AND matches user) OR (ownerUid is unset AND user is admin)
  if (!unit) {
    return res.status(404).json({ error: "NOT_FOUND", message: "Unit definition not found." });
  }
  const isOwner = unit.ownerUid && unit.ownerUid === user.uid;
  const isAdminUser = user.uid === ADMIN_UID;
  if (!isOwner && !isAdminUser) {
    return res.status(403).json({ error: "FORBIDDEN", message: "Only the owner or an admin can delete this unit definition." });
  }

  sysSettings.units = sysSettings.units.filter(u => u.id !== id);
  saveSettings();

  res.json({ ok: true });
});

// ── Module Storage ────────────────────────────────────────────────────────
const moduleStorage = (S3_ENABLED && _multerS3Module)
  ? _multerS3Module({
      s3: _uploadS3Client,
      bucket: S3_BUCKET,
      contentType: _multerS3Module.AUTO_CONTENT_TYPE,
      key: (req, file, cb) => {
        const uid = req.user?.uid;
        if (!uid) return cb(new Error("Unauthorized"));
        const moduleId = req.generatedModuleId || uuidv4();
        const isShared = req.body.isShared === "true" || req.body.isShared === true;
        const filename = `${moduleId}${path.extname(file.originalname)}`;
        const prefix = isShared ? "global/modules" : `users/${uid}/corrected`;
        cb(null, `${prefix}/${filename}`);
      },
    })
  : multerPkg.diskStorage({
      destination: async (req, _file, cb) => {
        try {
          const user = await resolveRequestUser(req);
          const isShared = req.body.isShared === "true" || req.body.isShared === true;
          if (isShared) {
            cb(null, path.join(GLOBAL_DIR, "modules"));
          } else {
            cb(null, getStoragePaths(user.uid).corrected);
          }
        } catch (err) {
          cb(err);
        }
      },
      filename: (req, file, cb) => {
        const id = req.generatedModuleId || uuidv4();
        cb(null, `${id}${path.extname(file.originalname)}`);
      },
    });
const uploadModule = multer({
  storage: moduleStorage,
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.fieldname === "script" && ext !== ".py") {
      return cb(new Error("Script must be a .py file."));
    }
    if (file.fieldname === "theory" && ![".md", ".txt"].includes(ext)) {
      return cb(new Error("Theory must be a .md or .txt file."));
    }
    cb(null, true);
  },
});

app.post("/api/settings/modules", requireAuth, (req, res, next) => {
  req.generatedModuleId = uuidv4();
  next();
}, uploadModule.fields([{ name: "script", maxCount: 1 }, { name: "theory", maxCount: 1 }]), async (req, res) => {
  const { label, isShared } = req.body;
  const user = req.user;
  const moduleId = req.generatedModuleId;
  const requestedShared = isShared === "true" || isShared === true;
  const shared = requestedShared && user.uid === "system-admin";
  const scriptFile = req.files["script"]?.[0];
  const theoryFile = req.files["theory"]?.[0];

  if (!label || !scriptFile) return res.status(400).json({ error: "Label and script required" });
  if (user.uid !== "system-admin" && !ALLOW_CUSTOM_MODULE_UPLOADS) {
    return res.status(403).json({ error: "Custom module uploads are disabled on this server." });
  }
  if (requestedShared && !shared) {
    return res.status(403).json({ error: "Only system-admin can publish shared modules." });
  }

  const scriptInternalName = fileBackend?.isS3 ? path.basename(scriptFile.key) : scriptFile.filename;
  const theoryInternalName = theoryFile ? (fileBackend?.isS3 ? path.basename(theoryFile.key) : theoryFile.filename) : null;
  const metadata = {
    id: moduleId, label, ownerUid: user.uid, isShared: shared,
    script: { originalName: scriptFile.originalname, internalName: scriptInternalName, mimetype: scriptFile.mimetype || scriptFile.contentType },
    theory: theoryFile ? { originalName: theoryFile.originalname, internalName: theoryInternalName, mimetype: theoryFile.mimetype || theoryFile.contentType } : null,
    createdAt: now()
  };

  if (!sysSettings.corrections) sysSettings.corrections = [];
  sysSettings.corrections = sysSettings.corrections.filter(c => c.id !== moduleId);
  sysSettings.corrections.push({
    id: moduleId,
    label,
    hasScript: !!scriptFile,
    hasTheory: !!theoryFile,
    isShared: shared,
    ownerUid: user.uid,
    script: metadata.script,
    theory: metadata.theory,
    createdAt: metadata.createdAt
  });
  saveSettings();

  res.json({ ok: true, module: metadata });
});

// ── Modules List ──


// ── Modules List ──

app.get("/api/settings/modules", identifyUser, async (req, res) => {
  const user = req.user;
  const modules = (sysSettings.corrections || []).filter(c => c.isShared || c.ownerUid === user.uid);

  res.json({ ok: true, modules: modules.map(attachModuleSchema) });
});

// ── Theory Retrieval ──

app.get("/api/settings/theory/:id", identifyUser, async (req, res) => {
  const { id } = req.params;
  const user = req.user;

  try {
    const metadata = (sysSettings.corrections || []).find(c => c.id === id);

    if (!metadata) return res.status(404).json({ error: "Module metadata not found." });
    if (!metadata.theory) return res.status(404).json({ error: "No theory file associated." });
    if (!canUserAccessModule(user, metadata)) {
      return res.status(403).json({ error: "FORBIDDEN" });
    }

    const p = path.join(resolveModuleStorageDir(metadata), metadata.theory.internalName);

    if (!fs.existsSync(p)) return res.status(404).json({ error: "Theory file not found on disk." });
    res.sendFile(p);
  } catch (err) {
    res.status(500).json({ error: "Theory retrieval failed." });
  }
});

app.delete("/api/settings/modules/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const user = req.user;

  try {
    const metadata = (sysSettings.corrections || []).find(c => c.id === id);
    if (metadata && metadata.ownerUid !== user.uid) {
      return res.status(403).json({ error: "FORBIDDEN" });
    }

    sysSettings.corrections = (sysSettings.corrections || []).filter(c => c.id !== id);
    saveSettings();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: safeErrorMessage(err) });
  }
});

// Unlimited JSON limit for corrections (uplinking massive CSV data)
const largeJson = express.json({ limit: "50mb" });

app.post("/api/admin/notify/broadcast", requireAdmin, (req, res) => {
  const { message, level, targetGroup } = req.body || {};
  if (!message || typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "message is required" });
  }
  const safeMessage = cleanProfileMultiline(message, 300);
  const safeLevel = ["info", "success", "warning", "error"].includes(level) ? level : "info";
  const payload = { message: safeMessage, level: safeLevel, sentAt: now() };

  let count = 0;
  if (!targetGroup || targetGroup === "all") {
    io.emit("admin_notification", payload);
    count = -1; // broadcast to all sockets
  } else if (targetGroup === "active") {
    for (const uid of collectAdminUserIds()) {
      const m = getUserMembershipSnapshot(uid);
      if (m.state === "ACTIVE") { io.to(userRoom(uid)).emit("admin_notification", payload); count++; }
    }
  } else {
    for (const uid of collectAdminUserIds()) {
      const m = getUserMembershipSnapshot(uid);
      if (m.planId === targetGroup) { io.to(userRoom(uid)).emit("admin_notification", payload); count++; }
    }
  }
  logAdminAction(req, "notify.broadcast", { level: safeLevel, targetGroup: targetGroup || "all", count });
  res.json({ ok: true, count });
});

app.post("/api/admin/bootstrap-modules", requireAdmin, async (req, res) => {
  try {
    bootstrapScientificModules("system-admin");
    logAdminAction(req, "modules.bootstrap", {});
    res.json({ message: "Bootstrap successful", registered: sysSettings.corrections.map(c => c.id) });
  } catch (err) {
    res.status(500).json({ error: safeErrorMessage(err) });
  }
});

// ── Admin system actions ─────────────────────────────────────────────────────

// H-18: Clear the in-memory middleware request log.
app.post("/api/admin/system/clear-logs", requireAdmin, (req, res) => {
  const cleared = middlewareLogs.length;
  middlewareLogs.splice(0);
  logAdminAction(req.user.uid, "system_clear_logs", { cleared });
  res.json({ ok: true, cleared });
});

// H-18: Drain all queued (not converting) jobs and mark them cancelled.
// Running workers are allowed to finish; only waiting jobs are cancelled.
app.post("/api/admin/system/restart-workers", requireAdmin, async (req, res) => {
  let cancelled = 0;
  for (const uid of Object.keys(localJobStore)) {
    for (const jobId of Object.keys(localJobStore[uid] || {})) {
      const job = jobs[jobId];
      if (!job || job.status !== "queued") continue;
      markJob(jobId, { status: "cancelled", cancelledBy: "admin", cancelReason: "Worker restart requested by admin." });
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      cancelled++;
    }
  }
  logAdminAction(req.user.uid, "system_restart_workers", { cancelledQueued: cancelled });
  res.json({ ok: true, cancelledQueued: cancelled });
});

// H-17: Create a Firebase user by email and send them a password-set link.
app.post("/api/admin/users/invite", requireAdmin, async (req, res) => {
  if (!FIREBASE_ADMIN_READY) return res.status(503).json({ error: "Firebase not configured." });
  const { email } = req.body;
  if (!email || typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({ error: "Valid email required." });
  }
  const normalizedEmail = email.trim().toLowerCase();
  try {
    let uid;
    try {
      const existing = await admin.auth().getUserByEmail(normalizedEmail);
      uid = existing.uid;
    } catch (notFound) {
      if (notFound.code !== "auth/user-not-found") throw notFound;
      const created = await admin.auth().createUser({ email: normalizedEmail });
      uid = created.uid;
      logAdminAction(req.user.uid, "user_invite_created", { targetEmail: normalizedEmail, targetUid: uid });
    }
    const link = await admin.auth().generatePasswordResetLink(normalizedEmail);
    res.json({ ok: true, uid, passwordResetLink: link, message: `Invitation link generated for ${normalizedEmail}.` });
  } catch (err) {
    log.system.error({ err: err.message }, "Admin invite failed");
    res.status(500).json({ error: safeErrorMessage(err, "Failed to create user.") });
  }
});

// ── Middleware Logs ──────────────────────────────────────────────────────────
app.get("/api/admin/middleware/logs", requireAdmin, (req, res) => {
  const levelFilter = String(req.query.level || "all").toLowerCase();
  const prefix = String(req.query.prefix || "").trim();
  const limit = Math.max(1, Math.min(Number(req.query.limit) || 200, 1000));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let logs = middlewareLogs.slice().reverse(); // newest first
  if (levelFilter !== "all") logs = logs.filter(e => e.level === levelFilter);
  if (prefix) logs = logs.filter(e => (e.path || "").startsWith(prefix));

  const total = logs.length;
  res.json({ ok: true, total, offset, limit, logs: logs.slice(offset, offset + limit) });
});

// ── AI Engine Designer Endpoints ──────────────────────────────────────────
app.post("/api/designer/generate", requireAdmin, async (req, res) => {
    const { provider, apiKey, prompt } = req.body;
    if (!apiKey || !prompt) return res.status(400).json({ error: "Missing API Key or Prompt" });

    try {
        let aiResponse;
        const systemPrompt = `You are a Senior Atmospheric Scientist and Lead Python Engineer for the IMDAA Climate Data Studio.
        
        ### MISSION:
        Generate a production-grade IMDAA Correction Module that strictly follows the NCMRWF/IMDAA scientific processing standards.
        
        ### OUTPUT FORMAT:
        You MUST return a JSON object with exactly two keys:
        1. "code": A complete, self-contained Python script.
        2. "theory": A high-fidelity Markdown document with LaTeX formulas (using $ and $$) explaining the physics/logic.

        ### CODE SPECIFICATIONS:
        - IMPORTS: Use pandas as pd, numpy as np.
        - REQUIRED_VARIABLES: A list of internal variable names (e.g., ['air_temp_10m', 'u_wind_10m']).
        - AGGREGATION_SCHEMA: A dictionary defining the UI options. It MUST have:
            - "baseline": { "options": [ {"id": "original", "label": "ORIGINAL", "default": true} ] }
            - "correctionOutputs": { "note": "Brief description", "aggregations": [ {"temporal": "daily", "label": "DAILY", "defaultEnabled": true, "types": [ {"id": "avg", "label": "Average", "default": true} ] } ] }
        - ENTRY POINT: apply_correction(df, metadata=None, transpose=False, **kwargs)
            - 'df' is a long-form DataFrame with columns [loc_id, time, date, latitude, longitude, and variables].
            - It MUST return a dictionary of DataFrames: { "filename.csv": df_result }.
            - If 'transpose' is True, pivot variables to columns and dates to rows for wide-matrix output.
            - Ensure Kelvin-to-Celsius conversion if requested.

        ### THEORY SPECIFICATIONS:
        - Use professional meteorological terminology.
        - Include all mathematical relationships in KaTeX/LaTeX format.
        - Explain the impact on downstream hydrology/climate modeling.`;

        const userContextPrompt = `SCIENTIFIC_REQUEST:
        ${prompt}

        CRITICAL_INSTRUCTION:
        Ensure the 'apply_correction' function correctly handles multi-station data grouped by 'loc_id'. 
        The 'date' column should be converted to datetime objects. 
        Always return a dictionary of result DataFrames.`;

        if (provider === "openai") {
            const response = await fetch("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
                body: JSON.stringify({
                    model: "gpt-4o",
                    messages: [
                        { role: "system", content: systemPrompt },
                        { role: "user", content: userContextPrompt }
                    ],
                    response_format: { type: "json_object" }
                })
            });
            const data = await response.json();
            if (data.error) throw new Error(data.error.message);
            aiResponse = JSON.parse(data.choices[0].message.content);
        } else if (provider === "anthropic") {
             // Claude implementation (proxy)
             const response = await fetch("https://api.anthropic.com/v1/messages", {
                method: "POST",
                headers: { 
                    "Content-Type": "application/json", 
                    "x-api-key": apiKey,
                    "anthropic-version": "2023-06-01" 
                },
                body: JSON.stringify({
                    model: "claude-3-5-sonnet-20240620",
                    max_tokens: 4096,
                    system: systemPrompt,
                    messages: [{ role: "user", content: userContextPrompt + "\n\nResponse MUST be valid JSON." }]
                })
            });
            const data = await response.json();
            if (data.error) throw new Error(data.error.message);
            // Extract JSON from Claude's text response if needed, or assume raw JSON if prompted
            const raw = data.content[0].text;
            aiResponse = JSON.parse(raw.substring(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
        } else {
            // Placeholder for other providers
            aiResponse = {
                code: "# Generated Logic for " + provider + "\nimport pandas as pd\nimport numpy as np\n\nREQUIRED_VARIABLES = ['Target']\n\nAGGREGATION_SCHEMA = {'baseline': {'options': [{'id':'orig', 'label':'ORIGINAL'}]}, 'correctionOutputs': {'aggregations': [{'temporal':'daily', 'types':['mean']}]}}\n\ndef apply_correction(df, metadata=None, transpose=False, **kwargs):\n    df = df.copy()\n    df['Result'] = df.iloc[:, -1] * 1.1\n    return {'Result.csv': df}",
                theory: "# Scientific Theory\nThis module implements the requested correction using " + provider + " AI."
            };
        }

        res.json(aiResponse);
    } catch (err) {
        res.status(500).json({ error: safeErrorMessage(err) });
    }
});

app.post("/api/designer/test", requireAdmin, async (req, res) => {
    const { code } = req.body;
    if (!code) return res.status(400).json({ error: "No code provided" });

    const testDir = path.join(ROOT, "app", "storage", "temp", `test_${uuidv4()}`);
    fs.mkdirSync(testDir, { recursive: true });

    try {
        const testScript = path.join(testDir, "logic.py");
        const runnerScript = path.join(testDir, "runner.py");
        fs.writeFileSync(testScript, code);

        // Create a dummy IMDAA dataset for testing
        const dummyCsv = path.join(testDir, "dummy.csv");
        const dummyData = [
            "time,lat,lon,loc_id,Variable_A,Variable_B",
            "2026-01-01 00:00,12.5,77.5,12.5_77.5,25.0,80.0",
            "2026-01-01 01:00,12.5,77.5,12.5_77.5,26.0,78.0",
            "2026-01-01 00:00,13.0,78.0,13.0_78.0,22.0,85.0",
            "2026-01-01 01:00,13.0,78.0,13.0_78.0,23.0,82.0"
        ].join("\n");
        fs.writeFileSync(dummyCsv, dummyData);

        // Create a runner that imports the logic and executes it
        const runnerCode = `
import pandas as pd
import sys
import json
try:
    from logic import apply_correction, REQUIRED_VARIABLES
    df = pd.read_csv("dummy.csv")
    print("[LOG] Data loaded. Shape:", df.shape)
    print("[LOG] Required Variables:", REQUIRED_VARIABLES)
    
    # Simulate aggregation selection
    aggs = [{"temporal": "daily", "types": ["mean"]}]
    results = apply_correction(df, aggregations=aggs)
    
    print("[LOG] Results generated:", list(results.keys()))
    for k, v in results.items():
        print(f"[LOG] File: {k}, Rows: {len(v)}")
    
    print("SUCCESS")
except Exception as e:
    print(f"ERROR: {str(e)}")
    sys.exit(1)
        `;
        fs.writeFileSync(runnerScript, runnerCode);

        const proc = spawnSync(PYTHON_BIN, [runnerScript], { cwd: testDir, timeout: 30_000, maxBuffer: 10 * 1024 * 1024 });
        const output = proc.stdout.toString() + proc.stderr.toString();
        const logs = output.split("\n").filter(l => l.startsWith("[LOG]")).map(l => l.replace("[LOG] ", ""));
        const success = output.includes("SUCCESS");
        const error = output.includes("ERROR:") ? output.split("ERROR:")[1].trim() : null;

        res.json({ success, logs, error });
    } catch (err) {
        res.status(500).json({ error: safeErrorMessage(err) });
    } finally {
        setTimeout(() => fs.rmSync(testDir, { recursive: true, force: true }), 5000);
    }
});

app.post("/api/designer/deploy", requireAdmin, async (req, res) => {
    const { name, code, theory } = req.body;
    if (!name || !code) return res.status(400).json({ error: "Missing Name or Code" });

    const safeName = name.replace(/[^a-z0-9]/gi, '_');
    const moduleDir = path.join(ROOT, "correction", safeName);

    try {
        if (!fs.existsSync(moduleDir)) {
            fs.mkdirSync(moduleDir, { recursive: true });
        }

        fs.writeFileSync(path.join(moduleDir, "logic.py"), code);
        fs.writeFileSync(path.join(moduleDir, "theory.md"), theory || "");

        // Re-bootstrap modules to include the new one
        await bootstrapScientificModules();

        res.json({ success: true, moduleId: safeName });
    } catch (err) {
        res.status(500).json({ error: safeErrorMessage(err) });
    }
});

app.post("/api/corrections/apply", requireAuth, enforceStorageQuota, largeJson, async (req, res) => {
  const {
    moduleId,
    csvData,
    frequency,
    mappings, // [{ colIndex, sourceUnit, targetUnit }]
    outputPrefix,
    transpose,
    sourceContext,
  } = req.body;
  const user = req.user;
  let runId = null;
  let runDir = null;
  if (!moduleId || !csvData) return res.status(400).json({ error: "Missing moduleId or csvData." });

  // Validate mappings[].colIndex — must be non-negative integer
  if (Array.isArray(mappings)) {
    for (let i = 0; i < mappings.length; i++) {
      const colIndex = mappings[i]?.colIndex;
      if (typeof colIndex !== "number" || !Number.isInteger(colIndex) || colIndex < 0 || colIndex > 1000) {
        return res.status(400).json({ error: `mappings[${i}].colIndex must be a non-negative integer (0–1000).` });
      }
    }
  }

  // Validate aggregations schema — must be array of objects with known temporal values
  const VALID_TEMPORAL = ["none", "hourly", "daily", "monthly", "yearly"];
  const rawAggregations = req.body.aggregations;
  if (rawAggregations !== undefined) {
    if (!Array.isArray(rawAggregations)) {
      return res.status(400).json({ error: "aggregations must be an array." });
    }
    for (let i = 0; i < rawAggregations.length; i++) {
      const agg = rawAggregations[i];
      if (!agg || typeof agg !== "object") {
        return res.status(400).json({ error: `aggregations[${i}] must be an object.` });
      }
      if (agg.temporal && !VALID_TEMPORAL.includes(agg.temporal)) {
        return res.status(400).json({ error: `aggregations[${i}].temporal must be one of: ${VALID_TEMPORAL.join(", ")}.` });
      }
      if (agg.types !== undefined && !Array.isArray(agg.types)) {
        return res.status(400).json({ error: `aggregations[${i}].types must be an array.` });
      }
    }
  }

  // Check request size against user's available storage (80% of quota)
  const csvSizeBytes = Buffer.byteLength(csvData, "utf8");
  const policy = getUserPolicySnapshot(user);
  const storageLimit = policy.storageLimit || 0;
  const usedStorage = await getUserStorageUsage(user);
  const availableStorage = storageLimit - usedStorage;
  const maxUploadSize = Math.floor(availableStorage * 0.8); // 80% of available

  // Simple byte formatter
  const fmt = (b) => b >= 1073741824 ? (b / 1073741824).toFixed(2) + "GB" : b >= 1048576 ? (b / 1048576).toFixed(2) + "MB" : (b / 1024).toFixed(2) + "KB";

  if (maxUploadSize > 0 && csvSizeBytes > maxUploadSize) {
    return res.status(413).json({
      error: `CSV data (${fmt(csvSizeBytes)}) exceeds 80% of your available storage (${fmt(maxUploadSize)}).`,
      available: fmt(availableStorage),
      limit: fmt(maxUploadSize)
    });
  }

  try {
    const metadata = (sysSettings.corrections || []).find(c => c.id === moduleId);

    if (!metadata) return res.status(404).json({ error: "Correction module metadata not found." });
    if (!canUserAccessModule(user, metadata)) {
      return res.status(403).json({ error: "FORBIDDEN" });
    }

    const modulePath = resolveModuleScriptPath(metadata);
    if (!fs.existsSync(modulePath)) return res.status(404).json({ error: "Correction module script not found on disk." });

    const userPaths = getStoragePaths(user.uid);
    runId = uuidv4();
    runDir = path.join(userPaths.root, `run_${runId}`);
    const outDir = path.join(runDir, "output");
    const inCsv = path.join(runDir, "input.csv");
    activeCorrectionRuns.add(runId);

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(inCsv, csvData);

    const prefix = outputPrefix || "Output";

    // Resolve formulas for each mapping
    const inputIndices = [];
    const unitFormulas = [];
    const mappingArray = Array.isArray(mappings) ? mappings : [];

    mappingArray.forEach(m => {
        inputIndices.push(m.colIndex);
        let formula = "";
        if (m.sourceUnit && m.targetUnit && m.sourceUnit !== m.targetUnit) {
            const registry = sysSettings.units || [];
            const unitDef = registry.find(u => u.source === m.sourceUnit && u.target === m.targetUnit);
            if (unitDef) formula = unitDef.formula;
        }
        unitFormulas.push(formula);
    });

    const correctionMeta = normalizeCorrectionMeta({
      ...(sourceContext && typeof sourceContext === "object" ? sourceContext : {}),
      moduleId,
      moduleLabel: metadata.label || moduleId,
      frequency: frequency || "hourly",
      outputPrefix: prefix,
    });

    const args = [
      MODULE_EXEC_PY,
      "--module_path", modulePath,
      "--input_csv", inCsv,
      "--output_dir", outDir,
      "--frequency", frequency || "hourly",
      "--output_prefix", prefix,
      "--input_indices", inputIndices.join(","),
      "--unit_formulas", unitFormulas.join("\x1f")
    ];

    if (transpose) args.push("--transpose");

    const aggregations = req.body.aggregations || metadata.aggregationSchema || [
      { temporal: "none", types: ["original", "converted"] }
    ];
    
    if (aggregations && aggregations.length > 0) {
      args.push("--aggregations", JSON.stringify(aggregations));
    }

    console.log(`[PIPELINE_START] Module: ${moduleId}, Args: ${args.join(" ")}`);

    const proc = spawn(PYTHON_BIN, args);
    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (data) => stdout += data.toString());
    proc.stderr.on("data", (data) => stderr += data.toString());

    proc.on("close", async (code) => {
      try {
        const result = JSON.parse(stdout.trim() || "{}");
        if (code !== 0 || result.error) {
          console.error(`[CORRECTION] Python failed with code ${code}, stderr: ${stderr}, result.error: ${result.error}`);
          // Cleanup on failure
          // Keep input.csv for potential re-run, only clean up output temp
          try { fs.rmSync(path.join(runDir, "output"), { recursive: true, force: true }); } catch {}
          if (!res.headersSent) res.status(500).json({
            error: result.error || `Python execution failed (exit code: ${code}).`,
            details: stderr || result.error || "No details available"
          });
          return;
        }

        // ── Dataset-based storage with deterministic filenames ─────────────────
        // Find source dataset from sourceContext or create new one
        let targetDatasetId = null;
        let targetDatasetPaths = null;

        // Try to find dataset from sourceJobId or sourceArchiveStorageName
        if (sourceContext?.sourceJobId && jobs[sourceContext.sourceJobId]) {
          targetDatasetId = jobs[sourceContext.sourceJobId].datasetId;
        } else if (sourceContext?.sourceArchiveStorageName) {
          // Find dataset by source filename
          const datasets = await listDatasets(user.uid);
          const found = datasets.find(d => d.sourceFile === sourceContext.sourceArchiveStorageName);
          if (found) targetDatasetId = found.id;
        }

        // If no dataset found, create a new one for this correction
        if (!targetDatasetId) {
          const sourceName = sourceContext?.sourceDisplayName || sourceContext?.sourceArchiveName || "Correction";
          const newDatasetId = uuidv4();
          targetDatasetPaths = getDatasetPaths(user.uid, newDatasetId);
          [targetDatasetPaths.source, targetDatasetPaths.processed, targetDatasetPaths.corrections].forEach(dir => {
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          });

          const datasetMeta = {
            id: newDatasetId,
            name: sourceName.replace(/\.\w+$/, ""),
            createdAt: now(),
            updatedAt: now(),
            sourceFile: sourceContext?.sourceArchiveStorageName || null,
            jobId: sourceContext?.sourceJobId || null,
            files: { source: [], processed: [], corrections: [] },
            relationships: { sourceToProcessed: [], sourceToCorrections: [] }
          };
          atomicWriteFileSync(targetDatasetPaths.meta, JSON.stringify(datasetMeta, null, 2));
          mirrorDatasetMeta(user.uid, newDatasetId, datasetMeta);
          targetDatasetId = newDatasetId;
          console.log(`[DATASET] Created new dataset for correction: ${newDatasetId}`);
        } else {
          targetDatasetPaths = getDatasetPaths(user.uid, targetDatasetId);
        }

        const correctionsDir = targetDatasetPaths.corrections;
        fs.mkdirSync(correctionsDir, { recursive: true });

        // Generate deterministic filenames - same params = same file (overwrites)
        const sourceName = sourceContext?.sourceDisplayName || "Output";
        const freq = frequency || "hourly";

        const files = await Promise.all((result.files || []).map(async (f, idx) => {
 // Use the meaningful name from Python output (e.g. Output_Monthly.csv, Output_Daily_E30.csv)
 // Sanitize: keep basename only, strip path traversal, ensure .csv extension
 let finalName = path.basename(f.name || "");
 if (!finalName || finalName.startsWith(".") || finalName.includes("/") || finalName.includes("\\")) {
 finalName = `Output_${idx + 1}.csv`;
 }
 if (!finalName.toLowerCase().endsWith(".csv")) {
 finalName += ".csv";
 }

 const srcPath = path.join(outDir, f.name);
          const destPath = path.join(correctionsDir, finalName);

          console.log(`[PIPELINE_FILE_GEN] RunId: ${runId}, File: ${finalName}`);
          console.log(`[PIPELINE_FILE_GEN] Source: ${srcPath} (Exists: ${fs.existsSync(srcPath)})`);

          // Copy to permanent storage - will OVERWRITE if same params used before
          if (fs.existsSync(srcPath)) {
            fs.copyFileSync(srcPath, destPath);
            console.log(`[PIPELINE_FILE_GEN] Copied to Dataset: ${destPath}`);
          } else {
            console.error(`[PIPELINE_FILE_GEN] ERROR: Source file NOT FOUND on disk!`);
          }

          // Track file in dataset (await so the lock is held until the meta write
          // completes — prevents a concurrent deleteDatasetFile from clobbering it).
          await addFileToDataset(user.uid, targetDatasetId, "corrections", finalName);

          const token = generateDownloadToken(runId, finalName, req.user.uid);

          return {
            name: finalName,
            rows: f.rows || 0,
            columns: f.columns || 0,
            downloadUrl: `/api/corrections/result/${runId}/${encodeURIComponent(finalName)}?t=${token}`,
            previewUrl: `/api/corrections/preview/${runId}/${encodeURIComponent(finalName)}?t=${token}`
          };
        }));

        // ── PERSIST AS JOB (FOR REQUESTS TAB) ──────────────────────────────
        const jobId = `correction-${runId}`;
        const primaryOutput = files[0]?.name || `NetCDF_Studio_Result_${runId.substring(0, 8)}.csv`;
        const primaryOutputPath = path.join(correctionsDir, primaryOutput);
        const primaryStat = statIfExists(primaryOutputPath);
        const createdAt = now();

        jobs[jobId] = {
          id: jobId,
          uid: req.user.uid,
          authType: req.user.authType,
          deviceId: req.user.deviceId || null,
          filename: correctionMeta?.sourceDisplayName || `NetCDF_Studio_Result_${runId.substring(0, 8)}.csv`,
          outputFilename: primaryOutput,
          status: "done",
          mode: "online",
          timestamp: createdAt,
          updatedAt: createdAt,
          zipPath: null,
          uploadName: null,
          uploadExt: null,
          uploadSize: 0,
          outputPath: primaryOutputPath,
          datasetId: targetDatasetId,  // Store dataset ID for tracking
          percent: 100,
          done: files.length,
          total: files.length,
          size: primaryStat?.size || 0,
          errors: [],
          columns: [],
          variants: [],
          peekRows: null,
          diagnosticCols: [],
          sourceJobId: null,
          jobType: "correction",
          runId,
          files: files.map((f) => f.name),
          correctionMeta,
        };
        await persistJobSnapshot(jobId);
        emitJobUpdate(jobId);

        fs.rmSync(runDir, { recursive: true, force: true });

        if (!res.headersSent) res.json({
          success: true,
          runId,
          files,
          jobId,
          message: `AtmoStream Synthesis complete: ${files.length} file(s) generated.`
        });

      } catch (err) {
        console.error("Module result processing error:", err.message);
        try {
          if (!res.headersSent) res.status(500).json({ error: "Failed to process results." });
        } catch { /* socket already gone — nothing to send */ }
      } finally {
        activeCorrectionRuns.delete(runId);
      }
    });

  } catch (err) {
    if (typeof runId === "string") {
      activeCorrectionRuns.delete(runId);
    }
    if (runDir) {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
    res.status(500).json({ error: "Server error during module execution." });
  }
});

// ── Download individual correction result CSV ─────────────────────────────
app.get("/api/corrections/result/:runId/:filename", requireAuth, (req, res) => {
  const { runId, filename } = req.params;
  const { t: token } = req.query;

  if (!isSafePathComponent(runId)) return res.status(400).json({ error: "Invalid run ID." });
  const decodedName = decodeStorageFilename(filename);
  if (!decodedName) return res.status(400).json({ error: "Invalid filename." });

  // Security Check: Valid One-Time Token OR Authenticated User
  const ottUid = verifyDownloadToken(runId, decodedName, token);
  const targetUid = ottUid || req.user.uid;

  if (!targetUid) {
    console.warn(`[DOWNLOAD_DENIED] RunId: ${runId}, File: ${decodedName} - No authorization found.`);
    return res.status(403).json({ error: "Access denied. Invalid or expired download token." });
  }

  const userPaths = getStoragePaths(targetUid);
  console.log(`[DOWNLOAD_REQUEST] UID: ${targetUid}, RunId: ${runId}, File: ${decodedName}`);

  const resolved = resolveCorrectionResultPath(userPaths, runId, decodedName);
  if (resolved?.filePath) {
    console.log(`[DOWNLOAD_SUCCESS] ${resolved.storageLabel.toUpperCase()} Path: ${resolved.filePath}`);
    return sendCsvDownload(res, resolved.filePath, decodedName);
  }

  console.warn(`[DOWNLOAD_FAILED] File not found for RunId ${runId} and file ${decodedName}`);
  res.status(404).json({ error: "Result file not found. It may have expired." });
});

// ── Preview individual correction result CSV ──────────────────────────────
app.get("/api/corrections/preview/:runId/:filename", requireAuth, async (req, res) => {
  const { runId, filename } = req.params;
  const { t: token } = req.query;

  if (!isSafePathComponent(runId)) return res.status(400).json({ error: "Invalid run ID." });
  const decodedName = decodeStorageFilename(filename);
  if (!decodedName) return res.status(400).json({ error: "Invalid filename." });
  const ottUid = verifyDownloadToken(runId, decodedName, token);
  const targetUid = ottUid || req.user.uid;

  if (!targetUid) {
    return res.status(403).json({ error: "Access denied. Invalid or expired preview token." });
  }

  const userPaths = getStoragePaths(targetUid);
  const resolved = resolveCorrectionResultPath(userPaths, runId, decodedName);
  if (!resolved?.filePath) {
    return res.status(404).json({ error: "Result file not found. It may have expired." });
  }

  try {
    const sent = await sendCsvPreview(res, resolved.filePath, decodedName, getPreviewRowLimit(req.query.rows));
    if (!sent) {
      res.status(404).json({ error: "Result file not found. It may have expired." });
    }
  } catch (err) {
    console.error("Correction preview failed:", err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to generate preview." });
    }
  }
});


// ── Static & SPA Support ──────────────────────────────────────────────────
// Serve /shared/* before any host-based routing so subdomains (admin, doc)
// get CSS, JS, fonts, and icons without needing per-host special-casing.
app.use("/shared", express.static(SHARED_DIR));

// ── Host-based Routing for Admin Subdomain ────────────────────────────────
// Host sets are derived from PUBLIC_BASE_URL at startup — no hardcoded domains.
const ADMIN_HOSTS = new Set([
  ...(_publicHost ? [`admin.${_publicHost}`] : []),
  "localhost",
]);

const DOC_HOSTS = new Set([
  ...(_publicHost ? [`doc.${_publicHost}`] : []),
]);

// Safely serve a request-supplied relative path from within `baseDir`, guarding
// against `..` traversal. `res.sendFile` with an absolute path does NOT reject
// dot-segments, so we resolve the target and verify it stays inside baseDir
// before sending. When the target escapes, is missing, or is not a regular
// file, we serve `shellFile` (a hardcoded, trusted filename) as the SPA shell.
function serveFromDir(res, baseDir, relPath, shellFile) {
  const base = path.resolve(baseDir);
  const cleaned = String(relPath || "").replace(/^[\\/]+/, "");
  const target = path.resolve(base, cleaned);
  const inside = target === base || target.startsWith(base + path.sep);
  if (inside && cleaned && fs.existsSync(target) && fs.statSync(target).isFile()) {
    return res.sendFile(target);
  }
  return res.sendFile(path.join(base, shellFile));
}

app.use((req, res, next) => {
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  // /shared/* is already handled by express.static above; nothing to do here.
  // Pattern-match on subdomain prefix only — no Set lookup so this works even
  // when PUBLIC_BASE_URL is not configured in the deployment environment.
  if (host.startsWith("admin.")) {
    // API routes, socket.io, and installation scripts must NOT be intercepted — they fall through to
    // the actual route handlers so admin.js API calls get real JSON responses.
    if (req.path.startsWith("/api/") ||
        req.path.startsWith("/socket.io") ||
        req.path.endsWith(".sh")) return next();
    // Strip leading /admin/ if present (avoids double-admin path when accessed via both subdomain + path prefix)
    const reqPath = req.path.replace(/^\/admin\/?/, "");
    return serveFromDir(res, ADMIN_DIR, reqPath, "index.html");
  }
  // app.* subdomain → serve the dashboard / logged-in app
  if (host.startsWith("app.")) {
    if (req.path.startsWith("/api/") || req.path.startsWith("/socket.io")) return next();
    // All app.* SPA paths (/dashboard, /home, /files, /settings, /account, …)
    // fall back to dashboard.html — the dashboard dir has no index.html.
    const reqPath = req.path.replace(/^\/dashboard\/?/, "");
    return serveFromDir(res, DASHBOARD_DIR, reqPath, "dashboard.html");
  }
  // docs.* or doc.* subdomain → serve the documentation site
  if (host.startsWith("docs.") || host.startsWith("doc.")) {
    // API routes must not be intercepted on the docs subdomain either.
    if (req.path.startsWith("/api/") || req.path.startsWith("/socket.io")) return next();
    const reqPath = req.path.replace(/^\/docs\/?/, "");
    const cleaned = String(reqPath || "").replace(/^[\\/]+/, "");
    const docsBase = path.resolve(DOCS_DIR);
    if (cleaned) {
      const target = path.resolve(docsBase, cleaned);
      if ((target === docsBase || target.startsWith(docsBase + path.sep)) && fs.existsSync(target) && fs.statSync(target).isFile()) {
        return res.sendFile(target);
      }
    }
    return sendTemplatedLanding(res, path.join(DOCS_DIR, "index.html"));
  }
  next();
});

// Explicit route for manifest.json (PWA)
app.get("/manifest.json", (req, res) => {
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  if (host.startsWith("admin.")) return res.sendFile(path.join(ADMIN_DIR, "manifest.json"));
  if (host.startsWith("app."))   return res.sendFile(path.join(DASHBOARD_DIR, "manifest.json"));
  if (host.startsWith("docs.") || host.startsWith("doc.")) return res.sendFile(path.join(DOCS_DIR, "manifest.json"));
  return res.sendFile(path.join(LANDING_DIR, "manifest.json"));
});

// Serve admin manifest.json explicitly (browser resolves <link rel="manifest" href="manifest.json"> relative to /admin/ path)
app.get("/admin/manifest.json", (req, res) => {
  return res.sendFile(path.join(ADMIN_DIR, "manifest.json"));
});

// Serve dashboard manifest.json explicitly (browser resolves <link rel="manifest" href="manifest.json"> relative to /dashboard path)
app.get("/dashboard/manifest.json", (req, res) => {
  res.setHeader("Content-Type", "application/manifest+json");
  return res.sendFile(path.join(DASHBOARD_DIR, "manifest.json"));
});

// Serve admin icons from /admin/icons/ path
app.get("/admin/icons/:file", (req, res) => {
  const file = req.params.file;
  if (file.includes("..") || file.includes("/") || file.includes("\\")) {
    return res.status(400).json({ error: "Invalid filename" });
  }
  const iconPath = path.join(ADMIN_DIR, "icons", file);
  if (fs.existsSync(iconPath) && fs.statSync(iconPath).isFile()) {
    return res.sendFile(iconPath);
  }
  res.status(404).json({ error: "Icon not found" });
});

// Clean admin URLs: /admin/dashboard, /admin/users, etc.
app.get("/admin", (req, res) => {
  return res.sendFile(path.join(ADMIN_DIR, "index.html"));
});

app.get("/admin/material-preview", (req, res) => {
  return res.sendFile(path.join(ADMIN_DIR, "material-preview.html"));
});

app.get("/admin/:view", (req, res) => {
  const validViews = ["dashboard", "users", "requests", "memberships", "analytics", "activity", "system", "configs", "policies"];
  const view = req.params.view;
  if (validViews.includes(view)) {
    return res.sendFile(path.join(ADMIN_DIR, "index.html"));
  }
  // Try serving as a static asset under admin/ (strip /admin/ prefix from path)
  return serveFromDir(res, ADMIN_DIR, req.path.replace(/^\/admin\/?/, ""), "index.html");
});

// Serve admin subdirectory assets (css, js) — handles /admin/css/* and /admin/js/*
app.get("/admin/:subdir/:file", (req, res) => {
  return serveFromDir(res, ADMIN_DIR, path.join(req.params.subdir, req.params.file), "index.html");
});

// Clean docs URLs: /docs, /docs/compute-nodes, etc.
app.get("/docs", (req, res) => {
  return sendTemplatedLanding(res, path.join(DOCS_DIR, "index.html"));
});

app.get("/docs/*", (req, res) => {
  const relPath = req.path.replace(/^\/docs\/?/, "");
  const cleaned = String(relPath || "").replace(/^[\\/]+/, "");
  const docsBase = path.resolve(DOCS_DIR);
  if (cleaned) {
    const target = path.resolve(docsBase, cleaned);
    if ((target === docsBase || target.startsWith(docsBase + path.sep)) && fs.existsSync(target) && fs.statSync(target).isFile()) {
      return res.sendFile(target);
    }
  }
  return sendTemplatedLanding(res, path.join(DOCS_DIR, "index.html"));
});

// Explicit manifest route to ensure correct MIME type (must be before static middleware)
app.get("/manifest.json", (req, res) => {
  res.setHeader("Content-Type", "application/manifest+json");
  res.sendFile(path.join(LANDING_DIR, "manifest.json"));
});

// Redirect trailing slashes on dashboard routes before static serving, so
// /account/ → /account (express.static would otherwise redirect to trailing
// slash itself and break client-side routing on refresh).
app.use((req, res, next) => {
  if (req.path !== "/" && req.path.endsWith("/") && !req.path.startsWith("/api/")) {
    const clean = req.path.slice(0, -1) + (req.url.slice(req.path.length) || "");
    return res.redirect(301, clean || "/");
  }
  next();
});

const _dashStaticOpts = { redirect: false };
app.use(express.static(LANDING_DIR));
app.use("/dashboard", express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/home",       express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/requests",   express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/files",      express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/corrections",express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/settings",   express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/account",    express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/profile",    express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/credentials",express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/unit-registry", express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/correction-engine", express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/about",      express.static(DASHBOARD_DIR, _dashStaticOpts));
app.use("/designer",   express.static(DASHBOARD_DIR, _dashStaticOpts));

app.get("*", (req, res, next) => {
  // If it's an API call that wasn't caught by the actual handlers, 
  // return a 404 JSON, don't fall back to index.html.
  if (req.path.startsWith("/api")) {
    return res.status(404).json({ error: "API endpoint not found." });
  }

  const normalizedPath = req.path.length > 1 && req.path.endsWith("/")
    ? req.path.slice(0, -1)
    : req.path;

  // ── Subdomain Routing: Admin Portal ──
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  if (host.startsWith("admin.")) {
    return res.sendFile(path.join(ADMIN_DIR, "index.html"));
  }
  // ── Subdomain Routing: Docs Portal ──
  if (host.startsWith("doc.")) {
    return sendTemplatedLanding(res, path.join(DOCS_DIR, "index.html"));
  }

  const publicRoutes = new Set(["/", "/login", "/signup", "/membership"]);
  const dashboardRoutes = new Set([
    "/dashboard",
    "/home",
    "/requests",
    "/files",
    "/corrections",
    "/settings",
    "/account",
    "/profile",
    "/credentials",
    "/unit-registry",
    "/correction-engine",
    "/about",
    "/designer"
  ]);

  if (normalizedPath === "/privacy") {
    return res.sendFile(path.join(LANDING_DIR, "privacy.html"));
  }

  if (normalizedPath === "/terms") {
    return res.sendFile(path.join(LANDING_DIR, "terms.html"));
  }

  if (normalizedPath === "/sitemap") {
    return sendTemplatedLanding(res, path.join(LANDING_DIR, "sitemap.html"));
  }

  if (normalizedPath === "/brand") {
    return res.sendFile(path.join(LANDING_DIR, "brand.html"));
  }

  if (normalizedPath === "/logo-concepts") {
    return res.sendFile(path.join(LANDING_DIR, "logo-concepts.html"));
  }

  if (normalizedPath === "/logo-final") {
    return res.sendFile(path.join(LANDING_DIR, "logo-final.html"));
  }

  // SEO landing cluster. Each targets a distinct search term and carries its
  // own canonical, so they must resolve to their own file — serving index.html
  // for these would make every URL a duplicate of the home page.
  const SEO_PAGES = new Set(["netcdf-to-csv", "imdaa-to-csv", "era5-to-csv", "cmip6-to-csv", "aws-to-csv", "esgf-to-csv"]);
  const seoSlug = normalizedPath.replace(/^\//, "");
  if (SEO_PAGES.has(seoSlug)) {
    return sendTemplatedLanding(res, path.join(LANDING_DIR, "seo", `${seoSlug}.html`));
  }

  if (dashboardRoutes.has(normalizedPath)) {
    return res.sendFile(path.join(DASHBOARD_DIR, "dashboard.html"));
  }

  if (publicRoutes.has(normalizedPath)) {
    return sendTemplatedLanding(res, path.join(LANDING_DIR, "index.html"));
  }

  // Unknown path: a real 404, not the home page with a 200.
  //
  // The catch-all used to serve index.html for ANY url, which is a soft 404:
  // every typo and every crawler-invented path returned 200 with identical
  // content, generating unbounded duplicate content and hiding genuinely broken
  // links. Search engines treat that as a quality signal against the site.
  res.status(404).sendFile(path.join(LANDING_DIR, "index.html"));
});

// ── Socket.IO rate limiting ───────────────────────────────────────────────
const WS_RATE_WINDOW_MS = 10_000;
const WS_RATE_MAX_EVENTS = 100;

io.use((socket, next) => {
  let eventCount = 0;
  let windowStart = Date.now();

  socket.onAny(() => {
    const now = Date.now();
    if (now - windowStart > WS_RATE_WINDOW_MS) {
      eventCount = 0;
      windowStart = now;
    }
    eventCount++;
    if (eventCount > WS_RATE_MAX_EVENTS) {
      log.warn(`[WS_RATE] disconnecting ${socket.id} — exceeded ${WS_RATE_MAX_EVENTS} events/${WS_RATE_WINDOW_MS}ms`);
      socket.disconnect(true);
    }
  });
  next();
});

// ── Socket.IO auth + rooms ────────────────────────────────────────────────
io.use(async (socket, next) => {
  try {
    socket.data.user = await resolveSocketUser(socket.handshake.auth || {});
    next();
  } catch (err) {
    next(err);
  }
});

// ── Compute node agents ───────────────────────────────────────────────────
// Agents dial OUT to us and hold the connection open, because a machine at home
// is behind NAT and cannot be dialled into. Work is pushed down this socket.

agentNamespace.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const node = nodeRegistry.authenticateNode(token);
  if (!node) {
    // Deliberately uninformative: a caller probing tokens learns only that this
    // one failed, not whether the node exists or is merely disabled.
    next(new Error("Node authentication failed."));
    return;
  }
  socket.data.nodeId = node.id;
  next();
});

agentNamespace.on("connection", (socket) => {
  const nodeId = socket.data.nodeId;
  const auth = socket.handshake.auth || {};

  nodeRegistry.markOnline(nodeId, {
    socketId: socket.id,
    platform: auth.platform,
    capabilities: auth.capabilities,
  });
  log.system.info(`[NODE] ${nodeId} connected (${auth.platform || "unknown"})`);

  socket.emit("registered", {
    nodeId,
    node: nodeRegistry.getNode(nodeId),
    // The agent refuses user-supplied correction modules unless the admin has
    // opted this node in — running someone else's Python on a personal machine
    // is a decision the machine's owner has to make explicitly.
    allowCustomModules: nodeRegistry.getNode(nodeId)?.allowCustomModules === true,
  });

  socket.on("heartbeat", () => {
    nodeRegistry.heartbeat(nodeId);
  });

  // Relay everything the node reports about a job onto the per-job channel
  // spawnRemote() is listening on. The payloads are the SAME JSON events the
  // local worker emits, so nothing downstream has to know this ran elsewhere.
  socket.on("job_event", (payload) => {
    if (!payload?.jobId) return;
    agentNamespace.emit(`result:${payload.jobId}`, { type: "event", event: payload.event });
  });

  socket.on("job_complete", (payload) => {
    if (!payload?.jobId) return;
    agentNamespace.emit(`result:${payload.jobId}`, {
      type: "complete",
      code: payload.code ?? 0,
      cancelled: Boolean(payload.cancelled),
    });
  });

  socket.on("job_failed", (payload) => {
    if (!payload?.jobId) return;
    agentNamespace.emit(`result:${payload.jobId}`, { type: "failed", error: payload.error });
  });

  // Cold-tier transfer confirmations.
  socket.on("archive_result", (payload) => {
    if (payload?.transferId) agentNamespace.emit(`archive:${payload.transferId}`, payload);
  });

  socket.on("restore_result", (payload) => {
    if (payload?.transferId) agentNamespace.emit(`restore:${payload.transferId}`, payload);
  });

  socket.on("disconnect", (reason) => {
    // Anything this node was running is now orphaned. Re-queueing is what makes
    // a closed laptop lid a non-event rather than a lost job.
    const orphaned = nodeRegistry.markOffline(nodeId);
    log.system.warn(
      `[NODE] ${nodeId} disconnected (${reason})` +
      (orphaned.length ? `; re-queueing ${orphaned.length} job(s)` : "")
    );
    for (const jobId of orphaned) {
      agentNamespace.emit(`result:${jobId}`, {
        type: "failed",
        error: `Compute node went offline (${reason}).`,
      });
    }
  });
});

// A node can vanish without a clean disconnect — a sleeping laptop stops
// sending without closing the socket. Sweep for lapsed heartbeats.
const _nodeSweepInterval = setInterval(() => {
  for (const nodeId of nodeRegistry.findStaleNodes()) {
    const orphaned = nodeRegistry.markOffline(nodeId);
    log.system.warn(`[NODE] ${nodeId} heartbeat lapsed; re-queueing ${orphaned.length} job(s)`);
    for (const jobId of orphaned) {
      agentNamespace.emit(`result:${jobId}`, { type: "failed", error: "Compute node stopped responding." });
    }
  }
}, 30_000);
_nodeSweepInterval.unref?.();

io.on("connection", (socket) => {
  const user = socket.data.user;
  socket.join(userRoom(user.uid));

  socket.on("join_job", async (jobId) => {
    if (typeof jobId !== "string" || !jobId.trim()) return;
    const normalizedJobId = jobId.trim();

    const job = await loadOwnedJob(user, normalizedJobId);
    if (!job) {
      socket.emit("error", { message: "Job not found." });
      return;
    }

    socket.join(jobRoom(normalizedJobId));
    socket.emit("job_update", serializeJob(normalizedJobId, job));
  });

  socket.on("leave_job", (jobId) => {
    if (typeof jobId === "string" && jobId.trim()) {
      socket.leave(jobRoom(jobId.trim()));
    }
  });
});

// ── Global Error Handler ────────────────────────────────────────────────────
app.use((err, req, res, _next) => {
  const reqId = req.id || "unknown";
  const status = err.status || 500;
  const code = err.code || "INTERNAL_ERROR";
  
  log.api.error({
    reqId,
    err: err.message,
    stack: err.stack,
    status,
    code,
    path: req.originalUrl,
    method: req.method,
    ip: req.ip
  }, "Request error");

  // Don't leak internal error details in production
  const isProduction = process.env.NODE_ENV === "production";
  const message = isProduction && status === 500 
    ? "Internal server error" 
    : err.message || "Unexpected server error";

  if (!res.headersSent) {
    res.status(status).json({ 
      error: message, 
      code,
      reqId: isProduction ? undefined : reqId
    });
  }
});

// ── 404 Handler for API routes ──────────────────────────────────────────────
app.use("/api/*", (req, res) => {
  log.api.warn({ reqId: req.id, path: req.originalUrl, method: req.method }, "API endpoint not found");
  res.status(404).json({ error: "API endpoint not found", code: "NOT_FOUND" });
});

// ── Exports (consumed by test/http-smoke.test.js via supertest) ───────────
export { app, server };

// ── Start ─────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;

if (!process.env.IMDAA_TEST_MODE) server.listen(PORT, "localhost", async () => {
  // Storage backend — must be first so all routes and maintenance can use it.
  fileBackend = await createStorage();

  // Node registry before the queue: a handler may dispatch remotely on its very
  // first job, and chooseNode() must not be consulted against an unloaded
  // registry (which would silently answer "no nodes" and run everything here).
  const nodeState = nodeRegistry.initNodes({
    storePath: path.join(SETTINGS_DIR, "nodes.json"),
    secret: SERVER_SECRET,
    logger: { error: (m) => log.system.error(m), warn: (m) => log.system.warn(m), info: (m) => log.system.info(m) },
  });
  if (nodeState.nodeCount > 0 && !PUBLIC_BASE_URL) {
    // Enrolled nodes that can never receive work is a silent misconfiguration,
    // so say it once at boot rather than letting them idle unexplained.
    log.system.warn(
      `[NODE] ${nodeState.nodeCount} node(s) enrolled but PUBLIC_BASE_URL/APP_DOMAIN is unset — ` +
      "remote dispatch is disabled and all jobs will run on this server."
    );
  }

  startStorageMaintenance();
  startMembershipExpirySweep();

  // Queue next, then cleanup — cleanupStuckJobs() asks the queue whether a job
  // is still pending, so it must not run before initQueue() has settled.
  await initQueue({
    handlers: {
      convert: (jobId, payload) =>
        runConvert(
          jobId,
          payload.variants,
          payload.outputPath,
          payload.threads,
          payload.spatialFilters,
          payload.distanceThreshold,
          payload.region
        ),
      peek: (jobId) => runPeek(jobId),
      download: (jobId, payload) => {
        const t = payload?.source?.type;
        if (t === "cmip6-gee") return runCmip6GeeDownload(jobId, payload);
        if (t === "cmip6") return runCmip6Download(jobId, payload);
        if (t === "esgf") return runCmip6Download(jobId, payload);
        if (t === "aws") return runAwsDownload(jobId, payload);
        return runEra5Download(jobId, payload);
      },
    },
    getUserLimit: (uid) => {
      if (!uid) return 1;
      const limit = Number(getUserPolicySnapshot(uid)?.threadLimit);
      return Number.isFinite(limit) && limit > 0 ? limit : 1;
    },
    logger: {
      info: (m) => log.system.info(m),
      warn: (m) => log.system.warn(m),
      error: (m) => log.system.error(m),
    },
  });

  await cleanupStuckJobs();

  console.log(`\n🌧️  NetCDF Studio API v2.0.0`);
  console.log(`   Environment : ${process.env.NODE_ENV || "development"}`);
  console.log(`   Node.js     : ${process.version}`);
  console.log(`   Port        : http://0.0.0.0:${PORT}`);
  console.log(`   Frontend    : ${FRONTEND_DIR}`);
  console.log(`   Python      : ${PYTHON_BIN} ${WORKER_PY}`);
  console.log(`   Queue       : ${isQueueEnabled() ? `redis (concurrency ${process.env.QUEUE_CONCURRENCY || 2})` : "direct-spawn (no redis)"}`);
  console.log(`   Upload      : timeout ${UPLOAD_TIMEOUT_MS / 3600000}h, limit ${USER_STORAGE_LIMIT / (1024 ** 3)} GB/user`);
  console.log(
    `   Storage     : ${S3_ENABLED
      ? `S3 (${S3_ENDPOINT || "default"}, bucket: ${S3_BUCKET || "—"}, region: ${S3_REGION || "—"})`
      : `local (${STORAGE_ROOT})`
    }`
  );
  if (!S3_ENABLED) {
    // Detect whether STORAGE_ROOT sits on a container-ephemeral overlay
    // filesystem. On Linux, /proc/mounts lists the mount type for each path;
    // if the closest ancestor is an "overlay" mount the data will be lost on
    // restart. We only print the warning — we do not abort — so deployments
    // with a bind-mounted host path still start cleanly.
    let storageIsEphemeral = false;
    try {
      const mounts = fs.readFileSync("/proc/mounts", "utf8");
      const mountEntries = mounts.trim().split("\n").map(l => {
        const [, mp, type] = l.split(" ");
        return { mp, type };
      });
      // Find the longest prefix mount that covers STORAGE_ROOT.
      const resolved = path.resolve(STORAGE_ROOT);
      const best = mountEntries
        .filter(e => resolved.startsWith(e.mp))
        .sort((a, b) => b.mp.length - a.mp.length)[0];
      if (best?.type === "overlay") storageIsEphemeral = true;
    } catch { /* /proc/mounts not available (macOS dev) — skip */ }

    if (storageIsEphemeral) {
      console.warn("\n" + "!".repeat(72));
      console.warn("  ⚠️  DATA LOSS RISK: S3_ENABLED=false but storage is on an");
      console.warn(`     ephemeral container overlay filesystem (${STORAGE_ROOT}).`);
      console.warn("     All uploaded files and CSVs will be LOST on container restart.");
      console.warn("     Mount a persistent volume at /app/app/storage or set S3_ENABLED=true.");
      console.warn("!".repeat(72) + "\n");
    } else if (process.env.NODE_ENV === "production") {
      console.warn(`⚠️  S3_ENABLED=false — using local disk (${STORAGE_ROOT}). Ensure a` +
        " persistent volume is mounted; data is lost if the container filesystem is ephemeral.");
    }
  }
  console.log(
    `   Auth        : ${FIREBASE_ADMIN_READY
      ? "firebase-admin (full)"
      : FIREBASE_TOKEN_VERIFICATION_READY
        ? `firebase-public-certs (${FIREBASE_PROJECT_ID})`
        : "⚠️  disabled — no service account or project ID"
    }`
  );
  console.log(
    `   Firebase DB : ${FIREBASE_ADMIN_READY ? "connected" : "not connected"}`
  );
  console.log(
    `   CDS/ERA5    : ${CDS_API_URL ? `configured (${CDS_API_URL})` : "⚠️  CDS_API_URL not set — ERA5 downloads disabled"}`
  );
  const geeReady = Boolean(serviceAccount?.client_email && serviceAccount?.private_key && FIREBASE_PROJECT_ID);
  console.log(
    `   GEE/CMIP6   : ${geeReady
      ? `service-account (${serviceAccount.client_email}) · project: ${FIREBASE_PROJECT_ID}`
      : "⚠️  not configured — CMIP6 downloads disabled"
    }`
  );
  if (geeReady) {
    console.log(`   GEE/CMIP6   : Ensure Earth Engine API is enabled and project ${FIREBASE_PROJECT_ID} is registered at code.earthengine.google.com/register`);
  }
  if (PUBLIC_BASE_URL) {
    console.log(`   Public URL  : ${PUBLIC_BASE_URL}`);
  } else {
    console.log(`   Public URL  : ⚠️  PUBLIC_BASE_URL not set — remote compute nodes disabled`);
  }
  if (ADMIN_EMAILS.length) {
    console.log(`   Admins      : ${ADMIN_EMAILS.join(", ")}`);
  } else {
    console.log(`   Admins      : ⚠️  none configured (ADMIN_EMAILS)`);
  }
  console.log();
}); // end server.listen
