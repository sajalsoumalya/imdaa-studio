/**
 * Job lifecycle routes: upload, reuse, files, peek, convert, status, restart, cancel, delete
 *
 * Routes:
 *   POST   /api/upload
 *   POST   /api/reuse/:jobId
 *   POST   /api/reuse-batch
 *   GET    /api/files (+ /api/files/:uid, /api/jobs)
 *   POST   /api/peek/:jobId
 *   POST   /api/convert/:jobId
 *   GET    /api/status/:jobId
 *   POST   /api/jobs/restart/:jobId
 *   POST   /api/job/:jobId/cancel
 *   DELETE /api/job/:jobId
 */

import express from "express";
import path from "path";
import fs from "fs";

export function createJobsRouter(ctx) {
  const {
    requireAuth, enforceStorageQuota,
    jobs, upload,
    uuidv4, now,
    getUserStorageUsage, getUserPolicySnapshot,
    sanitizeOutputFilename, getOutputPath, getStoragePaths, getDatasetPaths,
    getZipPaths, statIfExists, deleteIfExists,
    markJob, resetEta, emitJobUpdate, emitJobRemoved,
    persistJobSnapshot, removePersistedJob,
    serializeJob, buildUserDashboardPayload,
    loadOwnedJob, shouldDeleteUpload,
    normalizeRegion, validateRegion, normalizeGrid,
    engineBus, isQueueEnabled, enqueue, removeIfWaiting,
    cloneArray,
  } = ctx;

  const router = express.Router();

  function isCorrectionJob(job) {
    return !!(job.correctionMeta || job.runId);
  }

  router.post("/upload", requireAuth, enforceStorageQuota, async (req, res) => {
    const user = req.user;
    const storageUsed = await getUserStorageUsage(user);
    const policy = getUserPolicySnapshot(user);

    if (storageUsed >= policy.storageLimit) {
      return res.status(403).json({ error: "Storage quota exceeded." });
    }

    const jobId = uuidv4();
    req._imdaaJobId = jobId;

    upload.array("files")(req, res, async (err) => {
      if (err) {
        console.error("Upload error:", err);
        return res.status(400).json({ error: err.message });
      }

      const files = req.files || [];
      if (!files.length) return res.status(400).json({ error: "No files uploaded." });

      try {
        const firstFile = files[0];
        const originalName =
          (typeof req.headers["x-filename"] === "string" && req.headers["x-filename"].trim()) ||
          firstFile.originalname || "Untitled.zip";

        const createdAt = now();
        const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);

        const datasetId = uuidv4();
        const datasetPaths = getDatasetPaths(user.uid, datasetId);
        [datasetPaths.source, datasetPaths.processed, datasetPaths.corrections].forEach(dir => {
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        });

        const movedFiles = [];
        for (const f of files) {
          const uploadFilename = path.basename(f.path);
          const destPath = path.join(datasetPaths.source, uploadFilename);
          if (fs.existsSync(f.path)) fs.renameSync(f.path, destPath);
          movedFiles.push({ path: destPath, name: f.originalname, storageName: uploadFilename, size: f.size });
        }

        const firstMoved = movedFiles[0];
        const datasetMeta = {
          id: datasetId,
          name: originalName.replace(/\.\w+$/, ""),
          createdAt, updatedAt: createdAt,
          sourceFile: firstMoved.storageName,
          jobId,
          files: { source: movedFiles.map(f => f.storageName), processed: [], corrections: [] },
          relationships: { sourceToProcessed: [], sourceToCorrections: [] },
        };
        fs.writeFileSync(datasetPaths.meta, JSON.stringify(datasetMeta, null, 2));

        jobs[jobId] = {
          id: jobId, uid: user.uid, authType: user.authType, deviceId: user.deviceId || null,
          filename: movedFiles.length > 1 ? `Batch: ${originalName} (+${movedFiles.length - 1} more)` : originalName,
          outputFilename: sanitizeOutputFilename(null, originalName),
          status: "uploaded", mode: "online", timestamp: createdAt, updatedAt: createdAt,
          zipFiles: movedFiles, uploadName: firstMoved.storageName,
          allZips: movedFiles.map(f => ({ name: f.name, storage: f.storageName })),
          uploadExt: path.extname(firstFile.originalname) || ".zip",
          uploadSize: totalSize, outputPath: getOutputPath(jobId),
          datasetId, percent: 0, done: 0, total: 0, size: 0,
          errors: [], columns: [], variants: [], peekRows: null, diagnosticCols: [], sourceJobId: null,
        };

        await persistJobSnapshot(jobId);
        emitJobUpdate(jobId);

        res.json({
          jobId,
          job: serializeJob(jobId, jobs[jobId]),
          quota: { used: storageUsed + totalSize, limit: policy.storageLimit },
        });
      } catch (uploadErr) {
        console.error("Upload job initialization failed:", uploadErr);
        res.status(500).json({ error: uploadErr.message || "Upload failed." });
      }
    });
  });

  router.post("/reuse/:jobId", requireAuth, async (req, res) => {
    const sourceJob = await loadOwnedJob(req.user, req.params.jobId);
    if (!sourceJob) return res.status(404).json({ error: "Source archive not found." });

    const existingZipPaths = getZipPaths(sourceJob.id, sourceJob).filter(p => statIfExists(p));
    if (!existingZipPaths.length) {
      return res.status(400).json({ error: "The selected source ZIP is no longer available on the server." });
    }

    const newJobId = uuidv4();
    const createdAt = now();
    const resolvedZipFiles = existingZipPaths.map((p, i) => {
      const original = Array.isArray(sourceJob.zipFiles) && sourceJob.zipFiles[i];
      return { path: p, name: original?.name || path.basename(p), size: statIfExists(p)?.size || original?.size || 0 };
    });

    jobs[newJobId] = {
      id: newJobId, uid: req.user.uid, authType: req.user.authType,
      deviceId: req.user.deviceId || sourceJob.deviceId || null,
      filename: sourceJob.filename, outputFilename: sanitizeOutputFilename(null, sourceJob.filename),
      status: "uploaded", mode: "online", timestamp: createdAt, updatedAt: createdAt,
      zipFiles: resolvedZipFiles, allZips: Array.isArray(sourceJob.allZips) ? sourceJob.allZips : [],
      uploadName: sourceJob.uploadName,
      uploadExt: sourceJob.uploadExt || path.extname(sourceJob.filename || "") || ".zip",
      uploadSize: sourceJob.uploadSize || resolvedZipFiles.reduce((s, f) => s + f.size, 0),
      outputPath: getOutputPath(newJobId),
      percent: 0, done: 0, total: 0, size: 0,
      errors: [], columns: [], variants: [], peekRows: null, diagnosticCols: [],
      sourceJobId: sourceJob.id,
    };

    await persistJobSnapshot(newJobId);
    emitJobUpdate(newJobId);
    res.json({ jobId: newJobId, job: serializeJob(newJobId, jobs[newJobId]) });
  });

  router.post("/reuse-batch", requireAuth, async (req, res) => {
    let rawIds = req.body?.jobIds;
    if (!rawIds && req.body?.jobId) rawIds = [req.body.jobId];
    if (typeof rawIds === "string") rawIds = [rawIds];
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return res.status(400).json({ error: "jobIds array is required. Send { jobIds: [id1, id2, ...] }" });
    }
    if (rawIds.length > 20) return res.status(400).json({ error: "Too many archives selected (max 20)." });

    const sourceJobs = [];
    for (const rawId of rawIds) {
      const rawIdStr = String(rawId || "").trim();
      const colonIdx = rawIdStr.lastIndexOf(":");
      const hasIndex = colonIdx > 0 && !isNaN(parseInt(rawIdStr.slice(colonIdx + 1)));
      const jobId = hasIndex ? rawIdStr.slice(0, colonIdx) : rawIdStr;
      const fileIndex = hasIndex ? parseInt(rawIdStr.slice(colonIdx + 1)) : null;

      const job = await loadOwnedJob(req.user, jobId);
      if (!job) return res.status(404).json({ error: `Archive not found: ${rawIdStr}` });

      let zipPaths;
      if (fileIndex !== null && Array.isArray(job.zipFiles) && job.zipFiles[fileIndex]) {
        const specificPath = job.zipFiles[fileIndex].path;
        zipPaths = specificPath && statIfExists(specificPath) ? [specificPath] : [];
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
    const allNewZipFiles = sourceJobs.flatMap(({ job: sj, zipPaths: zps, fileIndex: fi }) =>
      zps.map(zp => ({
        path: zp,
        name: (fi !== null && sj.allZips?.[fi]?.name) ? sj.allZips[fi].name : path.basename(zp),
        storageName: path.basename(zp),
        size: statIfExists(zp)?.size || 0,
      }))
    );

    const totalUploadSize = allNewZipFiles.reduce((sum, f) => sum + (f.size || 0), 0)
      || sourceJobs.reduce((sum, { job: sj }) => sum + (sj.uploadSize || 0), 0);

    const firstFileName = sourceJobs[0].fileIndex !== null
      ? (sourceJobs[0].job.allZips?.[sourceJobs[0].fileIndex]?.name || firstJob.filename)
      : firstJob.filename;
    const batchLabel = allNewZipFiles.length === 1
      ? firstFileName
      : `Batch: ${firstFileName} (+${allNewZipFiles.length - 1} more)`;

    jobs[newJobId] = {
      id: newJobId, uid: req.user.uid, authType: req.user.authType,
      deviceId: req.user.deviceId || firstJob.deviceId || null,
      filename: batchLabel, outputFilename: sanitizeOutputFilename(null, firstJob.filename),
      status: "uploaded", mode: "online", timestamp: createdAt, updatedAt: createdAt,
      zipFiles: allNewZipFiles, uploadName: firstJob.uploadName,
      uploadExt: firstJob.uploadExt || path.extname(firstJob.filename || "") || ".zip",
      uploadSize: totalUploadSize, outputPath: getOutputPath(newJobId),
      allZips: allNewZipFiles.map(f => ({ name: f.name, storage: f.name })),
      percent: 0, done: 0, total: 0, size: 0,
      errors: [], columns: [], variants: [], peekRows: null, diagnosticCols: [],
      sourceJobId: firstJob.id, sourceJobIds: sourceJobs.map(({ job: sj }) => sj.id),
    };

    await persistJobSnapshot(newJobId);
    emitJobUpdate(newJobId);
    res.json({ jobId: newJobId, job: serializeJob(newJobId, jobs[newJobId]) });
  });

  router.get(["/files", "/files/:uid", "/jobs"], requireAuth, async (req, res) => {
    try {
      const payload = await buildUserDashboardPayload(req.user);
      res.json({ ok: true, ...payload });
    } catch (err) {
      console.error("Failed to build job inventory:", err.message);
      res.status(500).json({ error: "Failed to load your files." });
    }
  });

  router.post("/peek/:jobId", requireAuth, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadOwnedJob(req.user, jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });
    if (!getZipPaths(jobId, job).length) return res.status(400).json({ error: "No ZIP uploaded yet." });

    markJob(jobId, { status: "peeking" });
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);

    res.json({ ok: true, jobId, job: serializeJob(jobId, jobs[jobId]) });
    void enqueue("peek", jobId, {}, { uid: req.user.uid });
  });

  router.post("/convert/:jobId", requireAuth, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadOwnedJob(req.user, jobId);
    const policy = getUserPolicySnapshot(req.user);
    if (!job) return res.status(404).json({ error: "Job not found." });
    if (!getZipPaths(jobId, job).length) return res.status(400).json({ error: "No ZIP uploaded yet." });

    const variants = Array.isArray(req.body.variants)
      ? req.body.variants.filter(v => typeof v === "string" && v.trim()) : [];
    const outputFilename = sanitizeOutputFilename(req.body.outputName, job.filename || "output.zip");
    if (!variants.length) return res.status(400).json({ error: "Select at least one variant." });

    const paths = getStoragePaths(req.user.uid);
    const finalOutputPath = path.join(paths.processed, outputFilename);
    if (fs.existsSync(finalOutputPath)) {
      return res.status(409).json({
        error: "FILE_EXISTS",
        message: `A file named "${outputFilename}" already exists in your processed directory.`,
      });
    }

    const requestedThreads = Math.max(1, Math.round(Number(req.body.threads) || policy.threadLimit));
    const allocatedThreads = Math.min(requestedThreads, policy.threadLimit);

    const region = normalizeRegion(req.body.region, {
      spatialFilters: req.body.spatialFilters,
      distanceThreshold: req.body.distanceThreshold,
    });
    const regionErrors = validateRegion(region);
    if (regionErrors.length) return res.status(400).json({ error: regionErrors.join(" ") });

    markJob(jobId, {
      status: isQueueEnabled() ? "queued" : "converting",
      outputPath: finalOutputPath, outputFilename, threads: allocatedThreads, variants,
      spatialFilters: req.body.spatialFilters, distanceThreshold: req.body.distanceThreshold, region,
      retainSource: req.body?.retainSource === true,
      kind: "convert", phase: isQueueEnabled() ? "queued" : "converting",
      done: 0, total: 0, percent: 0,
    });
    await persistJobSnapshot(jobId, { force: true });
    emitJobUpdate(jobId);

    const { queued, position } = await enqueue("convert", jobId, {
      variants, outputPath: finalOutputPath, threads: allocatedThreads,
      spatialFilters: req.body.spatialFilters, distanceThreshold: req.body.distanceThreshold, region,
    }, { uid: req.user.uid });

    if (queued && Number.isFinite(position)) {
      markJob(jobId, { queuePosition: position });
      emitJobUpdate(jobId);
    }

    res.json({ ok: true, jobId, job: serializeJob(jobId, jobs[jobId]), policy, queued, queuePosition: position });
  });

  router.get("/status/:jobId", requireAuth, async (req, res) => {
    const job = await loadOwnedJob(req.user, req.params.jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });
    res.json({
      ...serializeJob(req.params.jobId, job),
      peekRows: Array.isArray(job.peekRows) ? job.peekRows : [],
      diagnosticCols: cloneArray(job.diagnosticCols),
    });
  });

  router.post("/jobs/restart/:jobId", requireAuth, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadOwnedJob(req.user, jobId);
    const policy = getUserPolicySnapshot(req.user);
    if (!job) return res.status(404).json({ error: "Job not found." });

    const restartable = ["interrupted", "error", "cancelled", "done", "uploaded"].includes(job.status);
    if (!restartable) return res.status(400).json({ error: "Job is already running or cannot be restarted." });

    if (!isCorrectionJob(job)) {
      const variants = job.variants || [];
      const outputPath = getOutputPath(jobId, job);
      if (!variants.length || !outputPath) {
        return res.status(400).json({ error: "Missing conversion metadata for restart." });
      }

      const allocatedThreads = Math.max(1, Math.min(policy.threadLimit, Math.round(Number(job.threads) || policy.threadLimit)));
      markJob(jobId, { status: isQueueEnabled() ? "queued" : "converting", done: 0, percent: 0, error: null, phase: isQueueEnabled() ? "queued" : "converting", threads: allocatedThreads });
      resetEta(jobs[jobId]);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);

      const region = normalizeRegion(job.region, job);
      const { queued, position } = await enqueue("convert", jobId, {
        variants, outputPath, threads: allocatedThreads,
        spatialFilters: job.spatialFilters, distanceThreshold: job.distanceThreshold, region,
      }, { uid: job.uid || req.user.uid });

      if (queued) { markJob(jobId, { queuePosition: position }); emitJobUpdate(jobId); }
      res.json({ ok: true, queued, queuePosition: position });
    } else {
      res.json({ ok: false, error: "Correction jobs cannot be restarted directly.", jobType: "correction" });
    }
  });

  router.post("/job/:jobId/cancel", requireAuth, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadOwnedJob(req.user, jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });

    if (await removeIfWaiting(jobId)) {
      markJob(jobId, { status: "cancelled", phase: null, queuePosition: null, updatedAt: Date.now() });
      resetEta(jobs[jobId]);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      return res.json({ ok: true, jobId, message: "Queued job cancelled before it started." });
    }

    const idleStatuses = ["peeked", "uploaded", "interrupted"];
    if (idleStatuses.includes(job.status) || job.status === "queued") {
      markJob(jobId, { status: "cancelled", phase: null, queuePosition: null, updatedAt: Date.now() });
      resetEta(jobs[jobId]);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      return res.json({ ok: true, jobId, message: "Job cancelled." });
    }

    const activeStatuses = ["peeking", "converting"];
    const listeners = engineBus.listenerCount(`cmd:${jobId}`);
    if (listeners === 0 && activeStatuses.includes(job.status)) {
      markJob(jobId, { status: "interrupted", phase: null, updatedAt: Date.now() });
      job.errors = job.errors || [];
      job.errors.push("Job force-cancelled: Background worker was inactive.");
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      return res.json({ ok: true, jobId, message: "Orphaned job marked as interrupted." });
    }

    engineBus.emit(`cmd:${jobId}`, "cancel");
    res.json({ ok: true, jobId });
  });

  router.delete("/job/:jobId", requireAuth, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadOwnedJob(req.user, jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });

    if (job.runId && Array.isArray(job.files) && job.files.length > 0) {
      const userPaths = getStoragePaths(req.user.uid);
      for (const fileName of job.files) {
        deleteIfExists(path.join(userPaths.corrected, fileName));
        deleteIfExists(path.join(userPaths.root, `run_${job.runId}`, "output", fileName));
      }
    }

    if (await shouldDeleteUpload(req.user, job.uploadName, jobId)) {
      getZipPaths(jobId, job).forEach(fp => deleteIfExists(fp));
    }
    deleteIfExists(getOutputPath(jobId, job));

    await removePersistedJob(job);
    delete jobs[jobId];
    emitJobRemoved(job);
    res.json({ ok: true, message: "Job files cleared." });
  });

  return router;
}
