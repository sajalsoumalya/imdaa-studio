/**
 * Job output file routes: download, peek-result, preview
 *
 * Routes:
 *   GET /api/download/:jobId (+ /:filename)
 *   GET /api/peek-result/:jobId
 *   GET /api/preview/:jobId  (+ /:filename)
 */

import express from "express";

export function createFilesRouter(ctx) {
  const {
    requireAuth,
    loadOwnedJob, getOutputPath, statIfExists,
    sanitizeOutputFilename, sendCsvDownload, sendCsvPreview,
    getPreviewRowLimit, normalizeGrid,
  } = ctx;

  const router = express.Router();

  router.get(["/download/:jobId", "/download/:jobId/:filename"], requireAuth, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadOwnedJob(req.user, jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });

    const targetPath = getOutputPath(jobId, job);
    if (!statIfExists(targetPath)) return res.status(404).json({ error: "Output not found." });

    let downloadName = req.params.filename;
    if (!downloadName && job.outputFilename) downloadName = sanitizeOutputFilename(job.outputFilename, job.filename);
    if (!downloadName && job.filename) downloadName = sanitizeOutputFilename(null, job.filename);
    if (!downloadName) downloadName = `${jobId}.csv`;

    if (!sendCsvDownload(res, targetPath, downloadName)) res.status(500).json({ error: "Download failed." });
  });

  router.get("/peek-result/:jobId", requireAuth, async (req, res) => {
    const job = await loadOwnedJob(req.user, req.params.jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });
    if (!Array.isArray(job.peekRows) || job.peekRows.length === 0) {
      return res.status(404).json({ error: "No peek data available for this job." });
    }
    res.json({ rows: job.peekRows, grid: normalizeGrid(job.grid) });
  });

  router.get(["/preview/:jobId", "/preview/:jobId/:filename"], requireAuth, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadOwnedJob(req.user, jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });

    const targetPath = getOutputPath(jobId, job);
    if (!statIfExists(targetPath)) return res.status(404).json({ error: "Output not found." });

    let previewName = req.params.filename;
    if (!previewName && job.outputFilename) previewName = sanitizeOutputFilename(job.outputFilename, job.filename);
    if (!previewName && job.filename) previewName = sanitizeOutputFilename(null, job.filename);
    if (!previewName) previewName = `${jobId}.csv`;

    try {
      const sent = await sendCsvPreview(res, targetPath, previewName, getPreviewRowLimit(req.query.rows));
      if (!sent) res.status(404).json({ error: "Output not found." });
    } catch (err) {
      console.error("Preview failed:", err.message);
      if (!res.headersSent) res.status(500).json({ error: "Preview failed." });
    }
  });

  return router;
}
