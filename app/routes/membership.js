/**
 * Membership routes
 *
 * Routes:
 *   GET  /api/membership/catalog   — public (no auth)
 *   GET  /api/membership/status    — authenticated
 *   POST /api/membership/request   — authenticated
 */

import express from "express";

export function createMembershipRouter(ctx) {
  const {
    requireAuth,
    buildPublicMembershipCatalog, getMembershipConfig,
    loadUserProfileRecord, getUserPolicySnapshot,
    listMembershipRequestsForUser, serializeMembershipRequestForClient,
    createMembershipRequest,
  } = ctx;

  const router = express.Router();

  router.get("/membership/catalog", (req, res) => {
    res.json({
      ok: true,
      plans: buildPublicMembershipCatalog(),
      config: getMembershipConfig(),
    });
  });

  router.get("/membership/status", requireAuth, async (req, res) => {
    try {
      const profile = await loadUserProfileRecord(req.user);
      const policy = getUserPolicySnapshot(req.user);
      const requests = listMembershipRequestsForUser(req.user.uid).map(serializeMembershipRequestForClient);
      res.json({
        ok: true,
        profile,
        policy,
        plans: buildPublicMembershipCatalog(),
        requests,
        activeRequest: requests.find(r => r.status === "PENDING") || requests[0] || null,
        config: getMembershipConfig(),
      });
    } catch (err) {
      res.status(500).json({ error: err.message || "Failed to load membership status." });
    }
  });

  router.post("/membership/request", requireAuth, async (req, res) => {
    try {
      const request = await createMembershipRequest(req.user, req.body || {});
      const policy = getUserPolicySnapshot(req.user);
      const serialized = serializeMembershipRequestForClient(request);
      res.json({
        ok: true,
        request: serialized,
        policy,
        message: "Membership request submitted successfully. Pending admin approval.",
      });
    } catch (err) {
      res.status(400).json({ error: err.message || "Failed to submit membership request." });
    }
  });

  return router;
}
