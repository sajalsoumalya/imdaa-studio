/**
 * IMDAA
// ░░ Enhanced Variables API ──────────────────────────────────────────────────────────
// Returns climate variables with units, corrections, and standards
// Reads from units.json and correction folder if available, falls back to hardcoded
app.get("/api/variables", async (req, res) => {
  try {
    let variables = [];
    // Try to read units.json for unit conversion standards
    try {
      const unitsRes = await fetch('/units.json');
      const unitsData = await unitsRes.json();
      // Build a map of unit conversion IDs
      const unitMap = new Map();
      unitsData.forEach(u => unitMap.set(u.id, u));
      // We'll use unit IDs in the variable data later
      variables.unitMap = unitMap;
    } catch (err) {
      console.warn('⚠️  Could not fetch units.json, using fallback');
    }
    // Try to read correction folder structure
    try {
      const correctionResp = await fetch('/api/correction-modules');
      const correctionData = await correctionResp.json();
      if (correctionData && correctionData.modules) {
        variables.modules = correctionData.modules;
      }
    } catch (err) {
      console.warn('⚠️  Could not fetch correction modules, using fallback');
    }
    // Fallback: hardcoded schema data (kept in sync with HTML)
    if (!variables.length) {
      variables = [
        {
          name: "pressure_sfc",
          label: "Surface Pressure",
          unit: "hPa",
          correction: "Direct from IMDAA",
          standard: "WMO",
          cols: "pressure_sfc"
        },
        {
          name: "tmax",
          label: "Daily Max Temperature",
          unit: "°C",
          correction: "FAO-56: 3-hourly K → daily max °C",
          standard: "WMO",
          cols: "tmax"
        },
        {
          name: "tmin",
          label: "Daily Min Temperature",
          unit: "°C",
          correction: "FAO-56: 3-hourly K → daily min °C",
          standard: "WMO",
          cols: "tmin"
        },
        {
          name: "tmean",
          label: "Daily Mean Temperature",
          unit: "°C",
          correction: "FAO-56: 3-hourly K → daily mean °C",
          standard: "WMO",
          cols: "tmean"
        },
        {
          name: "rain",
          label: "Daily Rainfall Total",
          unit: "mm",
          correction: "Sum 3-hourly precipitation",
          standard: "WMO",
          cols: "rain"
        },
        {
          name: "rh_mean",
          label: "Mean Relative Humidity",
          unit: "%",
          correction: "FAO-56: hourly average",
          standard: "FAO-56",
          cols: "rh_mean"
        },
        {
          name: "rh_max",
          label: "Max Relative Humidity",
          unit: "%",
          correction: "FAO-56: hourly maximum",
          standard: "FAO-56",
          cols: "rh_max"
        },
        {
          name: "rh_min",
          label: "Min Relative Humidity",
          unit: "%",
          correction: "FAO-56: hourly minimum",
          standard: "FAO-56",
          cols: "rh_min"
        },
        {
          name: "vp_actual",
          label: "Actual Vapor Pressure",
          unit: "kPa",
          correction: "Magnus formula from temperature",
          standard: "FAO-56",
          cols: "vp_actual"
        },
        {
          name: "vp_sat",
          label: "Saturation Vapor Pressure",
          unit: "kPa",
          correction: "Magnus formula from temperature",
          standard: "FAO-56",
          cols: "vp_sat"
        },
        {
          name: "vpd",
          label: "Vapor Pressure Deficit",
          unit: "kPa",
          correction: "vp_sat - vp_actual",
          standard: "FAO-56",
          cols: "vpd"
        },
        {
          name: "wind_2m",
          label: "Wind Speed at 2m",
          unit: "m/s",
          correction: "Log-profile adjustment from 10m U/V",
          standard: "FAO-56",
          cols: "wind_2m"
        },
        {
          name: "wind_10m",
          label: "Wind Speed at 10m",
          unit: "m/s",
          correction: "Raw 10m U/V vector magnitude",
          standard: "FAO-56",
          cols: "wind_10m"
        },
        {
          name: "rad_sw_net",
          label: "Net Shortwave Radiation",
          unit: "MJ/m²/day",
          correction: "Integrate shortwave W/m²",
          standard: "WMO",
          cols: "rad_sw_net"
        },
        {
          name: "rad_lw_net",
          label: "Net Longwave Radiation",
          unit: "MJ/m²/day",
          correction: "Integrate longwave W/m²",
          standard: "WMO",
          cols: "rad_lw_net"
        },
        {
          name: "rad_net",
          label: "Net Radiation",
          unit: "MJ/m²/day",
          correction: "rad_sw_net + rad_lw_net",
          standard: "WMO",
          cols: "rad_net"
        },
        {
          name: "et0",
          label: "Reference Evapotranspiration",
          unit: "mm/day",
          correction: "FAO-56 Penman-Monteith",
          standard: "FAO-56",
          cols: "et0"
        },
        {
          name: "soil_0_10",
          label: "Soil Moisture (0-10cm)",
          unit: "m³/m³",
          correction: "Noah LSM 4-layer model",
          standard: "Noah LSM",
          cols: "soil_0_10"
        },
        {
          name: "soil_10_35",
          label: "Soil Moisture (10-35cm)",
          unit: "m³/m³",
          correction: "Noah LSM 4-layer model",
          standard: "Noah LSM",
          cols: "soil_10_35"
        },
        {
          name: "soil_35_100",
          label: "Soil Moisture (35-100cm)",
          unit: "m³/m³",
          correction: "Noah LSM 4-layer model",
          standard: "Noah LSM",
          cols: "soil_35_100"
        },
        {
          name: "soil_total",
          label: "Total Soil Moisture",
          unit: "mm",
          correction: "Sum of 4 layers × depth",
          standard: "Noah LSM",
          cols: "soil_total"
        },
        {
          name: "pressure_sfc",
          label: "Surface Pressure",
          unit: "hPa",
          correction: "Direct from reanalysis",
          standard: "WMO",
          cols: "pressure_sfc"
        }
      ];
    }
    res.json({ variables });
  } catch (err) {
    console.warn('⚠️  Variables API error, falling back to hardcoded data:', err);
    // Fallback: return the hardcoded schema data
    const fallback = [
      {
        name: "pressure_sfc",
        label: "Surface Pressure",
        unit: "hPa",
        correction: "Direct from IMDAA",
        standard: "WMO",
        cols: "pressure_sfc"
      },
      {
        name: "tmax",
        label: "Daily Max Temperature",
        unit: "°C",
        correction: "FAO-56: 3-hourly K → daily max °C",
        standard: "WMO",
        cols: "tmax"
      },
      {
        name: "tmin",
        label: "Daily Min Temperature",
        unit: "°C",
        correction: "FAO-56: 3-hourly K → daily min °C",
        standard: "WMO",
        cols: "tmin"
      },
      {
        name: "tmean",
        label: "Daily Mean Temperature",
        unit: "°C",
        correction: "FAO-56: 3-hourly K → daily mean °C",
        standard: "WMO",
        cols: "tmean"
      },
      {
        name: "rain",
        label: "Daily Rainfall Total",
        unit: "mm",
        correction: "Sum 3-hourly precipitation",
        standard: "WMO",
        cols: "rain"
      },
      {
        name: "rh_mean",
        label: "Mean Relative Humidity",
        unit: "%",
        correction: "FAO-56: hourly average",
        standard: "FAO-56",
        cols: "rh_mean"
      },
      {
        name: "rh_max",
        label: "Max Relative Humidity",
        unit: "%",
        correction: "FAO-56: hourly maximum",
        standard: "FAO-56",
        cols: "rh_max"
      },
      {
        name: "rh_min",
        label: "Min Relative Humidity",
        unit: "%",
        correction: "FAO-56: hourly minimum",
        standard: "FAO-56",
        cols: "rh_min"
      },
      {
        name: "vp_actual",
        label: "Actual Vapor Pressure",
        unit: "kPa",
        correction: "Magnus formula from temperature",
        standard: "FAO-56",
        cols: "vp_actual"
      },
      {
        name: "vp_sat",
        label: "Saturation Vapor Pressure",
        unit: "kPa",
        correction: "Magnus formula from temperature",
        standard: "FAO-56",
        cols: "vp_sat"
      },
      {
        name: "vpd",
        label: "Vapor Pressure Deficit",
        unit: "kPa",
        correction: "vp_sat - vp_actual",
        standard: "FAO-56",
        cols: "vpd"
      },
      {
        name: "wind_2m",
        label: "Wind Speed at 2m",
        unit: "m/s",
        correction: "Log-profile adjustment from 10m U/V",
        standard: "FAO-56",
        cols: "wind_2m"
      },
      {
        name: "wind_10m",
        label: "Wind Speed at 10m",
        unit: "m/s",
        correction: "Raw 10m U/V vector magnitude",
        standard: "FAO-56",
        cols: "wind_10m"
      },
      {
        name: "rad_sw_net",
        label: "Net Shortwave Radiation",
        unit: "MJ/m²/day",
        correction: "Integrate shortwave W/m²",
        standard: "WMO",
        cols: "rad_sw_net"
      },
      {
        name: "rad_lw_net",
        label: "Net Longwave Radiation",
        unit: "MJ/m²/day",
        correction: "Integrate longwave W/m²",
        standard: "WMO",
        cols: "rad_lw_net"
      },
      {
        name: "rad_net",
        label: "Net Radiation",
        unit: "MJ/m²/day",
        correction: "rad_sw_net + rad_lw_net",
        standard: "WMO",
        cols: "rad_net"
      },
      {
        name: "et0",
        label: "Reference Evapotranspiration",
        unit: "mm/day",
        correction: "FAO-56 Penman-Monteith",
        standard: "FAO-56",
        cols: "et0"
      },
      {
        name: "soil_0_10",
        label: "Soil Moisture (0-10cm)",
        unit: "m³/m³",
        correction: "Noah LSM 4-layer model",
        standard: "Noah LSM",
        cols: "soil_0_10"
      },
      {
        name: "soil_10_35",
        label: "Soil Moisture (10-35cm)",
        unit: "m³/m³",
        correction: "Noah LSM 4-layer model",
        standard: "Noah LSM",
        cols: "soil_10_35"
      },
      {
        name: "soil_35_100",
        label: "Soil Moisture (35-100cm)",
        unit: "m³/m³",
        correction: "Noah LSM 4-layer model",
        standard: "Noah LSM",
        cols: "soil_35_100"
      },
      {
        name: "soil_total",
        label: "Total Soil Moisture",
        unit: "mm",
        correction: "Sum of 4 layers × depth",
        standard: "Noah LSM",
        cols: "soil_total"
      },
      {
        name: "pressure_sfc",
        label: "Surface Pressure",
        unit: "hPa",
        correction: "Direct from reanalysis",
        standard: "WMO",
        cols: "pressure_sfc"
      }
    ];
    res.json({ variables: fallback });
  }
});

// ░░ Correction Modules API ──────────────────────────────────────────────────────────
// Returns the list of correction modules from the correction folder
// Each module includes the scientific theory and input/output details
app.get('/api/correction-modules', async (req, res) => {
  try {
    const modules = [];
    const correctionFolders = ['Temperature', 'WindSpeed', 'VaporPressure', 'RainfallErosivity', 'RelativeHumidity', 'SoilMoisture'];
    for (const folder of correctionFolders) {
      const folderPath = path.join('correction', folder);
      try {
        const fs = require('fs');
        const files = fs.readdirSync(folderPath);
        // Read .md theory files for module description
        let theoryContent = '';
        let correctionScript = '';
        for (const file of files) {
          if (file.endsWith('.md')) {
            const mdContent = fs.readFileSync(path.join(folderPath, file), 'utf8');
            theoryContent += mdContent + '\n';
          }
          if (file.endsWith('.py')) {
            const pyContent = fs.readFileSync(path.join(folderPath, file), 'utf8');
            correctionScript += pyContent + '\n';
          }
        }
        // Extract module name from folder name
        const moduleName = folder.replace(/([A-Z])/g, ' $1').trim();
        modules.push({
          name: moduleName,
          theory: theoryContent || 'Theory description not available',
          script: correctionScript || 'Correction script not available',
          folder: folder
        });
      } catch (e) {
        console.warn('⚠️  Could not read correction folder:', folder, e);
      }
    }
    res.json({ modules });
  } catch (err) {
    console.warn('⚠️  Correction modules API error:', err);
    res.json({ modules: [] });
  }
});

// ░░ Settings API ─────────────────────────────────────────────────────────── Converter — Express API Server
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
import * as multerPkg from "multer";
import { createServer } from "http";
import { Server } from "socket.io";
import { v4 as uuidv4 } from "uuid";
import pino from "pino";
import path from "path";
import fs from "fs";
import os from "os";
import readline from "readline";
import { fileURLToPath } from "url";
import admin from "firebase-admin";
import { spawn, spawnSync } from "child_process";
import { EventEmitter } from "events";
import { createVerify, createHmac, createHash, randomBytes, timingSafeEqual } from "crypto";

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
 * @property {string} status - uploaded | peeking | peeked | converting | done | error | cancelled | interrupted
 * @property {string} mode - online | offline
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

// ── Mode & Global Server Secret ────────────────────────────────────────────
const MODE = process.env.MODE || "online";
const SERVER_SECRET = process.env.SERVER_SECRET || randomBytes(32).toString("hex");
if (!process.env.SERVER_SECRET) {
  if (MODE === "online") {
    console.error("FATAL: SERVER_SECRET env var is required in online mode. Refusing to start with an ephemeral secret.");
    process.exit(1);
  }
  console.warn("\u26a0\ufe0f SERVER_SECRET not set. Using ephemeral secret (offline/dev only). Download tokens will not survive restarts.");
}

// ── Persistent Storage Config (The Ideal Way) ──────────────────────────────
const STORAGE_ROOT = process.env.STORAGE_ROOT || 
                     (fs.existsSync("/mnt/imdaa-storage") ? "/mnt/imdaa-storage" : path.join(__dirname, "storage"));
const GLOBAL_DIR = path.join(STORAGE_ROOT, "global");
const SETTINGS_DIR = path.join(STORAGE_ROOT, "settings");
const MODULES_DIR = path.join(GLOBAL_DIR, "modules");

/**
 * Generates and ensures the existence of user-specific storage directories.
 * Legacy structure: storage/users/<UID>/{uploads,outputs,corrected}
 */
