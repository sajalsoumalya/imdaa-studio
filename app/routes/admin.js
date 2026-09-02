/**
 * Admin API routes (all /api/admin/*)
 * Requires requireAdmin middleware on every route.
 *
 * Routes:
 *   GET  /api/admin/verify
 *   GET  /api/admin/overview-bundle
 *   GET  /api/admin/stats
 *   GET  /api/admin/disk
 *   GET  /api/admin/users
 *   GET  /api/admin/users/:uid
 *   POST /api/admin/users/:uid/update
 *   PUT  /api/admin/users/:uid
 *   GET  /api/admin/users/:uid/resources
 *   PUT  /api/admin/users/:uid/resources
 *   GET  /api/admin/resources/overview
 *   GET  /api/admin/requests
 *   POST /api/admin/requests/:jobId/cancel
 *   POST /api/admin/requests/:jobId/restart
 *   DELETE /api/admin/requests/:jobId
 *   POST /api/admin/cleanup
 *   GET  /api/admin/storage/policy
 *   PUT  /api/admin/storage/policy
 *   GET  /api/admin/storage/locations
 *   POST /api/admin/storage/archive
 *   GET  /api/admin/nodes
 *   POST /api/admin/nodes
 *   PUT  /api/admin/nodes/:nodeId
 *   DELETE /api/admin/nodes/:nodeId
 *   PUT  /api/admin/nodes-policy
 *   GET  /api/admin/membership/overview
 *   PUT  /api/admin/membership/plans/:planId
 *   PUT  /api/admin/membership/config
 *   POST /api/admin/membership/requests/:requestId/approve
 *   POST /api/admin/membership/requests/:requestId/decline
 *   POST /api/admin/membership/users/:uid/expire
 *   POST /api/admin/notify/broadcast
 *   POST /api/admin/bootstrap-modules
 *   GET  /api/admin/middleware/logs  ← NEW
 */

import express from "express";
import path from "path";
import fs from "fs";
import os from "os";

