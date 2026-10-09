/**
 * Configuration constants — all derived from process.env at import time.
 * No side effects except environment validation; safe to import from any module.
 */

import path from "path";
import fs from "fs";
import os from "os";
import { fileURLToPath } from "url";
import { randomBytes } from "crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

// ── Server secret ────────────────────────────────────────────────────────────
export const SERVER_SECRET = process.env.SERVER_SECRET || randomBytes(32).toString("hex");

// ── Public origin ─────────────────────────────────────────────────────────────
export const PUBLIC_BASE_URL = String(
  process.env.PUBLIC_BASE_URL ||
  (process.env.APP_DOMAIN ? `https://${process.env.APP_DOMAIN}` : "")
).replace(/\/+$/, "");

// ── Copernicus CDS ────────────────────────────────────────────────────────────
export const CDS_API_URL = process.env.CDS_API_URL || "";
export const COPERNICUS_ATTRIBUTION =
  "Generated using Copernicus Climate Change Service information " +
  `${new Date().getUTCFullYear()}. Neither the European Commission nor ECMWF ` +
  "is responsible for any use of the Copernicus information or data it contains.";

// ── Google Earth Engine OAuth ─────────────────────────────────────────────────
export const GEE_CLIENT_ID = process.env.GEE_CLIENT_ID || "";
export const GEE_CLIENT_SECRET = process.env.GEE_CLIENT_SECRET || "";
export const GEE_REDIRECT_URI = process.env.GEE_REDIRECT_URI || "";
export const GEE_DEFAULT_PROJECT = process.env.GEE_DEFAULT_PROJECT || "";

// ── Scratch paths ─────────────────────────────────────────────────────────────
// There is NO local persistence in this deployment.  Files live in S3 and all
// state lives in the Firebase Realtime Database.  Everything below is ephemeral
// scratch space that exists only so the Python worker has real file descriptors
// to read/write (xarray/netCDF4 cannot operate on object storage directly).
// It is deliberately rooted in the OS temp dir so the container requires no
// writable volume mount and survives redeploys with nothing to migrate.
export const STORAGE_ROOT =
  process.env.SCRATCH_ROOT || path.join(os.tmpdir(), "netcdf-studio");

// Ephemeral scratch tree.  Failure here is fatal: the worker cannot run without
// a writable temp dir, but os.tmpdir() is writable in every sane container.
for (const d of [STORAGE_ROOT, path.join(STORAGE_ROOT, "global", "modules")]) {
  fs.mkdirSync(d, { recursive: true });
}

export const GLOBAL_DIR = path.join(STORAGE_ROOT, "global");
export const MODULES_DIR = path.join(GLOBAL_DIR, "modules");
export const PYTHON_TEMP_DIR =
  process.env.NETCDF_TEMP_DIR ||
  process.env.IMDAA_TEMP_DIR ||
  path.join(STORAGE_ROOT, "tmp");

export const FRONTEND_DIR = path.join(ROOT, "frontend");
export const LANDING_DIR = path.join(FRONTEND_DIR, "landing");
export const DASHBOARD_DIR = path.join(FRONTEND_DIR, "dashboard");
export const ADMIN_DIR = path.join(FRONTEND_DIR, "admin");
export const DOCS_DIR = path.join(FRONTEND_DIR, "docs");
export const SHARED_DIR = path.join(FRONTEND_DIR, "shared");


// ── Python worker ─────────────────────────────────────────────────────────────
export const PYTHON_BIN = process.env.PYTHON_BIN || "python3";
export const WORKER_PY = path.join(ROOT, "python", "worker_entry.py");
export const MODULE_EXEC_PY = path.join(ROOT, "python", "execute_module.py");
export const INSPECT_MODULE_PY = path.join(ROOT, "python", "inspect_module.py");

// ── Limits ────────────────────────────────────────────────────────────────────
export const USER_STORAGE_LIMIT = 10 * 1024 * 1024 * 1024; // 10 GB
export const DEFAULT_THREAD_LIMIT = 4;
export const DEFAULT_MEMBERSHIP_TERM_DAYS = 30;
export const MAX_UPLOAD_BYTES_CEILING = 5 * 1024 * 1024 * 1024; // 5 GB

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

// ── Plan catalog (canonical source of truth — never duplicate elsewhere) ──────
export const DEFAULT_MEMBERSHIP_CATALOG = {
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
  },
};

// ── Auth / admin ──────────────────────────────────────────────────────────────
export const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || "soumalya9862@gmail.com")
  .split(",").map(e => e.trim().toLowerCase()).filter(Boolean);
export const ALLOW_CUSTOM_MODULE_UPLOADS = process.env.ALLOW_CUSTOM_MODULE_UPLOADS === "true";
export const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

// ── Firebase internal ─────────────────────────────────────────────────────────
export const FIREBASE_STORE_PATHS = {
  profiles: "profiles",
  jobs: "jobs",
  membershipRequests: "membershipRequests",
  settings: "settings",
  nodes: "nodes",
};

// ── S3 / MinIO Object Storage (required) ─────────────────────────────────────
// S3 is the only file backend.  There is no local-disk mode to fall back to.
export const S3_ENABLED = true;
export const S3_ENDPOINT = process.env.S3_ENDPOINT || "";
export const S3_ACCESS_KEY = process.env.S3_ACCESS_KEY || "";
export const S3_SECRET_KEY = process.env.S3_SECRET_KEY || "";
export const S3_BUCKET = process.env.S3_BUCKET || "netcdfstudio";
export const S3_REGION = process.env.S3_REGION || "us-east-1";
export const S3_FORCE_PATH_STYLE = process.env.S3_FORCE_PATH_STYLE !== "false";
export const S3_SIGNED_URL_EXPIRY = parseInt(process.env.S3_SIGNED_URL_EXPIRY || "3600", 10);
// Optional: explicitly declare bucket quota so the admin panel can show real capacity.
// Set to the same value as your MinIO `mc admin quota set` command (in bytes).
// Example: S3_BUCKET_QUOTA_BYTES=53687091200  (= 50 GiB)
export const S3_BUCKET_QUOTA_BYTES = (() => {
  const v = parseInt(process.env.S3_BUCKET_QUOTA_BYTES || "0", 10);
  return Number.isFinite(v) && v > 0 ? v : 0;
})();

// ── Misc ──────────────────────────────────────────────────────────────────────
export const ADMIN_AUTH_LOG_THROTTLE_MS = 60 * 1000;
export const CREDENTIAL_KEY_LABEL = "imdaa:credential:v1";
export const MODULE_SCHEMA_CACHE_MAX = 50;
