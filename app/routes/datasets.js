/**
 * Dataset routes: dataset CRUD, file management within datasets
 *
 * Routes:
 *   GET    /api/datasets
 *   GET    /api/datasets/:datasetId
 *   DELETE /api/datasets/:datasetId
 *   DELETE /api/datasets/:datasetId/source
 *   DELETE /api/datasets/:datasetId/files/:subfolder/:filename
 *   POST   /api/datasets/:datasetId/processed
 *   POST   /api/datasets/:datasetId/corrections
 */

import express from "express";
import path from "path";
import fs from "fs";

export function createDatasetsRouter(ctx) {
  const {
    requireAuth,
    listDatasets, getStoragePaths, deleteDataset, deleteSourceFromDataset,
    deleteDatasetFile, addFileToDataset,
    sanitizeDatasetId, isSafePathComponent,
  } = ctx;

  const router = express.Router();

  router.get("/datasets", requireAuth, (req, res) => {
    try {
      const datasets = listDatasets(req.user.uid);
      res.json({ ok: true, datasets });
    } catch (err) {
      console.error("Failed to list datasets:", err.message);
      res.status(500).json({ error: "Failed to list datasets." });
    }
  });

  router.get("/datasets/:datasetId", requireAuth, (req, res) => {
    const { datasetId } = req.params;
    const safeDatasetId = sanitizeDatasetId(datasetId);
    if (!safeDatasetId) return res.status(400).json({ error: "Invalid dataset ID format." });

    const userPaths = getStoragePaths(req.user.uid);
    const metaPath = path.join(userPaths.datasets, safeDatasetId, "meta.json");
    if (!fs.existsSync(metaPath)) return res.status(404).json({ error: "Dataset not found." });

    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      const getFileDetails = (dir, files) => {
        if (!files || !Array.isArray(files) || !fs.existsSync(dir)) return [];
        return files.map(f => {
          if (!f || typeof f !== "string") return null;
          const fp = path.join(dir, f);
          try {
            if (!fs.existsSync(fp)) return null;
            const stat = fs.statSync(fp);
            return { name: f, size: stat.size, modified: stat.mtimeMs };
          } catch { return null; }
        }).filter(Boolean);
      };
      res.json({
        ok: true,
        dataset: {
          id: meta.id, name: meta.name,
          createdAt: meta.createdAt, updatedAt: meta.updatedAt,
          sourceFile: meta.sourceFile,
          sourceFiles: getFileDetails(path.join(userPaths.datasets, datasetId, "source"), meta.files.source),
          processedFiles: getFileDetails(path.join(userPaths.datasets, datasetId, "processed"), meta.files.processed),
          correctionFiles: getFileDetails(path.join(userPaths.datasets, datasetId, "corrections"), meta.files.corrections),
          relationships: meta.relationships,
        },
      });
    } catch (err) {
      console.error("Failed to get dataset:", err.message);
      res.status(500).json({ error: "Failed to get dataset details." });
    }
  });

  router.delete("/datasets/:datasetId", requireAuth, (req, res) => {
    const safeDatasetId = sanitizeDatasetId(req.params.datasetId);
    if (!safeDatasetId) return res.status(400).json({ error: "Invalid dataset ID format." });
    const success = deleteDataset(req.user.uid, safeDatasetId);
    if (!success) return res.status(404).json({ error: "Dataset not found or already deleted." });
    res.json({ ok: true, message: "Dataset deleted (all files removed)." });
  });

  router.delete("/datasets/:datasetId/source", requireAuth, (req, res) => {
    const safeDatasetId = sanitizeDatasetId(req.params.datasetId);
    if (!safeDatasetId) return res.status(400).json({ error: "Invalid dataset ID format." });
    const result = deleteSourceFromDataset(req.user.uid, safeDatasetId);
    if (!result.success) return res.status(404).json({ error: result.error || "Dataset not found." });
    res.json({ ok: true, message: "Source file deleted. All derived files also removed.", deletedFiles: result.deletedFiles });
  });

  router.delete("/datasets/:datasetId/files/:subfolder/:filename", requireAuth, (req, res) => {
    const { subfolder, filename } = req.params;
    const safeDatasetId = sanitizeDatasetId(req.params.datasetId);
    if (!safeDatasetId) return res.status(400).json({ error: "Invalid dataset ID format." });
    const result = deleteDatasetFile(req.user.uid, safeDatasetId, subfolder, filename);
    if (!result.success) return res.status(404).json({ error: result.error });
    res.json({ ok: true, message: `File deleted: ${result.deletedFile}` });
  });

  router.post("/datasets/:datasetId/processed", requireAuth, (req, res) => {
    const safeDatasetId = sanitizeDatasetId(req.params.datasetId);
    if (!safeDatasetId) return res.status(400).json({ error: "Invalid dataset ID format." });
    const { filename } = req.body;
    if (!filename) return res.status(400).json({ error: "Filename required." });
    if (!isSafePathComponent(filename)) return res.status(400).json({ error: "Invalid filename." });
    const meta = addFileToDataset(req.user.uid, safeDatasetId, "processed", filename);
    if (!meta) return res.status(404).json({ error: "Dataset not found." });
    res.json({ ok: true, message: "File added to dataset.", meta });
  });

  router.post("/datasets/:datasetId/corrections", requireAuth, (req, res) => {
    const safeDatasetId = sanitizeDatasetId(req.params.datasetId);
    if (!safeDatasetId) return res.status(400).json({ error: "Invalid dataset ID format." });
    const { filename } = req.body;
    if (!filename) return res.status(400).json({ error: "Filename required." });
    if (!isSafePathComponent(filename)) return res.status(400).json({ error: "Invalid filename." });
    const meta = addFileToDataset(req.user.uid, safeDatasetId, "corrections", filename);
    if (!meta) return res.status(404).json({ error: "Dataset not found." });
    res.json({ ok: true, message: "Correction file added to dataset.", meta });
  });

  return router;
}
