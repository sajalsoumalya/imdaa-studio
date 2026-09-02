/**
 * Settings routes: units, modules (correction scripts), theory, public settings
 *
 * Routes:
 *   GET  /api/settings/public
 *   GET  /api/settings
 *   POST /api/settings/units
 *   DELETE /api/settings/units/:id
 *   POST /api/settings/modules
 *   GET  /api/settings/modules
 *   GET  /api/settings/theory/:id
 *   DELETE /api/settings/modules/:id
 *   GET  /api/corrections/theory/:id
 */

import express from "express";
import path from "path";
import fs from "fs";

export function createSettingsRouter(ctx) {
  const {
    requireAuth, identifyUser,
    sysSettings, saveSettings,
    canUserAccessModule, resolveModuleTheoryPath, resolveModuleStorageDir,
    attachModuleSchema,
    GLOBAL_DIR, MODE, ALLOW_CUSTOM_MODULE_UPLOADS,
    getStoragePaths, resolveRequestUser,
    uuidv4, now, multer,
  } = ctx;

  const router = express.Router();

  // Module uploads (multer needs its own storage instance per router)
  const moduleStorage = multer.diskStorage({
    destination: async (req, _file, cb) => {
      try {
        const user = await resolveRequestUser(req);
        const isShared = req.body.isShared === "true" || req.body.isShared === true;
        cb(null, isShared ? path.join(GLOBAL_DIR, "modules") : getStoragePaths(user.uid).corrected);
      } catch (err) {
        cb(err);
      }
    },
    filename: (req, file, cb) => {
      const id = req.generatedModuleId || uuidv4();
      cb(null, `${id}${path.extname(file.originalname)}`);
    },
  });
  const uploadModule = multer({ storage: moduleStorage });

  router.get("/settings/public", (req, res) => {
    const safe = {
      units: sysSettings.units || [],
      corrections: (sysSettings.corrections || []).map(c => ({
        id: c.id, label: c.label, isShared: c.isShared, ownerUid: c.ownerUid,
        script: c.script ? { originalName: c.script.originalName } : null,
        theory: c.theory ? { originalName: c.theory.originalName } : null,
        aggregationSchema: c.aggregationSchema || null,
        requiredVariables: c.requiredVariables || null,
        createdAt: c.createdAt,
      })),
      memberships: sysSettings.memberships ? {
        plans: sysSettings.memberships.plans || {},
        config: {
          paymentLink: sysSettings.memberships.config?.paymentLink || "",
          defaultTermDays: sysSettings.memberships.config?.defaultTermDays || 30,
        },
      } : {},
    };
    res.json(safe);
  });

  router.get("/settings", identifyUser, (req, res) => {
    const user = req.user;
    const myUnits = (sysSettings.units || []).filter(u => u.isShared || u.ownerUid === user.uid);
    const myCorrections = (sysSettings.corrections || []).filter(c => canUserAccessModule(user, c));
    res.json({
      settings: {
        units: myUnits,
        corrections: myCorrections.map(c => ({
          id: c.id, label: c.label, isShared: c.isShared, ownerUid: c.ownerUid,
          script: c.script ? { originalName: c.script.originalName } : null,
          theory: c.theory ? { originalName: c.theory.originalName } : null,
          aggregationSchema: c.aggregationSchema || null,
          requiredVariables: c.requiredVariables || null,
          createdAt: c.createdAt,
        })),
      },
    });
  });

  router.post("/settings/units", requireAuth, (req, res) => {
    const { label, source, target, formula, isShared } = req.body;
    if (!label || !source || !target || !formula) {
      return res.status(400).json({ error: "Missing required unit fields." });
    }
    const id = uuidv4();
    const newUnit = { id, label, source, target, formula, isShared: !!isShared, ownerUid: req.user.uid, createdAt: now() };
    sysSettings.units.push(newUnit);
    saveSettings();
    res.json({ ok: true, unit: newUnit });
  });

  router.delete("/settings/units/:id", requireAuth, (req, res) => {
    const { id } = req.params;
    const unit = sysSettings.units.find(u => u.id === id);
    if (unit && unit.ownerUid && unit.ownerUid !== req.user.uid) {
      return res.status(403).json({ error: "FORBIDDEN", message: "Only the owner can delete this unit definition." });
    }
    sysSettings.units = sysSettings.units.filter(u => u.id !== id);
    saveSettings();
    res.json({ ok: true });
  });

  router.post("/settings/modules", requireAuth, (req, res, next) => {
    req.generatedModuleId = uuidv4();
    next();
  }, uploadModule.fields([{ name: "script", maxCount: 1 }, { name: "theory", maxCount: 1 }]), async (req, res) => {
    const { label, isShared } = req.body;
    const user = req.user;
    const moduleId = req.generatedModuleId;
    const requestedShared = isShared === "true" || isShared === true;
    const shared = requestedShared && user.uid === "system-admin";
    const scriptFile = req.files["script"]?.[0];
    const theoryFile = req.files["theory"]?.[0];

    if (!label || !scriptFile) return res.status(400).json({ error: "Label and script required" });
    if (MODE !== "offline" && user.uid !== "system-admin" && !ALLOW_CUSTOM_MODULE_UPLOADS) {
      return res.status(403).json({ error: "Custom module uploads are disabled on this server." });
    }
    if (requestedShared && !shared) {
      return res.status(403).json({ error: "Only system-admin can publish shared modules." });
    }

    const metadata = {
      id: moduleId, label, ownerUid: user.uid, isShared: shared,
      script: { originalName: scriptFile.originalname, internalName: scriptFile.filename, mimetype: scriptFile.mimetype },
      theory: theoryFile ? { originalName: theoryFile.originalname, internalName: theoryFile.filename, mimetype: theoryFile.mimetype } : null,
      createdAt: now(),
    };

    if (!sysSettings.corrections) sysSettings.corrections = [];
    sysSettings.corrections = sysSettings.corrections.filter(c => c.id !== moduleId);
    sysSettings.corrections.push({
      id: moduleId, label,
      hasScript: !!scriptFile, hasTheory: !!theoryFile,
      isShared: shared, ownerUid: user.uid,
      script: metadata.script, theory: metadata.theory, createdAt: metadata.createdAt,
    });
    saveSettings();
    res.json({ ok: true, module: metadata });
  });

  router.get("/settings/modules", identifyUser, (req, res) => {
    const user = req.user;
    const modules = (sysSettings.corrections || []).filter(c => c.isShared || c.ownerUid === user.uid);
    res.json({ ok: true, modules: modules.map(attachModuleSchema) });
  });

  router.get("/settings/theory/:id", identifyUser, (req, res) => {
    const { id } = req.params;
    const user = req.user;
    try {
      const metadata = (sysSettings.corrections || []).find(c => c.id === id);
      if (!metadata) return res.status(404).json({ error: "Module metadata not found." });
      if (!metadata.theory) return res.status(404).json({ error: "No theory file associated." });
      if (!canUserAccessModule(user, metadata)) return res.status(403).json({ error: "FORBIDDEN" });
      const p = path.join(resolveModuleStorageDir(metadata), metadata.theory.internalName);
      if (!fs.existsSync(p)) return res.status(404).json({ error: "Theory file not found on disk." });
      res.sendFile(p);
    } catch {
      res.status(500).json({ error: "Theory retrieval failed." });
    }
  });

  router.delete("/settings/modules/:id", requireAuth, (req, res) => {
    const { id } = req.params;
    const metadata = (sysSettings.corrections || []).find(c => c.id === id);
    if (metadata && metadata.ownerUid !== req.user.uid) {
      return res.status(403).json({ error: "FORBIDDEN" });
    }
    sysSettings.corrections = (sysSettings.corrections || []).filter(c => c.id !== id);
    saveSettings();
    res.json({ ok: true });
  });

  // Theory for PWA (alternative path)
  router.get("/corrections/theory/:id", requireAuth, (req, res) => {
    const { id } = req.params;
    const metadata = (sysSettings.corrections || []).find(c => c.id === id);
    if (!metadata || !canUserAccessModule(req.user, metadata)) {
      return res.status(404).type("text/plain").send("Theory not found.");
    }
    const theoryPath = resolveModuleTheoryPath(metadata);
    if (!theoryPath || !fs.existsSync(theoryPath)) {
      return res.status(404).type("text/plain").send("Theory file not found on disk.");
    }
    res.type("text/markdown").sendFile(theoryPath);
  });

  return router;
}
