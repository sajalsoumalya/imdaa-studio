/**
 * Credentials & Profile routes
 *
 * Routes:
 *   GET  /api/profile
 *   PUT  /api/profile
 *   GET  /api/credentials/cds
 *   PUT  /api/credentials/cds
 *   DELETE /api/credentials/cds
 */

import express from "express";

export function createCredentialsRouter(ctx) {
  const {
    requireAuth,
    loadUserProfileRecord, persistUserProfileRecord, getUserPolicySnapshot,
    readCredentials, getCdsToken, setCdsToken, clearCdsToken,
    log,
  } = ctx;

  const router = express.Router();

  router.get("/profile", requireAuth, async (req, res) => {
    try {
      const profile = await loadUserProfileRecord(req.user);
      const policy = getUserPolicySnapshot(req.user);
      res.json({ ok: true, profile, policy });
    } catch (err) {
      console.error("Failed to load profile:", err.message);
      res.status(500).json({ error: "Failed to load your research profile." });
    }
  });

  router.put("/profile", requireAuth, async (req, res) => {
    try {
      const profile = await persistUserProfileRecord(req.user, req.body || {});
      const policy = getUserPolicySnapshot(req.user);
      res.json({ ok: true, profile, policy });
    } catch (err) {
      console.error("Failed to save profile:", err.message);
      res.status(500).json({ error: "Failed to save your research profile." });
    }
  });

  // CDS token is write-only: it can be set and cleared, but never returned.
  // `last4` exists so the user can tell which token is on file.
  router.get("/credentials/cds", requireAuth, (req, res) => {
    const record = readCredentials(req.user.uid).cds;
    const usable = Boolean(record) && getCdsToken(req.user.uid) !== null;
    res.json({
      ok: true,
      hasToken: usable,
      last4: usable ? record.last4 || null : null,
      updatedAt: usable ? record.updatedAt || null : null,
      stale: Boolean(record) && !usable,
    });
  });

  router.put("/credentials/cds", requireAuth, (req, res) => {
    const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    if (!token) {
      return res.status(400).json({ error: "A Copernicus personal access token is required." });
    }
    if (token.length > 512) {
      return res.status(400).json({ error: "That does not look like a CDS token (too long)." });
    }
    try {
      setCdsToken(req.user.uid, token);
      res.json({ ok: true, hasToken: true, last4: token.slice(-4) });
    } catch (err) {
      log.system.error(`[CREDENTIALS] Failed to store CDS token: ${err.message}`);
      res.status(500).json({ error: "Could not save your Copernicus token." });
    }
  });

  router.delete("/credentials/cds", requireAuth, (req, res) => {
    try {
      clearCdsToken(req.user.uid);
      res.json({ ok: true, hasToken: false });
    } catch (err) {
      log.system.error(`[CREDENTIALS] Failed to clear CDS token: ${err.message}`);
      res.status(500).json({ error: "Could not remove your Copernicus token." });
    }
  });

  return router;
}
