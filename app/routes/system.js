/**
 * System routes: /api/health, /api/ready, /api/setup, /api/start, /api/docs/*
 */

import express from "express";
import path from "path";
import fs from "fs";
import os from "os";

export function createSystemRouter(ctx) {
  const {
    MODE, STORAGE_ROOT, PYTHON_BIN, ROOT,
    FIREBASE_ADMIN_READY, FIREBASE_TOKEN_VERIFICATION_READY, ALLOW_INSECURE_LOCAL_AUTH,
    jobs, activeCorrectionRuns, sysSettings,
    isShuttingDown,
  } = ctx;

  const router = express.Router();

  let _cachedPyVersion = null;
  let _serverStarted = false;

  async function checkPythonAvailable() {
    try {
      const { execFileSync } = await import("child_process");
      execFileSync(PYTHON_BIN, ["-c", "import xarray, pandas, netCDF4"], { timeout: 10000 });
      return true;
    } catch {
      return false;
    }
  }

  router.get("/health", async (_req, res) => {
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
    const isHealthy = storageAvailable && heapUsedMB < 2048;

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
        externalMB: Math.round(memUsage.external / 1024 / 1024),
      },
      storage: { root: STORAGE_ROOT, available: storageAvailable },
      authConfigured:
        MODE === "offline" ||
        FIREBASE_ADMIN_READY ||
        FIREBASE_TOKEN_VERIFICATION_READY ||
        ALLOW_INSECURE_LOCAL_AUTH,
      firebase: FIREBASE_ADMIN_READY ? "connected" : "disconnected",
      activeJobs: Object.keys(jobs).length,
      activeCorrectionRuns: activeCorrectionRuns.size,
      timestamp: new Date().toISOString(),
    });
  });

  router.get("/ready", async (_req, res) => {
    const memUsage = process.memoryUsage();
    const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
    const storageAvailable = fs.existsSync(STORAGE_ROOT);
    const pythonAvailable = _cachedPyVersion !== null || await checkPythonAvailable();
    const ready = storageAvailable && heapUsedMB < 2048 && pythonAvailable && !isShuttingDown();

    res.status(ready ? 200 : 503).json({
      ready,
      checks: {
        storage: storageAvailable,
        memory: heapUsedMB < 2048,
        python: pythonAvailable,
        shuttingDown: isShuttingDown(),
      },
    });
  });

  router.post("/setup", async (req, res) => {
    if (MODE !== "offline") {
      return res.status(403).json({ success: false, error: "Setup only available in offline mode" });
    }
    try {
      const { execFileSync } = await import("child_process");
      let output = "";
      output += "Installing Node dependencies...\n";
      execFileSync("npm", ["install"], { cwd: ROOT, stdio: "pipe" });
      output += "Installing Python dependencies...\n";
      const pyReq = path.join(ROOT, "python", "requirements.txt");
      execFileSync(PYTHON_BIN, ["-m", "pip", "install", "-r", pyReq], { cwd: ROOT, stdio: "pipe" });
      output += "Setup complete!";
      res.json({ success: true, message: output });
    } catch (err) {
      res.json({ success: false, error: err.message });
    }
  });

  router.post("/start", async (req, res) => {
    if (MODE !== "offline") {
      return res.status(403).json({ success: false, error: "Start only available in offline mode" });
    }
    if (_serverStarted) return res.json({ running: true, url: "http://localhost:3000" });
    res.json({ running: true, url: "http://localhost:3000" });
  });

  router.get("/docs/correction-engine", async (_req, res) => {
    try {
      const docsPath = path.join(ROOT, "correction_engine_docs.md");
      if (!fs.existsSync(docsPath)) {
        return res.status(404).type("text/plain").send("Documentation not found.");
      }
      const md = fs.readFileSync(docsPath, "utf-8");
      res.type("text/markdown").send(md);
    } catch {
      res.status(500).type("text/plain").send("Error loading documentation.");
    }
  });

  router.get("/docs/units", (_req, res) => {
    res.json(sysSettings.units || []);
  });

  return router;
}
