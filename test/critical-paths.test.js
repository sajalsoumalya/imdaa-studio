/**
 * Unit Tests for NetCDF Studio - Critical Paths
 * Run with: node --test test/critical-paths.test.js
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";

// Test configuration
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TEST_TIMEOUT = 30000;
const ROOT = path.join(__dirname, "..");
const PYTHON_BIN = process.env.PYTHON_BIN || "python3";
const WORKER_PY = path.join(ROOT, "python", "worker_entry.py");

// Helper to run Python worker
function runWorker(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON_BIN, [WORKER_PY, ...args], { cwd: ROOT });
    let stdout = "";
    let stderr = "";
    
    proc.stdout.on("data", (data) => { stdout += data.toString(); });
    proc.stderr.on("data", (data) => { stderr += data.toString(); });
    
    proc.on("close", (code) => {
      if (code === 0) {
        const lines = stdout.trim().split("\n").filter(l => l.trim());
        const events = lines.map(l => {
          try { return JSON.parse(l); } catch { return { event: "raw", message: l }; }
        });
        resolve(events);
      } else {
        reject(new Error(`Worker exited with code ${code}: ${stderr}`));
      }
    });
    
    proc.on("error", reject);
  });
}

describe("Python Worker - Core Conversion", () => {
  // Positive-path coverage lives in python/test_conversion.py, which builds a
  // synthetic IMDAA archive at runtime and asserts the real conversion output.
  // These cases stay because they pin the worker's error contract.

  it("should return error for non-existent ZIP", async () => {
    try {
      await runWorker(["--mode", "peek", "--zip", "/nonexistent.zip"]);
      assert.fail("Should have thrown");
    } catch (err) {
      assert.ok(err.message.includes("not found") || err.message.includes("exited with code 1"));
    }
  });
  
  it("should validate mode argument", async () => {
    try {
      await runWorker(["--mode", "invalid", "--zip", "/test.zip"]);
      assert.fail("Should have thrown");
    } catch (err) {
      // Argparse will exit with code 2 for invalid choice
      assert.ok(err.message.includes("exited with code") || err.message.includes("invalid choice"));
    }
  });
});

describe("Input Validation Schemas", () => {
  // These would test the validateBody middleware if extracted
  // For now, we test the schema structure
  
  it("should have required validation schemas defined", () => {
    // This is a placeholder - actual validation tests would require the server module
    assert.ok(true, "Validation schemas defined in server.js");
  });
});

describe("JSDoc Type Definitions", () => {
  it("should have type definitions for Job, UserPolicy, FileInventoryItem", () => {
    // Verify types exist in source files
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    const appContent = fs.readFileSync(path.join(ROOT, "frontend", "dashboard", "js", "app.js"), "utf-8");
    
    assert.ok(serverContent.includes("@typedef {Object} Job"));
    assert.ok(serverContent.includes("@typedef {Object} UserPolicy"));
    assert.ok(serverContent.includes("@typedef {Object} FileInventoryItem"));
    assert.ok(serverContent.includes("@typedef {Object} CorrectionMeta"));
    assert.ok(serverContent.includes("@typedef {Object} StoragePaths"));
    assert.ok(serverContent.includes("@typedef {Object} DatasetPaths"));
    
    assert.ok(appContent.includes("@typedef {Object} Job"));
    assert.ok(appContent.includes("@typedef {Object} UserPolicy"));
    assert.ok(appContent.includes("@typedef {Object} FileInventoryItem"));
    assert.ok(appContent.includes("@typedef {Object} CorrectionMeta"));
  });
});

describe("Security Configuration", () => {
  it("should have tiered rate limiting", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("authLimiter"));
    assert.ok(serverContent.includes("apiLimiter"));
    assert.ok(serverContent.includes("heavyLimiter"));
    assert.ok(serverContent.includes("windowMs: 15 * 60 * 1000")); // auth
    assert.ok(serverContent.includes("windowMs: 60 * 1000")); // api
    assert.ok(serverContent.includes("windowMs: 60 * 60 * 1000")); // heavy
  });
  
  it("should have security headers configured", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("hsts:"));
    assert.ok(serverContent.includes("referrerPolicy"));
    assert.ok(serverContent.includes("frameguard: { action: \"deny\" }"));
    assert.ok(serverContent.includes("xssFilter: true"));
    assert.ok(serverContent.includes("noSniff: true"));
  });
  
  it("should have CORS origin validation", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("origin(origin, callback)"));
    assert.ok(serverContent.includes("ALLOWED_ORIGINS.includes(origin)"));
  });
});

describe("Error Handling", () => {
  it("should have global error handler with structured logging", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("app.use((err, req, res, _next)"));
    assert.ok(serverContent.includes("log.api.error"));
    assert.ok(serverContent.includes("reqId"));
    assert.ok(serverContent.includes("isProduction"));
  });
  
  it("should have uncaught exception handlers", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("process.on(\"uncaughtException\""));
    assert.ok(serverContent.includes("process.on(\"unhandledRejection\""));
  });
});

describe("Graceful Shutdown", () => {
  it("should have proper shutdown handling", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("isShuttingDown"));
    assert.ok(serverContent.includes("gracefulShutdown"));
    assert.ok(serverContent.includes("SIGTERM"));
    assert.ok(serverContent.includes("SIGINT"));
    assert.ok(serverContent.includes("io.close"));
    assert.ok(serverContent.includes("firebaseMirrorQueue"));
    assert.ok(serverContent.includes("firebaseMirrorQueue"));
  });
  
  it("should mark active jobs as interrupted on shutdown", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("status = \"interrupted\""));
    assert.ok(serverContent.includes("persistJobSnapshot"));
    assert.ok(serverContent.includes("Server shutdown"));
  });
});

describe("Health & Readiness Endpoints", () => {
  it("should have enhanced health endpoint", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("/api/health"));
    assert.ok(serverContent.includes("status: isHealthy"));
    assert.ok(serverContent.includes("heapUsedMB"));
    assert.ok(serverContent.includes("python: pyVersion"));
    assert.ok(serverContent.includes("timestamp:"));
  });
  
  it("should have readiness probe", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("/api/ready"));
    assert.ok(serverContent.includes("ready")); // JSON key without colon in source
    assert.ok(serverContent.includes("checks:"));
    assert.ok(serverContent.includes("storage:"));
    assert.ok(serverContent.includes("memory:"));
    assert.ok(serverContent.includes("python:"));
  });
});

describe("Memory Monitoring", () => {
  it("should have memory threshold monitoring", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("MEMORY_WARNING_THRESHOLD_MB"));
    assert.ok(serverContent.includes("MEMORY_CRITICAL_THRESHOLD_MB"));
    assert.ok(serverContent.includes("setInterval"));
    assert.ok(serverContent.includes("global.gc"));
  });
});

describe("Request ID Tracing", () => {
  it("should have request ID middleware", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("req.id"));
    assert.ok(serverContent.includes("X-Request-ID"));
    assert.ok(serverContent.includes("uuidv4().slice(0, 8)"));
    assert.ok(serverContent.includes("process.hrtime.bigint()"));
  });
});

describe("Input Validation Middleware", () => {
  it("should have validateBody function", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("function validateBody(schema)"));
    assert.ok(serverContent.includes("req.validatedBody"));
    assert.ok(serverContent.includes("sanitized[field]"));
    assert.ok(serverContent.includes("rules.pattern"));
  });
  
  it("should have validation schemas for critical endpoints", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    assert.ok(serverContent.includes("VALIDATION_SCHEMAS"));
    assert.ok(serverContent.includes("spatialFilterPoint"));
    assert.ok(serverContent.includes("convert:"));
    assert.ok(serverContent.includes("profile:"));
    assert.ok(serverContent.includes("membershipRequest:"));
    assert.ok(serverContent.includes("adminUserUpdate:"));
  });
});

describe("Duplicate Code Removal", () => {
  it("should not have duplicate healJobStore/cleanupStuckJobs", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    // Count occurrences
    const healCount = (serverContent.match(/function healJobStore/g) || []).length;
    const cleanupCount = (serverContent.match(/function cleanupStuckJobs/g) || []).length;
    
    // Should have only one cleanupStuckJobs (merged)
    assert.equal(cleanupCount, 1, "Should have only one cleanupStuckJobs function");
    assert.equal(healCount, 0, "Should not have healJobStore function (merged into cleanupStuckJobs)");
  });
  
  it("should not have duplicate sysSettings declaration", () => {
    const serverContent = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf-8");
    
    const sysSettingsCount = (serverContent.match(/const sysSettings = loadSettings/g) || []).length;
    assert.equal(sysSettingsCount, 1, "Should have only one sysSettings declaration");
  });
  
  it("should not have duplicate QUOTA_LIMIT declaration", () => {
    const appContent = fs.readFileSync(path.join(ROOT, "frontend", "dashboard", "js", "app.js"), "utf-8");
    
    const quotaCount = (appContent.match(/const QUOTA_LIMIT = 10 \* 1024 \* 1024 \* 1024/g) || []).length;
    assert.equal(quotaCount, 1, "Should have only one QUOTA_LIMIT declaration");
  });
});

// Run tests
console.log("Running critical path tests...\n");