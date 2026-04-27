/**
 * IMDAA Converter — Express API Server
 * =====================================
 * Routes:
 *   GET  /api/health             → { ok: true, mode: 'online'|'offline' }
 *   POST /api/upload             → { jobId }   (multipart ZIP, max 1 GB)
 *   POST /api/peek/:jobId        → triggers peek job,  returns job id
 *   POST /api/convert/:jobId     → triggers convert job
 *   GET  /api/status/:jobId      → { status, progress, total, errors, peekRows? }
 *   GET  /api/download/:jobId    → streams output CSV
 *   DELETE /api/job/:jobId       → cleanup
 *
 * Socket.IO events emitted to room `jobId`:
 *   'progress'  { done, total, percent, ts_key }
 *   'info'      { message }
 *   'error'     { message }
 *   'done'      { columns, errors }
 *   'peek_result' { rows }
 *   'diagnostic'  { columns, rows }
 */

import express from "express";
import cors from "cors";
import * as multerPkg from "multer";
import { createServer } from "http";
import { Server } from "socket.io";
import { Queue } from "bullmq";
import { v4 as uuidv4 } from "uuid";
import path from "path";
import fs from "fs";
import os from "os";
import { fileURLToPath } from "url";
import admin from "firebase-admin";
import { spawn } from "child_process";
import { EventEmitter } from "events";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const engineBus = new EventEmitter();

// ── Firebase Admin Setup ──────────────────────────────────────────────────
let db = null;
try {
  const serviceAccountPath = path.join(__dirname, "firebase-service-key.json");
  if (fs.existsSync(serviceAccountPath)) {
    const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, "utf8"));
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      databaseURL: serviceAccount.database_url || `https://${serviceAccount.project_id}-default-rtdb.firebaseio.com`
    });
    db = admin.database();
    console.log("✅ Firebase Admin initialized — Global Sync enabled.");
  } else {
    console.warn("⚠️  firebase-service-key.json missing. Global sync disabled.");
  }
} catch (err) {
  console.warn("⚠️  Failed to init Firebase Admin:", err.message);
}

// multer v2 exports diskStorage as a named export; the callable is .default
const multer = multerPkg.default ?? multerPkg;
const { diskStorage } = multerPkg;

const ROOT = path.join(__dirname, "..");
const UPLOAD_DIR = path.join(__dirname, "uploads");
const OUTPUT_DIR = path.join(__dirname, "outputs");
const PWA_DIR = path.join(ROOT, "pwa");

// ── Ensure directories exist ──────────────────────────────────────────────
[UPLOAD_DIR, OUTPUT_DIR].forEach(d => fs.mkdirSync(d, { recursive: true }));

// ── In-memory job store ───────────────────────────────────────────────────
// Structure: { [jobId]: { status, zipPath, outputPath, peekRows, diagnosticCols,
//                          progress, total, errors, columns } }
const jobs = {};

// ── Redis / BullMQ ────────────────────────────────────────────────────────
const REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";
let redisAvailable = false;
let convertQueue = null;

try {
  const Redis = (await import("ioredis")).default;
  const redisConn = new Redis(REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    connectTimeout: 2000,               // 2s timeout
  });
  redisConn.on("error", () => { });
  
  // Test connection without blocking entire server startup long-term
  redisConn.ping().then(() => {
    redisAvailable = true;
    convertQueue = new Queue("imdaa-convert", { connection: { url: REDIS_URL } });
    console.log("✅ Redis connected — BullMQ queue active.");
  }).catch(() => {
    console.warn("⚠️  Redis not responding — falling back to in-process spawn.");
  });

} catch {
  console.warn("⚠️  Redis module or URL not available — falling back to in-process spawn.");
}

// ── App setup ─────────────────────────────────────────────────────────────
const app = express();
const server = createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(cors());
app.use(express.json());

// Serve the PWA frontend
app.use(express.static(PWA_DIR));

