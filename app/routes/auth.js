/**
 * Auth routes: GEE OAuth2 popup flow + GEE credential CRUD
 *
 * Routes:
 *   POST /api/auth/gee/init
 *   GET  /api/auth/gee/start
 *   GET  /api/auth/gee/callback
 *   POST /api/auth/gee/connect-google
 *   GET  /api/credentials/gee
 *   DELETE /api/credentials/gee
 *   PUT  /api/credentials/gee/project
 */

import express from "express";
import { randomBytes } from "crypto";

export function createAuthRouter(ctx) {
  const {
    requireAuth,
    GEE_CLIENT_ID, GEE_CLIENT_SECRET, GEE_REDIRECT_URI, GEE_DEFAULT_PROJECT,
    _geeInitTokens, _geeOAuthStates,
    getGeeCredentials, setGeeCredentials, clearGeeCredentials, readCredentials,
    log,
  } = ctx;

  const router = express.Router();

  // Step 1: authenticated dashboard call → one-use popup token
  router.post("/auth/gee/init", requireAuth, (req, res) => {
    if (!GEE_CLIENT_ID || !GEE_CLIENT_SECRET) {
      return res.status(503).json({ error: "Google Earth Engine OAuth credentials (GEE_CLIENT_ID / GEE_CLIENT_SECRET) are not configured on this server." });
    }
    const initToken = randomBytes(24).toString("hex");
    const loginHint = String(req.body?.loginHint || "").trim().slice(0, 256);
    _geeInitTokens.set(initToken, { uid: req.user.uid, createdAt: Date.now(), loginHint });
    res.json({ token: initToken });
  });

  // Step 2: popup navigates here — no Authorization header possible, uses init token
  router.get("/auth/gee/start", (req, res) => {
    if (!GEE_CLIENT_ID || !GEE_CLIENT_SECRET) {
      res.status(503).send("Google Earth Engine OAuth credentials are not configured on this server.");
      return;
    }
    const effectiveRedirectUri = GEE_REDIRECT_URI || `https://${req.hostname}/api/auth/gee/callback`;

    const initToken = String(req.query.t || "");
    const initData = _geeInitTokens.get(initToken);
    if (!initData) {
      res.status(401).send("Invalid or expired GEE init token. Please try again.");
      return;
    }
    _geeInitTokens.delete(initToken); // one-use

    const state = randomBytes(20).toString("hex");
    _geeOAuthStates.set(state, { uid: initData.uid, createdAt: Date.now() });

    const oauthParams = {
      client_id: GEE_CLIENT_ID,
      redirect_uri: effectiveRedirectUri,
      response_type: "code",
      scope: "https://www.googleapis.com/auth/earthengine https://www.googleapis.com/auth/userinfo.email",
      access_type: "offline",
      prompt: "consent",
      state,
    };
    if (initData.loginHint) oauthParams.login_hint = initData.loginHint;
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams(oauthParams)}`);
  });

  // Step 3: Google redirects back here with the authorization code
  router.get("/auth/gee/callback", async (req, res) => {
    const { code, state, error } = req.query;

    const closePopup = (ok, message = "") => {
      const payload = JSON.stringify({ ok, message });
      res.send(`<!DOCTYPE html><html><body><script>
        try { window.opener.postMessage(${payload}, "*"); } catch(e) {}
        window.close();
      </script></body></html>`);
    };

    if (error) return closePopup(false, `Google returned an error: ${error}`);
    if (!code || !state) return closePopup(false, "Missing code or state parameter.");

    const stateData = _geeOAuthStates.get(String(state));
    if (!stateData) return closePopup(false, "OAuth state mismatch. Please try again.");
    _geeOAuthStates.delete(String(state));

    if (!GEE_CLIENT_ID || !GEE_CLIENT_SECRET) {
      return closePopup(false, "GEE OAuth credentials are not configured on this server.");
    }

    const effectiveRedirectUri = GEE_REDIRECT_URI || `https://${req.hostname}/api/auth/gee/callback`;

    try {
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code: String(code),
          client_id: GEE_CLIENT_ID,
          client_secret: GEE_CLIENT_SECRET,
          redirect_uri: effectiveRedirectUri,
          grant_type: "authorization_code",
        }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.refresh_token) {
        const msg = tokenData.error_description || tokenData.error || "Token exchange failed.";
        return closePopup(false, msg);
      }

      let email = null;
      try {
        const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        const info = await infoRes.json();
        email = info.email || null;
      } catch { /* non-fatal */ }

      setGeeCredentials(stateData.uid, {
        refreshToken: tokenData.refresh_token,
        email,
        project: GEE_DEFAULT_PROJECT || null,
      });

      log.system.info(`[GEE] OAuth complete for uid=${stateData.uid} email=${email || "unknown"}`);
      return closePopup(true, email || "");
    } catch (err) {
      log.system.error(`[GEE] OAuth callback error: ${err.message}`);
      return closePopup(false, "Server error during OAuth exchange. Please try again.");
    }
  });

  // Connect via Firebase Google Sign-In access token (short-lived fallback)
  router.post("/auth/gee/connect-google", requireAuth, async (req, res) => {
    const accessToken = String(req.body?.accessToken || "").trim();
    const email = String(req.body?.email || "").trim().slice(0, 256);
    const expiresAt = Number(req.body?.expiresAt) || (Date.now() + 3500 * 1000);
    if (!accessToken) {
      return res.status(400).json({ error: "Missing accessToken." });
    }
    try {
      const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!infoRes.ok) {
        return res.status(400).json({ error: "Invalid Google access token." });
      }
      const info = await infoRes.json();
      const resolvedEmail = info.email || email || null;
      const creds = getGeeCredentials(req.user.uid);
      setGeeCredentials(req.user.uid, {
        refreshToken: creds?.refreshToken || null,
        accessToken,
        expiresAt,
        email: resolvedEmail,
        project: creds?.project || null,
      });
      log.system.info(`[GEE] Google-token connect for uid=${req.user.uid} email=${resolvedEmail}`);
      res.json({ ok: true, connected: true, email: resolvedEmail, tokenType: "google_signin" });
    } catch (err) {
      log.system.error(`[GEE] connect-google error: ${err.message}`);
      res.status(500).json({ error: "Failed to connect Google account." });
    }
  });

  // GEE credential status
  router.get("/credentials/gee", requireAuth, (req, res) => {
    const creds = getGeeCredentials(req.user.uid);
    const record = readCredentials(req.user.uid).gee;
    const stale = Boolean(record) && !creds;
    const tokenType = creds?.refreshToken ? "oauth" : (creds?.accessToken ? "google_signin" : null);
    const isExpired = tokenType === "google_signin" && creds.expiresAt && Date.now() > creds.expiresAt;
    res.json({
      ok: true,
      connected: Boolean(creds) && !isExpired,
      email: creds?.email || null,
      project: creds?.project || null,
      updatedAt: record?.updatedAt || null,
      stale,
      tokenType,
      expiresAt: creds?.expiresAt || null,
      expired: isExpired,
    });
  });

  // Remove GEE credentials
  router.delete("/credentials/gee", requireAuth, (req, res) => {
    try {
      clearGeeCredentials(req.user.uid);
      res.json({ ok: true, connected: false });
    } catch (err) {
      log.system.error(`[CREDENTIALS] Failed to clear GEE token: ${err.message}`);
      res.status(500).json({ error: "Could not remove your GEE credentials." });
    }
  });

  // Update GEE project
  router.put("/credentials/gee/project", requireAuth, (req, res) => {
    const project = typeof req.body?.project === "string" ? req.body.project.trim() : "";
    const creds = getGeeCredentials(req.user.uid);
    if (!creds) {
      return res.status(400).json({ error: "GEE is not connected. Sign in first." });
    }
    try {
      setGeeCredentials(req.user.uid, { ...creds, project });
      res.json({ ok: true, project });
    } catch (err) {
      res.status(500).json({ error: "Could not update project." });
    }
  });

  return router;
}