export function createAdminRouter(ctx) {
  const {
    requireAdmin,
    jobs, localJobStore, localProfileStore, membershipRequestStore, sysSettings,
    io, nodeRegistry, agentNamespace, PUBLIC_BASE_URL,
    STORAGE_ROOT, USER_STORAGE_LIMIT,
    uuidv4, now,
    serializeJob, sortByRecent, cloneArray,
    markJob, resetEta, emitJobUpdate, emitJobRemoved,
    persistJobSnapshot, removePersistedJob, removeIfWaiting,
    getStoragePaths, deleteIfExists, getZipPaths, getOutputPath, shouldDeleteUpload,
    hydratePersistedJob,
    getUserPolicySnapshot, getUserStorageUsage,
    getUserMembershipSnapshot, getMembershipPlan, getMembershipPlans,
    getMembershipConfig, getMembershipConfig: getMembershipConfigFn,
    normalizeMembershipPlanId, getMembershipForProfile, getMembershipRequestRecord,
    normalizeMembershipPlanRecord, serializeMembershipPlan, listMembershipRequests,
    listMembershipRequestsForUser, serializeMembershipRequestForClient,
    approveMembershipRequest, declineMembershipRequest, expireMembershipForUser,
    buildPublicMembershipCatalog, formatMembershipPriceLabel, gigabytesFromBytes,
    DEFAULT_MEMBERSHIP_CATALOG, DEFAULT_MEMBERSHIP_TERM_DAYS,
    normalizeAdminRoleValue, sanitizeAdminProfileUpdates, cleanProfileMultiline,
    loadProfileFromStore, saveProfileToStore, syncProfileToFirebase,
    loadAllProfiles, bytesFromGigabytes,
    runStorageMaintenance, getRetentionPolicy, setRetentionPolicy,
    getDiskUsage, archiveFileToNode,
    isQueueEnabled, enqueue, normalizeRegion, isCorrectionJob,
    engineBus,
    bootstrapScientificModules,
    saveSettings, saveLocalProfileStore, saveMembershipRequestStore,
    userRoom, collectAdminUserIds, buildAdminUserView, listAdminRequestRecords,
    buildAdminStatsSnapshot, buildMembershipOverview,
    loadAdminJob, loadUserProfileRecord, persistAdminProfileChanges, persistMembershipProfileState,
    FIREBASE_ADMIN_READY, db,
    middlewareLogs, MIDDLEWARE_LOG_LIMIT,
  } = ctx;

  const router = express.Router();

  // ── Basic verify ──────────────────────────────────────────────────────────

  router.get("/verify", requireAdmin, (req, res) => {
    res.json({ ok: true, role: "admin", user: req.user });
  });

  // ── Overview bundle ───────────────────────────────────────────────────────

  router.get("/overview-bundle", requireAdmin, async (req, res) => {
    const requests = listAdminRequestRecords().slice(0, 200);
    const membership = buildMembershipOverview();
    const stats = buildAdminStatsSnapshot();
    res.json({ ok: true, stats, requests, membership });
  });

  router.get("/stats", requireAdmin, (req, res) => {
    res.json(buildAdminStatsSnapshot());
  });

  // ── Disk ──────────────────────────────────────────────────────────────────

  router.get("/disk", requireAdmin, async (req, res) => {
    const primary = getDiskUsage(STORAGE_ROOT);
    let mounts = [];
    try {
      const { execFile } = await import("child_process");
      const dfOutput = await new Promise((resolve, reject) => {
        execFile("df", ["-P", "-k"], { timeout: 5000 }, (err, stdout) => { if (err) reject(err); else resolve(stdout); });
      });
      mounts = dfOutput.split("\n").slice(1).filter(Boolean).map(line => {
        const [filesystem, blocks1k, used1k, avail1k, pct, mountPoint] = line.trim().split(/\s+/);
        const total = Number(blocks1k) * 1024, used = Number(used1k) * 1024, free = Number(avail1k) * 1024;
        return { filesystem, mountPoint, total, used, free, usedPercent: parseFloat((total > 0 ? (used / total) * 100 : 0).toFixed(1)) };
      }).filter(m => m.total > 0);
    } catch { /* df unavailable */ }

    const nodeDisk = nodeRegistry.listNodes().map(n => ({
      id: n.id, name: n.name, online: n.online, roles: n.roles,
      freeDiskBytes: n.liveCapabilities?.freeDiskBytes ?? null,
      totalMemBytes: n.liveCapabilities?.totalMemBytes ?? null,
      cores: n.liveCapabilities?.cores ?? null, lastSeenAt: n.lastSeenAt ?? null,
    }));

    res.json({ ok: true, primary, mounts, nodes: nodeDisk });
  });

  // ── Users ─────────────────────────────────────────────────────────────────

  router.get("/users", requireAdmin, (req, res) => {
    const requests = listAdminRequestRecords();
    const requestsByUser = new Map();
    requests.forEach(r => { if (!r.uid) return; const b = requestsByUser.get(r.uid) || []; b.push(r); requestsByUser.set(r.uid, b); });
    const users = collectAdminUserIds()
      .map(uid => buildAdminUserView(uid, requestsByUser.get(uid) || []))
      .sort((a, b) => { const d = (b.lastActivityAt || 0) - (a.lastActivityAt || 0); return d !== 0 ? d : String(a.displayName || a.uid).localeCompare(String(b.displayName || b.uid)); });
    res.json(users);
  });

  router.get("/users/:uid", requireAdmin, (req, res) => {
    const { uid } = req.params;
    if (!collectAdminUserIds().includes(uid)) return res.status(404).json({ error: "User not found." });
    const requests = listAdminRequestRecords().filter(r => r.uid === uid);
    res.json({ ok: true, user: buildAdminUserView(uid, requests), recentRequests: requests.slice(0, 12) });
  });

  async function handleAdminUserUpdate(req, res) {
    const { uid } = req.params;
    if (!collectAdminUserIds().includes(uid) && !localProfileStore[uid]) return res.status(404).json({ error: "User not found." });
    const profile = await persistAdminProfileChanges(uid, req.body || {});
    const requests = listAdminRequestRecords().filter(r => r.uid === uid);
    res.json({ ok: true, profile, user: buildAdminUserView(uid, requests) });
  }
  router.post("/users/:uid/update", requireAdmin, handleAdminUserUpdate);
  router.put("/users/:uid", requireAdmin, handleAdminUserUpdate);

  router.get("/users/:uid/resources", requireAdmin, async (req, res) => {
    const { uid } = req.params;
    const profile = loadProfileFromStore(uid);
    if (!profile) return res.status(404).json({ error: "User not found." });
    const membership = getMembershipForProfile(profile);
    const storageUsed = await getUserStorageUsage({ uid });
    res.json({
      ok: true,
      user: { uid: profile.uid, email: profile.email, displayName: profile.displayName },
      resources: {
        storage: { limit: membership.plan?.storageLimit || null, used: storageUsed, usedGb: Math.round(storageUsed / 1024 / 1024 / 1024 * 10) / 10, limitGb: membership.plan?.storageLimit ? Math.round(membership.plan.storageLimit / 1024 / 1024 / 1024 * 10) / 10 : null, percent: membership.plan?.storageLimit ? Math.round((storageUsed / membership.plan.storageLimit) * 100) : null },
        threads: { limit: membership.plan?.threadLimit || null, current: membership.plan?.threadLimit || 1 },
      },
      plan: membership.plan?.id || "NONE", membershipEndsAt: membership.expiresAt,
    });
  });

  router.put("/users/:uid/resources", requireAdmin, async (req, res) => {
    const { uid } = req.params;
    const { storageLimitGb, threadLimit, planId, extendDays } = req.body;
    const profile = loadProfileFromStore(uid);
    if (!profile) return res.status(404).json({ error: "User not found." });

    const existingMembership = getMembershipForProfile(profile);
    let updates = {};
    if (planId && DEFAULT_MEMBERSHIP_CATALOG[planId]) {
      updates.plan = { ...DEFAULT_MEMBERSHIP_CATALOG[planId], storageLimit: bytesFromGigabytes(DEFAULT_MEMBERSHIP_CATALOG[planId].storageLimit / (1024 * 1024 * 1024)), effectiveFrom: now() };
    }
    if (typeof storageLimitGb === "number" && storageLimitGb > 0) {
      if (!updates.plan) updates.plan = { ...existingMembership.plan };
      updates.plan.storageLimit = bytesFromGigabytes(storageLimitGb);
    }
    if (typeof threadLimit === "number" && threadLimit > 0) {
      if (!updates.plan) updates.plan = { ...existingMembership.plan };
      updates.plan.threadLimit = threadLimit;
    }
    if (typeof extendDays === "number" && extendDays > 0) {
      const currentEnd = existingMembership.expiresAt || now();
      updates.expiresAt = currentEnd + (extendDays * 24 * 60 * 60 * 1000);
    }
    if (Object.keys(updates).length > 0) {
      profile.membership = { ...(profile.membership || {}), ...updates };
      saveProfileToStore(profile);
      await syncProfileToFirebase(profile);
    }
    const updatedMembership = getMembershipForProfile(profile);
    res.json({ ok: true, message: "User resources updated.", resources: { storageLimit: updatedMembership.plan?.storageLimit || null, threadLimit: updatedMembership.plan?.threadLimit || null, plan: updatedMembership.plan?.id || "CUSTOM" } });
  });

  router.get("/resources/overview", requireAdmin, async (req, res) => {
    const allProfiles = loadAllProfiles();
    const usersWithUsage = [];
    for (const profile of allProfiles) {
      const storageUsed = await getUserStorageUsage({ uid: profile.uid });
      const membership = getMembershipForProfile(profile);
      usersWithUsage.push({
        uid: profile.uid, email: profile.email, displayName: profile.displayName,
        storageUsed, storageUsedGb: Math.round(storageUsed / 1024 / 1024 / 1024 * 10) / 10,
        storageLimitGb: membership.plan?.storageLimit ? Math.round(membership.plan.storageLimit / 1024 / 1024 / 1024 * 10) / 10 : null,
        threadLimit: membership.plan?.threadLimit || 1, plan: membership.plan?.id || "NONE",
        membershipActive: membership.active, membershipEndsAt: membership.expiresAt,
      });
    }
    usersWithUsage.sort((a, b) => b.storageUsed - a.storageUsed);
    const totalStorage = usersWithUsage.reduce((sum, u) => sum + u.storageUsed, 0);
    const activeUsers = usersWithUsage.filter(u => u.membershipActive).length;
    res.json({
      ok: true, users: usersWithUsage,
      summary: { totalUsers: usersWithUsage.length, activeUsers, totalStorageUsedGb: Math.round(totalStorage / 1024 / 1024 / 1024 * 10) / 10, avgStoragePerUser: activeUsers > 0 ? Math.round(totalStorage / activeUsers / 1024 / 1024 / 1024 * 10) / 10 : 0 },
    });
  });

  // ── Requests (job management) ─────────────────────────────────────────────

  router.get("/requests", requireAdmin, (req, res) => {
    const requestedLimit = Math.max(1, Math.min(Number(req.query.limit) || 200, 500));
    const query = String(req.query.query || "").trim().toLowerCase();
    const statusFilter = String(req.query.status || "").trim().toLowerCase();
    const typeFilter = String(req.query.type || "").trim().toLowerCase();
    const liveOnly = String(req.query.live || "").toLowerCase() === "true";

    let records = listAdminRequestRecords();
    if (statusFilter) records = records.filter(r => String(r.status || "").toLowerCase() === statusFilter);
    if (typeFilter) records = records.filter(r => String(r.jobType || "").toLowerCase() === typeFilter);
    if (liveOnly) records = records.filter(r => Boolean(r._isLive));
    if (query) records = records.filter(r => [r.id, r.uid, r.filename, r.outputFilename, r.status, r.jobType, r.mode].join(" ").toLowerCase().includes(query));
    res.json(records.slice(0, requestedLimit));
  });

  router.post("/requests/:jobId/cancel", requireAdmin, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadAdminJob(jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });

    const status = String(job.status || "").toLowerCase();
    if (["done", "failed", "error", "cancelled", "interrupted"].includes(status)) {
      return res.status(400).json({ error: "Job is no longer active." });
    }

    const removedFromQueue = await removeIfWaiting(jobId);
    const listeners = engineBus.listenerCount(`cmd:${jobId}`);
    if (removedFromQueue || listeners === 0) {
      if (!removedFromQueue && ["peeking", "converting"].includes(status)) {
        job.status = "interrupted"; job.updatedAt = Date.now();
        job.errors = Array.isArray(job.errors) ? job.errors : [];
        job.errors.push("Admin force-cancelled an orphaned job with no active worker.");
      } else {
        job.status = "cancelled"; job.updatedAt = Date.now();
      }
      job.phase = null; job.queuePosition = null;
      resetEta(job);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);
      return res.json({ ok: true, jobId, message: removedFromQueue ? "Queued job removed before it started." : "Job state updated by admin." });
    }

    engineBus.emit(`cmd:${jobId}`, "cancel");
    res.json({ ok: true, jobId, message: "Cancellation signal sent." });
  });

  router.post("/requests/:jobId/restart", requireAdmin, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadAdminJob(jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });

    const restartable = ["interrupted", "error", "cancelled", "done", "uploaded"].includes(job.status);
    if (!restartable) return res.status(400).json({ error: "Job is already running or cannot be restarted." });

    if (!isCorrectionJob(job)) {
      const variants = job.variants || [];
      const outputPath = getOutputPath(jobId, job);
      const policy = getUserPolicySnapshot(job.uid);
      if (!variants.length || !outputPath) return res.status(400).json({ error: "Missing conversion metadata for restart." });

      const allocatedThreads = Math.max(1, Math.min(policy.threadLimit, Math.round(Number(job.threads) || policy.threadLimit)));
      markJob(jobId, { status: isQueueEnabled() ? "queued" : "converting", done: 0, percent: 0, error: null, phase: isQueueEnabled() ? "queued" : "converting", threads: allocatedThreads });
      resetEta(jobs[jobId]);
      await persistJobSnapshot(jobId, { force: true });
      emitJobUpdate(jobId);

      const { queued, position } = await enqueue("convert", jobId, {
        variants, outputPath, threads: allocatedThreads,
        spatialFilters: job.spatialFilters, distanceThreshold: job.distanceThreshold,
        region: normalizeRegion(job.region, job),
      }, { uid: job.uid || null });

      if (queued) { markJob(jobId, { queuePosition: position }); emitJobUpdate(jobId); }
      res.json({ ok: true, jobId, queued, queuePosition: position, message: queued ? `Restart queued (position ${position ?? "?"}).` : "Restart initiated." });
      return;
    }

    res.json({ ok: false, error: "Correction jobs cannot be restarted.", jobType: "correction" });
  });

  router.delete("/requests/:jobId", requireAdmin, async (req, res) => {
    const { jobId } = req.params;
    const job = await loadAdminJob(jobId);
    if (!job) return res.status(404).json({ error: "Job not found." });

    if (job.runId && Array.isArray(job.files) && job.files.length > 0) {
      const userPaths = getStoragePaths(job.uid);
      for (const fileName of job.files) {
        deleteIfExists(path.join(userPaths.corrected, fileName));
        deleteIfExists(path.join(userPaths.root, `run_${job.runId}`, "output", fileName));
      }
    }

    const ownerRef = { uid: job.uid, authType: job.authType || null, deviceId: job.deviceId || null };
    if (await shouldDeleteUpload(ownerRef, job.uploadName, jobId)) getZipPaths(jobId, job).forEach(fp => deleteIfExists(fp));
    deleteIfExists(getOutputPath(jobId, job));

    await removePersistedJob(job);
    delete jobs[jobId];
    emitJobRemoved(job);
    res.json({ ok: true, message: "Job files cleared by admin." });
  });

  router.post("/cleanup", requireAdmin, async (req, res) => {
    const report = await runStorageMaintenance({ force: req.body?.force !== false });
    const mb = (report.reclaimedBytes / 1048576).toFixed(1);
    res.json({
      ok: true, report,
      message: `Reclaimed ${mb} MB — ${report.sourcesReclaimed} source archive(s), ${report.jobsPurged} expired job(s), ${report.orphansRemoved} orphan(s), ${report.tempRemoved} temp file(s), ${report.evicted} evicted.`,
    });
  });

  // ── Storage ───────────────────────────────────────────────────────────────

  router.get("/storage/policy", requireAdmin, (req, res) => {
    res.json({ ok: true, policy: getRetentionPolicy(), disk: getDiskUsage() });
  });

  router.put("/storage/policy", requireAdmin, (req, res) => {
    res.json({ ok: true, policy: setRetentionPolicy(req.body || {}) });
  });

  router.get("/storage/locations", requireAdmin, (req, res) => {
    res.json({ ok: true, locations: nodeRegistry.listFileLocations() });
  });

  router.post("/storage/archive", requireAdmin, async (req, res) => {
    const { uid, bucket, filename } = req.body || {};
    const nodeId = req.body?.nodeId || nodeRegistry.chooseStorageNode();
    if (!uid || !bucket || !filename) return res.status(400).json({ error: "uid, bucket and filename are required." });
    if (!nodeId) return res.status(409).json({ error: "No storage node is online." });
    try { res.json({ ok: true, result: await archiveFileToNode(uid, bucket, filename, nodeId) }); }
    catch (err) { res.status(409).json({ error: err.message }); }
  });

  // ── Nodes ─────────────────────────────────────────────────────────────────

  router.get("/nodes", requireAdmin, (req, res) => {
    res.json({ ok: true, nodes: nodeRegistry.listNodes(), policy: nodeRegistry.getPolicy(), publicBaseUrl: PUBLIC_BASE_URL || null, dispatchReady: Boolean(PUBLIC_BASE_URL) });
  });

  router.post("/nodes", requireAdmin, (req, res) => {
    const { node, token } = nodeRegistry.createNode({ name: req.body?.name, roles: req.body?.roles, concurrency: req.body?.concurrency, allowCustomModules: req.body?.allowCustomModules });
    res.json({ ok: true, node, token, tokenShownOnce: true });
  });

  router.put("/nodes/:nodeId", requireAdmin, (req, res) => {
    const updated = nodeRegistry.updateNode(req.params.nodeId, req.body || {});
    if (!updated) return res.status(404).json({ error: "Node not found." });
    res.json({ ok: true, node: updated });
  });

  router.delete("/nodes/:nodeId", requireAdmin, (req, res) => {
    const socketId = nodeRegistry.getSocketId(req.params.nodeId);
    if (!nodeRegistry.deleteNode(req.params.nodeId)) return res.status(404).json({ error: "Node not found." });
    if (socketId) agentNamespace.sockets.get(socketId)?.disconnect(true);
    res.json({ ok: true });
  });

  router.put("/nodes-policy", requireAdmin, (req, res) => {
    res.json({ ok: true, policy: nodeRegistry.setPolicy(req.body || {}) });
  });

  // ── Membership ────────────────────────────────────────────────────────────

  router.get("/membership/overview", requireAdmin, (req, res) => {
    res.json({ ok: true, ...buildMembershipOverview() });
  });

  router.put("/membership/plans/:planId", requireAdmin, (req, res) => {
    const planId = normalizeMembershipPlanId(req.params.planId);
    if (!planId) return res.status(404).json({ error: "Membership plan not found." });
    const currentPlan = getMembershipPlan(planId) || DEFAULT_MEMBERSHIP_CATALOG[planId];
    const nextPlan = normalizeMembershipPlanRecord(planId, { ...currentPlan, ...(req.body || {}) });
    sysSettings.memberships.plans[planId] = nextPlan;
    saveSettings();
    res.json({ ok: true, plan: serializeMembershipPlan(nextPlan) });
  });

  router.put("/membership/config", requireAdmin, (req, res) => {
    const parsedTermDays = Number(req.body?.defaultTermDays);
    sysSettings.memberships.config = {
      paymentLink: String(req.body?.paymentLink || getMembershipConfigFn().paymentLink || ""),
      defaultTermDays: Number.isFinite(parsedTermDays) && parsedTermDays > 0
        ? Math.min(3650, Math.round(parsedTermDays))
        : getMembershipConfigFn().defaultTermDays || DEFAULT_MEMBERSHIP_TERM_DAYS,
    };
    saveSettings();
    res.json({ ok: true, config: getMembershipConfigFn() });
  });

  router.post("/membership/requests/:requestId/approve", requireAdmin, async (req, res) => {
    try {
      const request = await approveMembershipRequest(req.params.requestId, req.body || {}, req.user);
      const userRequests = listAdminRequestRecords().filter(r => r.uid === request.uid);
      res.json({ ok: true, request: serializeMembershipRequestForClient(request), user: buildAdminUserView(request.uid, userRequests) });
    } catch (err) { res.status(400).json({ error: err.message || "Failed to approve." }); }
  });

  router.post("/membership/requests/:requestId/decline", requireAdmin, async (req, res) => {
    try {
      const request = await declineMembershipRequest(req.params.requestId, req.body?.adminNote || "", req.user);
      const userRequests = listAdminRequestRecords().filter(r => r.uid === request.uid);
      res.json({ ok: true, request: serializeMembershipRequestForClient(request), user: buildAdminUserView(request.uid, userRequests) });
    } catch (err) { res.status(400).json({ error: err.message || "Failed to decline." }); }
  });

  router.post("/membership/users/:uid/expire", requireAdmin, async (req, res) => {
    try {
      const membership = await expireMembershipForUser(req.params.uid, req.body?.adminNote || "", req.user?.uid || "");
      const userRequests = listAdminRequestRecords().filter(r => r.uid === req.params.uid);
      res.json({ ok: true, membership, user: buildAdminUserView(req.params.uid, userRequests) });
    } catch (err) { res.status(400).json({ error: err.message || "Failed to expire membership." }); }
  });

  // ── Notifications ─────────────────────────────────────────────────────────

  router.post("/notify/broadcast", requireAdmin, (req, res) => {
    const { message, level, targetGroup } = req.body || {};
    if (!message || typeof message !== "string" || !message.trim()) return res.status(400).json({ error: "message is required" });
    const safeMessage = cleanProfileMultiline(message, 300);
    const safeLevel = ["info", "success", "warning", "error"].includes(level) ? level : "info";
    const payload = { message: safeMessage, level: safeLevel, sentAt: now() };

    let count = 0;
    if (!targetGroup || targetGroup === "all") {
      io.emit("admin_notification", payload); count = -1;
    } else if (targetGroup === "active") {
      for (const uid of collectAdminUserIds()) { const m = getUserMembershipSnapshot(uid); if (m.state === "ACTIVE") { io.to(userRoom(uid)).emit("admin_notification", payload); count++; } }
    } else {
      for (const uid of collectAdminUserIds()) { const m = getUserMembershipSnapshot(uid); if (m.planId === targetGroup) { io.to(userRoom(uid)).emit("admin_notification", payload); count++; } }
    }
    res.json({ ok: true, count });
  });

  router.post("/bootstrap-modules", requireAdmin, async (req, res) => {
    try {
      bootstrapScientificModules("system-admin");
      res.json({ message: "Bootstrap successful", registered: sysSettings.corrections.map(c => c.id) });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // ── Middleware logs (NEW) ─────────────────────────────────────────────────

  router.get("/middleware/logs", requireAdmin, (req, res) => {
    const levelFilter = String(req.query.level || "all").toLowerCase();
    const prefix = String(req.query.prefix || "").trim();
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 200, 1000));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    // middlewareLogs ring buffer — newest is at the end; return newest first
    let logs = middlewareLogs.slice().reverse();

    if (levelFilter !== "all") logs = logs.filter(e => e.level === levelFilter);
    if (prefix) logs = logs.filter(e => (e.path || "").startsWith(prefix));

    const total = logs.length;
    const page = logs.slice(offset, offset + limit);

    res.json({ ok: true, total, offset, limit, logs: page });
  });

  return router;
}