// ── Multer (1 GB limit for online, no limit enforced for localhost) ────────
const MODE = process.env.MODE || "online";   // "online" | "offline"
const MAX_FILE_SIZE = MODE === "offline"
  ? Infinity
  : 3 * 1024 * 1024 * 1024;  // 3 GB

const storage = diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    // jobId is pre-assigned by the route handler before multer runs
    const id = req._imdaaJobId || uuidv4();
    const ext = path.extname(file.originalname) || ".zip";
    cb(null, `${id}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: MODE === "offline" ? {} : { fileSize: MAX_FILE_SIZE },
  fileFilter: (req, file, cb) => {
    if ([".zip", ".ZIP"].includes(path.extname(file.originalname).toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error("Only .zip files are accepted."));
    }
  },
});

// ── Helper: spawn Python subprocess ──────────────────────────────────────

const PYTHON_BIN = process.env.PYTHON_BIN || "python3";
const WORKER_PY = path.join(ROOT, "python", "worker_entry.py");

function spawnPython(args, onEvent, jobRef = null, jobId = null) {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON_BIN, [WORKER_PY, ...args], {
      env: { ...process.env },
    });

    const handleCommand = (cmd) => {
      if (cmd === "cancel") {
        proc.kill("SIGTERM");
        
        // Immediate Cleanup: Delete the source ZIP to reclaim quota
        const job = jobs[jobId];
        if (job && job.zipPath && fs.existsSync(job.zipPath)) {
          try {
            fs.unlinkSync(job.zipPath);
            console.log(`[Cleanup] Deleted ZIP for cancelled job: ${jobId}`);
          } catch (e) { console.error("Cancel cleanup error:", e); }
        }

        if (jobRef) jobRef.update({ status: "cancelled", command: null });
      }
      // Pause/Resume removed — production only supports Cancel
    };

    const cmdListener = (cmd) => handleCommand(cmd);
    engineBus.on(`cmd:${jobId}`, cmdListener);

    // Listen for commands from Firebase
    if (jobRef) {
      jobRef.child("command").on("value", (snap) => {
        const cmd = snap.val();
        if (cmd) handleCommand(cmd);
      });
    }

    // Listen for commands from Local Socket.IO (Offline Bridge)
    // Managed via cmdListener above

    let lastPercent = -1;
    let buffer = "";
    proc.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop();          // keep incomplete last line
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const evt = JSON.parse(trimmed);
          onEvent(evt);
        } catch {
          onEvent({ event: "info", message: trimmed });
        }
      }
    });

    proc.stderr.on("data", (data) => {
      const msg = data.toString();
      console.error(`[python stderr] ${msg}`);
      if (jobRef) jobRef.child("logs").push({ time: Date.now(), msg });
      // Also forward specific errors to UI
      if (msg.toLowerCase().includes("error") || msg.toLowerCase().includes("exception")) {
          io.to(jobId).emit("info", { message: `STDERR: ${msg.split('\n')[0]}` });
      }
    });

    proc.on("close", (code) => {
      engineBus.off(`cmd:${jobId}`, cmdListener);
      if (jobRef) jobRef.child("command").off();
      
      if (code === 0) {
        // Find final size and update Firebase
        const csvPath = path.join(OUTPUT_DIR, `${jobId}_wide.csv`);
        if (fs.existsSync(csvPath)) {
          const stats = fs.statSync(csvPath);
          if (jobRef) jobRef.update({ size: stats.size });
        }
        resolve();
      }
      else reject(new Error(`Python exited with code ${code}`));
    });
  });
}

// ── Routes ────────────────────────────────────────────────────────────────

// Health check (used by PWA to probe localhost)
app.get("/api/health", async (req, res) => {
  let pyVersion = "Unknown";
  try {
    const { execSync } = await import("child_process");
    pyVersion = execSync(`${PYTHON_BIN} --version`).toString().trim();
  } catch { }

  res.json({
    ok: true,
    mode: MODE,
    version: "1.0.0",
    node: process.version,
    python: pyVersion,
    cores: os.cpus().length,
    freeSpace: -1 // Will implement real check if needed
  });
});

// Bulk Cleanup (Experimental)
app.post("/api/cleanup", (req, res) => {
  try {
    const uploads = fs.readdirSync(UPLOAD_DIR);
    const outputs = fs.readdirSync(OUTPUT_DIR);
    uploads.forEach(f => { if (f !== '.gitkeep') fs.unlinkSync(path.join(UPLOAD_DIR, f)); });
    outputs.forEach(f => { if (f !== '.gitkeep') fs.unlinkSync(path.join(OUTPUT_DIR, f)); });

    // Wipe in-memory jobs too
    Object.keys(jobs).forEach(k => delete jobs[k]);

    res.json({ ok: true, message: "Storage cleared successfully!" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Per-user storage quota (10 GB) ──────────────────────────────────────────
const USER_STORAGE_LIMIT = 10 * 1024 * 1024 * 1024; 

async function getUserStorageUsage(uid) {
  if (!db || uid === 'anonymous') return 0;
  try {
    const snap = await db.ref(`jobs/${uid}`).once("value");
    const jobsData = snap.val();
    if (!jobsData) return 0;

    let totalSize = 0;
    for (const jobId in jobsData) {
      if (jobsData[jobId].status === 'done') {
        const filePath = path.join(OUTPUT_DIR, `${jobId}_wide.csv`);
        if (fs.existsSync(filePath)) {
          totalSize += fs.statSync(filePath).size;
        }
      }
    }
    return totalSize;
  } catch (e) {
    console.error("Quota check error:", e);
    return 0;
  }
}

// Upload ZIP
app.post("/api/upload", async (req, res) => {
  const uid = req.headers['x-uid'] || 'anonymous';
  const filename = req.headers['x-filename'] || 'Untitled.zip';

  // Quota check — reject if user exceeded 10GB limit
  const storageUsed = await getUserStorageUsage(uid);
  if (storageUsed >= USER_STORAGE_LIMIT) {
    return res.status(403).json({ 
        error: `Storage quota exceeded. Used: ${(storageUsed/(1024**3)).toFixed(2)} GB / 10 GB. Please delete old jobs.` 
    });
  }

  const jobId = uuidv4();
  req._imdaaJobId = jobId;

  upload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "No file uploaded." });

    jobs[jobId] = {
      status: "uploaded",
      zipPath: req.file.path,
      uid,
      filename,
      timestamp: Date.now()
    };

    // Sync to Firebase if enabled
    if (db) {
      db.ref(`jobs/${uid}/${jobId}`).set({
        status: "uploaded",
        filename,
        mode: MODE,
        timestamp: Date.now(),
        percent: 0,
        quota: { used: storageUsed, limit: USER_STORAGE_LIMIT }
      });
    }

    res.json({ jobId, quota: { used: storageUsed, limit: USER_STORAGE_LIMIT } });
  });
});

// Trigger peek
app.post("/api/peek/:jobId", async (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId];
  if (!job) return res.status(404).json({ error: "Job not found." });
  if (!job.zipPath) return res.status(400).json({ error: "No ZIP uploaded yet." });

  job.status = "peeking";
  res.json({ ok: true, jobId });

  // Run async
  runPeek(jobId).catch(console.error);
});

async function runPeek(jobId) {
  const job = jobs[jobId];
  const jobRef = db ? db.ref(`jobs/${job.uid}/${jobId}`) : null;
  if (jobRef) jobRef.update({ status: "peeking" });

  try {
    await spawnPython(["--mode", "peek", "--zip", job.zipPath], (evt) => {
      io.to(jobId).emit(evt.event, evt);
      if (evt.event === "peek_result") {
        job.peekRows = evt.rows;
        job.status = "peeked";
        if (jobRef) jobRef.update({ status: "peeked", peekRows: evt.rows });
      }
      if (evt.event === "error") {
        job.status = "error";
        job.errors.push(evt.message);
        if (jobRef) jobRef.update({ status: "error", error: evt.message });
      }
    }, jobRef, jobId);
    if (job.status !== "error") {
      job.status = "peeked";
      if (jobRef) jobRef.update({ status: "peeked" });
    }
  } catch (err) {
    job.status = "error";
    job.errors.push(err.message);
    io.to(jobId).emit("error", { message: err.message });
    if (jobRef) jobRef.update({ status: "error", error: err.message });
  }
}

// Trigger conversion
app.post("/api/convert/:jobId", async (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId];
  if (!job) return res.status(404).json({ error: "Job not found." });
  if (!job.zipPath) return res.status(400).json({ error: "No ZIP uploaded yet." });

  const { variants, threads } = req.body;
  if (!variants || !variants.length)
    return res.status(400).json({ error: "Select at least one variant." });

  const outputPath = path.join(OUTPUT_DIR, `${jobId}_wide.csv`);
  job.outputPath = outputPath;
  job.status = "converting";
  job.variants = variants;

  res.json({ ok: true, jobId });

  runConvert(jobId, variants, outputPath, threads).catch(console.error);
});

async function runConvert(jobId, variants, outputPath, threads = 4) {
  const job = jobs[jobId];
  const uid = job.uid || "anonymous";
  const jobRef = db ? db.ref(`jobs/${uid}/${jobId}`) : null;
  
  console.log(`🚀 [Job ${jobId}] Starting conversion for UID: ${uid}`);
  if (jobRef) jobRef.update({ status: "converting", threads, timestamp: Date.now() });

  try {
    const args = [
      "--mode", "convert",
      "--zip", job.zipPath,
      "--variants", variants.join(","),
      "--output", outputPath,
      "--threads", threads.toString()
    ];
    let finished = false;
    let lastPercent = -1;

    await spawnPython(args, (evt) => {
      if (finished) return;
      io.to(jobId).emit(evt.event, evt);
      
      if (evt.event === "start") { job.total = evt.total; }
      if (evt.event === "progress") {
        job.progress = evt.done;
        job.total = evt.total;
        
        const pct = Math.round((evt.done / evt.total) * 100);
        // Throttle Firebase updates: Only update DB if percent changes
        if (pct !== lastPercent) {
            lastPercent = pct;
            if (jobRef) jobRef.update({ percent: pct, done: evt.done, total: evt.total, status: "converting" });
        }
      }
      if (evt.event === "done") {
        finished = true;
        job.columns = evt.columns;
        job.errors = evt.errors || [];
        if (jobRef) jobRef.update({ status: "done", percent: 100 });
      }
      if (evt.event === "error") {
        finished = true;
        job.status = "error";
        job.errors.push(evt.message);
        if (jobRef) jobRef.update({ status: "error", error: evt.message });
      }
    }, jobRef, jobId);
    job.status = "done";

    // Auto-delete the source ZIP to free disk space
    if (job.zipPath && fs.existsSync(job.zipPath)) {
      fs.unlinkSync(job.zipPath);
      job.zipPath = null;
      console.log(`[cleanup] Deleted source ZIP for job ${jobId}`);
    }
  } catch (err) {
    job.status = "error";
    job.errors.push(err.message);
    io.to(jobId).emit("error", { message: err.message });
    if (jobRef) jobRef.update({ status: "error", error: err.message });
  }
}

// File Manager API — returns user's file inventory with disk sizes
app.get("/api/files/:uid", async (req, res) => {
  const { uid } = req.params;
  if (!db) return res.json({ files: [] });

  try {
    const snap = await db.ref(`jobs/${uid}`).once("value");
    const jobsData = snap.val();
    if (!jobsData) return res.json({ files: [] });

    const files = Object.entries(jobsData).map(([id, job]) => {
      const csvPath = path.join(OUTPUT_DIR, `${id}_wide.csv`);
      const zipPath = job.zipPath || path.join(UPLOAD_DIR, `${id}.zip`);
      
      let csvSize = 0, zipSize = 0;
      if (fs.existsSync(csvPath)) csvSize = fs.statSync(csvPath).size;
      if (fs.existsSync(zipPath)) zipSize = fs.statSync(zipPath).size;

      return {
        id,
        filename: job.filename || "Untitled",
        status: job.status || "unknown",
        timestamp: job.timestamp || 0,
        mode: job.mode || "online",
        percent: job.percent || 0,
        csvSize,
        zipSize,
        hasCsv: csvSize > 0,
        hasZip: zipSize > 0
      };
    });

    res.json({ files });
  } catch (err) {
    console.error("Files API error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Job status
app.get("/api/status/:jobId", (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId];
  if (!job) return res.status(404).json({ error: "Job not found." });
  res.json({
    jobId,
    status: job.status,
    progress: job.progress,
    total: job.total,
    errors: job.errors,
    columns: job.columns,
    peekRows: job.peekRows,
    diagnosticCols: job.diagnosticCols,
  });
});

// Download CSV result
// Note: Optional /:filename at the end helps some PWA browsers identify the extension correctly
app.get(["/api/download/:jobId", "/api/download/:jobId/:filename"], (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId];
  const targetPath = job ? job.outputPath : path.join(OUTPUT_DIR, `${jobId}_wide.csv`);

  if (!fs.existsSync(targetPath)) {
    return res.status(404).json({ error: "Output not found." });
  }

  let downloadName = req.params.filename;
  if (!downloadName && job && job.filename) {
    downloadName = job.filename.replace(/\.[^/.]+$/, "") + ".csv";
  }
  if (!downloadName) {
    downloadName = `${jobId}.csv`;
  }

  res.download(targetPath, downloadName, (err) => {
    if (err && !res.headersSent) {
      res.status(500).json({ error: "Download failed." });
    }
  });
});

// Cleanup job
app.delete("/api/job/:jobId", (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId];
  
  // 1. Delete source ZIP if it exists
  const zipPath = job ? job.zipPath : path.join(UPLOAD_DIR, `${jobId}.zip`);
  if (zipPath && fs.existsSync(zipPath)) {
    try { fs.unlinkSync(zipPath); } catch(e) { console.error("Unlink zip error:", e); }
  }

  // 2. Delete output CSV if it exists
  const csvPath = job ? job.outputPath : path.join(OUTPUT_DIR, `${jobId}_wide.csv`);
  if (csvPath && fs.existsSync(csvPath)) {
    try { fs.unlinkSync(csvPath); } catch(e) { console.error("Unlink csv error:", e); }
  }

  // 3. Clear from memory
  if (job) delete jobs[jobId];
  
  res.json({ success: true, message: "Job files cleared from disk." });
});

// ── Client-Side Routing Support ───────────────────────────────────────────
// Serve index.html for all non-API requests to support History API routing
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api")) return next();
  res.sendFile(path.join(PWA_DIR, "index.html"));
});

// ── Socket.IO ─────────────────────────────────────────────────────────────
io.on("connection", (socket) => {
  socket.on("join", (jobId) => socket.join(jobId));
  socket.on("leave", (jobId) => socket.leave(jobId));
  socket.on("command", ({ jobId, cmd }) => {
    console.log(`[Socket] Command for ${jobId}: ${cmd}`);
    engineBus.emit(`cmd:${jobId}`, cmd);
  });
});

// ── Error handler ─────────────────────────────────────────────────────────
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message });
});

// ── Start ─────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`\n🌧️  IMDAA Converter API`);
  console.log(`   Mode  : ${MODE}`);
  console.log(`   Port  : http://0.0.0.0:${PORT}`);
  console.log(`   PWA   : ${PWA_DIR}`);
  console.log(`   Python: ${PYTHON_BIN}  ${WORKER_PY}\n`);
});