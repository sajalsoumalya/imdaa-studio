/**
 * Express middleware and rate limiters.
 *
 * Rate limiters are self-contained (no business logic deps) so they live here.
 * requireAuth / requireAdmin / identifyUser / enforceStorageQuota depend on
 * business-logic helpers (getUserPolicySnapshot, verifyFirebaseToken, etc.)
 * that remain in server.js; they are passed to router factories via ctx.
 */

import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import express from "express";

// ── Auth limiter (strict — login/register) ───────────────────────────────────
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many authentication attempts. Please try again later.", code: "RATE_LIMITED" },
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  skipSuccessfulRequests: false,
  skipFailedRequests: false,
});

// ── GEE OAuth limiter (generous — popup retries are normal) ──────────────────
export const geeOAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many GEE sign-in attempts. Please wait a few minutes.", code: "RATE_LIMITED" },
  keyGenerator: (req) => ipKeyGenerator(req.user?.uid || req.ip),
  skipSuccessfulRequests: true,
});

// ── Standard API limiter ──────────────────────────────────────────────────────
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again later.", code: "RATE_LIMITED" },
  keyGenerator: (req) => ipKeyGenerator(req.user?.uid || req.ip),
});

// ── Heavy-operation limiter (uploads, conversions, corrections) ───────────────
export const heavyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many heavy operations. Please wait before trying again.", code: "RATE_LIMITED" },
  keyGenerator: (req) => ipKeyGenerator(req.user?.uid || req.ip),
});

// ── Large JSON body parser (corrections apply endpoint) ──────────────────────
export const largeJson = express.json({ limit: "500mb" });
