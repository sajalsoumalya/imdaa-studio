/**
 * Data source download routes: ERA5, CMIP6 (ESGF + GEE), region upload
 *
 * Routes:
 *   POST /api/sources/era5/request
 *   POST /api/sources/era5/estimate
 *   POST /api/sources/cmip6/resolve
 *   POST /api/sources/cmip6/request
 *   POST /api/sources/cmip6/gee/request
 *   POST /api/region/upload
 *   GET  /api/region/:regionId
 *   DELETE /api/region/:regionId
 */

import express from "express";
import path from "path";
import fs from "fs";

export function createSourcesRouter(ctx) {
  const {
    requireAuth,
    jobs, uuidv4, now,
    getUserPolicySnapshot, getUserStorageUsage,
    sanitizeOutputFilename, getStoragePaths, getOutputPath,
    normalizeRegion, validateRegion,
    markJob, emitJobUpdate, persistJobSnapshot, serializeJob,
    isQueueEnabled, enqueue,
    getGeeCredentials, GEE_DEFAULT_PROJECT,
    getRegionPaths, isValidUuid,
    spawnPython, log,
    PYTHON_BIN, ROOT, multer,
    resolveRequestUser,
    COPERNICUS_ATTRIBUTION,
  } = ctx;

  const router = express.Router();

  const ERA5_RES_DEG = 0.25;
  const ERA5_GLOBAL_CELLS = 721 * 1440;
  const CSV_BYTES_PER_VALUE = 12;
  const CSV_BYTES_PER_ROW_OVERHEAD = 40;
  const ERA5_MAX_CSV_BYTES = Number(process.env.ERA5_MAX_CSV_BYTES) > 0
    ? Number(process.env.ERA5_MAX_CSV_BYTES) : 50 * 1024 * 1024 * 1024;
  const CMIP6_MAX_CSV_BYTES = Number(process.env.CMIP6_MAX_CSV_BYTES) > 0
    ? Number(process.env.CMIP6_MAX_CSV_BYTES) : 50 * 1024 * 1024 * 1024;

  const CMIP6_ATTRIBUTION =
    "CMIP6 model output obtained from the Earth System Grid Federation (ESGF). " +
    "Use of this data is subject to the CMIP6 Terms of Use: " +
    "https://pcmdi.llnl.gov/CMIP6/TermsOfUse/TermsOfUse6-1.html";

  const GEE_CMIP6_ATTRIBUTION =
    "CMIP6 climate projections from NASA NEX-GDDP-CMIP6 via Google Earth Engine. " +
    "Subject to the NASA Earth Science Data and Information Policy and the " +
    "CMIP6 Terms of Use: https://pcmdi.llnl.gov/CMIP6/TermsOfUse/TermsOfUse6-1.html";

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
  const _ESGF_ID_RE = /^CMIP6\.[A-Za-z0-9_\-.]+$/i;
  const _URL_RE = /^https?:\/\//i;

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
      const lonSpan = bbox.east >= bbox.west ? bbox.east - bbox.west : 360 - bbox.west + bbox.east;
      cells = (Math.floor(latSpan / ERA5_RES_DEG) + 1) * (Math.floor(lonSpan / ERA5_RES_DEG) + 1);
      cells = Math.min(cells, ERA5_GLOBAL_CELLS);
    }
    const variables = (spec.variables || []).length;
    const rows = timesteps * cells;
    const columns = variables * levels;
    const csvBytes = rows * (CSV_BYTES_PER_ROW_OVERHEAD + columns * CSV_BYTES_PER_VALUE);
    return { days, hours, timesteps, cells, rows, columns, csvBytes };
  }

  function validateEra5Spec(spec) {
    const errors = [];
    const isDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim());
    const variables = Array.isArray(spec?.variables) ? spec.variables.filter(v => typeof v === "string" && v.trim()) : [];
    if (!variables.length) errors.push("Select at least one ERA5 variable.");
    if (variables.length > 50) errors.push("Too many variables (max 50 per request).");
    if (!isDate(spec?.dateStart)) errors.push("dateStart must be a date in YYYY-MM-DD form.");
    if (!isDate(spec?.dateEnd)) errors.push("dateEnd must be a date in YYYY-MM-DD form.");
    if (isDate(spec?.dateStart) && isDate(spec?.dateEnd)) {
      const start = Date.parse(`${spec.dateStart}T00:00:00Z`);
      const end = Date.parse(`${spec.dateEnd}T00:00:00Z`);
      if (Number.isNaN(start) || Number.isNaN(end)) errors.push("Invalid calendar dates.");
      else {
        if (end < start) errors.push("dateEnd must not be before dateStart.");
        if (start > Date.now()) errors.push("dateStart is in the future; ERA5 is a reanalysis of the past.");
      }
    }
    if (spec?.hours !== undefined && spec?.hours !== null) {
      if (!Array.isArray(spec.hours) || !spec.hours.length) errors.push("Select at least one hour, or omit hours to request all 24.");
      else if (!spec.hours.every(h => typeof h === "string" && /^\d{2}:\d{2}$/.test(h))) errors.push("Hours must be in HH:MM form.");
    }
    if (spec?.levels !== undefined && spec?.levels !== null) {
      if (!Array.isArray(spec.levels)) errors.push("Pressure levels must be a list.");
      else if (!spec.levels.every(l => Number.isFinite(Number(l)) && Number(l) > 0)) errors.push("Pressure levels must be positive numbers (hPa).");
    }
    return errors;
  }

  function validateCmip6Spec(spec) {
    const errors = [];
    const id = (spec?.dataset_id || "").trim();
    const url = (spec?.file_url || "").trim();
    if (!id && !url) errors.push("Provide a CMIP6 dataset instance ID or a direct HTTPS file URL.");
    if (id && !_ESGF_ID_RE.test(id)) errors.push("Dataset ID must start with 'CMIP6.' followed by dot-separated facets.");
    if (url && !_URL_RE.test(url)) errors.push("File URL must start with http:// or https://.");
    if (url && !url.toLowerCase().endsWith(".nc")) errors.push("File URL must point to a .nc (NetCDF) file.");
    return errors;
  }

  const GEE_MODEL_CAP = 8;
  function validateCmip6GeeSpec(spec) {
    const errors = [];
    const models = Array.isArray(spec.models) ? spec.models : [];
    if (!models.length) errors.push("Select at least one model.");
    else {
      if (models.length > GEE_MODEL_CAP) errors.push(`Select at most ${GEE_MODEL_CAP} models per request.`);
      const unknown = models.filter(m => !GEE_MODELS.includes(m));
      if (unknown.length) errors.push(`Unknown model(s): ${unknown.join(", ")}.`);
    }
    const validScenarios = ["historical", "ssp245", "ssp585"];
    if (!spec.scenario || !validScenarios.includes(spec.scenario)) errors.push("Scenario must be one of: historical, ssp245, ssp585.");
    if (!Array.isArray(spec.variables) || spec.variables.length === 0) errors.push("Select at least one variable.");
    else { const bad = spec.variables.filter(v => !GEE_VARIABLES.includes(v)); if (bad.length) errors.push(`Unknown variable(s): ${bad.join(", ")}.`); }
    if (!spec.dateStart || !/^\d{4}-\d{2}-\d{2}$/.test(spec.dateStart)) errors.push("A valid start date (YYYY-MM-DD) is required.");
    if (!spec.dateEnd || !/^\d{4}-\d{2}-\d{2}$/.test(spec.dateEnd)) errors.push("A valid end date (YYYY-MM-DD) is required.");
    if (spec.dateStart && spec.dateEnd && spec.dateStart > spec.dateEnd) errors.push("Start date must be before end date.");
    return errors;
  }

  const fmt = b => b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;

  // ── ERA5 ──────────────────────────────────────────────────────────────────

  router.post("/sources/era5/request", requireAuth, async (req, res) => {
    const policy = getUserPolicySnapshot(req.user);
    const region = normalizeRegion(req.body?.region, {});
    const regionErrors = validateRegion(region);
    if (regionErrors.length) return res.status(400).json({ error: regionErrors.join(" ") });

    if (region.mode === "points") {
      return res.status(400).json({ error: "ERA5 downloads are requested by bounding box or uploaded boundary." });
    }

    const spec = {
      variables: req.body?.variables, dateStart: req.body?.dateStart, dateEnd: req.body?.dateEnd,
      hours: req.body?.hours ?? null, levels: req.body?.levels ?? null, region,
    };
    const specErrors = validateEra5Spec(spec);
    if (specErrors.length) return res.status(400).json({ error: specErrors.join(" ") });

    const estimate = estimateEra5Output(spec);
    const storageLimit = policy.storageLimit || 0;

    if (estimate.csvBytes > ERA5_MAX_CSV_BYTES) {
      return res.status(413).json({
        error: `This request would produce about ${fmt(estimate.csvBytes)} of CSV, above the ${fmt(ERA5_MAX_CSV_BYTES)} per-request ceiling.`,
        estimate: { ...estimate, csvBytesHuman: fmt(estimate.csvBytes) }, ceiling: ERA5_MAX_CSV_BYTES,
      });
    }

    if (storageLimit > 0) {
      const used = await getUserStorageUsage(req.user);
      const budget = Math.floor((storageLimit - used) * 0.8);
      if (estimate.csvBytes > budget) {
        return res.status(413).json({
          error: `This request would produce about ${fmt(estimate.csvBytes)} of CSV but only ${fmt(Math.max(0, budget))} of your storage is available.`,
          estimate: { ...estimate, csvBytesHuman: fmt(estimate.csvBytes) }, available: Math.max(0, budget),
        });
      }
    }

    const jobId = uuidv4();
    const createdAt = now();
    const label = `ERA5 ${spec.variables.length} var · ${spec.dateStart}..${spec.dateEnd}`;
    const outputFilename = sanitizeOutputFilename(req.body?.outputName, `era5_${spec.dateStart}_${spec.dateEnd}.zip`);
    const paths = getStoragePaths(req.user.uid);
    const outputPath = path.join(paths.processed, outputFilename);

    if (fs.existsSync(outputPath)) {
      return res.status(409).json({ error: "FILE_EXISTS", message: `A file named "${outputFilename}" already exists.` });
    }

    const threads = Math.max(1, Math.min(Number(req.body?.threads) || policy.threadLimit, policy.threadLimit));

    jobs[jobId] = {
      id: jobId, uid: req.user.uid, authType: req.user.authType, deviceId: req.user.deviceId || null,
      filename: label, outputFilename, outputPath, kind: "download", jobType: "conversion",
      status: isQueueEnabled() ? "queued" : "downloading", phase: isQueueEnabled() ? "queued" : "submitting",
      mode: "online", timestamp: createdAt, updatedAt: createdAt,
      source: { type: "era5", ...spec }, region, threads, estimate, attribution: COPERNICUS_ATTRIBUTION,
      percent: 0, done: 0, total: 0, size: 0, errors: [], columns: [], variants: [], peekRows: null, diagnosticCols: [],
    };

    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);

    const { queued, position } = await enqueue("download", jobId, {
      source: { type: "era5", ...spec, attribution: COPERNICUS_ATTRIBUTION }, outputPath, threads,
    }, { uid: req.user.uid });

    if (queued && Number.isFinite(position)) { markJob(jobId, { queuePosition: position }); emitJobUpdate(jobId); }

    res.json({
      ok: true, jobId, job: serializeJob(jobId, jobs[jobId]),
      estimate: { ...estimate, csvBytesHuman: fmt(estimate.csvBytes) },
      attribution: COPERNICUS_ATTRIBUTION, queued, queuePosition: position,
    });
  });

  router.post("/sources/era5/estimate", requireAuth, async (req, res) => {
    const region = normalizeRegion(req.body?.region, {});
    const regionErrors = validateRegion(region);
    const spec = {
      variables: req.body?.variables, dateStart: req.body?.dateStart, dateEnd: req.body?.dateEnd,
      hours: req.body?.hours ?? null, levels: req.body?.levels ?? null, region,
    };
    const errors = [...regionErrors, ...validateEra5Spec(spec)];
    if (errors.length) return res.status(400).json({ error: errors.join(" ") });

    const policy = getUserPolicySnapshot(req.user);
    const used = policy.storageLimit ? await getUserStorageUsage(req.user) : 0;
    const estimate = estimateEra5Output(spec);

    res.json({
      ok: true, estimate,
      available: policy.storageLimit ? Math.max(0, Math.floor((policy.storageLimit - used) * 0.8)) : null,
      ceiling: ERA5_MAX_CSV_BYTES, attribution: COPERNICUS_ATTRIBUTION,
    });
  });

  // ── CMIP6 ESGF ───────────────────────────────────────────────────────────

  router.post("/sources/cmip6/resolve", requireAuth, async (req, res) => {
    const id = (req.body?.dataset_id || "").trim();
    if (!id) return res.status(400).json({ error: "dataset_id is required." });
    if (!_ESGF_ID_RE.test(id)) return res.status(400).json({ error: "Dataset ID must start with 'CMIP6.' followed by dot-separated facets." });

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
        execFile(PYTHON_BIN, ["-c", resolveScript], { timeout: 30000, env: { ...process.env } }, (err, stdout) => {
          if (err && !stdout) return reject(err);
          resolve(stdout || "{}");
        });
      });

      const data = JSON.parse(output.trim().split("\n").pop() || "{}");
      if (!data.ok) return res.status(400).json({ error: data.error || "Could not resolve dataset." });

      const totalBytes = (data.files || []).reduce((s, f) => s + (f.size || 0), 0);
      res.json({ ok: true, files: data.files || [], fileCount: (data.files || []).length, totalBytes });
    } catch (err) {
      res.status(500).json({ error: err.message || "Resolution failed." });
    }
  });

  router.post("/sources/cmip6/request", requireAuth, async (req, res) => {
    const policy = getUserPolicySnapshot(req.user);
    const spec = {
      dataset_id: (req.body?.dataset_id || "").trim(),
      file_url: (req.body?.file_url || "").trim(),
      region: normalizeRegion(req.body?.region, {}),
    };
    const specErrors = [...validateCmip6Spec(spec), ...validateRegion(spec.region)];
    if (specErrors.length) return res.status(400).json({ error: specErrors.join(" ") });

    const jobId = uuidv4();
    const createdAt = now();
    const label = spec.dataset_id
      ? `CMIP6 ${spec.dataset_id.split(".").slice(2, 6).join(".")}`
      : `CMIP6 ${path.basename((spec.file_url || "").split("?")[0])}`;
    const outputFilename = sanitizeOutputFilename(req.body?.outputName, `cmip6_${Date.now()}.zip`);
    const paths = getStoragePaths(req.user.uid);
    const outputPath = path.join(paths.processed, outputFilename);

    if (fs.existsSync(outputPath)) {
      return res.status(409).json({ error: "FILE_EXISTS", message: `A file named "${outputFilename}" already exists.` });
    }

    if (policy.storageLimit > 0) {
      const used = await getUserStorageUsage(req.user);
      if (Math.floor((policy.storageLimit - used) * 0.8) <= 0) {
        return res.status(413).json({ error: "Storage quota reached." });
      }
    }

    const threads = Math.max(1, Math.min(Number(req.body?.threads) || policy.threadLimit, policy.threadLimit));

    jobs[jobId] = {
      id: jobId, uid: req.user.uid, authType: req.user.authType, deviceId: req.user.deviceId || null,
      filename: label, outputFilename, outputPath, kind: "download", jobType: "cmip6",
      status: isQueueEnabled() ? "queued" : "downloading", phase: isQueueEnabled() ? "queued" : "resolving",
      mode: "online", timestamp: createdAt, updatedAt: createdAt,
      source: { type: "cmip6", ...spec }, region: spec.region, threads, attribution: CMIP6_ATTRIBUTION,
      percent: 0, done: 0, total: 0, size: 0, errors: [], columns: [], variants: [], peekRows: null, diagnosticCols: [],
    };

    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);

    const { queued, position } = await enqueue("download", jobId, {
      source: { type: "cmip6", ...spec, attribution: CMIP6_ATTRIBUTION }, outputPath, threads,
    }, { uid: req.user.uid });

    if (queued && Number.isFinite(position)) { markJob(jobId, { queuePosition: position }); emitJobUpdate(jobId); }
    res.json({ ok: true, jobId, job: serializeJob(jobId, jobs[jobId]), attribution: CMIP6_ATTRIBUTION, queued, queuePosition: position });
  });

  // ── CMIP6 via GEE ────────────────────────────────────────────────────────

  router.post("/sources/cmip6/gee/request", requireAuth, async (req, res) => {
    const creds = getGeeCredentials(req.user.uid);
    if (!creds?.refreshToken) {
      return res.status(401).json({ error: "Google Earth Engine is not connected. Sign in from the CMIP6 panel first." });
    }

    const policy = getUserPolicySnapshot(req.user);
    const rawModels = Array.isArray(req.body?.models)
      ? req.body.models
      : (req.body?.model ? [req.body.model] : []);
    const models = [...new Set(rawModels.map(m => String(m).trim()).filter(Boolean))];
    const spec = {
      models, scenario: (req.body?.scenario || "").trim(),
      variables: Array.isArray(req.body?.variables) ? req.body.variables : [],
      dateStart: (req.body?.dateStart || "").trim(), dateEnd: (req.body?.dateEnd || "").trim(),
      region: normalizeRegion(req.body?.region, {}),
      project: creds.project || GEE_DEFAULT_PROJECT || null,
    };

    const specErrors = [...validateCmip6GeeSpec(spec), ...validateRegion(spec.region)];
    if (specErrors.length) return res.status(400).json({ error: specErrors.join(" ") });

    if (policy.storageLimit > 0) {
      const used = await getUserStorageUsage(req.user);
      if (Math.floor((policy.storageLimit - used) * 0.8) <= 0) {
        return res.status(413).json({ error: "Storage quota reached." });
      }
    }

    const jobId = uuidv4();
    const createdAt = now();
    const label = `CMIP6 GEE · ${spec.models.length} model(s) · ${spec.scenario} · ${spec.variables.join(",")}`;
    const outputFilename = sanitizeOutputFilename(req.body?.outputName, `cmip6_gee_${Date.now()}.zip`);
    const paths = getStoragePaths(req.user.uid);
    const outputPath = path.join(paths.processed, outputFilename);

    if (fs.existsSync(outputPath)) {
      return res.status(409).json({ error: "FILE_EXISTS", message: `A file named "${outputFilename}" already exists.` });
    }

    const threads = Math.max(1, Math.min(Number(req.body?.threads) || policy.threadLimit, policy.threadLimit));

    jobs[jobId] = {
      id: jobId, uid: req.user.uid, authType: req.user.authType, deviceId: req.user.deviceId || null,
      filename: label, outputFilename, outputPath, kind: "download", jobType: "cmip6-gee",
      status: isQueueEnabled() ? "queued" : "downloading", phase: isQueueEnabled() ? "queued" : "authenticating",
      mode: "online", timestamp: createdAt, updatedAt: createdAt,
      source: { type: "cmip6-gee", ...spec, attribution: GEE_CMIP6_ATTRIBUTION }, region: spec.region, threads, attribution: GEE_CMIP6_ATTRIBUTION,
      percent: 0, done: 0, total: 0, size: 0, errors: [], columns: [], variants: [], peekRows: null, diagnosticCols: [],
    };

    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);

    const { queued, position } = await enqueue("download", jobId, {
      source: { type: "cmip6-gee", ...spec, attribution: GEE_CMIP6_ATTRIBUTION }, outputPath, threads,
    }, { uid: req.user.uid });

    if (queued && Number.isFinite(position)) { markJob(jobId, { queuePosition: position }); emitJobUpdate(jobId); }
    res.json({ ok: true, jobId, job: serializeJob(jobId, jobs[jobId]), attribution: GEE_CMIP6_ATTRIBUTION, queued, queuePosition: position });
  });

  // ── Region upload ─────────────────────────────────────────────────────────

  const REGION_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
  const REGION_ALLOWED_EXTENSIONS = new Set([".geojson", ".json", ".zip"]);

  const regionStorage = multer.diskStorage({
    destination: async (req, _file, cb) => {
      try {
        const user = await resolveRequestUser(req);
        if (!user?.uid) return cb(new Error("Unauthorized"));
        const regionId = req.generatedRegionId || uuidv4();
        req.generatedRegionId = regionId;
        const paths = getRegionPaths(user.uid, regionId);
        if (!paths) return cb(new Error("Invalid region identifier."));
        fs.mkdirSync(paths.root, { recursive: true });
        cb(null, paths.root);
      } catch (err) { cb(err); }
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      cb(null, ext === ".zip" ? "geometry.zip" : "geometry.geojson");
    },
  });

  const uploadRegion = multer({
    storage: regionStorage,
    limits: { fileSize: REGION_UPLOAD_MAX_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      if (!REGION_ALLOWED_EXTENSIONS.has(ext)) return cb(new Error("Region must be a .geojson, .json, or .zip containing a shapefile."));
      cb(null, true);
    },
  });

  router.post("/region/upload", requireAuth,
    (req, _res, next) => { req.generatedRegionId = uuidv4(); next(); },
    (req, res, next) => {
      uploadRegion.single("region")(req, res, (err) => {
        if (!err) return next();
        const paths = getRegionPaths(req.user?.uid, req.generatedRegionId);
        if (paths) fs.rmSync(paths.root, { recursive: true, force: true });
        const tooLarge = err.code === "LIMIT_FILE_SIZE";
        res.status(400).json({
          error: tooLarge ? `Region file is larger than ${Math.round(REGION_UPLOAD_MAX_BYTES / (1024 * 1024))} MB.` : err.message || "Region upload failed.",
        });
      });
    },
    async (req, res) => {
      const uid = req.user.uid;
      const regionId = req.generatedRegionId;
      const paths = getRegionPaths(uid, regionId);
      if (!req.file || !paths) return res.status(400).json({ error: "No region file was received." });

      const cleanup = () => fs.rmSync(paths.root, { recursive: true, force: true });

      try {
        let info = null, workerError = null;
        try {
          await spawnPython(["--mode", "region-inspect", "--region-file", req.file.path], evt => {
            if (evt.event === "region_info") info = evt;
            else if (evt.event === "error") workerError = evt.message || null;
          });
        } catch (spawnErr) {
          if (!workerError) workerError = spawnErr.message;
        }

        if (workerError) { cleanup(); return res.status(400).json({ error: workerError }); }
        if (!info || !info.bbox) { cleanup(); return res.status(400).json({ error: "Could not read a usable geometry from that file." }); }

        const meta = {
          regionId, uid,
          originalName: req.file.originalname || "region",
          storedFile: path.basename(req.file.path),
          sizeBytes: req.file.size || 0,
          bbox: info.bbox, featureCount: info.featureCount ?? null,
          geometryType: info.geometryType || null, areaDeg2: info.areaDeg2 ?? null,
          uploadedAt: now(),
        };
        fs.writeFileSync(paths.meta, JSON.stringify(meta, null, 2));

        res.json({
          ok: true,
          region: { mode: "geojson", regionId },
          info: { ...meta, outline: Array.isArray(info.outline) ? info.outline : [] },
        });
      } catch (err) {
        cleanup();
        res.status(400).json({ error: err.message || "Could not read the region file." });
      }
    }
  );

  router.get("/region/:regionId", requireAuth, (req, res) => {
    const { regionId } = req.params;
    if (!isValidUuid(regionId)) return res.status(400).json({ error: "Invalid region identifier." });
    const paths = getRegionPaths(req.user.uid, regionId);
    if (!paths || !fs.existsSync(paths.meta)) return res.status(404).json({ error: "Region not found." });
    try { res.json({ ok: true, info: JSON.parse(fs.readFileSync(paths.meta, "utf8")) }); }
    catch { res.status(500).json({ error: "Region metadata is unreadable." }); }
  });

  router.delete("/region/:regionId", requireAuth, (req, res) => {
    const { regionId } = req.params;
    if (!isValidUuid(regionId)) return res.status(400).json({ error: "Invalid region identifier." });
    const paths = getRegionPaths(req.user.uid, regionId);
    if (!paths || !fs.existsSync(paths.root)) return res.status(404).json({ error: "Region not found." });
    fs.rmSync(paths.root, { recursive: true, force: true });
    res.json({ ok: true });
  });

  return router;
}