function getStoragePaths(uid) {
  if (!uid) return null;
  const userRoot = path.join(STORAGE_ROOT, "users", uid);
  const paths = {
    root: userRoot,
    uploads: path.join(userRoot, "uploads"),
    processed: path.join(userRoot, "outputs"),
    corrected: path.join(userRoot, "corrected"),
    datasets: path.join(userRoot, "datasets"),
  };

  // Ensure directories exist (with error handling for permission issues)
  Object.values(paths).forEach(p => {
    if (!fs.existsSync(p)) {
      try {
        fs.mkdirSync(p, { recursive: true });
      } catch (err) {
        // Log but don't crash - storage might be read-only or permission restricted
        if (err.code !== "EACCES") {
          console.error(`[STORAGE] Failed to create directory ${p}:`, err.message);
        }
      }
    }
  });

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
 * Create a new dataset for an uploaded file
 */
function createDataset(uid, uploadFilename, metadata = {}) {
  const datasetId = uuidv4();
  const paths = getDatasetPaths(uid, datasetId);

  // Create directory structure
  [paths.source, paths.processed, paths.corrections].forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  });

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

  fs.writeFileSync(paths.meta, JSON.stringify(meta, null, 2));
  return { datasetId, paths, meta };
}

/**
 * Update dataset metadata (e.g., after processing or correction)
 */
function updateDatasetMeta(uid, datasetId, updates) {
  const paths = getDatasetPaths(uid, datasetId);
  if (!fs.existsSync(paths.meta)) return null;

  const meta = JSON.parse(fs.readFileSync(paths.meta, "utf8"));
  const updated = { ...meta, ...updates, updatedAt: Date.now() };
  fs.writeFileSync(paths.meta, JSON.stringify(updated, null, 2));
  return updated;
}

/**
 * Add file to dataset and update relationships
 */
function addFileToDataset(uid, datasetId, fileType, filename) {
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

  fs.writeFileSync(paths.meta, JSON.stringify(meta, null, 2));
  return meta;
}

/**
 * Delete entire dataset (cascade delete - source + all derived files)
 */
function deleteDataset(uid, datasetId) {
  const paths = getDatasetPaths(uid, datasetId);
  if (!fs.existsSync(paths.root)) return false;

  // Delete all files in dataset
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

  // Delete meta.json
  if (fs.existsSync(paths.meta)) {
    fs.unlinkSync(paths.meta);
  }

  // Delete empty subdirectories
  for (const dir of dirs) {
    if (fs.existsSync(dir)) {
      try { fs.rmdirSync(dir); } catch { /* ignore if not empty */ }
    }
  }

  // Delete dataset root
  try { fs.rmdirSync(paths.root); } catch { /* ignore */ }

  return true;
}

/**
 * Delete source file from dataset - triggers cascade delete of all derived files
 */
function deleteSourceFromDataset(uid, datasetId) {
  const paths = getDatasetPaths(uid, datasetId);
  if (!fs.existsSync(paths.meta)) return { success: false, error: "Dataset not found" };

  const meta = JSON.parse(fs.readFileSync(paths.meta, "utf8"));
  const deletedFiles = [];

  // Delete source file
  if (meta.sourceFile) {
    const sourcePath = path.join(paths.source, meta.sourceFile);
    if (fs.existsSync(sourcePath)) {
      fs.unlinkSync(sourcePath);
      deletedFiles.push(meta.sourceFile);
    }
  }

  // Cascade delete: remove ALL processed files
  for (const processedFile of meta.files.processed) {
    const filePath = path.join(paths.processed, processedFile);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      deletedFiles.push(processedFile);
    }
  }

  // Cascade delete: remove ALL correction files
  for (const corrFile of meta.files.corrections) {
    const filePath = path.join(paths.corrections, corrFile);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      deletedFiles.push(corrFile);
    }
  }

  // Update meta to reflect deletion
  meta.files.source = [];
  meta.files.processed = [];
  meta.files.corrections = [];
  meta.relationships = { sourceToProcessed: [], sourceToCorrections: [] };
  meta.updatedAt = Date.now();
  fs.writeFileSync(paths.meta, JSON.stringify(meta, null, 2));

  return { success: true, deletedFiles };
}

/**
 * Delete an individual file from a dataset (processed or correction)
 */
function deleteDatasetFile(uid, datasetId, subfolder, filename) {
  if (!isSafePathComponent(subfolder) || !isSafePathComponent(filename)) {
    return { success: false, error: "Invalid path component." };
  }
  if (subfolder !== "processed" && subfolder !== "corrections" && subfolder !== "source") {
    return { success: false, error: "Invalid subfolder. Use source, processed, or corrections." };
  }

  const paths = getDatasetPaths(uid, datasetId);
  if (!paths || !fs.existsSync(paths.meta)) return { success: false, error: "Dataset not found" };

  const filePath = path.join(paths[subfolder], filename);
  if (!fs.existsSync(filePath)) return { success: false, error: "File not found on disk" };

  fs.unlinkSync(filePath);

  // Update meta to remove the file reference
  const meta = JSON.parse(fs.readFileSync(paths.meta, "utf8"));
  if (subfolder === "processed" && meta.files.processed) {
    meta.files.processed = meta.files.processed.filter((f) => f !== filename);
  } else if (subfolder === "corrections" && meta.files.corrections) {
    meta.files.corrections = meta.files.corrections.filter((f) => f !== filename);
  } else if (subfolder === "source" && meta.files.source) {
    meta.files.source = meta.files.source.filter((f) => f !== filename);
    if (meta.sourceFile === filename) meta.sourceFile = null;
  }
  meta.updatedAt = Date.now();
  fs.writeFileSync(paths.meta, JSON.stringify(meta, null, 2));

  return { success: true, deletedFile: filename };
}

/**
 * List all datasets for a user with their file counts
 */
function listDatasets(uid) {
  const userPaths = getStoragePaths(uid);
  if (!userPaths.datasets || !fs.existsSync(userPaths.datasets)) return [];

  const datasetIds = fs.readdirSync(userPaths.datasets).filter(d => {
    try {
      return fs.statSync(path.join(userPaths.datasets, d)).isDirectory();
    } catch { return false; }
  });

  return datasetIds.map(id => {
    const metaPath = path.join(userPaths.datasets, id, "meta.json");
    if (!fs.existsSync(metaPath)) return { id, name: "Unknown", fileCount: 0 };

    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      return {
        id: meta.id,
        name: meta.name,
        createdAt: meta.createdAt,
        updatedAt: meta.updatedAt,
        sourceFile: meta.sourceFile,
        fileCount: (meta.files.source?.length || 0) +
                   (meta.files.processed?.length || 0) +
                   (meta.files.corrections?.length || 0),
        hasSource: (meta.files.source?.length || 0) > 0,
        hasProcessed: (meta.files.processed?.length || 0) > 0,
        hasCorrections: (meta.files.corrections?.length || 0) > 0
      };
    } catch {
      return { id, name: "Corrupted", fileCount: 0 };
    }
  });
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

