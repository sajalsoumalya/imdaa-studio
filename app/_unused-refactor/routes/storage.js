/**
 * Storage routes: inventory, download, preview, delete
 *
 * Routes:
 *   GET    /api/storage/inventory
 *   GET    /api/storage/download/:bucket/:filename
 *   GET    /api/storage/preview/:bucket/:filename
 *   GET    /api/storage/download/datasets/:datasetId/:folder/:filename
 *   GET    /api/storage/preview/datasets/:datasetId/:folder/:filename
 *   DELETE /api/storage/:bucket/:filename
 *   POST   /api/storage/restore/:bucket/:filename
 */

import express from "express";
import path from "path";

export function createStorageRouter(ctx) {
  const {
    requireAuth, identifyUser,
    resolveOwnedStorageFile, statIfExists, sendFileDownload, sendCsvPreview,
    getPreviewRowLimit, sanitizeAttachmentFilename,
    loadHydratedUserJobsMap, buildUserFileInventory,
    getRelatedStorageJobs, syncDeletedStorageFile,
    getStoragePaths, getDatasetPaths,
    sanitizeDatasetId, isSafePathComponent,
    deleteIfExists, nodeRegistry, fileLocationKey,
    restoreFileFromNode,
  } = ctx;

  const router = express.Router();

  router.get("/storage/inventory", identifyUser, async (req, res) => {
    try {
      const hydratedJobs = await loadHydratedUserJobsMap(req.user);
      const files = buildUserFileInventory(req.user, hydratedJobs);
      res.json(files);
    } catch (err) {
      console.error("[STORAGE] Inventory failed:", err.message);
      res.status(500).json({ error: "Failed to load inventory." });
    }
  });

  router.get("/storage/download/datasets/:datasetId/:folder/:filename", requireAuth, async (req, res) => {
    const { datasetId, folder, filename } = req.params;
    const safeDatasetId = sanitizeDatasetId(datasetId);
    if (!safeDatasetId) return res.status(400).json({ error: "Invalid dataset ID format." });
    if (!["source", "processed", "corrections"].includes(folder)) return res.status(400).json({ error: "Invalid dataset folder." });
    if (!isSafePathComponent(filename)) return res.status(400).json({ error: "Invalid filename." });
    const validExt = folder === "source" ? [".zip"] : [".csv"];
    const ext = path.extname(filename).toLowerCase();
    if (!validExt.includes(ext)) return res.status(400).json({ error: "Invalid file type for this folder." });
    const datasetPaths = getDatasetPaths(req.user.uid, safeDatasetId);
    if (!datasetPaths) return res.status(400).json({ error: "Invalid dataset." });
    const filePath = path.join(datasetPaths[folder], filename);
    if (!statIfExists(filePath)) return res.status(404).json({ error: "File not found." });
    const requestedName = sanitizeAttachmentFilename(req.query.name, filename);
    const contentType = folder === "source" ? "application/zip" : "text/csv; charset=utf-8";
    const sent = sendFileDownload(res, filePath, requestedName, contentType);
    if (!sent) res.status(500).json({ error: "Download failed." });
  });

  router.get("/storage/download/:bucket/:filename", requireAuth, async (req, res) => {
    const resolved = resolveOwnedStorageFile(req.user, req.params.bucket, req.params.filename);
    if (!resolved) return res.status(400).json({ error: "Invalid storage file." });

    if (!statIfExists(resolved.filePath)) {
      const location = nodeRegistry.getFileLocation(fileLocationKey(req.user.uid, req.params.bucket, resolved.filename));
      if (location.type === "node") {
        if (location.nodeOnline) {
          try {
            await restoreFileFromNode(req.user.uid, req.params.bucket, resolved.filename);
          } catch (err) {
            return res.status(503).json({ error: `This file is archived on "${location.nodeName}" and could not be retrieved: ${err.message}`, code: "archived_restore_failed", nodeName: location.nodeName });
          }
        } else {
          return res.status(503).json({
            error: location.nodeMissing ? "This file is archived on a storage node that has been removed." : `This file is archived on "${location.nodeName}", which is currently offline.`,
            code: "archived_node_offline", nodeName: location.nodeName, archived: true,
          });
        }
      } else {
        return res.status(404).json({ error: "File not found." });
      }
    }

    const finalResolved = resolveOwnedStorageFile(req.user, req.params.bucket, req.params.filename) || resolved;
    const requestedName = sanitizeAttachmentFilename(req.query.name, finalResolved.filename);
    const sent = sendFileDownload(res, finalResolved.filePath, requestedName, finalResolved.contentType || "application/octet-stream");
    if (!sent) res.status(500).json({ error: "Download failed." });
  });

  router.get("/storage/preview/datasets/:datasetId/:folder/:filename", requireAuth, async (req, res) => {
    const { datasetId, folder, filename } = req.params;
    const safeDatasetId = sanitizeDatasetId(datasetId);
    if (!safeDatasetId) return res.status(400).json({ error: "Invalid dataset ID format." });
    if (!isSafePathComponent(filename)) return res.status(400).json({ error: "Invalid filename." });
    if (!["processed", "corrections"].includes(folder)) return res.status(400).json({ error: "Preview is only available for CSV files." });
    if (path.extname(filename).toLowerCase() !== ".csv") return res.status(400).json({ error: "Preview is only available for CSV files." });
    const datasetPaths = getDatasetPaths(req.user.uid, safeDatasetId);
    if (!datasetPaths) return res.status(400).json({ error: "Invalid dataset." });
    const filePath = path.join(datasetPaths[folder], filename);
    if (!statIfExists(filePath)) return res.status(404).json({ error: "File not found." });
    try {
      const sent = await sendCsvPreview(res, filePath, sanitizeAttachmentFilename(req.query.name, filename), getPreviewRowLimit(req.query.rows));
      if (!sent) res.status(404).json({ error: "File not found." });
    } catch (err) {
      console.error("Dataset preview failed:", err.message);
      if (!res.headersSent) res.status(500).json({ error: "Preview failed." });
    }
  });

  router.get("/storage/preview/:bucket/:filename", requireAuth, async (req, res) => {
    const resolved = resolveOwnedStorageFile(req.user, req.params.bucket, req.params.filename);
    if (!resolved) return res.status(400).json({ error: "Invalid storage file." });
    if (resolved.bucket === "uploads") return res.status(400).json({ error: "Preview is only available for CSV files." });
    if (!statIfExists(resolved.filePath)) return res.status(404).json({ error: "File not found." });
    try {
      const sent = await sendCsvPreview(res, resolved.filePath, sanitizeAttachmentFilename(req.query.name, resolved.filename), getPreviewRowLimit(req.query.rows));
      if (!sent) res.status(404).json({ error: "File not found." });
    } catch (err) {
      console.error("Storage preview failed:", err.message);
      if (!res.headersSent) res.status(500).json({ error: "Preview failed." });
    }
  });

  router.delete("/storage/:bucket/:filename", requireAuth, async (req, res) => {
    const resolved = resolveOwnedStorageFile(req.user, req.params.bucket, req.params.filename);
    if (!resolved) return res.status(400).json({ error: "Invalid storage file." });
    if (!statIfExists(resolved.filePath)) return res.status(404).json({ error: "File not found." });

    const hydratedJobs = await loadHydratedUserJobsMap(req.user);
    const relatedJobs = getRelatedStorageJobs(resolved.bucket, resolved.filename, hydratedJobs);
    if (resolved.bucket === "uploads" && relatedJobs.some(job => ["queued", "peeking", "converting"].includes(job.status))) {
      return res.status(409).json({ error: "This ZIP is currently in use by an active request. Cancel or finish that request first." });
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
    res.json({ ok: true, removed: { bucket: resolved.bucket, filename: sanitizeAttachmentFilename(req.query.name, resolved.filename) } });
  });

  router.post("/storage/restore/:bucket/:filename", requireAuth, async (req, res) => {
    const { bucket, filename } = req.params;
    try {
      await restoreFileFromNode(req.user.uid, bucket, ctx.decodeStorageFilename(filename));
      res.json({ ok: true, restored: true });
    } catch (err) {
      res.status(409).json({ error: err.message });
    }
  });

  return router;
}
