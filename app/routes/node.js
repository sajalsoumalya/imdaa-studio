/**
 * Node job data transfer routes — authenticated by HMAC node tokens, not Firebase.
 *
 * Routes:
 *   GET  /api/node/job/:jobId/input/:index
 *   POST /api/node/job/:jobId/output
 *   GET  /api/node/archive/:transferId/read
 *   POST /api/node/archive/:transferId/write
 */

import express from "express";
import path from "path";
import fs from "fs";

export function createNodeRouter(ctx) {
  const {
    verifyNodeJobToken,
    jobs, pendingRemoteOutputs, pendingArchiveReads, pendingRestoreWrites,
    getZipPaths, statIfExists, GZ_SUFFIX,
    log,
  } = ctx;

  const router = express.Router();

  // Compute node pulls a job's input archive(s)
  router.get("/node/job/:jobId/input/:index", (req, res) => {
    const { jobId, index } = req.params;
    const nodeId = String(req.query.node || "");
    if (!verifyNodeJobToken(jobId, nodeId, "input", req.query.token)) {
      return res.status(403).json({ error: "Invalid or expired node token." });
    }
    const job = jobs[jobId];
    if (!job) return res.status(404).json({ error: "Job not found." });

    const zipPaths = getZipPaths(jobId, job);
    const filePath = zipPaths[Number(index)];
    if (!filePath || !statIfExists(filePath)) {
      return res.status(404).json({ error: "Input not found." });
    }
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Length", statIfExists(filePath).size);
    fs.createReadStream(filePath).pipe(res);
  });

  // Compute node uploads its output back to the server
  router.post("/node/job/:jobId/output", (req, res) => {
    const { jobId } = req.params;
    const nodeId = String(req.query.node || "");
    if (!verifyNodeJobToken(jobId, nodeId, "output", req.query.token)) {
      return res.status(403).json({ error: "Invalid or expired node token." });
    }
    const pending = pendingRemoteOutputs.get(jobId);
    if (!pending || pending.nodeId !== nodeId) {
      return res.status(409).json({ error: "No output expected for this job." });
    }
    const target = pending.localPath.endsWith(GZ_SUFFIX)
      ? pending.localPath
      : pending.localPath + GZ_SUFFIX;
    try { fs.mkdirSync(path.dirname(target), { recursive: true }); } catch { /* exists */ }
    const sink = fs.createWriteStream(target);
    req.pipe(sink);
    sink.on("finish", () => res.json({ ok: true, bytes: statIfExists(target)?.size || 0 }));
    sink.on("error", (err) => {
      log.system.error(`[NODE] Output write failed for ${jobId}: ${err.message}`);
      if (!res.headersSent) res.status(500).json({ error: "Could not store node output." });
    });
  });

  // Storage node pulls a file that is being archived to cold tier
  router.get("/node/archive/:transferId/read", (req, res) => {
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

  // Storage node pushes a restored file back to the server
  router.post("/node/archive/:transferId/write", (req, res) => {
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

  return router;
}