// Ensure base directories exist
[STORAGE_ROOT, GLOBAL_DIR, SETTINGS_DIR, MODULES_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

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
const DB_BACKUPS_DIR = path.join(STORAGE_ROOT, "db-backups");

// ── Settings (must be loaded before bootstrap functions) ──────────────────────


if (!fs.existsSync(DB_BACKUPS_DIR)) {
  fs.mkdirSync(DB_BACKUPS_DIR, { recursive: true });
}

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
const WORKER_PY = path.join(ROOT, "python", "worker_entry.py");
const MODULE_EXEC_PY = path.join(ROOT, "python", "execute_module.py");
const INSPECT_MODULE_PY = path.join(ROOT, "python", "inspect_module.py");
const USER_STORAGE_LIMIT = 10 * 1024 * 1024 * 1024; // 10 GB
const DEFAULT_THREAD_LIMIT = 4;
const DEFAULT_MEMBERSHIP_TERM_DAYS = 30;

const DEFAULT_MEMBERSHIP_CATALOG = {
  FREE: {
    id: "FREE",
    label: "Free Tier",
    headline: "Evaluate IMDAA Studio at no cost",
    description: "1 GB server storage with 1 processing thread. Perfect for testing and small research projects. No credit card required.",
    storageLimit: 1 * 1024 * 1024 * 1024,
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
    description: "10GB server storage with 1 processing thread for focused monthly archive work.",
    storageLimit: 10 * 1024 * 1024 * 1024,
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
    description: "55GB server storage with 2 processing threads for heavier recurring processing runs.",
    storageLimit: 55 * 1024 * 1024 * 1024,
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
    threadLimit: null,
    monthlyPriceInr: null,
    priceLabel: "Discussion required",
    active: true,
    discussionRequired: true,
  },
};

const ALLOW_INSECURE_LOCAL_AUTH = process.env.ALLOW_INSECURE_LOCAL_AUTH === "true";

// Load settings after default constants are initialized to avoid TDZ issues
const sysSettings = loadSettings();
const ADMIN_UID = process.env.ADMIN_UID || "";
const ALLOW_CUSTOM_MODULE_UPLOADS = process.env.ALLOW_CUSTOM_MODULE_UPLOADS === "true";
const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

const engineBus = new EventEmitter();
const moduleSchemaCache = new Map();
const MODULE_SCHEMA_CACHE_MAX = 50;
const activeCorrectionRuns = new Set();

// ── Firebase Admin Setup ──────────────────────────────────────────────────
let db = null;
try {
  const serviceAccountPath = path.join(__dirname, "firebase-service-key.json");
const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
let serviceAccount = null;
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
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      databaseURL:
        serviceAccount.database_url ||
        `https://${serviceAccount.project_id}-default-rtdb.firebaseio.com`,
    });
    db = admin.database();
    console.log("✅ Firebase Admin initialized — secure user sync enabled.");
  } else {
    console.warn("⚠️  firebase-service-key.json missing. Online auth sync disabled.");
  }
} catch (err) {
  console.warn("⚠️  Failed to init Firebase Admin:", err.message);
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
const FIREBASE_BACKUP_INTERVAL_MS = 2 * 60 * 60 * 1000;
const FIREBASE_BACKUP_RETENTION_MS = 10 * 24 * 60 * 60 * 1000;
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

function formatBackupStamp(timestamp = Date.now()) {
  return new Date(timestamp).toISOString().replace(/[:.]/g, "-");
}

function pruneExpiredFirebaseBackups() {
  try {
    const cutoff = Date.now() - FIREBASE_BACKUP_RETENTION_MS;
    fs.readdirSync(DB_BACKUPS_DIR)
      .filter(name => name.startsWith("firebase-rtdb-backup-") && name.endsWith(".json"))
      .forEach(name => {
        const filePath = path.join(DB_BACKUPS_DIR, name);
        const stat = fs.statSync(filePath);
        if ((stat.mtimeMs || 0) < cutoff) {
          fs.unlinkSync(filePath);
        }
      });
  } catch (err) {
    console.warn("⚠️  Failed to prune old Firebase backups:", err.message);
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

function normalizeMembershipPlanRecord(planId, rawPlan = {}) {
  const normalizedId = normalizeMembershipPlanId(planId) || "PRO";
  const fallback = DEFAULT_MEMBERSHIP_CATALOG[normalizedId];
  const parsedStorageLimit = Number(rawPlan.storageLimit);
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
    threadLimit: Number.isFinite(parsedThreadLimit) && parsedThreadLimit > 0
      ? Math.max(1, Math.min(32, Math.round(parsedThreadLimit)))
      : fallback.threadLimit,
    monthlyPriceInr: Number.isFinite(parsedMonthlyPrice) && parsedMonthlyPrice > 0
      ? Math.round(parsedMonthlyPrice)
      : fallback.monthlyPriceInr,
    priceLabel: cleanProfileText(rawPlan.priceLabel ?? fallback.priceLabel, 80) || fallback.priceLabel,
    active: rawPlan.active === false ? false : true,
    discussionRequired: rawPlan.discussionRequired === true || fallback.discussionRequired === true,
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
  try {
    fs.writeFileSync(PROFILE_STORE_PATH, JSON.stringify(localProfileStore, null, 2));
  } catch (err) {
    console.error("Failed to save local profile store:", err.message);
  }
  if (!skipFirebase) {
    mirrorStoreToFirebase(FIREBASE_STORE_PATHS.profiles, localProfileStore, "profiles");
  }
}

function saveLocalJobStore({ skipFirebase = false } = {}) {
  try {
    fs.writeFileSync(JOB_STORE_PATH, JSON.stringify(localJobStore, null, 2));
  } catch (err) {
    console.error("Failed to save local job store:", err.message);
  }
  if (!skipFirebase) {
    mirrorStoreToFirebase(FIREBASE_STORE_PATHS.jobs, localJobStore, "jobs");
  }
}

function saveMembershipRequestStore({ skipFirebase = false } = {}) {
  try {
    fs.writeFileSync(MEMBERSHIP_REQUESTS_PATH, JSON.stringify(membershipRequestStore, null, 2));
  } catch (err) {
    console.error("Failed to save membership request store:", err.message);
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
    displayName: payload.name || null,
    authType: "firebase",
    deviceId: null,
  };
}

const multer = multerPkg.default || multerPkg;

const storage = multer.diskStorage({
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

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024 * 1024, // 5GB (per file; total quota still enforced)
  },
});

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
      fs.writeFileSync(SETTINGS_PATH, JSON.stringify(initial, null, 2));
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
        // moduleId is the folder name, lowercase, with optional _pipeline suffix removed
        const moduleId = pipeline.toLowerCase().replace(/_pipeline$/, "");
        activeIds.add(moduleId);

        const moduleLabel = pipeline.replace(/_/g, " ").replace(/\sPipeline$/i, "");

        // Inspect module for schema and required variables
        let schema = null;
        let reqVars = ["Target Variable"];
        try {
            const inspect = spawnSync(PYTHON_BIN, [INSPECT_MODULE_PY, "--module_path", pyPath]);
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

async function restorePersistentStoresFromFirebase() {
  if (!FIREBASE_ADMIN_READY) return;

  try {
    if (!LOCAL_PROFILE_STORE_PRESENT || Object.keys(localProfileStore).length === 0) {
      const remoteProfiles = await readFirebaseStore(FIREBASE_STORE_PATHS.profiles);
      if (isObjectLike(remoteProfiles) && Object.keys(remoteProfiles).length > 0) {
        replaceObjectContents(localProfileStore, remoteProfiles);
        saveLocalProfileStore({ skipFirebase: true });
        console.log(`☁️  Restored ${Object.keys(localProfileStore).length} profile record(s) from Firebase.`);
      }
    }

    if (!LOCAL_JOB_STORE_PRESENT || Object.keys(localJobStore).length === 0) {
      const remoteJobs = await readFirebaseStore(FIREBASE_STORE_PATHS.jobs);
      if (isObjectLike(remoteJobs) && Object.keys(remoteJobs).length > 0) {
        const normalizedRemoteJobs = normalizeLoadedJobStore(remoteJobs).store;
        replaceObjectContents(localJobStore, normalizedRemoteJobs);
        saveLocalJobStore({ skipFirebase: true });
        console.log(`☁️  Restored ${Object.keys(localJobStore).length} job bucket(s) from Firebase.`);
      }
    }

    if (!LOCAL_MEMBERSHIP_REQUESTS_PRESENT || Object.keys(membershipRequestStore).length === 0) {
      const remoteMembershipRequests = await readFirebaseStore(FIREBASE_STORE_PATHS.membershipRequests);
      if (isObjectLike(remoteMembershipRequests) && Object.keys(remoteMembershipRequests).length > 0) {
        replaceObjectContents(membershipRequestStore, remoteMembershipRequests);
        saveMembershipRequestStore({ skipFirebase: true });
        console.log(`☁️  Restored ${Object.keys(membershipRequestStore).length} membership request(s) from Firebase.`);
      }
    }

    if (!LOCAL_SETTINGS_STORE_PRESENT) {
      const remoteSettings = await readFirebaseStore(FIREBASE_STORE_PATHS.settings);
      if (isObjectLike(remoteSettings) && Object.keys(remoteSettings).length > 0) {
        replaceObjectContents(sysSettings, normalizeMembershipSettings(remoteSettings));
        fs.writeFileSync(SETTINGS_PATH, JSON.stringify(sysSettings, null, 2));
        console.log("☁️  Restored settings store from Firebase.");
      }
    }
  } catch (err) {
    console.warn("⚠️  Firebase restore bootstrap failed:", err.message);
  }
}

async function backupFirebaseToDisk(reason = "scheduled") {
  if (!FIREBASE_ADMIN_READY) return false;

  try {
    await firebaseMirrorQueue;
    const snapshot = {
      createdAt: now(),
      reason,
      source: "firebase-realtime-database",
      projectId: resolveFirebaseProjectId() || "",
      data: {
        profiles: (await readFirebaseStore(FIREBASE_STORE_PATHS.profiles)) || {},
        jobs: (await readFirebaseStore(FIREBASE_STORE_PATHS.jobs)) || {},
        membershipRequests: (await readFirebaseStore(FIREBASE_STORE_PATHS.membershipRequests)) || {},
        settings: (await readFirebaseStore(FIREBASE_STORE_PATHS.settings)) || {},
      },
    };

    const filePath = path.join(DB_BACKUPS_DIR, `firebase-rtdb-backup-${formatBackupStamp(snapshot.createdAt)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(snapshot, null, 2));
    pruneExpiredFirebaseBackups();
    console.log(`💾 Firebase backup saved (${reason}): ${filePath}`);
    return true;
  } catch (err) {
    console.warn("⚠️  Firebase backup failed:", err.message);
    return false;
  }
}

await restorePersistentStoresFromFirebase();

bootstrapScientificModules();
cleanupStuckJobs();

// ── Data Retention Policy (30 Days) ───────────────────────────────────────
async function autoCleanupOldJobs() {
  const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  console.log("🧹 [SYSTEM] Running automated data retention cleanup...");

  let purgedCount = 0;
  for (const uid in localJobStore) {
    for (const jobId in localJobStore[uid]) {
      const job = localJobStore[uid][jobId];
      const jobTime = job.updatedAt || job.timestamp || 0;
      
      if (now - jobTime > RETENTION_MS) {
        console.log(`🗑️ [PURGE] Job ${jobId} expired (Age: ${Math.round((now - jobTime) / (24 * 3600 * 1000))} days)`);
        
        // Use a hydrated job for delete logic compatibility
        const hydratedJob = { ...job, id: jobId, uid };
        
        try {
          // Delete physical files
          if (hydratedJob.runId && Array.isArray(hydratedJob.files)) {
            const userPaths = getStoragePaths(uid);
            for (const fileName of hydratedJob.files) {
              deleteIfExists(path.join(userPaths.corrected, fileName));
            }
          }
          getZipPaths(jobId, hydratedJob).forEach(p => deleteIfExists(p));
          deleteIfExists(getOutputPath(jobId, hydratedJob));
          
          // Remove from store
          delete localJobStore[uid][jobId];
          if (Object.keys(localJobStore[uid]).length === 0) {
            delete localJobStore[uid];
          }
          purgedCount++;
        } catch (e) {
          console.error(`[PURGE_ERROR] Failed to fully purge ${jobId}:`, e.message);
        }
      }
    }
  }

  if (purgedCount > 0) {
    console.log(`✅ [SYSTEM] Successfully purged ${purgedCount} expired job records.`);
    saveLocalJobStore();
  }
}

// Run cleanup at startup and then every 24 hours
autoCleanupOldJobs();
const _cleanupInterval = setInterval(autoCleanupOldJobs, 24 * 60 * 60 * 1000);

bootstrapUnits();
syncAllPersistentStoresToFirebase();
void enqueueFirebaseMirror(async () => true, "startup-sync-flush").then(() => backupFirebaseToDisk("startup"));
const _backupInterval = setInterval(() => {
  void backupFirebaseToDisk("scheduled");
}, FIREBASE_BACKUP_INTERVAL_MS);

// Graceful shutdown: clear intervals, persist state, close connections
let isShuttingDown = false;
async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  
  log.system.info({ signal }, "Graceful shutdown initiated");

  // Stop accepting new connections
  clearInterval(_cleanupInterval);
  clearInterval(_backupInterval);
  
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

  // Flush Firebase mirrors
  try {
    await firebaseMirrorQueue;
    log.system.info("Firebase mirror queue flushed");
  } catch (e) {
    log.system.warn({ err: e.message }, "Firebase mirror flush failed");
  }

  // Final backup
  try {
    await backupFirebaseToDisk(`shutdown-${signal}`);
    log.system.info("Final backup completed");
  } catch (e) {
    log.system.warn({ err: e.message }, "Final backup failed");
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
  try {
    const redacted = JSON.parse(JSON.stringify(sysSettings));
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(redacted, null, 2));
  } catch (err) {
    console.error("Failed to save settings:", err.message);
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
  base: { service: "imdaa-converter", version: "2.0.0" }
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
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true }, // HSTS for production
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  noSniff: true,
  frameguard: { action: "deny" },
  xssFilter: true
}));
app.set("trust proxy", 1);

// Request ID middleware for tracing
app.use((req, res, next) => {
  req.id = req.headers["x-request-id"] || uuidv4().slice(0, 8);
  res.setHeader("X-Request-ID", req.id);
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    log.api.info({
      reqId: req.id,
      method: req.method,
      url: req.originalUrl,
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

// Apply limiters
app.use("/api/auth/", authLimiter);
app.use("/api/membership/request", authLimiter);
app.use("/api/upload", heavyLimiter);
app.use("/api/convert", heavyLimiter);
app.use("/api/corrections/execute", heavyLimiter);
app.use("/api/", apiLimiter);

const ALLOWED_ORIGINS = [
  "https://admin.imdaastudio.soumalya.in",
  "https://doc.imdaastudio.soumalya.in",
  "https://imdaastudio.soumalya.in",
  "https://admin.mynetcdf.soumalya.in",
  "https://mynetcdf.soumalya.in",
  "http://localhost:3000",
];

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

// Extend timeouts to handle very large file uploads (up to 3 GB) through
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
const corsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    // Allow localhost with any port for development
    if (origin.match(/^https?:\/\/localhost(:\d+)?$/)) return callback(null, true);
    log.security.warn({ origin, ip: "unknown" }, "CORS blocked origin");
    callback(new Error("Not allowed by CORS"));
  },
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Device", "X-Request-ID"],
  credentials: true,
  maxAge: 86400 // 24 hours
};
app.use(cors(corsOptions));

// Body parsing with size limits
app.use(express.json({ limit: "50mb" })); // JSON payloads up to 50MB
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// Security: Prevent parameter pollution
app.use((req, res, next) => {
  // Limit query parameter count
  if (Object.keys(req.query).length > 50) {
    return res.status(400).json({ error: "Too many query parameters", code: "PARAM_POLLUTION" });
  }
  next();
});

// Middleware to enforce 80% storage limit on request body size
async function enforceStorageQuota(req, res, next) {
  const contentLength = parseInt(req.get("Content-Length"), 10);
  if (!contentLength || !req.user) return next();

  const policy = getUserPolicySnapshot(req.user);
  const storageLimit = policy.storageLimit || 0;
  const usedStorage = await getUserStorageUsage(req.user);
  const availableStorage = storageLimit - usedStorage;
  const maxSize = Math.floor(availableStorage * 0.8);

  if (maxSize > 0 && contentLength > maxSize) {
    const fmt = (b) => b >= 1073741824 ? (b / 1073741824).toFixed(2) + "GB" : b >= 1048576 ? (b / 1048576).toFixed(2) + "MB" : (b / 1024).toFixed(2) + "KB";
    return res.status(413).json({
      error: `Request too large (${fmt(contentLength)}). Max allowed: ${fmt(maxSize)} (80% of available storage).`,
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

// Self-Healing: Reset stuck jobs from previous session
function cleanupStuckJobs() {
  console.log("🔍 [SYSTEM] Checking for orphaned background jobs...");
  let repaired = 0;
  for (const uid in localJobStore) {
    for (const jobId in localJobStore[uid]) {
      const job = localJobStore[uid][jobId];
      // At startup, no workers can be active yet. Any 'peeking', 'converting', 'processing', or 'uploaded' jobs are stuck.
      if (["peeking", "converting", "processing", "uploaded"].includes(job.status)) {
        job.status = "interrupted";
        job.updatedAt = Date.now();
        job.errors = job.errors || [];
        if (!job.errors.some(e => e.includes("redeploy"))) {
          job.errors.push("Process interrupted by server redeploy/restart. You can safely restart or delete this request.");
        }
        repaired++;
      }
    }
  }
  if (repaired > 0) {
    console.log(`✅ [SYSTEM] Repaired ${repaired} stuck job(s).`);
    saveLocalJobStore();
  }
}

bootstrapScientificModules();
cleanupStuckJobs();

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
        profile = { ...(profile || {}), ...(snap.val() || {}) };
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
      await db.ref(`profiles/${user.uid}`).set(profile);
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
  if (["NONE", "PRO", "MAX", "ENTERPRISE"].includes(value)) {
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
  const parsedThreadLimit = Number(profile.threadLimit);
  const planStorageLimit = Number(membership.plan?.storageLimit);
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

  return {
    status: normalizeAdminStatusValue(profile.status),
    role: normalizeAdminRoleValue(profile.role),
    subscription: membership.planId || normalizeAdminSubscriptionValue(profile.subscription),
    storageLimit: effectiveStorageLimit,
    threadLimit: effectiveThreadLimit,
    membership,
  };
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

  try {
    const stat = fs.statSync(modulePath);
    const cacheKey = `${modulePath}:${stat.mtimeMs}`;
    if (moduleSchemaCache.has(cacheKey)) {
      return moduleSchemaCache.get(cacheKey);
    }

    const result = spawnSync(PYTHON_BIN, [INSPECT_MODULE_PY, "--module_path", modulePath], {
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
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

function sendFileDownload(res, filePath, filename, contentType = "application/octet-stream") {
  const stat = statIfExists(filePath);
  if (!stat) return false;

  const { safeName, header } = buildAttachmentDisposition(filename);
  res.setHeader(
    "Access-Control-Expose-Headers",
    "Content-Disposition, X-Download-Filename, Content-Type, Content-Length"
  );
  res.setHeader("Content-Disposition", header);
  res.setHeader("X-Download-Filename", safeName);
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", stat.size);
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
  const stream = fs.createReadStream(filePath, { encoding: "utf8" });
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
    const stream = fs.createReadStream(filePath);
    stream.on("data", chunk => {
      hasData = true;
      for (let i = 0; i < chunk.length; i++) {
        if (chunk[i] === 0x0a) count++; // count newlines
      }
    });
    stream.on("end", () => {
      // If file doesn't end with newline the last row isn't counted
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

function normalizeDeviceId(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 128);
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
  const deviceId = normalizeDeviceId(req.headers["x-device"]);
  const insecureUid = ALLOW_INSECURE_LOCAL_AUTH && typeof req.headers["x-uid"] === "string"
    ? req.headers["x-uid"].trim()
    : "";

  if (token) {
    const user = await verifyFirebaseToken(token);
    user.deviceId = deviceId;
    return user;
  }

  if (MODE === "offline" && deviceId) {
    return {
      uid: `device:${deviceId}`,
      email: null,
      authType: "device",
      deviceId,
    };
  }

  if (ALLOW_INSECURE_LOCAL_AUTH && MODE === "offline") {
    if (insecureUid) {
      console.warn("⚠️  Using insecure local auth fallback for UID:", insecureUid);
      return {
        uid: insecureUid,
        email: null,
        authType: "insecure",
        deviceId,
      };
    }
  }

  if (!token && !deviceId && !insecureUid) {
    return {
      uid: "anonymous",
      email: null,
      authType: "anonymous",
    };
  }

  if (MODE === "offline") {
    throw makeAuthError(400, "Offline mode requires a valid device identifier.");
  }

  throw makeAuthError(401, "Sign in to continue.");
}

async function resolveSocketUser(auth = {}) {
  const token = getBearerToken(auth.token);
  const deviceId = normalizeDeviceId(auth.deviceId);

  if (token) {
    try {
      const user = await verifyFirebaseToken(token);
      user.deviceId = deviceId;
      return user;
    } catch (err) {
      console.warn("⚠️  Socket token invalid, falling back to anonymous.");
    }
  }

  if (MODE === "offline" && deviceId) {
    return {
      uid: `device:${deviceId}`,
      email: null,
      authType: "device",
      deviceId,
    };
  }

  if (ALLOW_INSECURE_LOCAL_AUTH && MODE === "offline" && typeof auth.uid === "string" && auth.uid.trim()) {
    return {
      uid: auth.uid.trim(),
      email: null,
      authType: "insecure",
      deviceId,
    };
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


function getOutputPath(jobId, jobLike = {}) {
  if (jobLike.outputPath && fs.existsSync(jobLike.outputPath)) return jobLike.outputPath;

  const paths = getStoragePaths(jobLike.uid);
  if (!paths) return null;

  // NEW: Check for dataset-based output path first
  if (jobLike.datasetId) {
    const datasetPaths = getDatasetPaths(jobLike.uid, jobLike.datasetId);
    if (datasetPaths) {
      const finalName = jobLike.outputFilename || `${jobId}_wide.csv`;
      const datasetOutputPath = path.join(datasetPaths.processed, finalName);
      // Ensure processed dir exists
      if (!fs.existsSync(datasetPaths.processed)) {
        fs.mkdirSync(datasetPaths.processed, { recursive: true });
      }
      return datasetOutputPath;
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
    const p = path.join(paths.processed, s);
    if (fs.existsSync(p)) return p;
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
    mode: persisted.mode || MODE,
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
    diagnosticCols: cloneArray(persisted.diagnosticCols),
    sourceJobId: persisted.sourceJobId || null,
    runId: persisted.runId || null,
    files: cloneArray(persisted.files),
    correctionMeta: normalizeCorrectionMeta(persisted.correctionMeta),
    spatialFilters: Array.isArray(persisted.spatialFilters) ? persisted.spatialFilters : [],
    distanceThreshold: persisted.distanceThreshold || 50,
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
    jobType: jobLike.jobType || (isCorrectionJob(jobLike) ? "correction" : "conversion"),
    status: jobLike.status || "unknown",
    mode: jobLike.mode || MODE,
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
  };
}

async function persistJobSnapshot(jobId) {
  const job = jobs[jobId];
  if (!job) {
    return;
  }

  const payload = {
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
    uploadName: job.uploadName,
    zipFiles: Array.isArray(job.zipFiles) ? job.zipFiles : [],
    allZips: Array.isArray(job.allZips) ? job.allZips : [],
    uploadExt: job.uploadExt,
    uploadSize: job.uploadSize || 0,
    authType: job.authType || null,
    jobType: job.jobType || (isCorrectionJob(job) ? "correction" : "conversion"),
    deviceId: job.deviceId || null,
    errors: cloneArray(job.errors),
    columns: cloneArray(job.columns),
    variants: cloneArray(job.variants),
    spatialFilters: Array.isArray(job.spatialFilters) ? job.spatialFilters : [],
    distanceThreshold: job.distanceThreshold || 50,
    peekRows: Array.isArray(job.peekRows) ? job.peekRows : null,
    diagnosticCols: cloneArray(job.diagnosticCols),
    sourceJobId: job.sourceJobId || null,
    runId: job.runId || null,
    files: cloneArray(job.files),
    correctionMeta: normalizeCorrectionMeta(job.correctionMeta),
  };

  localJobStore[job.uid] = localJobStore[job.uid] || {};
  localJobStore[job.uid][jobId] = payload;
  saveLocalJobStore();

  if (FIREBASE_ADMIN_READY && job.authType === "firebase") {
    await db.ref(`jobs/${job.uid}/${jobId}`).set(payload);
  }
}

async function removePersistedJob(job) {
  if (!job) {
    return;
  }

  if (localJobStore[job.uid]?.[job.id]) {
    delete localJobStore[job.uid][job.id];
    if (Object.keys(localJobStore[job.uid]).length === 0) {
      delete localJobStore[job.uid];
    }
    saveLocalJobStore();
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

function emitJobEvent(jobId, event, payload) {
  io.to(jobRoom(jobId)).emit(event, payload);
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
    .filter((entry) => {
      if (!normalizedExts.length) return true;
      return normalizedExts.includes(path.extname(entry.name).toLowerCase());
    })
    .map((entry) => {
      const filePath = path.join(dirPath, entry.name);
      const stat = statIfExists(filePath);
      return stat ? { name: entry.name, filePath, stat } : null;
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
  return !str.includes("/") && !str.includes("\\") && !str.includes("..") && !str.includes("\0");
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

  const filePath = path.join(dirPath, filename);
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
    const activeJob = relatedJobs.find((job) => ["peeking", "converting"].includes(job.status));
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

function buildUserFileInventory(user, hydratedJobs = {}) {
  const userPaths = getStoragePaths(user.uid);
  if (!userPaths) return [];

  const bucketSequence = ["uploads", "processed", "corrected"];
  const inventory = [];

  for (const bucket of bucketSequence) {
    const bucketConfig = getStorageBucketConfig(bucket);
    const dirPath = userPaths[bucketConfig.dirKey];
    console.log(`[INVENTORY] Scanning bucket: ${bucket}, Path: ${dirPath}`);
    
    if (!fs.existsSync(dirPath)) {
      console.log(`[INVENTORY] Path does not exist: ${dirPath}`);
      continue;
    }
    
    const storedFiles = listStoredDataFiles(dirPath, bucketConfig.extensions);
    console.log(`[INVENTORY] Found ${storedFiles.length} files in ${bucket}`);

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

  return inventory.sort(sortByRecent);
}

async function buildUserDashboardPayload(user) {
  pruneExpiredCorrectionRunDirs(user);
  const hydratedJobs = await loadHydratedUserJobsMap(user);
  const jobsList = Object.entries(hydratedJobs)
    .map(([jobId, job]) => serializeJob(jobId, job))
    .sort(sortByRecent);
  const files = buildUserFileInventory(user, hydratedJobs);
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

async function getUserStorageUsage(user) {
  const payload = await buildUserDashboardPayload(user);
  return payload.quota.used;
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
function spawnPython(args, onEvent, jobId = null) {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON_BIN, [WORKER_PY, ...args], {
      env: { ...process.env },
    });

    let cancelled = false;
    let buffer = "";

    const handleCommand = (cmd) => {
      if (cmd !== "cancel" || cancelled) return;
      cancelled = true;
      proc.kill("SIGTERM");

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
      if (jobId && /error|exception/i.test(message)) {
        emitJobEvent(jobId, "info", { message: `STDERR: ${message.split("\n")[0]}` });
      }
    });

    proc.on("error", (err) => {
      if (jobId) engineBus.off(`cmd:${jobId}`, commandListener);
      reject(err);
    });

    proc.on("close", (code, signal) => {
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

async function runPeek(jobId) {
  const job = jobs[jobId];
  if (!job) return;

  try {
    const zipPaths = getZipPaths(jobId, job);
    if (!zipPaths.length) throw new Error("No ZIP files found for peeking.");

    await spawnPython(
      ["--mode", "peek", "--zip", ...zipPaths],
      (evt) => {
        const currentJob = jobs[jobId];
        if (!currentJob) return;

        ensureJobArrays(currentJob);
        emitJobEvent(jobId, evt.event, evt);

        if (evt.event === "peek_result") {
          currentJob.peekRows = evt.rows;
          currentJob.status = "peeked";
        } else if (evt.event === "error") {
          currentJob.status = "error";
          currentJob.errors.push(evt.message);
        }

        currentJob.updatedAt = now();
        void persistJobSnapshot(jobId);
        emitJobUpdate(jobId);
      },
      jobId
    );

    const currentJob = jobs[jobId];
    if (currentJob && !["error", "cancelled"].includes(currentJob.status)) {
      markJob(jobId, { status: "peeked" });
      await persistJobSnapshot(jobId);
      emitJobUpdate(jobId);
    }
  } catch (err) {
    const currentJob = jobs[jobId];
    if (!currentJob) return;

    ensureJobArrays(currentJob);
    currentJob.status = "error";
    currentJob.errors.push(err.message);
    currentJob.updatedAt = now();
    await persistJobSnapshot(jobId);
    emitJobUpdate(jobId);
    emitJobEvent(jobId, "error", { message: err.message });
  }
}

async function runConvert(jobId, variants, outputPath, threads = 4, spatialFilters = null, distanceThreshold = 50.0) {
  const job = jobs[jobId];
  if (!job) return;

  markJob(jobId, {
    status: "converting",
    variants,
    outputPath,
    spatialFilters,
    distanceThreshold,
    done: 0,
    total: 0,
    percent: 0,
  });
  await persistJobSnapshot(jobId);
  emitJobUpdate(jobId);

  try {
    const zipPaths = getZipPaths(jobId, job);
    if (!zipPaths.length) throw new Error("No ZIP files found for conversion.");

    const pythonArgs = [
      "--mode", "convert",
      "--zip", ...zipPaths,
      "--variants", variants.join(","),
      "--output", outputPath,
      "--threads", String(Math.max(1, Number(threads) || 1)),
    ];

    if (spatialFilters && spatialFilters.length > 0) {
      pythonArgs.push("--filters", JSON.stringify(spatialFilters));
      pythonArgs.push("--threshold", String(distanceThreshold || 50.0));
    }

    const result = await spawnPython(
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
        } else if (evt.event === "diagnostic") {
          currentJob.diagnosticCols = Array.isArray(evt.columns) ? evt.columns : [];
        } else if (evt.event === "progress") {
          currentJob.done = evt.done || 0;
          currentJob.progress = evt.done || 0;
          currentJob.total = evt.total || 0;
          currentJob.percent = evt.total
            ? Math.round((evt.done / evt.total) * 100)
            : 0;
        } else if (evt.event === "done") {
          currentJob.columns = cloneArray(evt.columns);
          currentJob.errors = Array.isArray(evt.errors) ? evt.errors : [];
          currentJob.status = "done";
          currentJob.done = currentJob.total || currentJob.done;
          currentJob.percent = 100;
        } else if (evt.event === "error") {
          currentJob.status = "error";
          currentJob.errors.push(evt.message);
        }

        currentJob.updatedAt = now();
        void persistJobSnapshot(jobId);
        emitJobUpdate(jobId);
      },
      jobId
    );

    const currentJob = jobs[jobId];
    if (!currentJob) return;

    if (result.cancelled || currentJob.status === "cancelled") {
      await persistJobSnapshot(jobId);
      emitJobUpdate(jobId);
      return;
    }

    const csvStat = statIfExists(outputPath);
    currentJob.size = csvStat?.size || 0;

    if (currentJob.status !== "error") {
      currentJob.status = "done";
      currentJob.percent = 100;
      currentJob.done = currentJob.total || currentJob.done;

      // NEW: Update dataset with output file info
      if (currentJob.datasetId && currentJob.outputFilename) {
        try {
          addFileToDataset(currentJob.uid, currentJob.datasetId, "processed", currentJob.outputFilename);
          console.log(`[DATASET] Added output ${currentJob.outputFilename} to dataset ${currentJob.datasetId}`);
        } catch (e) {
          console.error(`[DATASET] Failed to update dataset:`, e.message);
        }
      }
    }

    currentJob.updatedAt = now();
    await persistJobSnapshot(jobId);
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
      await persistJobSnapshot(jobId);
      emitJobUpdate(jobId);
      emitJobEvent(jobId, "error", { message: err.message });
    }
  }
}

// ── Health & Readiness ──────────────────────────────────────────────────────
let _cachedPyVersion = null;

app.get("/api/health", async (_req, res) => {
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
  const isHealthy = storageAvailable && heapUsedMB < 2048; // 2GB heap limit

  res.status(isHealthy ? 200 : 503).json({
    ok: isHealthy,
    status: isHealthy ? "healthy" : "degraded",
    mode: MODE,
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
    storage: {
      root: STORAGE_ROOT,
      available: storageAvailable
    },
    authConfigured:
      MODE === "offline" ||
      FIREBASE_ADMIN_READY ||
      FIREBASE_TOKEN_VERIFICATION_READY ||
      ALLOW_INSECURE_LOCAL_AUTH,
    firebase: FIREBASE_ADMIN_READY ? "connected" : "disconnected",
    activeJobs: Object.keys(jobs).length,
    activeCorrectionRuns: activeCorrectionRuns.size,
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

// ── Offline Setup (Run dependencies install) ────────────────────────────
app.post("/api/setup", async (req, res) => {
  if (MODE !== "offline") {
    return res.status(403).json({ success: false, error: "Setup only available in offline mode" });
  }

  try {
    const { execFileSync } = await import("child_process");
    let output = "";

    // Install Node deps
    output += "Installing Node dependencies...\n";
    execFileSync("npm", ["install"], { cwd: ROOT, stdio: "pipe" });

    // Install Python deps
    output += "Installing Python dependencies...\n";
    const pyReq = path.join(ROOT, "python", "requirements.txt");
    execFileSync(PYTHON_BIN, ["-m", "pip", "install", "-r", pyReq], { cwd: ROOT, stdio: "pipe" });

    output += "Setup complete!";
    res.json({ success: true, message: output });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// ── Offline Start (Trigger server start) ─────────────────────────────────────
let _serverStarted = false;
app.post("/api/start", async (req, res) => {
  if (MODE !== "offline") {
    return res.status(403).json({ success: false, error: "Start only available in offline mode" });
  }

  if (_serverStarted) {
    return res.json({ running: true, url: "http://localhost:3000" });
  }

  // Already running if health returns ok
  res.json({ running: true, url: "http://localhost:3000" });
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

      // Create a single dataset folder for this upload batch
      const datasetId = uuidv4();
      const datasetPaths = getDatasetPaths(user.uid, datasetId);
      [datasetPaths.source, datasetPaths.processed, datasetPaths.corrections].forEach(dir => {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      });

      // Move EACH uploaded file to the dataset source folder with its own path
      const movedFiles = [];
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
      fs.writeFileSync(datasetPaths.meta, JSON.stringify(datasetMeta, null, 2));

      jobs[jobId] = {
        id: jobId,
        uid: user.uid,
        authType: user.authType,
        deviceId: user.deviceId || null,
        filename: movedFiles.length > 1 ? `Batch: ${originalName} (+${movedFiles.length - 1} more)` : originalName,
        outputFilename: sanitizeOutputFilename(null, originalName),
        status: "uploaded",
        mode: MODE,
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
    mode: MODE,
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
    mode: MODE,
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
    res.json({ ok: true, ...payload });
  } catch (err) {
    console.error("Failed to build job inventory:", err.message);
    res.status(500).json({ error: "Failed to load your files." });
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
  await persistJobSnapshot(jobId);
  emitJobUpdate(jobId);

  res.json({ ok: true, jobId, job: serializeJob(jobId, jobs[jobId]) });
  void runPeek(jobId);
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

  // 🚨 DUPLICATE FILE CHECK (RESEARCHER PROTECTION)
  const paths = getStoragePaths(req.user.uid);
  const finalOutputPath = path.join(paths.processed, outputFilename);

  if (fs.existsSync(finalOutputPath)) {
    return res.status(409).json({
      error: "FILE_EXISTS",
      message: `A file named "${outputFilename}" already exists in your processed directory. Please choose a different name to avoid overwriting your data.`
    });
  }

  const requestedThreads = Math.max(1, Math.round(Number(req.body.threads) || policy.threadLimit));
  const allocatedThreads = Math.min(requestedThreads, policy.threadLimit);

  markJob(jobId, {
    status: "converting",
    outputPath: finalOutputPath,
    outputFilename,
    threads: allocatedThreads,
    variants,
    spatialFilters: req.body.spatialFilters,
    distanceThreshold: req.body.distanceThreshold,
    done: 0,
    total: 0,
    percent: 0,
  });
  await persistJobSnapshot(jobId);
  emitJobUpdate(jobId);

  res.json({ ok: true, jobId, job: serializeJob(jobId, jobs[jobId]), policy });
  void runConvert(
    jobId,
    variants,
    finalOutputPath,
    allocatedThreads,
    req.body.spatialFilters,
    req.body.distanceThreshold
  );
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

  // Handle conversion jobs
  if (!isCorrectionJob(job)) {
    const variants = job.variants || [];
    const outputPath = getOutputPath(jobId, job);

    if (!variants.length || !outputPath) {
      res.status(400).json({ error: "Missing conversion metadata (variants or output path) for restart." });
      return;
    }

    const allocatedThreads = Math.max(
      1,
      Math.min(policy.threadLimit, Math.round(Number(job.threads) || policy.threadLimit))
    );

    markJob(jobId, {
      status: "converting",
      done: 0,
      percent: 0,
      error: null,
      threads: allocatedThreads,
    });
    await persistJobSnapshot(jobId);
    emitJobUpdate(jobId);

    res.json({ ok: true });
    
    // Background execution with safety wrapper
    runConvert(
      jobId, 
      variants, 
      outputPath, 
      allocatedThreads, 
      job.spatialFilters, 
      job.distanceThreshold
    ).catch(err => {
      console.error(`[RESTART_FAILED] ${jobId}:`, err);
      const j = jobs[jobId];
      if (j) {
          j.status = "error";
          j.errors.push(`Background restart failed: ${err.message}`);
          void persistJobSnapshot(jobId);
          emitJobUpdate(jobId);
      }
    });
  } else {
    // Handle correction jobs (Limited support if input data is still on disk)
    res.json({ ok: false, error: "Correction jobs cannot be restarted directly. Please re-apply the correction module from the original processed CSV in the Corrections page.", jobType: "correction" });
  }
});

app.post("/api/job/:jobId/cancel", requireAuth, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadOwnedJob(req.user, jobId);

  if (!job) {
    res.status(404).json({ error: "Job not found." });
    return;
  }

  const activeStatuses = ["peeking", "converting"];
  const idleStatuses   = ["peeked", "uploaded", "interrupted"];

  // Idle jobs have no running process — cancel directly
  if (idleStatuses.includes(job.status)) {
    markJob(jobId, { status: "cancelled", updatedAt: Date.now() });
    await persistJobSnapshot(jobId);
    emitJobUpdate(jobId);
    return res.json({ ok: true, jobId, message: "Job cancelled." });
  }

  // Detect orphaned active jobs (worker crashed / server restarted)
  const listeners = engineBus.listenerCount(`cmd:${jobId}`);
  if (listeners === 0 && activeStatuses.includes(job.status)) {
    markJob(jobId, { status: "interrupted", updatedAt: Date.now() });
    job.errors = job.errors || [];
    job.errors.push("Job force-cancelled: Background worker was inactive.");
    await persistJobSnapshot(jobId);
    emitJobUpdate(jobId);
    return res.json({ ok: true, jobId, message: "Orphaned job marked as interrupted." });
  }

  // Active job with a live worker — signal it via bus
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
  res.json({ rows: job.peekRows });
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
    const adminEmail = "soumalya9862@gmail.com".toLowerCase();
    const userEmail = String(user.email || "").toLowerCase().trim();
    const role = normalizeAdminRoleValue(profile.role);

    // Grant admin if email matches OR if role is already admin OR if UID matches ADMIN_UID in offline/insecure mode
const uidMatch = (ALLOW_INSECURE_LOCAL_AUTH || MODE === "offline") && ADMIN_UID && user.uid === ADMIN_UID;
if (userEmail === adminEmail || role === "admin" || uidMatch) {
      req.user = user;
      req.profile = { ...profile, role };

      if (shouldLogAdminAuthAttempt(user.uid, userEmail)) {
        console.log(`[ADMIN_AUTH] Verified admin access for: ${userEmail} (UID: ${user.uid})`);
      }
      
      if (role !== "admin") {
          console.log(`[ADMIN_AUTH] Promoting user ${userEmail} to Super Admin.`);
          profile.role = "admin";
          profile.status = normalizeAdminStatusValue(profile.status);
          // Ensure email is stored in profile for future reference
          profile.email = userEmail;
          saveLocalProfileStore();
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

// ── Admin APIs ────────────────────────────────────────────────────────────

app.get("/api/admin/verify", requireAdmin, (req, res) => {
  res.json({ ok: true, role: "admin", user: req.user });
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

    // Only count user storage (exclude settings, backups, etc.)
    const usersDir = path.join(storageRoot, "users");
    if (fs.existsSync(usersDir)) {
      totalStorageUsed = calculateDirSize(usersDir);
    }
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
    storageUsedBytes: totalStorageUsed,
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
  res.json({ ok: true, plan: serializeMembershipPlan(nextPlan) });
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
  res.json({ ok: true, config: getMembershipConfig() });
});


app.post("/api/admin/membership/requests/:requestId/approve", requireAdmin, async (req, res) => {
  try {
    const request = await approveMembershipRequest(req.params.requestId, req.body || {}, req.user);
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
    const userRequests = listAdminRequestRecords().filter(record => record.uid === request.uid);
    const user = buildAdminUserView(request.uid, userRequests);
    res.json({ ok: true, request: serializeMembershipRequestForClient(request), user });
  } catch (err) {
    res.status(400).json({ error: err.message || "Failed to decline membership request." });
  }
});

app.post("/api/admin/membership/users/:uid/expire", requireAdmin, async (req, res) => {
  try {
    const membership = await expireMembershipForUser(req.params.uid, req.body?.adminNote || "", req.user?.uid || "");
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
      await db.ref(`profiles/${uid}`).set(next);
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

  return {
    plans: buildPublicMembershipCatalog(),
    config: getMembershipConfig(),
    requests: requests.map(serializeMembershipRequestForClient),
    activeUsers,
    expiredUsers,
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

app.get("/api/admin/users", requireAdmin, (req, res) => {
  const requests = listAdminRequestRecords();
  const requestsByUser = new Map();

  requests.forEach(request => {
    if (!request.uid) return;
    const bucket = requestsByUser.get(request.uid) || [];
    bucket.push(request);
    requestsByUser.set(request.uid, bucket);
  });

  const users = collectAdminUserIds()
    .map(uid => buildAdminUserView(uid, requestsByUser.get(uid) || []))
    .sort((a, b) => {
      const activityDelta = (b.lastActivityAt || 0) - (a.lastActivityAt || 0);
      if (activityDelta !== 0) return activityDelta;
      return String(a.displayName || a.uid).localeCompare(String(b.displayName || b.uid));
    });

  res.json(users);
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

  const profile = await persistAdminProfileChanges(uid, req.body || {});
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
  const usersWithUsage = [];

  for (const profile of allProfiles) {
    const storageUsed = await getUserStorageUsage({ uid: profile.uid });
    const membership = getMembershipForProfile(profile);

    usersWithUsage.push({
      uid: profile.uid,
      email: profile.email,
      displayName: profile.displayName,
      storageUsed: storageUsed,
      storageUsedGb: Math.round(storageUsed / 1024 / 1024 / 1024 * 10) / 10,
      storageLimitGb: membership.plan?.storageLimit ? Math.round(membership.plan.storageLimit / 1024 / 1024 / 1024 * 10) / 10 : null,
      threadLimit: membership.plan?.threadLimit || 1,
      plan: membership.plan?.id || "NONE",
      membershipActive: membership.active,
      membershipEndsAt: membership.expiresAt
    });
  }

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

  const listeners = engineBus.listenerCount(`cmd:${jobId}`);
  if (listeners === 0) {
    if (["peeking", "converting"].includes(status)) {
      job.status = "interrupted";
      job.updatedAt = Date.now();
      job.errors = Array.isArray(job.errors) ? job.errors : [];
      job.errors.push("Admin force-cancelled an orphaned job with no active worker.");
    } else {
      job.status = "cancelled";
      job.updatedAt = Date.now();
    }

    await persistJobSnapshot(jobId);
    emitJobUpdate(jobId);
    return res.json({ ok: true, jobId, message: "Job state updated by admin." });
  }

  engineBus.emit(`cmd:${jobId}`, "cancel");
  res.json({ ok: true, jobId, message: "Cancellation signal sent." });
});

app.post("/api/admin/requests/:jobId/restart", requireAdmin, async (req, res) => {
  const { jobId } = req.params;
  const job = await loadAdminJob(jobId);

  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }

  const restartable = ["interrupted", "error", "cancelled", "done", "uploaded"].includes(job.status);
  if (!restartable) {
    return res.status(400).json({ error: "Job is already running or cannot be restarted." });
  }

  if (!isCorrectionJob(job)) {
    const variants = job.variants || [];
    const outputPath = getOutputPath(jobId, job);
    const policy = getUserPolicySnapshot(job.uid);

    if (!variants.length || !outputPath) {
      return res.status(400).json({ error: "Missing conversion metadata (variants or output path) for restart." });
    }

    const allocatedThreads = Math.max(
      1,
      Math.min(policy.threadLimit, Math.round(Number(job.threads) || policy.threadLimit))
    );

    markJob(jobId, {
      status: "converting",
      done: 0,
      percent: 0,
      error: null,
      threads: allocatedThreads,
    });
    await persistJobSnapshot(jobId);
    emitJobUpdate(jobId);

    res.json({ ok: true, jobId, message: "Restart initiated." });

    runConvert(
      jobId,
      variants,
      outputPath,
      allocatedThreads,
      job.spatialFilters,
      job.distanceThreshold
    ).catch(err => {
      console.error(`[ADMIN_RESTART_FAILED] ${jobId}:`, err);
      const activeJob = jobs[jobId];
      if (activeJob) {
        activeJob.status = "error";
        activeJob.errors.push(`Background restart failed: ${err.message}`);
        void persistJobSnapshot(jobId);
        emitJobUpdate(jobId);
      }
    });
    return;
  }

  res.json({ ok: false, error: "Correction jobs cannot be restarted. The user should re-apply the correction from the original processed CSV.", jobType: "correction" });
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

  if (await shouldDeleteUpload(ownerRef, job.uploadName, jobId)) {
    getZipPaths(jobId, job).forEach(filePath => deleteIfExists(filePath));
  }
  deleteIfExists(getOutputPath(jobId, job));

  await removePersistedJob(job);
  delete jobs[jobId];
  emitJobRemoved(job);

  res.json({ ok: true, message: "Job files cleared by admin." });
});

app.post("/api/admin/cleanup", requireAdmin, async (req, res) => {
  const count = await autoCleanupOldJobs({ force: true });
  res.json({ ok: true, message: `Cleanup finished. Removed ${count} expired jobs.` });
});

// ── Storage inventory actions (used by Files tab) ────────────────────────
app.get("/api/storage/download/:bucket/:filename", requireAuth, async (req, res) => {
  const resolved = resolveOwnedStorageFile(req.user, req.params.bucket, req.params.filename);
  if (!resolved) {
    res.status(400).json({ error: "Invalid storage file." });
    return;
  }

  if (!statIfExists(resolved.filePath)) {
    res.status(404).json({ error: "File not found." });
    return;
  }

  const requestedName = sanitizeAttachmentFilename(req.query.name, resolved.filename);
  const sent = sendFileDownload(
    res,
    resolved.filePath,
    requestedName,
    resolved.contentType || "application/octet-stream"
  );

  if (!sent) {
    res.status(500).json({ error: "Download failed." });
  }
});

app.get("/api/storage/inventory", identifyUser, async (req, res) => {
  try {
    const user = req.user;
    console.log(`[STORAGE] Inventory requested for UID: ${user.uid}`);
    
    const hydratedJobs = await loadHydratedUserJobsMap(user);
    const files = buildUserFileInventory(user, hydratedJobs);
    
    console.log(`[STORAGE] Found ${files.length} files in inventory for ${user.uid}`);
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

  if (!statIfExists(resolved.filePath)) {
    res.status(404).json({ error: "File not found." });
    return;
  }

  const hydratedJobs = await loadHydratedUserJobsMap(req.user);
  const relatedJobs = getRelatedStorageJobs(resolved.bucket, resolved.filename, hydratedJobs);
  if (
    resolved.bucket === "uploads" &&
    relatedJobs.some((job) => ["peeking", "converting"].includes(job.status))
  ) {
    res.status(409).json({
      error: "This ZIP is currently in use by an active request. Cancel or finish that request first.",
    });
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
    const datasets = listDatasets(req.user.uid);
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

  if (!fs.existsSync(metaPath)) {
    res.status(404).json({ error: "Dataset not found." });
    return;
  }

  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));

    // Get file details with sizes (with defensive error handling)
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
        sourceFiles: getFileDetails(path.join(userPaths.datasets, datasetId, "source"), meta.files.source),
        processedFiles: getFileDetails(path.join(userPaths.datasets, datasetId, "processed"), meta.files.processed),
        correctionFiles: getFileDetails(path.join(userPaths.datasets, datasetId, "corrections"), meta.files.corrections),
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

  const success = deleteDataset(req.user.uid, safeDatasetId);
  if (!success) {
    res.status(404).json({ error: "Dataset not found or already deleted." });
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

  const result = deleteSourceFromDataset(req.user.uid, safeDatasetId);
  if (!result.success) {
    res.status(404).json({ error: result.error || "Dataset not found." });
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

  const result = deleteDatasetFile(req.user.uid, safeDatasetId, subfolder, filename);
  if (!result.success) {
    res.status(404).json({ error: result.error });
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

  const meta = addFileToDataset(req.user.uid, safeDatasetId, "processed", filename);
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

  const meta = addFileToDataset(req.user.uid, safeDatasetId, "corrections", filename);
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
    await removePersistedJob(job);
    delete jobs[jobId];
    emitJobRemoved(job);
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

app.get("/api/membership/catalog", (req, res) => {
  res.json({
    ok: true,
    plans: buildPublicMembershipCatalog(),
    config: getMembershipConfig(),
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
    res.status(500).json({ error: err.message || "Failed to load membership status." });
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

// ░░ Variables API ──────────────────────────────────────────────────────────
// Returns the list of climate variables, corrections, and standards
// Used by the landing page schema table. Can be updated via deployment
// without requiring HTML changes. Falls back to hardcoded data if sysSettings
// are not yet initialized.
app.get("/api/variables", async (req, res) => {
  try {
    // Try to get from system settings if available
    let variables = [];
    if (typeof sysSettings !== 'undefined' && sysSettings.variables && Array.isArray(sysSettings.variables)) {
      variables = sysSettings.variables;
    }
    // Fallback: hardcoded schema data (kept in sync with HTML)
    if (!variables.length) {
      variables = [
        {
          name: "pressure_sfc",
          label: "Surface Pressure",
          unit: "hPa",
          correction: "Direct from IMDAA",
          standard: "WMO",
          cols: "pressure_sfc"
        },
        {
          name: "tmax",
          label: "Daily Max Temperature",
          unit: "°C",
          correction: "FAO-56: 3-hourly K → daily max °C",
          standard: "WMO",
          cols: "tmax"
        },
        {
          name: "tmin",
          label: "Daily Min Temperature",
          unit: "°C",
          correction: "FAO-56: 3-hourly K → daily min °C",
          standard: "WMO",
          cols: "tmin"
        },
        {
          name: "tmean",
          label: "Daily Mean Temperature",
          unit: "°C",
          correction: "FAO-56: 3-hourly K → daily mean °C",
          standard: "WMO",
          cols: "tmean"
        },
        {
          name: "rain",
          label: "Daily Rainfall Total",
          unit: "mm",
          correction: "Sum 3-hourly precipitation",
          standard: "WMO",
          cols: "rain"
        },
        {
          name: "rh_mean",
          label: "Mean Relative Humidity",
          unit: "%",
          correction: "FAO-56: hourly average",
          standard: "FAO-56",
          cols: "rh_mean"
        },
        {
          name: "rh_max",
          label: "Max Relative Humidity",
          unit: "%",
          correction: "FAO-56: hourly maximum",
          standard: "FAO-56",
          cols: "rh_max"
        },
        {
          name: "rh_min",
          label: "Min Relative Humidity",
          unit: "%",
          correction: "FAO-56: hourly minimum",
          standard: "FAO-56",
          cols: "rh_min"
        },
        {
          name: "vp_actual",
          label: "Actual Vapor Pressure",
          unit: "kPa",
          correction: "Magnus formula from temperature",
          standard: "FAO-56",
          cols: "vp_actual"
        },
        {
          name: "vp_sat",
          label: "Saturation Vapor Pressure",
          unit: "kPa",
          correction: "Magnus formula from temperature",
          standard: "FAO-56",
          cols: "vp_sat"
        },
        {
          name: "vpd",
          label: "Vapor Pressure Deficit",
          unit: "kPa",
          correction: "vp_sat - vp_actual",
          standard: "FAO-56",
          cols: "vpd"
        },
        {
          name: "wind_2m",
          label: "Wind Speed at 2m",
          unit: "m/s",
          correction: "Log-profile adjustment from 10m U/V",
          standard: "FAO-56",
          cols: "wind_2m"
        },
        {
          name: "wind_10m",
          label: "Wind Speed at 10m",
          unit: "m/s",
          correction: "Raw 10m U/V vector magnitude",
          standard: "FAO-56",
          cols: "wind_10m"
        },
        {
          name: "rad_sw_net",
          label: "Net Shortwave Radiation",
          unit: "MJ/m²/day",
          correction: "Integrate shortwave W/m²",
          standard: "WMO",
          cols: "rad_sw_net"
        },
        {
          name: "rad_lw_net",
          label: "Net Longwave Radiation",
          unit: "MJ/m²/day",
          correction: "Integrate longwave W/m²",
          standard: "WMO",
          cols: "rad_lw_net"
        },
        {
          name: "rad_net",
          label: "Net Radiation",
          unit: "MJ/m²/day",
          correction: "rad_sw_net + rad_lw_net",
          standard: "WMO",
          cols: "rad_net"
        },
        {
          name: "et0",
          label: "Reference Evapotranspiration",
          unit: "mm/day",
          correction: "FAO-56 Penman-Monteith",
          standard: "FAO-56",
          cols: "et0"
        },
        {
          name: "soil_0_10",
          label: "Soil Moisture (0-10cm)",
          unit: "m³/m³",
          correction: "Noah LSM 4-layer model",
          standard: "Noah LSM",
          cols: "soil_0_10"
        },
        {
          name: "soil_10_35",
          label: "Soil Moisture (10-35cm)",
          unit: "m³/m³",
          correction: "Noah LSM 4-layer model",
          standard: "Noah LSM",
          cols: "soil_10_35"
        },
        {
          name: "soil_35_100",
          label: "Soil Moisture (35-100cm)",
          unit: "m³/m³",
          correction: "Noah LSM 4-layer model",
          standard: "Noah LSM",
          cols: "soil_35_100"
        },
        {
          name: "soil_100_300",
          label: "Soil Moisture (100-300cm)",
          unit: "m³/m³",
          correction: "Noah LSM 4-layer model",
          standard: "Noah LSM",
          cols: "soil_100_300"
        },
        {
          name: "soil_total",
          label: "Total Soil Moisture",
          unit: "mm",
          correction: "Sum of 4 layers × depth",
          standard: "Noah LSM",
          cols: "soil_total"
        },
        {
          name: "pressure_sfc",
          label: "Surface Pressure",
          unit: "hPa",
          correction: "Direct from reanalysis",
          standard: "WMO",
          cols: "pressure_sfc"
        }
      ];
    }
    res.json({ variables });
  } catch (err) {
    console.warn("⚠️  Variables API error, falling back to hardcoded data:", err);
    // Fallback: return the hardcoded schema data
    const fallback = [
      {
        name: "pressure_sfc",
        label: "Surface Pressure",
        unit: "hPa",
        correction: "Direct from IMDAA",
        standard: "WMO",
        cols: "pressure_sfc"
      },
      {
        name: "tmax",
        label: "Daily Max Temperature",
        unit: "°C",
        correction: "FAO-56: 3-hourly K → daily max °C",
        standard: "WMO",
        cols: "tmax"
      },
      {
        name: "tmin",
        label: "Daily Min Temperature",
        unit: "°C",
        correction: "FAO-56: 3-hourly K → daily min °C",
        standard: "WMO",
        cols: "tmin"
      },
      {
        name: "tmean",
        label: "Daily Mean Temperature",
        unit: "°C",
        correction: "FAO-56: 3-hourly K → daily mean °C",
        standard: "WMO",
        cols: "tmean"
      },
      {
        name: "rain",
        label: "Daily Rainfall Total",
        unit: "mm",
        correction: "Sum 3-hourly precipitation",
        standard: "WMO",
        cols: "rain"
      },
      {
        name: "rh_mean",
        label: "Mean Relative Humidity",
        unit: "%",
        correction: "FAO-56: hourly average",
        standard: "FAO-56",
        cols: "rh_mean"
      },
      {
        name: "rh_max",
        label: "Max Relative Humidity",
        unit: "%",
        correction: "FAO-56: hourly maximum",
        standard: "FAO-56",
        cols: "rh_max"
      },
      {
        name: "rh_min",
        label: "Min Relative Humidity",
        unit: "%",
        correction: "FAO-56: hourly minimum",
        standard: "FAO-56",
        cols: "rh_min"
      },
      {
        name: "vp_actual",
        label: "Actual Vapor Pressure",
        unit: "kPa",
        correction: "Magnus formula from temperature",
        standard: "FAO-56",
        cols: "vp_actual"
      },
      {
        name: "vp_sat",
        label: "Saturation Vapor Pressure",
        unit: "kPa",
        correction: "Magnus formula from temperature",
        standard: "FAO-56",
        cols: "vp_sat"
      },
      {
        name: "vpd",
        label: "Vapor Pressure Deficit",
        unit: "kPa",
        correction: "vp_sat - vp_actual",
        standard: "FAO-56",
        cols: "vpd"
      },
      {
        name: "wind_2m",
        label: "Wind Speed at 2m",
        unit: "m/s",
        correction: "Log-profile adjustment from 10m U/V",
        standard: "FAO-56",
        cols: "wind_2m"
      },
      {
        name: "wind_10m",
        label: "Wind Speed at 10m",
        unit: "m/s",
        correction: "Raw 10m U/V vector magnitude",
        standard: "FAO-56",
        cols: "wind_10m"
      },
      {
        name: "rad_sw_net",
        label: "Net Shortwave Radiation",
        unit: "MJ/m²/day",
        correction: "Integrate shortwave W/m²",
        standard: "WMO",
        cols: "rad_sw_net"
      },
      {
        name: "rad_lw_net",
        label: "Net Longwave Radiation",
        unit: "MJ/m²/day",
        correction: "Integrate longwave W/m²",
        standard: "WMO",
        cols: "rad_lw_net"
      },
      {
        name: "rad_net",
        label: "Net Radiation",
        unit: "MJ/m²/day",
        correction: "rad_sw_net + rad_lw_net",
        standard: "WMO",
        cols: "rad_net"
      },
      {
        name: "et0",
        label: "Reference Evapotranspiration",
        unit: "mm/day",
        correction: "FAO-56 Penman-Monteith",
        standard: "FAO-56",
        cols: "et0"
      },
      {
        name: "soil_0_10",
        label: "Soil Moisture (0-10cm)",
        unit: "m³/m³",
        correction: "Noah LSM 4-layer model",
        standard: "Noah LSM",
        cols: "soil_0_10"
      },
      {
        name: "soil_10_35",
        label: "Soil Moisture (10-35cm)",
        unit: "m³/m³",
        correction: "Noah LSM 4-layer model",
        standard: "Noah LSM",
        cols: "soil_10_35"
      },
      {
        name: "soil_35_100",
        label: "Soil Moisture (35-100cm)",
        unit: "m³/m³",
        correction: "Noah LSM 4-layer model",
        standard: "Noah LSM",
        cols: "soil_35_100"
      },
      {
        name: "soil_100_300",
        label: "Soil Moisture (100-300cm)",
        unit: "m³/m³",
        correction: "Noah LSM 4-layer model",
        standard: "Noah LSM",
        cols: "soil_100_300"
      },
      {
        name: "soil_total",
        label: "Total Soil Moisture",
        unit: "mm",
        correction: "Sum of 4 layers × depth",
        standard: "Noah LSM",
        cols: "soil_total"
      },
      {
        name: "pressure_sfc",
        label: "Surface Pressure",
        unit: "hPa",
        correction: "Direct from reanalysis",
        standard: "WMO",
        cols: "pressure_sfc"
      }
    ];
    res.json({ variables: fallback });
  }
});

// ░░ Settings API ──────────────────────────────────────────────────────────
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

app.post("/api/settings/units", requireAuth, async (req, res) => {
  const { label, source, target, formula, isShared } = req.body;
  if (!label || !source || !target || !formula) {
    return res.status(400).json({ error: "Missing required unit fields." });
  }

  const id = uuidv4();
  const newUnit = {
    id,
    label,
    source,
    target,
    formula,
    isShared: !!isShared,
    ownerUid: req.user.uid,
    createdAt: now()
  };

  // Update local cache
  sysSettings.units.push(newUnit);
  saveSettings();

  res.json({ ok: true, unit: newUnit });
});

app.delete("/api/settings/units/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const user = req.user;

  const unit = sysSettings.units.find(u => u.id === id);
  if (unit && unit.ownerUid && unit.ownerUid !== user.uid) {
    return res.status(403).json({ error: "FORBIDDEN", message: "Only the owner can delete this unit definition." });
  }

  sysSettings.units = sysSettings.units.filter(u => u.id !== id);
  saveSettings();

  res.json({ ok: true });
});

// ── Module Storage ────────────────────────────────────────────────────────
const moduleStorage = multerPkg.diskStorage({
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
const uploadModule = multer({ storage: moduleStorage });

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
  if (MODE !== "offline" && user.uid !== "system-admin" && !ALLOW_CUSTOM_MODULE_UPLOADS) {
    return res.status(403).json({ error: "Custom module uploads are disabled on this server." });
  }
  if (requestedShared && !shared) {
    return res.status(403).json({ error: "Only system-admin can publish shared modules." });
  }

  const metadata = {
    id: moduleId, label, ownerUid: user.uid, isShared: shared,
    script: { originalName: scriptFile.originalname, internalName: scriptFile.filename, mimetype: scriptFile.mimetype },
    theory: theoryFile ? { originalName: theoryFile.originalname, internalName: theoryFile.filename, mimetype: theoryFile.mimetype } : null,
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
    res.status(500).json({ error: err.message });
  }
});

// Unlimited JSON limit for corrections (uplinking massive CSV data)
const largeJson = express.json({ limit: "500mb" });

app.post("/api/admin/bootstrap-modules", requireAdmin, async (req, res) => {
  try {
    bootstrapScientificModules("system-admin");
    res.json({ message: "Bootstrap successful", registered: sysSettings.corrections.map(c => c.id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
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
        res.status(500).json({ error: err.message });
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

        const proc = spawnSync(PYTHON_BIN, [runnerScript], { cwd: testDir });
        const output = proc.stdout.toString() + proc.stderr.toString();
        const logs = output.split("\n").filter(l => l.startsWith("[LOG]")).map(l => l.replace("[LOG] ", ""));
        const success = output.includes("SUCCESS");
        const error = output.includes("ERROR:") ? output.split("ERROR:")[1].trim() : null;

        res.json({ success, logs, error });
    } catch (err) {
        res.status(500).json({ error: err.message });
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
        res.status(500).json({ error: err.message });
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
      "--unit_formulas", unitFormulas.join(",")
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
          return res.status(500).json({
            error: result.error || `Python execution failed (exit code: ${code}).`,
            details: stderr || result.error || "No details available"
          });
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
          const datasets = listDatasets(user.uid);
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
          fs.writeFileSync(targetDatasetPaths.meta, JSON.stringify(datasetMeta, null, 2));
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

        const files = (result.files || []).map((f, idx) => {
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

          // Track file in dataset
          addFileToDataset(user.uid, targetDatasetId, "corrections", finalName);

          const token = generateDownloadToken(runId, finalName, req.user.uid);

          return {
            name: finalName,
            rows: f.rows || 0,
            columns: f.columns || 0,
            downloadUrl: `/api/corrections/result/${runId}/${encodeURIComponent(finalName)}?t=${token}`,
            previewUrl: `/api/corrections/preview/${runId}/${encodeURIComponent(finalName)}?t=${token}`
          };
        });

        // ── PERSIST AS JOB (FOR REQUESTS TAB) ──────────────────────────────
        const jobId = `correction-${runId}`;
        const primaryOutput = files[0]?.name || `IMDAA_Studio_Result_${runId.substring(0, 8)}.csv`;
        const primaryOutputPath = path.join(correctionsDir, primaryOutput);
        const primaryStat = statIfExists(primaryOutputPath);
        const createdAt = now();

        jobs[jobId] = {
          id: jobId,
          uid: req.user.uid,
          authType: req.user.authType,
          deviceId: req.user.deviceId || null,
          filename: correctionMeta?.sourceDisplayName || `IMDAA_Studio_Result_${runId.substring(0, 8)}.csv`,
          outputFilename: primaryOutput,
          status: "done",
          mode: MODE,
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

        res.json({
          success: true,
          runId,
          files,
          jobId,
          message: `AtmoStream Synthesis complete: ${files.length} file(s) generated.`
        });

      } catch (err) {
        console.error("Module result processing error:", err.message);
        if (!res.headersSent) res.status(500).json({ error: "Failed to process results.", details: err.message });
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
    res.status(500).json({ error: "Server error during module execution.", details: err.message });
  }
});

// ── Download individual correction result CSV ─────────────────────────────
app.get("/api/corrections/result/:runId/:filename", requireAuth, (req, res) => {
  const { runId, filename } = req.params;
  const { t: token } = req.query;
  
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
// ── Host-based Routing for Admin Subdomain ────────────────────────────────
const ADMIN_HOSTS = new Set([
  "admin.imdaastudio.soumalya.in",
  "admin.mynetcdf.soumalya.in",
  "localhost",
]);

const DOC_HOSTS = new Set([
  "doc.imdaastudio.soumalya.in",
]);

app.use((req, res, next) => {
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  // Check if accessing via the admin subdomain
  if (host.startsWith("admin.") && ADMIN_HOSTS.has(host)) {
    // Handle /css/* and /js/* paths - serve from shared directory
    if (req.path.startsWith("/css/") || req.path.startsWith("/js/")) {
      const fileName = req.path.replace(/^\/(css|js)\//, "").split("?")[0];
      const assetPath = path.join(SHARED_DIR, req.path.startsWith("/css/") ? "css" : "js", fileName);
      if (fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
        return res.sendFile(assetPath);
      }
    }
    if (req.path === "/" || req.path === "/index.html") {
      return res.sendFile(path.join(ADMIN_DIR, "index.html"));
    }
    // Strip leading /admin/ if present (avoids double-admin path when accessed via both subdomain + path prefix)
    const reqPath = req.path.replace(/^\/admin\/?/, "").replace(/^\//, "") || "index.html";
    const adminAssetPath = path.join(ADMIN_DIR, reqPath);
    if (fs.existsSync(adminAssetPath) && fs.statSync(adminAssetPath).isFile()) {
      return res.sendFile(adminAssetPath);
    }
    // SPA fallback for admin subdomain
    return res.sendFile(path.join(ADMIN_DIR, "index.html"));
  }
  // Check if accessing via the docs subdomain
  if (host.startsWith("doc.") && DOC_HOSTS.has(host)) {
    if (req.path === "/" || req.path === "/index.html") {
      return res.sendFile(path.join(DOCS_DIR, "index.html"));
    }
    const reqPath = req.path.replace(/^\/docs\/?/, "").replace(/^\//, "") || "index.html";
    const docAssetPath = path.join(DOCS_DIR, reqPath);
    if (fs.existsSync(docAssetPath) && fs.statSync(docAssetPath).isFile()) {
      return res.sendFile(docAssetPath);
    }
    // SPA fallback for docs subdomain
    return res.sendFile(path.join(DOCS_DIR, "index.html"));
  }
  next();
});

// Explicit route for manifest.json (PWA)
app.get("/manifest.json", (req, res) => {
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  if (host.startsWith("admin.") && ADMIN_HOSTS.has(host)) {
    return res.sendFile(path.join(ADMIN_DIR, "manifest.json"));
  }
  if (DOC_HOSTS.has(host)) {
    return res.sendFile(path.join(DOCS_DIR, "manifest.json"));
  }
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
  const iconPath = path.join(ADMIN_DIR, "icons", req.params.file);
  if (fs.existsSync(iconPath)) {
    return res.sendFile(iconPath);
  }
  res.status(404).json({ error: "Icon not found" });
});

// Clean admin URLs: /admin/dashboard, /admin/users, etc.
app.get("/admin", (req, res) => {
  return res.sendFile(path.join(ADMIN_DIR, "index.html"));
});

app.get("/admin/:view", (req, res) => {
  const validViews = ["dashboard", "users", "requests", "memberships", "analytics", "activity", "system", "configs", "policies"];
  const view = req.params.view;
  if (validViews.includes(view)) {
    return res.sendFile(path.join(ADMIN_DIR, "index.html"));
  }
  // Try serving as a static asset under admin/ (strip /admin/ prefix from path)
  const adminAssetPath = path.join(ADMIN_DIR, req.path.replace(/^\/admin\/?/, ""));
  if (fs.existsSync(adminAssetPath) && fs.statSync(adminAssetPath).isFile()) {
    return res.sendFile(adminAssetPath);
  }
  return res.sendFile(path.join(ADMIN_DIR, "index.html"));
});

// Serve admin subdirectory assets (css, js) — handles /admin/css/* and /admin/js/*
app.get("/admin/:subdir/:file", (req, res) => {
  const assetPath = path.join(ADMIN_DIR, req.params.subdir, req.params.file);
  if (fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
    return res.sendFile(assetPath);
  }
  res.status(404).send("Not found");
});

// Clean docs URLs: /docs, /docs/offline-mode, etc.
app.get("/docs", (req, res) => {
  return res.sendFile(path.join(DOCS_DIR, "index.html"));
});

app.get("/docs/*", (req, res) => {
  // Try serving as an asset first (css, js, images)
  const docAssetPath = path.join(DOCS_DIR, req.path.replace("/docs", ""));
  if (fs.existsSync(docAssetPath) && fs.statSync(docAssetPath).isFile()) {
    return res.sendFile(docAssetPath);
  }
  // SPA fallback
  return res.sendFile(path.join(DOCS_DIR, "index.html"));
});

// Explicit manifest route to ensure correct MIME type (must be before static middleware)
app.get("/manifest.json", (req, res) => {
  res.setHeader("Content-Type", "application/manifest+json");
  res.sendFile(path.join(LANDING_DIR, "manifest.json"));
});

app.use(express.static(LANDING_DIR));
app.use("/shared", express.static(SHARED_DIR));
app.use("/dashboard", express.static(DASHBOARD_DIR));
app.use("/home", express.static(DASHBOARD_DIR));
app.use("/requests", express.static(DASHBOARD_DIR));
app.use("/files", express.static(DASHBOARD_DIR));
app.use("/corrections", express.static(DASHBOARD_DIR));
app.use("/settings", express.static(DASHBOARD_DIR));
app.use("/account", express.static(DASHBOARD_DIR));
app.use("/profile", express.static(DASHBOARD_DIR));
app.use("/about", express.static(DASHBOARD_DIR));
app.use("/designer", express.static(DASHBOARD_DIR));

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
  if (host.startsWith("admin.") && ADMIN_HOSTS.has(host)) {
    return res.sendFile(path.join(ADMIN_DIR, "index.html"));
  }
  // ── Subdomain Routing: Docs Portal ──
  if (host.startsWith("doc.") && DOC_HOSTS.has(host)) {
    return res.sendFile(path.join(DOCS_DIR, "index.html"));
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
    "/about",
    "/designer"
  ]);

  if (normalizedPath === "/privacy") {
    return res.sendFile(path.join(LANDING_DIR, "privacy.html"));
  }

  if (dashboardRoutes.has(normalizedPath)) {
    return res.sendFile(path.join(DASHBOARD_DIR, "dashboard.html"));
  }

  if (publicRoutes.has(normalizedPath)) {
    return res.sendFile(path.join(LANDING_DIR, "index.html"));
  }

  res.sendFile(path.join(LANDING_DIR, "index.html"));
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

// ── Start ─────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`\n🌧️  IMDAA Converter API`);
  console.log(`   Mode  : ${MODE}`);
  console.log(`   Port  : http://0.0.0.0:${PORT}`);
  console.log(`   Frontend: ${FRONTEND_DIR}`);
  console.log(`   Python: ${PYTHON_BIN} ${WORKER_PY}`);
  console.log(`   Upload timeout: ${UPLOAD_TIMEOUT_MS / 3600000}h`);
  console.log(
    `   Auth  : ${MODE === "offline"
      ? "device-local"
      : FIREBASE_ADMIN_READY
        ? "firebase-admin"
        : FIREBASE_TOKEN_VERIFICATION_READY
          ? `firebase-public-certs (${FIREBASE_PROJECT_ID})`
          : ALLOW_INSECURE_LOCAL_AUTH
            ? "insecure-local-override"
            : "disabled"
    }\n`
  );
});
