/**
 * IMDAA_CORE // ADMIN_CONSOLE
 * --------------------------
 * Functional admin operations surface for users, requests, health, and policy visibility.
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";

const firebaseConfig = window.firebaseConfig;
if (!firebaseConfig) {
  console.error("Firebase configuration missing.");
}

const ADMIN_BRAND_MARK = "icons/admin-console-mark.svg";

const CONFIG = {
  API_BASE: window.location.origin,
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const THEME_META_COLORS = {
  dark: "#09090b",
  light: "#fffdfa",
};

const ACTIVE_REQUEST_STATUSES = new Set(["queued", "uploaded", "peeked", "peeking", "converting"]);
const FAILED_REQUEST_STATUSES = new Set(["failed", "error", "interrupted", "cancelled"]);
const RESTARTABLE_REQUEST_STATUSES = new Set(["interrupted", "error", "cancelled", "done", "uploaded"]);
const CANCELLABLE_REQUEST_STATUSES = new Set(["queued", "uploaded", "peeked", "peeking", "converting"]);
const ATTENTION_REQUEST_STATUSES = new Set([
  "queued",
  "uploaded",
  "peeked",
  "peeking",
  "converting",
  "failed",
  "error",
  "interrupted",
]);
const QUEUE_PAGE_SIZE = 10;
const REFRESH_INTERVAL_MS = 5000;
const DEFAULT_STORAGE_LIMIT = 10 * 1024 * 1024 * 1024;

const adminApp = document.getElementById("adminApp");
const adminAuthOverlay = document.getElementById("adminAuthOverlay");
const adminAuthUI = document.getElementById("adminAuthUI");
const currentPageTitle = document.getElementById("currentPageTitle");
const navItems = Array.from(document.querySelectorAll(".nav-item"));
const pages = Array.from(document.querySelectorAll(".admin-page"));
const btnExitAdmin = document.getElementById("btnExitAdmin");
const btnAdminBack = document.getElementById("btnAdminBack");
const btnToggleTheme = document.getElementById("btnToggleTheme");
const btnRunCleanup = document.getElementById("btnRunCleanup");
const btnMobileNav = document.getElementById("btnMobileNav");
const sidebarOverlay = document.querySelector(".sidebar-overlay");
const themeColorMeta = document.getElementById("themeColorMeta");
const userSearch = document.getElementById("userSearch");
const userStatusFilter = document.getElementById("userStatusFilter");
const userRoleFilter = document.getElementById("userRoleFilter");
const requestSearch = document.getElementById("requestSearch");
const requestStatusFilter = document.getElementById("requestStatusFilter");
const requestTypeFilter = document.getElementById("requestTypeFilter");
const requestLiveOnly = document.getElementById("requestLiveOnly");
const themeProfileValue = document.getElementById("themeProfileValue");
const adminDialogLayer = document.getElementById("adminDialogLayer");
const adminDialogEyebrow = document.getElementById("adminDialogEyebrow");
const adminDialogTitle = document.getElementById("adminDialogTitle");
const adminDialogBody = document.getElementById("adminDialogBody");
const btnCloseAdminDialog = document.getElementById("btnCloseAdminDialog");
const queueBody = document.getElementById("queueBody");
const requestBody = document.getElementById("requestBody");
const userBody = document.getElementById("userBody");
const userCardsMobile = document.getElementById("userCardsMobile");
const membershipPlanGrid = document.getElementById("membershipPlanGrid");
const membershipConfigOverview = document.getElementById("membershipConfigOverview");
const membershipApprovalSection = document.getElementById("membershipApprovalSection");
const membershipApprovalList = document.getElementById("membershipApprovalList");
const membershipApprovalPageInfo = document.getElementById("membershipApprovalPageInfo");
const btnPrevMembershipApproval = document.getElementById("btnPrevMembershipApproval");
const btnNextMembershipApproval = document.getElementById("btnNextMembershipApproval");
const membershipUserList = document.getElementById("membershipUserList");
const membershipUserCardsMobile = document.getElementById("membershipUserCardsMobile");
const membershipExpiryFilter = document.getElementById("membershipExpiryFilter");
const btnEditMembershipConfig = document.getElementById("btnEditMembershipConfig");

adminAuthUI.innerHTML = `
  <div style="text-align: left; margin-top: 20px;">
    <div id="firebaseLoginSection">
 <form id="adminLoginForm" autocomplete="on" onsubmit="return false;">
  <div style="margin-bottom: 12px;">
   <label style="font-size:0.6rem; font-weight:800; color:var(--fg-dark); letter-spacing:1px; display:block; margin-bottom:4px;">ADMIN_EMAIL</label>
   <input type="email" id="adminEmailInput" class="tui-input" placeholder="Enter admin email..." autocomplete="email" style="width:100%; box-sizing:border-box; padding:10px;">
  </div>
  <div style="margin-bottom: 20px;">
   <label style="font-size:0.6rem; font-weight:800; color:var(--fg-dark); letter-spacing:1px; display:block; margin-bottom:4px;">Admin Password</label>
   <input type="password" id="adminPassInput" class="tui-input" placeholder="••••••••" autocomplete="current-password" style="width:100%; box-sizing:border-box; padding:10px;">
  </div>
  <button type="submit" id="btnAdminLogin" class="btn btn-primary" style="width:100%;">
   <i class="fa-solid fa-key"></i> Authenticate
  </button>
 </form>
 </div>
    <div style="margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border); display:flex; align-items:center; gap:10px;">
      <div style="flex:1; height:1px; background:var(--border);"></div>
      <span style="font-size:0.6rem; color:var(--fg-dark); letter-spacing:1px; white-space:nowrap;">OR</span>
      <div style="flex:1; height:1px; background:var(--border);"></div>
    </div>
    <div style="margin-top: 14px;">
      <button id="btnAdminGoogleSignIn" class="btn btn-ghost" style="width:100%; display:flex; align-items:center; justify-content:center; gap:10px; padding:10px 14px; border: 1px solid var(--border);">
        <svg width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M17.64 9.2a10.3 10.3 0 0 0-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62z" fill="#4285f4"/><path d="M9 18a8.6 8.6 0 0 0 5.96-2.18l-2.92-2.26a5.43 5.43 0 0 1-8.07-2.85H.96v2.33A9 9 0 0 0 9 18z" fill="#34a853"/><path d="M3.97 10.71A5.4 5.4 0 0 1 3.68 9a5.4 5.4 0 0 1 .29-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.04l3.01-2.33z" fill="#fbbc05"/><path d="M9 3.58a4.86 4.86 0 0 1 3.44 1.35l2.58-2.58A8.64 8.64 0 0 0 9 0 9 9 0 0 0 .96 4.96L3.97 7.3A5.36 5.36 0 0 1 9 3.58z" fill="#ea4335"/></svg>
        <span>Sign in with Google</span>
      </button>
    </div>
  </div>
`;

const btnAdminLogin = document.getElementById("btnAdminLogin");
const adminEmailInput = document.getElementById("adminEmailInput");
const adminPassInput = document.getElementById("adminPassInput");
const btnAdminGoogleSignIn = document.getElementById("btnAdminGoogleSignIn");

// Google Sign-In handler
btnAdminGoogleSignIn?.addEventListener("click", async () => {
  const btn = btnAdminGoogleSignIn;
  const originalHTML = btn.innerHTML;
  try {
    btn.disabled = true;
    btn.innerHTML = '<span style="display:inline-block;width:16px;height:16px;border:2px solid var(--fg-dark);border-top-color:transparent;border-radius:50%;animation:spin 0.7s linear infinite;"></span> Signing in…';
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
    // onAuthStateChanged fires next and handles the admin verification + panel show
  } catch (err) {
    if (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request") return;
    if (err.code === "auth/account-exists-with-different-credential") {
      window.toast("This Google email is linked to a password account. Sign in with your email & password instead.", "error");
    } else if (err.code === "auth/unauthorized-domain") {
      window.toast("Google Sign-In is not authorized for this domain. Contact the administrator.", "error");
    } else {
      window.toast(err.message || `Google sign-in failed (${err.code || "unknown"}).`, "error");
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHTML;
  }
});

let currentAdmin = null;
let currentStats = null;
// H-20: previous snapshot for trend computation
let _prevStats = null;
let latestNodesData = null;
let membershipOverview = null;
let queuePage = 1;
let membershipApprovalPage = 1;
let activityPage = 1;
const ACTIVITY_PAGE_SIZE = 50;
let allRequests = [];
let allUsers = [];
let allAdminAuditEntries = [];
let activeUserStatusFilter = "";
let refreshHandle = null;
let lastRefreshAt = 0;
let dialogResolver = null;

function escapeHtml(value) {
  return String(value ?? "—").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[char]);
}

function formatNumber(value) {
  return Number.isFinite(value) ? value.toLocaleString() : "0";
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) {
    return "0B";
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }

  const digits = size >= 10 || index === 0 ? 0 : 1;
  return `${size.toFixed(digits)}${units[index]}`;
}

const fmtSize = formatBytes;

function formatStorageLimit(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) {
    return "—";
  }
  return `${(value / (1024 ** 3)).toFixed(1)}GB`;
}

function formatPlanPrice(plan = {}) {
  if (plan?.priceLabel) return plan.priceLabel;
  const monthlyPriceInr = Number(plan?.monthlyPriceInr);
  if (Number.isFinite(monthlyPriceInr) && monthlyPriceInr > 0) {
    return `Rs. ${Math.round(monthlyPriceInr)} / month`;
  }
  return "Discussion required";
}

function parsePercentValue(raw) {
  const numeric = Number.parseFloat(String(raw ?? "").replace(/[^\d.]+/g, ""));
  return Number.isFinite(numeric) ? Math.max(0, Math.min(numeric, 100)) : 0;
}

function formatRequestDate(timestamp) {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRelativeTime(timestamp) {
  if (!timestamp) return "Never";
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return "Never";

  const diffMs = Date.now() - value;
  const diffMin = Math.round(diffMs / 60000);
  if (diffMin <= 1) return "Just now";
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDay = Math.round(diffHr / 24);
  return `${diffDay} day${diffDay === 1 ? "" : "s"} ago`;
}

function normalizeStatus(status) {
  return String(status || "unknown").toLowerCase();
}

function getStatusBadgeClass(status) {
  switch (normalizeStatus(status)) {
    case "done":
      return "badge-green";
    case "converting":
    case "processing":
    case "peeking":
      return "badge-blue";
    case "queued":
    case "uploaded":
    case "peeked":
    case "review":
    case "pending":
      return "badge-orange";
    case "failed":
    case "error":
    case "cancelled":
    case "interrupted":
    case "suspended":
      return "badge-red";
    case "admin":
      return "badge-magenta";
    default:
      return "badge-ghost";
  }
}

function getRoleBadgeClass(role) {
  return String(role || "").toUpperCase() === "ADMIN" ? "badge-magenta" : "badge-ghost";
}

function getSubscriptionBadgeClass(subscription) {
  const normalized = String(subscription || "").toUpperCase();
  if (normalized === "ENTERPRISE") return "badge-magenta";
  if (normalized === "MAX") return "badge-green";
  if (normalized === "PRO") return "badge-blue";
  return "badge-ghost";
}

function getMembershipStateBadgeClass(status) {
  const normalized = String(status || "").toUpperCase();
  if (normalized === "ACTIVE") return "badge-green";
  if (normalized === "PENDING" || normalized === "DISCUSSION") return "badge-orange";
  if (normalized === "EXPIRED" || normalized === "DECLINED" || normalized === "CANCELLED") return "badge-red";
  return "badge-ghost";
}

function getRequestPercent(request) {
  return Math.max(0, Math.min(Number(request?.percent) || 0, 100));
}

function getRequestType(request) {
  return String(request?.jobType || "conversion").toUpperCase();
}

function getRequestJobId(request) {
  return request?.id ? request.id.slice(0, 8) : "UNKNOWN";
}

function getRequestUser(request) {
  return request?.uid ? request.uid.slice(0, 8) : "—";
}

function normalizeAdminRequestRecord(request = {}) {
  if (!request || typeof request !== "object") {
    return null;
  }

  const id = typeof request.id === "string" ? request.id.trim() : "";
  if (!id) {
    return null;
  }

  const status = typeof request.status === "string" && request.status.trim()
    ? request.status.trim()
    : Number(request.percent) >= 100
      ? "done"
      : request._isLive
        ? "queued"
        : "interrupted";
  const jobType = typeof request.jobType === "string" && request.jobType.trim()
    ? request.jobType.trim()
    : "conversion";
  const uid = typeof request.uid === "string" ? request.uid.trim() : "";
  const percent = Math.max(0, Math.min(Number(request.percent) || 0, 100));

  return {
    ...request,
    id,
    uid,
    status,
    jobType,
    percent,
  };
}

function getRequestFile(request) {
  return request?.outputFilename || request?.filename || "Untitled";
}

function canCancelRequest(request) {
  return CANCELLABLE_REQUEST_STATUSES.has(normalizeStatus(request?.status));
}

function canRestartRequest(request) {
  return RESTARTABLE_REQUEST_STATUSES.has(normalizeStatus(request?.status));
}

function canDeleteRequest(request) {
  return !ACTIVE_REQUEST_STATUSES.has(normalizeStatus(request?.status));
}

function getThemeToggleMarkup(theme) {
  return theme === "dark"
    ? '<i class="fa-solid fa-sun"></i>'
    : '<i class="fa-solid fa-moon"></i>';
}

function syncThemeProfile(theme = document.documentElement.getAttribute("data-theme") || "dark") {
  if (themeProfileValue) {
    themeProfileValue.textContent = theme === "dark" ? "Dark Mode" : "Light Mode";
  }
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("admin-theme", theme);
  const markup = getThemeToggleMarkup(theme);
  if (btnToggleTheme) btnToggleTheme.innerHTML = markup;
  const mobileThemeBtn = document.getElementById("btnToggleThemeMobile");
  if (mobileThemeBtn) mobileThemeBtn.innerHTML = markup;
  syncThemeProfile(theme);

  if (themeColorMeta) {
    themeColorMeta.setAttribute("content", THEME_META_COLORS[theme] || THEME_META_COLORS.dark);
  }
}

window.toast = (message, type = "info") => {
  const wrap = document.getElementById("toastWrap");
  if (!wrap) return;

  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = `[ ${String(type).toUpperCase()} ] ${message}`;
  wrap.appendChild(el);

  window.setTimeout(() => {
    el.style.opacity = "0";
    window.setTimeout(() => el.remove(), 400);
  }, 4000);
};

function closeDialog(result = false) {
  if (adminDialogLayer?.classList.contains("hidden")) {
    dialogResolver = null;
    return;
  }

  adminDialogLayer.classList.add("hidden");
  if (adminDialogBody) {
    adminDialogBody.innerHTML = "";
  }

  if (typeof dialogResolver === "function") {
    const resolve = dialogResolver;
    dialogResolver = null;
    resolve(Boolean(result));
  } else {
    dialogResolver = null;
  }
}

function showDialog({ eyebrow = "ADMIN_PANEL", title = "DETAILS", content = "", onMount } = {}) {
  if (!adminDialogLayer || !adminDialogBody || !adminDialogTitle || !adminDialogEyebrow) {
    return;
  }

  if (!adminDialogLayer.classList.contains("hidden")) {
    closeDialog(false);
  }

  adminDialogEyebrow.textContent = eyebrow;
  adminDialogTitle.textContent = title;
  adminDialogBody.innerHTML = content;
  adminDialogLayer.classList.remove("hidden");

  if (typeof onMount === "function") {
    onMount(adminDialogBody);
  }
}

function askConfirm({
  eyebrow = "System Action",
  title = "Confirm action",
  message = "Are you sure?",
  confirmLabel = "Confirm",
} = {}) {
  return new Promise(resolve => {
    dialogResolver = resolve;
    showDialog({
      eyebrow,
      title,
      content: `
        <div class="dialog-stack">
          <div class="dialog-note">${escapeHtml(message)}</div>
          <div class="dialog-actions">
            <button type="button" id="btnDialogCancel" class="btn btn-ghost">Cancel</button>
            <button type="button" id="btnDialogConfirm" class="btn btn-primary">${escapeHtml(confirmLabel)}</button>
          </div>
        </div>
      `,
      onMount(root) {
        root.querySelector("#btnDialogCancel")?.addEventListener("click", () => closeDialog(false));
        root.querySelector("#btnDialogConfirm")?.addEventListener("click", () => closeDialog(true));
      },
    });
  });
}

async function fetchAdminJSON(path, options = {}) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("Unauthorized.");
  }

  const token = await user.getIdToken();
  const headers = {
    ...(options.headers || {}),
    Authorization: `Bearer ${token}`,
  };

  let body = options.body;
  if (body && !(body instanceof FormData) && typeof body !== "string") {
    body = JSON.stringify(body);
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${CONFIG.API_BASE}${path}`, {
    ...options,
    headers,
    body,
  });

  if (!res.ok) {
    let message = `Request failed with status ${res.status}.`;
    try {
      const errData = await res.json();
      if (errData?.error) {
        message = errData.error;
      }
    } catch (_err) {
      // Ignore parsing failures.
    }
    throw new Error(message);
  }

  return res.json();
}

function getActivePageId() {
  return document.querySelector(".admin-page:not(.hidden)")?.id || "pageDashboard";
}

function updateOverviewStats(stats) {
  const safeSetText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  
  safeSetText("statActiveUsers", formatNumber(stats.activeUsers ?? 0));
  safeSetText("statTotalUsers", formatNumber(stats.totalUsers ?? 0));
  safeSetText("statQueuedRequests", formatNumber(stats.queuedJobs ?? 0));
  safeSetText("statProcessingRequests", formatNumber(stats.processingJobs ?? 0));
  safeSetText("statServerLoad", stats.serverLoad ?? "0.0%");
  safeSetText("statCpuCount", formatNumber(stats.cpuCount ?? 0));
  safeSetText("statRamUsage", stats.ramUsage ?? "0GB");
  safeSetText("statRamTotal", stats.ramTotal ?? "0GB");
  safeSetText("statRequestTotal", formatNumber(allRequests.length));
  safeSetText("statRequestLive", formatNumber(allRequests.filter(r => r._isLive).length));
  safeSetText("statRequestActive", formatNumber(allRequests.filter(r => ACTIVE_REQUEST_STATUSES.has(normalizeStatus(r.status))).length));
  safeSetText("statRequestFailed", formatNumber(allRequests.filter(r => FAILED_REQUEST_STATUSES.has(normalizeStatus(r.status))).length));
  safeSetText("statCompleted24h", formatNumber(stats.completedRequests ?? 0));
  safeSetText("statFailed24h", formatNumber(stats.failedRequests ?? 0));
}

function buildProgressMarkup(request) {
  const percent = getRequestPercent(request);
  return `
    <div class="progress-cell">
      <div class="prog-bar-bg compact-progress">
        <div class="prog-bar-fill admin-prog ${request?._isLive ? "active" : ""}" style="width:${percent}%"></div>
      </div>
      <span>${percent}%</span>
    </div>
  `;
}

function getQueueRequests() {
  const queueRequests = allRequests.filter(request => {
    const status = normalizeStatus(request.status);
    return ACTIVE_REQUEST_STATUSES.has(status);
  });
  return queueRequests.length > 0 ? queueRequests : allRequests.slice(0, 10);
}

function renderQueue() {
  if (!queueBody) return;

  const queueRequests = getQueueRequests();
  const pageCount = Math.max(Math.ceil(queueRequests.length / QUEUE_PAGE_SIZE), 1);
  queuePage = Math.min(queuePage, pageCount);

  const start = (queuePage - 1) * QUEUE_PAGE_SIZE;
  const end = start + QUEUE_PAGE_SIZE;
  const pageItems = queueRequests.slice(start, end);

  const queuePageInfo = document.getElementById("queuePageInfo");
  const btnPrevQueue = document.getElementById("btnPrevQueue");
  const btnNextQueue = document.getElementById("btnNextQueue");
  if (queuePageInfo) queuePageInfo.textContent = `Page ${queuePage} of ${pageCount}`;
  if (btnPrevQueue) btnPrevQueue.disabled = queuePage <= 1;
  if (btnNextQueue) btnNextQueue.disabled = end >= queueRequests.length;

  if (pageItems.length === 0) {
    queueBody.innerHTML = "<tr><td colspan='5' class='table-empty'>No active queue entries.</td></tr>";
    return;
  }

  queueBody.innerHTML = pageItems.map(request => `
    <tr>
      <td><code>${escapeHtml(getRequestJobId(request))}</code></td>
      <td><span class="mono-soft">${escapeHtml(getRequestUser(request))}</span></td>
      <td><span class="badge ${request?.jobType === "correction" ? "badge-magenta" : "badge-blue"}">${escapeHtml(getRequestType(request))}</span></td>
      <td><span class="badge ${getStatusBadgeClass(request?.status)}">${escapeHtml(String(request?.status || "unknown").toUpperCase())}</span></td>
      <td>${buildProgressMarkup(request)}</td>
    </tr>
  `).join("");
}

function renderAttentionQueue() {
  const list = document.getElementById("pendingApprovalsList");
  if (!list) return;

  const requestAttentionItems = allRequests
    .filter(request => ATTENTION_REQUEST_STATUSES.has(normalizeStatus(request.status)))
    .slice(0, 6);
  const membershipAttentionItems = Array.isArray(membershipOverview?.requests)
    ? membershipOverview.requests.filter(request => String(request.status || "").toUpperCase() === "PENDING").slice(0, 4)
    : [];

  if (requestAttentionItems.length === 0 && membershipAttentionItems.length === 0) {
    list.innerHTML = '<div class="empty-state">No items currently need admin attention.</div>';
    return;
  }

  const membershipMarkup = membershipAttentionItems.map(request => `
    <div class="approval-item">
      <div>
        <div class="approval-title">Membership / ${escapeHtml(request.requestedPlanId || "Plan")} / ${escapeHtml(request.fullName || request.email || request.uid || "User")}</div>
        <div class="approval-meta">${escapeHtml(request.phone || "No phone")} / ${escapeHtml(formatRequestDate(request.updatedAt || request.createdAt))}</div>
      </div>
      <span class="badge ${getMembershipStateBadgeClass(request.status)}">${escapeHtml(String(request.status || "PENDING").toUpperCase())}</span>
    </div>
  `).join("");

  const requestMarkup = requestAttentionItems.map(request => `
    <div class="approval-item">
      <div>
        <div class="approval-title">${escapeHtml(getRequestJobId(request))} / ${escapeHtml(getRequestType(request))}</div>
        <div class="approval-meta">${escapeHtml(formatRequestDate(request.updatedAt || request.timestamp))} / User ${escapeHtml(getRequestUser(request))}</div>
      </div>
      <span class="badge ${getStatusBadgeClass(request.status)}">${escapeHtml(String(request.status || "unknown").toUpperCase())}</span>
    </div>
  `).join("");

  list.innerHTML = `${membershipMarkup}${requestMarkup}`;
}

function renderRequestSummary() {
  const safeSetText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  
  safeSetText("statRequestTotal", formatNumber(allRequests.length));
  safeSetText("statRequestLive", formatNumber(allRequests.filter(request => Boolean(request._isLive)).length));
  safeSetText("statRequestActive", formatNumber(allRequests.filter(request => ACTIVE_REQUEST_STATUSES.has(normalizeStatus(request.status))).length));
  safeSetText("statRequestFailed", formatNumber(allRequests.filter(request => FAILED_REQUEST_STATUSES.has(normalizeStatus(request.status))).length));
  safeSetText("requestCount", formatNumber(allRequests.length));
}

function updateCoreTile() {
  const sysCores = currentStats?.cpuCount ?? 0;
  const nodes = latestNodesData?.nodes ?? [];
  const onlineNodes = nodes.filter(n => n.online && n.enabled);
  const remoteCores = onlineNodes.reduce((sum, n) => sum + ((n.capabilities?.cores) || 0), 0);
  const totalCores = sysCores + remoteCores;
  const usedJobs = onlineNodes.reduce((sum, n) => sum + (n.activeJobs || 0), 0);
  const localJobs = currentStats?.processingJobs ?? 0;
  const totalUsed = usedJobs + localJobs;
  const el = document.getElementById("statTotalCores");
  const sub = document.getElementById("statCoresSub");
  if (el) el.textContent = totalCores || "—";
  if (sub) sub.textContent = `Sys ${sysCores} · Remote ${remoteCores} · ${totalUsed} used`;
}

function renderDashboard() {
  if (!currentStats) return;
  updateCoreTile();

  const safeSetText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  const safeSetStyle = (id, prop, val) => { const el = document.getElementById(id); if (el) el.style[prop] = val; };
  
  const activeUsers = currentStats.activeUsers || 0;
  const totalUsers = currentStats.totalUsers || 0;
  const queued = currentStats.queuedJobs || 0;
  const processing = currentStats.processingJobs || 0;
  const completed = currentStats.completedRequests || 0;
  const failed = currentStats.failedRequests || 0;
  
  safeSetText("statActiveUsers", formatNumber(activeUsers));
  safeSetText("statTotalUsers", formatNumber(totalUsers));
  safeSetText("statQueuedRequests", formatNumber(queued));
  safeSetText("statProcessingRequests", formatNumber(processing));
  safeSetText("statCompleted24h", formatNumber(completed));
  safeSetText("statFailed24h", formatNumber(failed));
  // H-20: real trend badges — compare current snapshot to previous
  function trendText(curr, prev) {
    if (prev == null) return "—";
    const delta = curr - prev;
    const pct = prev === 0 ? (delta === 0 ? 0 : 100) : Math.round(Math.abs(delta) / prev * 100);
    return (delta >= 0 ? "+" : "−") + pct + "%";
  }
  safeSetText("statActiveUsersTrend", trendText(activeUsers, _prevStats?.activeUsers ?? null));
  safeSetText("statCompletedTrend", trendText(completed, _prevStats?.completedRequests ?? null));
  safeSetText("statFailedTrend", trendText(failed, _prevStats?.failedRequests ?? null));
  _prevStats = { activeUsers, completedRequests: completed, failedRequests: failed };
  
  safeSetText("footerActiveUsers", activeUsers);
  safeSetText("footerActiveJobs", processing);
  
  const pendingApprovals = currentStats.pendingApprovals || 0;
  safeSetText("footerPendingApprovals", pendingApprovals);
  safeSetText("alertCount", pendingApprovals);
  
  const cpu = currentStats.cpuUsage || 0;
  safeSetText("opsCpuValue", `${cpu.toFixed(1)}%`);
  safeSetStyle("opsCpuBar", "width", `${Math.min(cpu, 100)}%`);

  const ramUsed = currentStats.ramUsedBytes || 0;
  const ramTotal = currentStats.ramTotalBytes || 1;
  const ramPercent = (ramUsed / ramTotal) * 100;
  safeSetText("opsRamValue", `${formatBytes(ramUsed)} / ${formatBytes(ramTotal)} (${ramPercent.toFixed(0)}%)`);
  safeSetStyle("opsRamBar", "width", `${Math.min(ramPercent, 100)}%`);

  const storage = currentStats.storageUsedBytes || 0;
  const storageTotal = currentStats.storageTotalBytes || 0;
  const storagePct = storageTotal > 0 ? Math.min((storage / storageTotal) * 100, 100) : 0;
  safeSetText("opsStorageValue",
    storageTotal > 0
      ? `${formatBytes(storage)} / ${formatBytes(storageTotal)} (${storagePct.toFixed(0)}%)`
      : formatBytes(storage)
  );
  safeSetStyle("opsStorageBar", "width", `${storagePct.toFixed(1)}%`);

  const workers = currentStats.activeWorkers || 0;
  const localMax = currentStats.maxLocalWorkers || 2;
  const nodeMax = (latestNodesData?.nodes ?? [])
    .filter(n => n.online && n.enabled)
    .reduce((sum, n) => sum + (n.concurrency || 0), 0);
  const totalWorkerCap = localMax + nodeMax;
  const workerPct = totalWorkerCap > 0 ? (workers / totalWorkerCap) * 100 : 0;
  safeSetText("opsWorkersValue", `${workers} / ${totalWorkerCap}`);
  safeSetStyle("opsWorkersBar", "width", `${Math.min(workerPct, 100)}%`);
  
  renderAlertsList(pendingApprovals);
  renderQueue();
}

function renderAlertsList(count) {
  const list = document.getElementById("alertsList");
  if (!list) return;
  
  if (count === 0) {
    list.innerHTML = '<div class="empty-state small">No actions needed</div>';
    return;
  }
  
  let html = "";
  if (count > 0) {
    html += `
      <div class="alert-item">
        <div class="alert-icon"><i class="fa-solid fa-clock"></i></div>
        <div class="alert-content">
          <div class="alert-title">${count} Pending Membership Approval${count > 1 ? "s" : ""}</div>
          <div class="alert-meta">Review and process requests</div>
        </div>
      </div>
    `;
  }
  
  const failedCount = currentStats?.failedRequests || 0;
  if (failedCount > 0) {
    html += `
      <div class="alert-item critical">
        <div class="alert-icon"><i class="fa-solid fa-circle-exclamation"></i></div>
        <div class="alert-content">
          <div class="alert-title">${failedCount} Failed Request${failedCount > 1 ? "s" : ""}</div>
          <div class="alert-meta">Investigate and retry failed jobs</div>
        </div>
      </div>
    `;
  }
  
  const suspended = currentStats?.suspendedUsers || 0;
  if (suspended > 0) {
    html += `
      <div class="alert-item info">
        <div class="alert-icon"><i class="fa-solid fa-user-slash"></i></div>
        <div class="alert-content">
          <div class="alert-title">${suspended} Suspended User${suspended > 1 ? "s" : ""}</div>
          <div class="alert-meta">Review suspended accounts</div>
        </div>
      </div>
    `;
  }
  
  list.innerHTML = html;
}

function renderAnalytics() {
  document.getElementById("analyticsTotalRequests").textContent = formatNumber(allRequests.length);

  const successCount = allRequests.filter(r => normalizeStatus(r.status) === "done").length;
  const total = allRequests.length || 1;
  const rate = ((successCount / total) * 100).toFixed(1);
  document.getElementById("analyticsSuccessRate").textContent = `${rate}%`;

  const active = allUsers.filter(u => u.lastActiveAt).length;
  document.getElementById("analyticsActiveUsers").textContent = formatNumber(active);

  const newUsers = allUsers.filter(u => {
    const joined = new Date(u.createdAt);
    return (Date.now() - joined) < 7 * 24 * 60 * 60 * 1000;
  }).length;
  document.getElementById("analyticsNewUsers").textContent = formatNumber(newUsers);

  renderUserDistribution();
  renderTopUsers();
  renderRequestBreakdown();
}

function renderUserDistribution() {
  const chart = document.getElementById("userDistributionChart");
  if (!chart) return;
  const active = allUsers.filter(u => u.lastActiveAt).length;
  const inactive = allUsers.length - active;
  const newU = allUsers.filter(u => (Date.now() - new Date(u.createdAt)) < 7 * 24 * 60 * 60 * 1000).length;
  chart.innerHTML = [
    ["Total Users", allUsers.length, "var(--fg)"],
    ["Active", active, "var(--green)"],
    ["Inactive", inactive, "var(--yellow)"],
    ["New (7 days)", newU, "var(--admin-pink)"],
  ].map(([label, val, color]) => `
    <div class="analytics-dist-row">
      <span class="analytics-dist-label">${label}</span>
      <span class="analytics-dist-value" style="color:${color}">${formatNumber(val)}</span>
    </div>`).join("");
}

function renderRequestBreakdown() {
  const panel = document.getElementById("requestBreakdownPanel");
  if (!panel) return;
  const done = allRequests.filter(r => normalizeStatus(r.status) === "done").length;
  const failed = allRequests.filter(r => ["error", "failed"].includes(normalizeStatus(r.status))).length;
  const running = allRequests.filter(r => ["converting", "peeking", "queued"].includes(normalizeStatus(r.status))).length;
  const cancelled = allRequests.filter(r => normalizeStatus(r.status) === "cancelled").length;
  panel.innerHTML = [
    ["Completed", done, "var(--green)"],
    ["Failed", failed, "var(--red)"],
    ["Active / Queued", running, "var(--admin-pink)"],
    ["Cancelled", cancelled, "var(--yellow)"],
  ].map(([label, val, color]) => `
    <div class="analytics-dist-row">
      <span class="analytics-dist-label">${label}</span>
      <span class="analytics-dist-value" style="color:${color}">${formatNumber(val)}</span>
    </div>`).join("");
}

function renderTopUsers() {
  const list = document.getElementById("topUsersList");
  if (!list) return;
  const userRequests = {};
  allRequests.forEach(r => { if (r.uid) userRequests[r.uid] = (userRequests[r.uid] || 0) + 1; });
  const sorted = Object.entries(userRequests).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (sorted.length === 0) {
    list.innerHTML = '<tr><td colspan="4" class="table-empty-cell"><div class="empty-state-full"><i class="fa-solid fa-chart-simple"></i><p>No request data yet.</p></div></td></tr>';
    return;
  }
  list.innerHTML = sorted.map(([uid, count], i) => {
    const user = allUsers.find(u => u.uid === uid);
    const name = user?.profile?.fullName || user?.email?.split("@")[0] || uid.slice(0, 8);
    const plan = String(user?.subscription || "free").toLowerCase();
    return `<tr>
      <td style="text-align:center;color:var(--fg-dim)">${i + 1}</td>
      <td><span class="mono-soft">${escapeHtml(name)}</span></td>
      <td><span class="plan-badge plan-${plan}">${plan}</span></td>
      <td style="text-align:right;font-weight:700;font-family:'JetBrains Mono',monospace">${formatNumber(count)}</td>
    </tr>`;
  }).join("");
}

function buildActivityList() {
  const typeFilter = (document.getElementById("activityTypeFilter2") || document.getElementById("activityTypeFilter"))?.value || "";
  const levelFilter = document.getElementById("activityLevelFilter")?.value || "";
  const timeFilter = document.getElementById("activityTimeFilter")?.value || "all";
  const search = (document.getElementById("activitySearch")?.value || "").toLowerCase().trim();

  const cutoff = (() => {
    const n = Date.now();
    if (timeFilter === "1h") return n - 60 * 60 * 1000;
    if (timeFilter === "24h") return n - 24 * 60 * 60 * 1000;
    if (timeFilter === "7d") return n - 7 * 24 * 60 * 60 * 1000;
    return 0;
  })();

  const activities = [];

  allRequests.forEach(r => {
    const status = String(r.status || "").toLowerCase();
    let icon, activityLevel;
    if (status === "done") { icon = "fa-check-circle"; activityLevel = "success"; }
    else if (status === "error" || status === "failed") { icon = "fa-circle-xmark"; activityLevel = "error"; }
    else if (status === "queued" || status === "converting" || status === "peeking") { icon = "fa-spinner"; activityLevel = "info"; }
    else if (status === "cancelled") { icon = "fa-ban"; activityLevel = "warning"; }
    else { icon = "fa-folder-open"; activityLevel = "info"; }

    const user = allUsers?.find(u => u.uid === r.uid);
    const userName = user?.displayName || user?.email?.split("@")[0] || "Unknown";
    const time = r.updatedAt || r.timestamp || r.createdAt || 0;

    if (cutoff && time < cutoff) return;
    if (typeFilter && typeFilter !== "request") return;
    if (levelFilter && levelFilter !== activityLevel) return;
    if (search && !r.filename?.toLowerCase().includes(search) && !userName.toLowerCase().includes(search)) return;

    activities.push({
      type: "request",
      icon,
      level: activityLevel,
      status,
      title: r.filename || "Unknown file",
      jobId: r.id || "",
      userId: r.uid || "",
      userName,
      jobType: r.jobType || "conversion",
      size: r.size || r.totalSize || 0,
      time,
      duration: r.done ? Math.round((r.updatedAt - r.timestamp) / 1000) : null,
    });
  });

  // Admin audit entries
  if (!typeFilter || typeFilter === "admin") {
    const AUDIT_ICON_MAP = {
      "node.create": ["fa-plus-circle", "success"],
      "node.update": ["fa-pen",          "info"],
      "node.delete": ["fa-trash",        "error"],
      "node.policy.update": ["fa-sliders", "info"],
      "storage.cleanup": ["fa-broom",    "success"],
      "storage.policy.update": ["fa-database", "info"],
      "user.update": ["fa-user-pen",     "info"],
      "user.resources.update": ["fa-gauge", "info"],
      "job.cancel": ["fa-stop",          "warning"],
      "job.restart": ["fa-rotate-right", "info"],
      "job.delete": ["fa-trash",         "error"],
      "membership.plan.update": ["fa-id-card", "info"],
      "membership.config.update": ["fa-sliders", "info"],
      "membership.request.approve": ["fa-check-circle", "success"],
      "membership.request.decline": ["fa-circle-xmark", "error"],
      "membership.expire": ["fa-calendar-xmark", "warning"],
      "notify.broadcast": ["fa-bullhorn", "info"],
    };
    const AUDIT_LABELS = {
      "node.create": "Node enrolled",
      "node.update": "Node updated",
      "node.delete": "Node revoked",
      "node.policy.update": "Dispatch policy changed",
      "storage.cleanup": "Storage cleanup ran",
      "storage.policy.update": "Storage policy updated",
      "user.update": "User updated",
      "user.resources.update": "User quota updated",
      "job.cancel": "Job cancelled",
      "job.restart": "Job restarted",
      "job.delete": "Job deleted",
      "membership.plan.update": "Plan updated",
      "membership.config.update": "Membership config updated",
      "membership.request.approve": "Membership approved",
      "membership.request.decline": "Membership declined",
      "membership.expire": "Membership expired",
      "notify.broadcast": "Broadcast sent",
    };

    allAdminAuditEntries.forEach(e => {
      const [icon = "fa-shield-halved", level = "info"] = AUDIT_ICON_MAP[e.action] || [];
      const label = AUDIT_LABELS[e.action] || e.action;
      const actorName = e.email || e.uid || "Admin";
      const detailStr = Object.entries(e.details || {}).map(([k, v]) => `${k}: ${v}`).join(", ");
      const title = detailStr ? `${label} — ${detailStr}` : label;

      if (levelFilter && levelFilter !== level) return;
      if (cutoff && e.ts < cutoff) return;
      if (search && !title.toLowerCase().includes(search) && !actorName.toLowerCase().includes(search)) return;

      activities.push({
        type: "admin",
        icon,
        level,
        title,
        userName: actorName,
        time: e.ts || 0,
        jobId: "",
      });
    });
  }

  activities.sort((a, b) => b.time - a.time);
  return activities;
}

function renderActivityLog(resetPage = false) {
  const timeline = document.getElementById("activityTimeline");
  if (!timeline) return;

  if (resetPage) activityPage = 1;

  const activities = buildActivityList();
  const stats = { info: 0, success: 0, warning: 0, error: 0 };
  activities.forEach(a => { if (stats[a.level] !== undefined) stats[a.level]++; });

  document.getElementById("statInfoCount") && (document.getElementById("statInfoCount").textContent = stats.info);
  document.getElementById("statSuccessCount") && (document.getElementById("statSuccessCount").textContent = stats.success);
  document.getElementById("statWarningCount") && (document.getElementById("statWarningCount").textContent = stats.warning);
  document.getElementById("statErrorCount") && (document.getElementById("statErrorCount").textContent = stats.error);
  document.getElementById("activityCount") && (document.getElementById("activityCount").textContent = activities.length);

  if (activities.length === 0) {
    timeline.innerHTML = `
      <div class="empty-state">
        <i class="fa-solid fa-clock-rotate-left"></i>
        <p>No activity matches your filters</p>
      </div>
    `;
    return;
  }

  const totalPages = Math.ceil(activities.length / ACTIVITY_PAGE_SIZE);
  activityPage = Math.min(activityPage, totalPages);
  const slice = activities.slice((activityPage - 1) * ACTIVITY_PAGE_SIZE, activityPage * ACTIVITY_PAGE_SIZE);

  let html = "";
  slice.forEach(a => {
    const safeTitle = escapeHtml(a.title);
    const userLabel = a.userName ? `<span><i class="fa-solid fa-user"></i> ${escapeHtml(a.userName)}</span>` : "";

    if (a.type === "admin") {
      html += `
        <div class="activity-item activity-item-admin">
          <div class="activity-icon admin">
            <i class="fa-solid ${a.icon}"></i>
          </div>
          <div class="activity-content">
            <div class="activity-title">${safeTitle.length > 80 ? safeTitle.substring(0, 80) + "…" : safeTitle}</div>
            <div class="activity-meta">${userLabel}<span><i class="fa-solid fa-shield-halved"></i> admin action</span></div>
          </div>
          <div class="activity-time">${formatRelativeTime(a.time)}</div>
        </div>
      `;
    } else {
      const statusBadge = `<span class="activity-status-badge ${a.status}">${a.status}</span>`;
      const jobTypeLabel = a.jobType ? `<span><i class="fa-solid fa-gear"></i> ${escapeHtml(a.jobType)}</span>` : "";
      const sizeLabel = a.size ? `<span><i class="fa-solid fa-database"></i> ${fmtSize(a.size)}</span>` : "";
      const durationLabel = a.duration ? `<span><i class="fa-solid fa-stopwatch"></i> ${a.duration}s</span>` : "";
      html += `
        <div class="activity-item" onclick="showActivityDetail('${escapeHtml(a.jobId)}')">
          <div class="activity-icon ${a.level === "error" ? "error" : a.type}">
            <i class="fa-solid ${a.icon}"></i>
          </div>
          <div class="activity-content">
            <div class="activity-title">
              ${safeTitle.length > 60 ? safeTitle.substring(0, 60) + "…" : safeTitle}
              ${statusBadge}
            </div>
            <div class="activity-meta">${jobTypeLabel}${userLabel}${sizeLabel}${durationLabel}</div>
          </div>
          <div class="activity-time">${formatRelativeTime(a.time)}</div>
        </div>
      `;
    }
  });

  if (totalPages > 1) {
    html += `
      <div class="activity-pagination" style="display:flex;align-items:center;justify-content:center;gap:8px;padding:12px 0;">
        <button onclick="changeActivityPage(-1)" ${activityPage <= 1 ? "disabled" : ""} class="btn btn-ghost btn-sm">
          <i class="fa-solid fa-chevron-left"></i>
        </button>
        <span style="font-size:0.85em;opacity:0.7;">Page ${activityPage} of ${totalPages} &bull; ${activities.length} events</span>
        <button onclick="changeActivityPage(1)" ${activityPage >= totalPages ? "disabled" : ""} class="btn btn-ghost btn-sm">
          <i class="fa-solid fa-chevron-right"></i>
        </button>
      </div>
    `;
  }

  timeline.innerHTML = html;
}

window.changeActivityPage = function(delta) {
  activityPage = Math.max(1, activityPage + delta);
  renderActivityLog();
  document.getElementById("activityTimeline")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

// Show activity detail in sidebar
function showActivityDetail(jobId) {
  const request = allRequests.find(r => r.id === jobId);
  if (!request) return;

  const panel = document.getElementById("activityDetailPanel");
  const content = document.getElementById("activityDetailContent");

  if (!panel || !content) return;

  const user = allUsers?.find(u => u.uid === request.uid);
  const status = String(request.status || "").toLowerCase();

  content.innerHTML = `
    <div class="detail-row">
      <span class="detail-label">Status</span>
      <span class="detail-value"><span class="activity-status-badge ${status}">${status}</span></span>
    </div>
    <div class="detail-row">
      <span class="detail-label">File Name</span>
      <span class="detail-value">${escapeHtml(request.filename || "Unknown")}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Job ID</span>
      <span class="detail-value">${request.id?.slice(0, 12)}...</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">User</span>
      <span class="detail-value">${escapeHtml(user?.displayName || user?.email || "Unknown")}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Job Type</span>
      <span class="detail-value">${request.jobType || "conversion"}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Size</span>
      <span class="detail-value">${fmtSize(request.size || request.totalSize || 0)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Created</span>
      <span class="detail-value">${new Date(request.timestamp || request.createdAt || 0).toLocaleString()}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Updated</span>
      <span class="detail-value">${new Date(request.updatedAt || 0).toLocaleString()}</span>
    </div>
    ${request.errors?.length ? `
    <div class="detail-row" style="flex-direction: column; align-items: flex-start; gap: 8px;">
      <span class="detail-label">Errors</span>
      <span class="detail-value" style="color: var(--error);">${escapeHtml(request.errors.join(", "))}</span>
    </div>
    ` : ""}
  `;

  panel.classList.remove("hidden");
}
// H-19: expose for inline onclick attributes in ES module context
window.showActivityDetail = showActivityDetail;

function getFilteredRequests() {
  const query = requestSearch?.value.trim().toLowerCase() || "";
  const status = requestStatusFilter?.value || "";
  const type = requestTypeFilter?.value || "";
  const liveOnly = Boolean(requestLiveOnly?.checked);

  return allRequests.filter(request => {
    if (status && normalizeStatus(request.status) !== status) return false;
    if (type && String(request.jobType || "").toLowerCase() !== type) return false;
    if (liveOnly && !request._isLive) return false;

    if (!query) return true;

    const haystack = [
      request.id,
      request.uid,
      request.filename,
      request.outputFilename,
      request.status,
      request.jobType,
      request.mode,
    ].join(" ").toLowerCase();

    return haystack.includes(query);
  });
}

function buildRequestActions(request) {
  const actions = [
    `<button class="btn-icon" title="Inspect" data-request-action="inspect" data-job-id="${escapeHtml(request.id)}"><i class="fa-solid fa-eye"></i></button>`,
  ];

  if (canCancelRequest(request)) {
    actions.push(`<button class="btn-icon" title="Cancel" data-request-action="cancel" data-job-id="${escapeHtml(request.id)}"><i class="fa-solid fa-ban"></i></button>`);
  }

  if (canRestartRequest(request)) {
    actions.push(`<button class="btn-icon" title="Restart" data-request-action="restart" data-job-id="${escapeHtml(request.id)}"><i class="fa-solid fa-rotate-right"></i></button>`);
  }

  if (canDeleteRequest(request)) {
    actions.push(`<button class="btn-icon cancel" title="Delete" data-request-action="delete" data-job-id="${escapeHtml(request.id)}"><i class="fa-solid fa-trash"></i></button>`);
  }

  return `<div class="table-actions">${actions.join("")}</div>`;
}

function renderRequests() {
  if (!requestBody) return;

  const filteredRequests = getFilteredRequests();
  if (filteredRequests.length === 0) {
    requestBody.innerHTML = "<tr><td colspan='8' class='table-empty'>No requests match the current filters.</td></tr>";
    return;
  }

  requestBody.innerHTML = filteredRequests.map(request => `
    <tr>
      <td><code>${escapeHtml(getRequestJobId(request))}</code></td>
      <td><span class="mono-soft">${escapeHtml(getRequestUser(request))}</span></td>
      <td>
        <div class="cell-stack">
          <strong>${escapeHtml(getRequestFile(request))}</strong>
          <div class="request-file-cell">${escapeHtml(request.filename || "No upload source")} / ${escapeHtml(String(request.mode || "unknown").toUpperCase())}</div>
        </div>
      </td>
      <td><span class="badge ${request?.jobType === "correction" ? "badge-magenta" : "badge-blue"}">${escapeHtml(getRequestType(request))}</span></td>
      <td><span class="badge ${getStatusBadgeClass(request?.status)}">${escapeHtml(String(request?.status || "unknown").toUpperCase())}</span></td>
      <td>${buildProgressMarkup(request)}</td>
      <td>${escapeHtml(formatRequestDate(request.updatedAt || request.timestamp))}</td>
      <td>${buildRequestActions(request)}</td>
    </tr>
  `).join("");
}

async function ensureUsersLoaded(force = false) {
  if (!force && allUsers.length > 0) {
    return allUsers;
  }
  return loadUsers(force);
}

async function loadUsers(force = false) {
  if (!force && allUsers.length > 0) {
    renderUsers();
    return allUsers;
  }

  if (userBody && getActivePageId() === "pageUsers") {
    userBody.innerHTML = "<tr><td colspan='7' class='table-empty'>Loading user database...</td></tr>";
  }
  if (userCardsMobile && getActivePageId() === "pageUsers") {
    userCardsMobile.innerHTML = '<div class="empty-state">Loading user database...</div>';
  }

  try {
    const usersResp = await fetchAdminJSON("/api/admin/users");
    allUsers = Array.isArray(usersResp) ? usersResp : (usersResp?.users ?? []);
    renderUsers();
    renderSettingsOverview();
    renderSystemHealth();
    return allUsers;
  } catch (err) {
    if (userBody && getActivePageId() === "pageUsers") {
      userBody.innerHTML = `<tr><td colspan='7' class='table-empty table-empty-error'>${escapeHtml(err.message)}</td></tr>`;
      if (userCardsMobile) {
        userCardsMobile.innerHTML = `<div class="empty-state table-empty-error">${escapeHtml(err.message)}</div>`;
      }
    } else {
      window.toast(err.message || "Failed to load users.", "error");
    }
    throw err;
  }
}

const USER_STATUS_PILLS = [
  { key: "",          label: "All" },
  { key: "ACTIVE",    label: "Active" },
  { key: "EXPIRED",   label: "Expired" },
  { key: "SUSPENDED", label: "Suspended" },
  { key: "INACTIVE",  label: "Inactive" },
  { key: "PENDING",   label: "Pending" },
];

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function matchesUserStatusFilter(user, key) {
  if (!key) return true;
  const ms = String(user.membershipStatus || "NONE").toUpperCase();
  const st = String(user.status || "ACTIVE").toUpperCase();
  // Active = has a live paid membership
  if (key === "ACTIVE")    return ms === "ACTIVE";
  // Expired = membership ran out
  if (key === "EXPIRED")   return ms === "EXPIRED";
  // Suspended = admin suspended the account
  if (key === "SUSPENDED") return st === "SUSPENDED";
  // Pending = waiting for membership approval
  if (key === "PENDING")   return ms === "PENDING";
  // Inactive = has membership but hasn't logged in within last 30 days
  if (key === "INACTIVE") {
    if (ms === "NONE" || ms === "EXPIRED" || ms === "PENDING") return false;
    const lastActive = Number(user.lastActivityAt || 0);
    return lastActive === 0 || (Date.now() - lastActive) > THIRTY_DAYS_MS;
  }
  return true;
}

function renderUserStatusPills() {
  const container = document.getElementById("userStatusPills");
  if (!container) return;
  const html = USER_STATUS_PILLS.map(pill => {
    const count = pill.key === "" ? allUsers.length : allUsers.filter(u => matchesUserStatusFilter(u, pill.key)).length;
    const active = activeUserStatusFilter === pill.key;
    return `<button class="user-status-pill${active ? " active" : ""}" data-status-key="${escapeHtml(pill.key)}">
      ${escapeHtml(pill.label)}<span class="user-status-pill-count">${count}</span>
    </button>`;
  }).join("");
  container.innerHTML = html;
  container.querySelectorAll(".user-status-pill").forEach(btn => {
    btn.addEventListener("click", () => {
      activeUserStatusFilter = btn.dataset.statusKey || "";
      renderUserStatusPills();
      renderUsers();
    });
  });
}

function getFilteredUsers() {
  const query = userSearch?.value.trim().toLowerCase() || "";
  const role = userRoleFilter?.value || "";

  return allUsers.filter(user => {
    if (!matchesUserStatusFilter(user, activeUserStatusFilter)) return false;
    if (role && String(user.role || "").toUpperCase() !== role) return false;
    if (!query) return true;
    const haystack = [
      user.uid,
      user.displayName,
      user.email,
      user.subscription,
      user.status,
      user.membershipStatus,
      user.role,
      user.background,
    ].join(" ").toLowerCase();
    return haystack.includes(query);
  });
}

function buildUserActions(user) {
  const nextStatus = String(user.status || "").toUpperCase() === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
  const toggleIcon = nextStatus === "SUSPENDED" ? "fa-ban" : "fa-user-check";
  const toggleLabel = nextStatus === "SUSPENDED" ? "Suspend" : "Activate";

  return `
    <div class="table-actions">
      <button class="btn-icon" title="Inspect" data-user-action="inspect" data-uid="${escapeHtml(user.uid)}"><i class="fa-solid fa-eye"></i></button>
      <button class="btn-icon" title="Edit" data-user-action="edit" data-uid="${escapeHtml(user.uid)}"><i class="fa-solid fa-pen-to-square"></i></button>
      <button class="btn-icon ${nextStatus === "SUSPENDED" ? "cancel" : ""}" title="${toggleLabel}" data-user-action="toggle-status" data-next-status="${nextStatus}" data-uid="${escapeHtml(user.uid)}"><i class="fa-solid ${toggleIcon}"></i></button>
    </div>
  `;
}

function buildUserMobileActions(user) {
  const nextStatus = String(user.status || "").toUpperCase() === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
  const toggleLabel = nextStatus === "SUSPENDED" ? "SUSPEND_USER" : "ACTIVATE_USER";

  return `
    <button class="btn btn-ghost" type="button" data-user-action="inspect" data-uid="${escapeHtml(user.uid)}">Inspect</button>
    <button class="btn btn-ghost" type="button" data-user-action="edit" data-uid="${escapeHtml(user.uid)}">Edit</button>
    <button class="btn ${nextStatus === "SUSPENDED" ? "btn-danger-soft" : "btn-primary"}" type="button" data-user-action="toggle-status" data-next-status="${nextStatus}" data-uid="${escapeHtml(user.uid)}">${toggleLabel}</button>
  `;
}

function buildUserMobileCard(user) {
  const status = String(user.status || "ACTIVE").toUpperCase();
  const subscription = String(user.subscription || "NONE").toUpperCase();
  const role = String(user.role || "USER").toUpperCase();
  const quotaSummary = `${formatBytes(user.storageUsed || 0)} / ${formatStorageLimit(user.storageLimit)}`;
  const activitySummary = `ACTIVE ${formatNumber(user.activeRequests || 0)} / FAILED ${formatNumber(user.failedRequests || 0)}`;

  return `
    <details class="admin-mobile-card">
      <summary>
        <div class="admin-mobile-card-title">
          <strong>${escapeHtml(user.displayName || "User")}</strong>
          <span>${escapeHtml(user.email || "—")}</span>
        </div>
        <div class="stack-inline">
          <span class="badge ${getStatusBadgeClass(status)}">${escapeHtml(status)}</span>
          <span class="badge ${getSubscriptionBadgeClass(subscription)}">${escapeHtml(subscription)}</span>
        </div>
      </summary>
      <div class="admin-mobile-card-body">
        <div class="admin-mobile-card-grid">
          <div class="admin-mobile-card-stat">
            <span>User ID</span>
            <strong>${escapeHtml(user.uid || "—")}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Access</span>
            <strong>${escapeHtml(role)} / ${escapeHtml(subscription)}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Status</span>
            <strong>${escapeHtml(status)}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Quota</span>
            <strong>${escapeHtml(quotaSummary)}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Thread Limit</span>
            <strong>${escapeHtml(String(user.threadLimit || 4))}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Requests</span>
            <strong>${escapeHtml(formatNumber(user.requestCount || 0))} total</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Activity</span>
            <strong>${escapeHtml(activitySummary)}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Last Active</span>
            <strong>${escapeHtml(formatRelativeTime(user.lastActivityAt))}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Background</span>
            <strong>${escapeHtml(user.background || "No background set")}</strong>
          </div>
        </div>
        <div class="admin-mobile-card-footer">
          ${buildUserMobileActions(user)}
        </div>
      </div>
    </details>
  `;
}

function renderUsers() {
  renderUserStatusPills();
  if (!userBody) return;

  const filteredUsers = getFilteredUsers();
  if (filteredUsers.length === 0) {
    userBody.innerHTML = "<tr><td colspan='7' class='table-empty'>No users match the current search.</td></tr>";
    if (userCardsMobile) {
      userCardsMobile.innerHTML = '<div class="empty-state">No users match the current search.</div>';
    }
    return;
  }

  userBody.innerHTML = filteredUsers.map(user => `
    <tr>
      <td><code>${escapeHtml(user.uid.slice(0, 8))}...</code></td>
      <td>
        <div class="cell-stack">
          <div class="user-name">${escapeHtml(user.displayName || "User")}</div>
          <div class="mono-soft user-email">${escapeHtml(user.email || "—")}</div>
        </div>
      </td>
      <td>
        <div class="stack-inline">
          <span class="badge ${getRoleBadgeClass(user.role)}">${escapeHtml(String(user.role || "USER").toUpperCase())}</span>
          <span class="badge ${getSubscriptionBadgeClass(user.subscription)}">${escapeHtml(String(user.subscription || "NONE").toUpperCase())}</span>
        </div>
      </td>
      <td>
        <div class="cell-stack">
          <span class="badge ${getStatusBadgeClass(user.status)}">${escapeHtml(String(user.status || "ACTIVE").toUpperCase())}</span>
          <div class="quota-meta">${escapeHtml(`${user.membershipStatus || "NONE"} · ${user.background || "No background set"}`)}</div>
        </div>
      </td>
      <td>
        <div class="cell-stack">
          <strong>${escapeHtml(formatBytes(user.storageUsed || 0))} / ${escapeHtml(formatStorageLimit(user.storageLimit))}</strong>
          <div class="quota-meta">Threads ${escapeHtml(String(user.threadLimit || 4))}</div>
        </div>
      </td>
      <td>
        <div class="cell-stack">
          <strong>${escapeHtml(formatNumber(user.requestCount || 0))} total</strong>
          <div class="activity-meta">Active ${escapeHtml(formatNumber(user.activeRequests || 0))} / Failed ${escapeHtml(formatNumber(user.failedRequests || 0))} / ${escapeHtml(formatRelativeTime(user.lastActivityAt))}</div>
        </div>
      </td>
      <td>${buildUserActions(user)}</td>
    </tr>
  `).join("");

  if (userCardsMobile) {
    userCardsMobile.innerHTML = filteredUsers.map(buildUserMobileCard).join("");
  }
}

function getMembershipRequestById(requestId) {
  if (!requestId || !Array.isArray(membershipOverview?.requests)) return null;
  return membershipOverview.requests.find(request => request.id === requestId) || null;
}

function getMembershipUsersByFilter() {
  const activeUsers = Array.isArray(membershipOverview?.activeUsers) ? membershipOverview.activeUsers : [];
  const expiredUsers = Array.isArray(membershipOverview?.expiredUsers) ? membershipOverview.expiredUsers : [];
  const filter = String(membershipExpiryFilter?.value || "").toUpperCase();
  const nowTs = Date.now();
  const fiveDaysMs = 5 * 24 * 60 * 60 * 1000;

  const combinedUsers = [...activeUsers, ...expiredUsers].sort((a, b) => {
    const aTime = Number(a.membershipExpiresAt || a.lastActivityAt || 0);
    const bTime = Number(b.membershipExpiresAt || b.lastActivityAt || 0);
    return aTime - bTime;
  });

  if (filter === "ACTIVE") {
    return combinedUsers.filter(user => String(user.membershipStatus || "").toUpperCase() === "ACTIVE");
  }

  if (filter === "EXPIRED") {
    return combinedUsers.filter(user => String(user.membershipStatus || "").toUpperCase() === "EXPIRED");
  }

  if (filter === "EXPIRING_5") {
    return combinedUsers.filter(user => {
      const state = String(user.membershipStatus || "").toUpperCase();
      const expiresAt = Number(user.membershipExpiresAt || 0);
      return state === "ACTIVE" && expiresAt > nowTs && expiresAt <= nowTs + fiveDaysMs;
    });
  }

  return combinedUsers;
}

function getMembershipExpiryLabel(user) {
  const state = String(user.membershipStatus || "").toUpperCase();
  const expiresAt = Number(user.membershipExpiresAt || 0);
  if (!expiresAt) {
    return state === "ACTIVE" ? "No expiry recorded" : "No active expiry";
  }

  if (state === "EXPIRED" || expiresAt <= Date.now()) {
    return `Expired ${formatRelativeTime(expiresAt)}`;
  }

  const diffMs = expiresAt - Date.now();
  const diffDays = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  if (diffDays <= 5) {
    return `Expiring in ${diffDays} day${diffDays === 1 ? "" : "s"}`;
  }
  return `Expires ${formatRequestDate(expiresAt)}`;
}

function buildMembershipUserMobileCard(user) {
  const membershipState = String(user.membershipStatus || "NONE").toUpperCase();
  const allowanceCopy = `${formatStorageLimit(user.storageLimit)} / ${user.threadLimit || 0} thread${(user.threadLimit || 0) === 1 ? "" : "s"}`;

  return `
    <details class="admin-mobile-card membership-mobile-card">
      <summary>
        <div class="admin-mobile-card-title">
          <strong>${escapeHtml(user.displayName || user.email || user.uid || "User")}</strong>
          <span>${escapeHtml(user.membershipLabel || user.subscription || "Membership")} / ${escapeHtml(user.email || "—")}</span>
        </div>
        <div class="stack-inline">
          <span class="badge ${getMembershipStateBadgeClass(membershipState)}">${escapeHtml(membershipState)}</span>
        </div>
      </summary>
      <div class="admin-mobile-card-body">
        <div class="admin-mobile-card-grid">
          <div class="admin-mobile-card-stat">
            <span>Expiry</span>
            <strong>${escapeHtml(getMembershipExpiryLabel(user))}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Allowance</span>
            <strong>${escapeHtml(allowanceCopy)}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Phone</span>
            <strong>${escapeHtml(user.phone || "—")}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Requests</span>
            <strong>${escapeHtml(formatNumber(user.requestCount || 0))} total</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Last Active</span>
            <strong>${escapeHtml(formatRelativeTime(user.lastActivityAt))}</strong>
          </div>
          <div class="admin-mobile-card-stat">
            <span>Background</span>
            <strong>${escapeHtml(user.background || "No background set")}</strong>
          </div>
        </div>
        <div class="admin-mobile-card-footer">
          <button class="btn btn-ghost" type="button" data-user-action="inspect" data-uid="${escapeHtml(user.uid)}">Inspect User</button>
          ${membershipState === "ACTIVE"
            ? `<button class="btn btn-danger-soft" type="button" data-membership-action="expire-user" data-uid="${escapeHtml(user.uid)}">Expire Now</button>`
            : `<button class="btn btn-ghost" type="button" data-membership-action="approve-request" data-request-id="${escapeHtml(user.membershipRequestId || "")}" ${user.membershipRequestId ? "" : "disabled"}>Review Request</button>`}
        </div>
      </div>
    </details>
  `;
}

function renderMembershipConfigurations() {
  const plans = Array.isArray(membershipOverview?.plans) ? membershipOverview.plans : [];
  const config = membershipOverview?.config || {};

  const configHtml = `
    <div class="membership-meta-grid membership-config-grid">
      <div class="membership-meta-card">
        <span>Auth Gateway</span>
        <strong>${escapeHtml(config.authRoute || "Firebase")}</strong>
      </div>
      <div class="membership-meta-card">
        <span>Default Term</span>
        <strong>${escapeHtml(String(config.defaultTermDays || 30))} days</strong>
      </div>
      <div class="membership-meta-card membership-meta-card-wide">
        <span>Payment Link</span>
        <strong>${escapeHtml(config.paymentLink || "Not configured")}</strong>
      </div>
    </div>
  `;

  const PLAN_COLORS_TABLE = { FREE: "var(--green)", PRO: "var(--cyan)", MAX: "var(--magenta)", ENTERPRISE: "var(--yellow)", RESEARCHER: "var(--yellow)" };
  function fmtStorageAdmin(plan) {
    const gb = plan.storageLimitGb;
    if (gb === null || gb === undefined) return "Negotiated";
    return Number(gb) >= 1 ? `${gb} GB` : `${Math.round(Number(gb) * 1024)} MB`;
  }
  function fmtUploadAdmin(plan) {
    const mb = plan.uploadLimitMb;
    if (mb === null || mb === undefined) return "Negotiated";
    return Number(mb) >= 1024 ? `${(Number(mb) / 1024).toFixed(1)} GB` : `${mb} MB`;
  }

  let planHtml;
  if (plans.length === 0) {
    planHtml = '<div class="empty-state">No membership plans are configured yet.</div>';
  } else {
    const rowDefs = [
      { label: "Price",         fn: p => escapeHtml(formatPlanPrice(p)) },
      { label: "Cloud storage", fn: p => escapeHtml(fmtStorageAdmin(p)) },
      { label: "Threads",       fn: p => escapeHtml(Number.isFinite(Number(p.threadLimit)) && Number(p.threadLimit) > 0 ? String(p.threadLimit) : "Custom") },
      { label: "Max upload",    fn: p => escapeHtml(fmtUploadAdmin(p)) },
      { label: "Visibility",    fn: p => p.active === false ? '<span style="color:var(--admin-red)">Hidden</span>' : '<span style="color:var(--green)">Public</span>' },
      { label: "Approval",      fn: p => escapeHtml(p.discussionRequired ? "Discussion" : "Auto-approve") },
      { label: "Data sources",  fn: p => escapeHtml((p.allowedSources || ["upload"]).join(", ")) },
    ];

    const thBase = `padding: 12px 14px; font-size: 0.72rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; border-bottom: 1px solid var(--admin-border);`;
    const headerCols = plans.map(p => {
      const color = PLAN_COLORS_TABLE[p.id] || "var(--admin-fg)";
      return `<th style="${thBase} text-align:center; color:${color}; min-width:120px;">
        <div>${escapeHtml(p.id)}</div>
        <div style="margin-top:6px; display:flex; gap:6px; justify-content:center;">
          <button class="btn btn-ghost btn-xs" type="button" data-membership-action="edit-plan" data-plan-id="${escapeHtml(p.id)}" title="Edit">
            <i class="fa-solid fa-pen"></i>
          </button>
          ${p.id !== "FREE" ? `<button class="btn btn-danger-soft btn-xs" type="button" data-membership-action="delete-plan" data-plan-id="${escapeHtml(p.id)}" title="Delete">
            <i class="fa-solid fa-trash"></i>
          </button>` : ""}
        </div>
      </th>`;
    }).join("");

    const tdLabel = `padding: 11px 14px; font-size: 0.78rem; color: var(--fg-dim); border-bottom: 1px solid var(--admin-border);`;
    const tdVal   = `padding: 11px 14px; font-size: 0.82rem; text-align: center; border-bottom: 1px solid var(--admin-border);`;
    const rows = rowDefs.map((row, i) => {
      const isLast = i === rowDefs.length - 1;
      const lb = isLast ? tdLabel.replace("border-bottom: 1px solid var(--admin-border);", "border-bottom:none;") : tdLabel;
      const vb = isLast ? tdVal.replace("border-bottom: 1px solid var(--admin-border);", "border-bottom:none;") : tdVal;
      const vals = plans.map(p => `<td style="${vb}">${row.fn(p)}</td>`).join("");
      return `<tr><td style="${lb}">${escapeHtml(row.label)}</td>${vals}</tr>`;
    }).join("");

    planHtml = `<div style="overflow-x:auto;">
      <table style="width:100%; border-collapse:collapse; font-size:0.82rem;">
        <thead><tr>
          <th style="${thBase} text-align:left; color:var(--admin-fg-dim);">Feature</th>
          ${headerCols}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  // ── Enrollment stats strip (top of Plans tab) ────────────────────────────
  const enrollment = membershipOverview?.enrollmentByPlan || {};
  const enrollmentEl = document.getElementById("membershipEnrollmentStats");
  if (enrollmentEl) {
    if (plans.length === 0) {
      enrollmentEl.innerHTML = "";
    } else {
      const PLAN_COLORS = { FREE: "var(--green)", PRO: "var(--cyan)", MAX: "var(--magenta)", ENTERPRISE: "var(--yellow)", RESEARCHER: "var(--yellow)" };
      const chips = plans.map(plan => {
        const counts = enrollment[plan.id] || { total: 0, active: 0 };
        const color = PLAN_COLORS[plan.id] || "var(--admin-fg)";
        const tooltip = plan.id === "FREE"
          ? `Active = logged in within the last 30 days`
          : `Active = membership state ACTIVE`;
        return `
          <div class="enrollment-stat-chip" title="${escapeHtml(tooltip)}">
            <div class="enrollment-stat-plan" style="color:${color};">${escapeHtml(plan.id)}</div>
            <div class="enrollment-stat-ratio">
              <span class="enrollment-active">${counts.active}</span>
              <span class="enrollment-sep">/</span>
              <span class="enrollment-total">${counts.total}</span>
            </div>
            <div class="enrollment-stat-label">${plan.id === "FREE" ? "active (30d) / total" : "active / total"}</div>
          </div>`;
      }).join("");
      enrollmentEl.innerHTML = `<div class="enrollment-stats-row">${chips}</div>`;
    }
  }

  // Populate pageMemberships elements
  if (membershipConfigOverview) membershipConfigOverview.innerHTML = configHtml;
  if (membershipPlanGrid) membershipPlanGrid.innerHTML = planHtml;

  // Populate pageConfigs gateway overview only (plans live in Memberships page)
  const configsGatewayEl = document.getElementById("configsGatewayOverview");
  if (configsGatewayEl) configsGatewayEl.innerHTML = configHtml;
}

async function renderServerConfig() {
  const el = document.getElementById("serverConfigOverview");
  if (!el) return;
  try {
    const r = await fetchAdminJSON("/api/admin/system/health");
    const d = r;
    const uptimeFmt = (s) => {
      if (s < 60) return `${s}s`;
      if (s < 3600) return `${Math.floor(s/60)}m ${s%60}s`;
      const h = Math.floor(s/3600), m = Math.floor((s%3600)/60);
      return `${h}h ${m}m`;
    };
    const isOk = d.ok;
    const storageIsS3 = d.storage?.backend === "s3";
    el.innerHTML = `
      <div class="settings-status-hero ${isOk ? "ok" : "err"}">
        <span class="settings-status-dot"></span>
        <span>${isOk ? "● HEALTHY" : "● DEGRADED"} — ${escapeHtml(d.version || "v?")} · uptime ${uptimeFmt(d.uptime || 0)}</span>
      </div>

      <!-- 3×3 metric grid: row1=runtime, row2=live utilisation, row3=infra -->
      <div class="settings-metric-grid">

        <!-- Row 1: runtime info -->
        <div class="settings-metric">
          <span class="settings-metric-icon"><i class="fa-brands fa-node-js"></i></span>
          <span class="settings-metric-label">Node.js</span>
          <span class="settings-metric-value">${escapeHtml(d.node || "—")}</span>
        </div>
        <div class="settings-metric">
          <span class="settings-metric-icon"><i class="fa-brands fa-python"></i></span>
          <span class="settings-metric-label">Python</span>
          <span class="settings-metric-value">${escapeHtml((d.python || "—").replace("Python ", ""))}</span>
        </div>
        ${(() => {
          const heapUsed = d.memory?.heapUsedMB || 0;
          const rss = d.memory?.rssMB || 1;
          const heapPct = Math.min(Math.round((heapUsed / rss) * 100), 100);
          const heapColor = heapPct > 80 ? "var(--admin-red)" : heapPct > 55 ? "var(--admin-yellow)" : "var(--admin-green)";
          return `<div class="settings-metric srv-live-metric" style="--live-pct:${heapPct}%;--live-color:${heapColor}">
            <span class="settings-metric-icon"><i class="fa-solid fa-memory"></i></span>
            <span class="settings-metric-label">Heap / RSS</span>
            <span class="settings-metric-value" style="color:${heapColor}">${heapUsed} / ${rss} MB</span>
          </div>`;
        })()}

        <!-- Row 2: CPU (dynamic card), RAM (dynamic card), Nodes -->
        <div class="settings-metric srv-live-metric" id="srvCpuCard">
          <span class="settings-metric-icon"><i class="fa-solid fa-microchip"></i></span>
          <span class="settings-metric-label">CPU · ${escapeHtml(String(d.cores || "—"))} cores</span>
          <span class="settings-metric-value" id="srvCpuValue">—</span>
        </div>
        <div class="settings-metric srv-live-metric" id="srvRamCard">
          <span class="settings-metric-icon"><i class="fa-solid fa-server"></i></span>
          <span class="settings-metric-label">RAM</span>
          <span class="settings-metric-value" id="srvRamValue">—</span>
        </div>
        <div class="settings-metric">
          <span class="settings-metric-icon"><i class="fa-solid fa-circle-nodes"></i></span>
          <span class="settings-metric-label">Nodes</span>
          <span class="settings-metric-value" style="color:var(--admin-green)">Primary</span>
          <span class="settings-metric-sub">PID ${escapeHtml(String(d.pid || "—"))} · no cluster</span>
        </div>

        <!-- Row 3: storage, auth -->
        ${(() => {
          const sUsed  = d.storage?.usedBytes  || 0;
          const sTotal = d.storage?.totalBytes || 0;
          const sPct   = sTotal > 0 ? Math.min((sUsed / sTotal) * 100, 100) : 0;
          const sColor = sPct > 85 ? "var(--admin-red)" : sPct > 65 ? "var(--admin-yellow)" : "var(--admin-green)";
          const sLabel = storageIsS3
            ? (sTotal > 0 ? `${formatBytes(sUsed)} / ${formatBytes(sTotal)}` : "S3 / MinIO")
            : "Local Disk";
          const livePct = sTotal > 0 ? `style="--live-pct:${sPct.toFixed(0)}%;--live-color:${sColor}"` : "";
          return `<div class="settings-metric srv-live-metric" id="srvStorageCard" ${livePct}>
            <span class="settings-metric-icon"><i class="fa-brands fa-aws"></i></span>
            <span class="settings-metric-label">Storage</span>
            <span class="settings-metric-value" id="srvStorageValue" style="color:${sTotal > 0 ? sColor : "var(--admin-green)"}">${sLabel}</span>
          </div>`;
        })()}
        <div class="settings-metric">
          <span class="settings-metric-icon"><i class="fa-solid fa-shield-halved"></i></span>
          <span class="settings-metric-label">Auth</span>
          <span class="settings-metric-value" style="color:${d.authConfigured ? "var(--admin-green)" : "var(--admin-yellow)"}">${d.authConfigured ? "Firebase ✓" : "Not Ready"}</span>
        </div>
        <div class="settings-metric" style="opacity:0.35">
          <span class="settings-metric-icon"><i class="fa-solid fa-network-wired"></i></span>
          <span class="settings-metric-label">Cluster</span>
          <span class="settings-metric-value">N/A</span>
        </div>

      </div>

      ${storageIsS3 ? `<div class="srv-bucket-line"><i class="fa-solid fa-bucket"></i> ${escapeHtml(d.storage?.bucket || "")} @ ${escapeHtml(d.storage?.endpoint || "")}</div>` : ""}
    `;
  } catch {
    if (el) el.innerHTML = '<div class="settings-status-hero err"><span class="settings-status-dot"></span>Fetch failed — server unreachable</div>';
  }
}

// ── Service Health Dashboard ──────────────────────────────────────────────────
let _svcHealthInterval = null;

const SVC_META = [
  { key: "upload",     icon: "fa-file-zipper",  label: "Upload & Conversion",  desc: "IMDAA ZIP processing pipeline" },
  { key: "era5",       icon: "fa-cloud-sun",     label: "ERA5 Reanalysis",      desc: "Copernicus CDS download" },
  { key: "cmip6",      icon: "fa-earth-europe",  label: "CMIP6 Projections",    desc: "NASA NEX via Google Earth Engine" },
  { key: "aws",        icon: "fa-brands fa-aws", label: "AWS Open Data",        desc: "Public S3 climate datasets" },
  { key: "esgf",       icon: "fa-server",        label: "ESGF Federation",      desc: "CMIP/CORDEX distributed archive" },
  { key: "correction", icon: "fa-wand-magic-sparkles", label: "Correction Engine", desc: "Statistical correction pipeline" },
];

function buildSvcRow(meta, svc) {
  const s = svc?.status || "off";
  const statusLabel = s === "ok" ? "HEALTHY" : s === "warn" ? "DEGRADED" : s === "err" ? "ERROR" : "UNKNOWN";
  const valueColor = s === "ok" ? "var(--admin-green)" : s === "err" ? "var(--admin-red)" : s === "warn" ? "var(--admin-yellow)" : "var(--fg-dim)";
  return `
    <div class="settings-metric">
      <span class="settings-metric-icon"><i class="fa-solid ${meta.icon}"></i></span>
      <span class="settings-metric-label">${escapeHtml(meta.label)}</span>
      <span class="settings-metric-value" style="color:${valueColor}">${statusLabel}</span>
    </div>`;
}

async function renderServiceHealth() {
  const list = document.getElementById("svcHealthList");
  const label = document.getElementById("svcLastRefresh");
  if (!list) return;

  let data = null;
  try {
    const r = await fetchAdminJSON("/api/admin/services/health");
    data = r;
  } catch {
    list.innerHTML = `
      <div class="settings-status-hero err">
        <span class="settings-status-dot"></span>
        <span>● UNREACHABLE — health check failed</span>
      </div>`;
    return;
  }

  const t = data.checkedAt ? new Date(data.checkedAt) : new Date();
  const timeStr = `${t.getHours().toString().padStart(2,"0")}:${t.getMinutes().toString().padStart(2,"0")}:${t.getSeconds().toString().padStart(2,"0")}`;
  if (label) label.textContent = `checked ${timeStr}`;

  const svcs = data.services || {};
  const statuses = SVC_META.map(m => svcs[m.key]?.status || "off");
  const okCount = statuses.filter(s => s === "ok").length;
  const anyErr  = statuses.some(s => s === "err");
  const anyWarn = statuses.some(s => s === "warn");
  const heroStatus = (okCount === SVC_META.length) ? "ok" : anyErr ? "err" : "warn";
  const heroLabel  = heroStatus === "ok" ? "ALL SERVICES HEALTHY"
                   : heroStatus === "err" ? "SERVICE DEGRADED"
                   : "SERVICE DEGRADED";

  list.innerHTML = `
    <div class="settings-status-hero ${heroStatus}">
      <span class="settings-status-dot"></span>
      <span>● ${heroLabel} · ${okCount}/${SVC_META.length} operational · checked ${timeStr}</span>
    </div>
    <div class="settings-metric-grid">
      ${SVC_META.map(m => buildSvcRow(m, svcs[m.key])).join("")}
    </div>`;
}

function startServiceHealthPolling() {
  renderServiceHealth();
  if (_svcHealthInterval) clearInterval(_svcHealthInterval);
  _svcHealthInterval = setInterval(renderServiceHealth, 30_000);
}

const btnRefreshHealth = document.getElementById("btnRefreshHealth");
if (btnRefreshHealth) {
  btnRefreshHealth.addEventListener("click", () => {
    btnRefreshHealth.querySelector("i")?.classList.add("spinning");
    renderServiceHealth().finally(() => btnRefreshHealth.querySelector("i")?.classList.remove("spinning"));
  });
}

function renderMembershipAdmin() {
  const requests = Array.isArray(membershipOverview?.requests) ? membershipOverview.requests : [];
  const summary = membershipOverview?.summary || {};
  const activeUsers = Array.isArray(membershipOverview?.activeUsers) ? membershipOverview.activeUsers : [];
  const expiredUsers = Array.isArray(membershipOverview?.expiredUsers) ? membershipOverview.expiredUsers : [];
  const hasAutomation = false;

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  setText("statMembershipPending", formatNumber(summary.pending ?? 0));
  setText("statMembershipActive", formatNumber(summary.active ?? activeUsers.length));
  setText("statMembershipExpired", formatNumber(summary.expired ?? expiredUsers.length));
  const totalMembers = (summary.active ?? activeUsers.length) + (summary.expired ?? expiredUsers.length);
  setText("statMembershipTotal", formatNumber(totalMembers));
  
  let waStatus = "Not Set";
  if (hasAutomation) waStatus = "Automated";
  

  const pendingRequests = requests
    .filter(request => String(request.status || "").toUpperCase() === "PENDING")
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  // ── Approval Queue card: hide when empty, paginate when multiple ─────────
  const queueCard   = document.getElementById("approvalQueueCard");
  const approvalNav = document.getElementById("membershipApprovalNav");
  const btnPrev     = document.getElementById("btnApprovalPrev");
  const btnNext     = document.getElementById("btnApprovalNext");
  const pageInfo    = document.getElementById("membershipApprovalPageInfo");

  if (queueCard) queueCard.style.display = pendingRequests.length === 0 ? "none" : "";

  if (pendingRequests.length > 0 && membershipApprovalList) {
    // Clamp current index in case the queue shrank after an approve/decline
    if (typeof renderMembershipAdmin._idx !== "number") renderMembershipAdmin._idx = 0;
    renderMembershipAdmin._idx = Math.max(0, Math.min(renderMembershipAdmin._idx, pendingRequests.length - 1));

    const showCard = (idx) => {
      renderMembershipAdmin._idx = idx;
      const req = pendingRequests[idx];
      const total = pendingRequests.length;

      if (pageInfo) pageInfo.textContent = total > 1 ? `${idx + 1} of ${total}` : "";
      if (approvalNav) approvalNav.style.display = total > 1 ? "" : "none";
      if (btnPrev) btnPrev.disabled = idx === 0;
      if (btnNext) btnNext.disabled = idx === total - 1;

      membershipApprovalList.innerHTML = `
        <article class="approval-request-card" data-request-id="${escapeHtml(req.id)}">
          <div class="approval-card-top">
            <div class="approval-card-avatar"><i class="fa-solid fa-user"></i></div>
            <div class="approval-card-identity">
              <strong class="approval-card-name">${escapeHtml(req.fullName || req.email || req.uid || "User")}</strong>
              <span class="approval-card-email">${escapeHtml(req.email || "—")}</span>
              <span class="approval-card-plan badge badge-blue">${escapeHtml(req.requestedPlanLabel || req.requestedPlanId || "Membership")}</span>
            </div>
            <div class="approval-card-actions">
              <button class="approval-action-btn approval-approve" title="Approve" type="button"
                data-membership-action="approve-request" data-request-id="${escapeHtml(req.id)}">
                <i class="fa-solid fa-check"></i>
              </button>
              <button class="approval-action-btn approval-reject" title="Decline" type="button"
                data-membership-action="decline-request" data-request-id="${escapeHtml(req.id)}">
                <i class="fa-solid fa-xmark"></i>
              </button>
            </div>
          </div>
          <div class="approval-card-meta">
            <span><i class="fa-solid fa-phone"></i> ${escapeHtml(req.phone || "—")}</span>
            <span><i class="fa-solid fa-calendar"></i> ${escapeHtml(formatRequestDate(req.createdAt))}</span>
            <span><i class="fa-solid fa-hard-drive"></i> ${escapeHtml(req.requestedStorageLimitGb ? `${req.requestedStorageLimitGb} GB` : "Default")}</span>
          </div>
          <button class="approval-details-toggle" type="button" data-toggle-details="${escapeHtml(req.id)}">
            <i class="fa-solid fa-chevron-down"></i> View full request
          </button>
          <div class="approval-details-panel" id="approvalDetails_${escapeHtml(req.id)}" hidden>
            <div class="approval-details-grid">
              <div class="approval-detail-row">
                <span>Background</span>
                <p>${escapeHtml(req.background || "Not provided")}</p>
              </div>
              <div class="approval-detail-row">
                <span>Research Purpose</span>
                <p>${escapeHtml(req.purpose || "Not provided")}</p>
              </div>
              <div class="approval-details-meta-row">
                <div><span>Requested Storage</span><strong>${escapeHtml(req.requestedStorageLimitGb ? `${req.requestedStorageLimitGb} GB` : "Plan Default")}</strong></div>
                <div><span>Requested Threads</span><strong>${escapeHtml(Number.isFinite(Number(req.requestedThreadLimit)) && Number(req.requestedThreadLimit) > 0 ? String(req.requestedThreadLimit) : "Plan Default")}</strong></div>
                <div><span>Price</span><strong>${escapeHtml(req.priceLabel || "—")}</strong></div>
                <div><span>Request ID</span><strong style="font-size:0.7rem;">${escapeHtml(req.id)}</strong></div>
              </div>
            </div>
          </div>
        </article>`;

      membershipApprovalList.querySelector("[data-toggle-details]")?.addEventListener("click", (e) => {
        const btn = e.currentTarget;
        const panel = document.getElementById(`approvalDetails_${btn.dataset.toggleDetails}`);
        if (!panel) return;
        const open = !panel.hidden;
        panel.hidden = open;
        btn.querySelector("i").className = open ? "fa-solid fa-chevron-down" : "fa-solid fa-chevron-up";
        btn.innerHTML = btn.innerHTML.replace(/View full request|Hide details/, open ? "View full request" : "Hide details");
      });
    };

    // Wire nav buttons (replace old listeners by cloning)
    if (btnPrev) {
      const freshPrev = btnPrev.cloneNode(true);
      btnPrev.replaceWith(freshPrev);
      freshPrev.addEventListener("click", () => showCard(Math.max(0, renderMembershipAdmin._idx - 1)));
    }
    if (btnNext) {
      const freshNext = btnNext.cloneNode(true);
      btnNext.replaceWith(freshNext);
      freshNext.addEventListener("click", () => showCard(Math.min(pendingRequests.length - 1, renderMembershipAdmin._idx + 1)));
    }

    showCard(renderMembershipAdmin._idx);
  }

}

function renderSystemHealth() {
  const stats = currentStats || {};
  const _storageUsed = Number(stats.storageUsedBytes) || 0;
  const _storageTotal = Number(stats.storageTotalBytes) || 0;
  const storagePct = _storageTotal > 0 ? Math.max(0, Math.min((_storageUsed / _storageTotal) * 100, 100)) : 0;
  const cpuPct = parsePercentValue(stats.serverLoad);
  const ramPct = (() => {
    const used = Number.parseFloat(String(stats.ramUsage || "0").replace(/[^\d.]+/g, ""));
    const total = Number.parseFloat(String(stats.ramTotal || "0").replace(/[^\d.]+/g, ""));
    if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return 0;
    return Math.max(0, Math.min((used / total) * 100, 100));
  })();

  const cpuVal = stats.serverLoad || "0.0%";
  const ramVal = `${stats.ramUsage || "0GB"} / ${stats.ramTotal || "0GB"}`;
  
  document.getElementById("systemCpuValue") && (document.getElementById("systemCpuValue").textContent = cpuVal);
  document.getElementById("opsCpuValue") && (document.getElementById("opsCpuValue").textContent = cpuVal);
  document.getElementById("systemRamValue") && (document.getElementById("systemRamValue").textContent = ramVal);
  document.getElementById("opsRamValue") && (document.getElementById("opsRamValue").textContent = ramVal);

  // Update live tiles in Server Health card
  const srvCpuCard = document.getElementById("srvCpuCard");
  const srvRamCard = document.getElementById("srvRamCard");
  const srvCpuVal = document.getElementById("srvCpuValue");
  const srvRamVal = document.getElementById("srvRamValue");
  const cpuColor = cpuPct > 75 ? "var(--admin-red)" : cpuPct > 50 ? "var(--admin-yellow)" : "var(--admin-green)";
  const ramColor = ramPct > 80 ? "var(--admin-red)" : ramPct > 60 ? "var(--admin-yellow)" : "var(--admin-green)";
  if (srvCpuCard) { srvCpuCard.style.setProperty("--live-pct", `${cpuPct}%`); srvCpuCard.style.setProperty("--live-color", cpuColor); }
  if (srvRamCard) { srvRamCard.style.setProperty("--live-pct", `${ramPct}%`); srvRamCard.style.setProperty("--live-color", ramColor); }
  if (srvCpuVal) { srvCpuVal.textContent = cpuVal; srvCpuVal.style.color = cpuColor; }
  if (srvRamVal) { srvRamVal.textContent = ramVal; srvRamVal.style.color = ramColor; }
  // Storage live tile in Server Health card (only meaningful when total is known)
  const srvStorageCard = document.getElementById("srvStorageCard");
  const srvStorageVal  = document.getElementById("srvStorageValue");
  if (srvStorageCard && _storageTotal > 0) {
    const storageColor = storagePct > 85 ? "var(--admin-red)" : storagePct > 65 ? "var(--admin-yellow)" : "var(--admin-green)";
    srvStorageCard.style.setProperty("--live-pct", `${storagePct}%`);
    srvStorageCard.style.setProperty("--live-color", storageColor);
    if (srvStorageVal) { srvStorageVal.textContent = `${formatBytes(_storageUsed)} / ${formatBytes(_storageTotal)}`; srvStorageVal.style.color = storageColor; }
  }
  document.getElementById("systemWorkerValue") && (document.getElementById("systemWorkerValue").textContent = formatNumber(stats.processingJobs ?? 0));
  document.getElementById("opsWorkersValue") && (document.getElementById("opsWorkersValue").textContent = formatNumber(stats.activeWorkers ?? 0));
  // Storage — use byte-accurate fields; fall back to legacy GB string
  const storageVal = _storageTotal > 0
    ? `${formatBytes(_storageUsed)} / ${formatBytes(_storageTotal)} (${storagePct.toFixed(0)}%)`
    : formatBytes(_storageUsed);

  document.getElementById("systemStorageValue") && (document.getElementById("systemStorageValue").textContent = storageVal);
  document.getElementById("opsStorageValue") && (document.getElementById("opsStorageValue").textContent = storageVal);

  document.getElementById("systemCpuFill") && (document.getElementById("systemCpuFill").style.width = `${cpuPct}%`);
  document.getElementById("opsCpuBar") && (document.getElementById("opsCpuBar").style.width = `${cpuPct}%`);
  document.getElementById("systemRamFill") && (document.getElementById("systemRamFill").style.width = `${ramPct}%`);
  document.getElementById("opsRamBar") && (document.getElementById("opsRamBar").style.width = `${ramPct}%`);

  document.getElementById("systemDiskValue") && (document.getElementById("systemDiskValue").textContent = formatBytes(_storageUsed));
  document.getElementById("systemDiskFill") && (document.getElementById("systemDiskFill").style.width = `${storagePct}%`);

  const cpuChart = document.getElementById("cpuChart");
  if (cpuChart) {
    cpuChart.innerHTML = `
      <div class="telemetry-stack">
        <div class="telemetry-row">
          <div class="telemetry-label"><span>CPU_LOAD / ${escapeHtml(String(stats.cpuCount || 0))} CORES</span><strong>${escapeHtml(stats.serverLoad || "0.0%")}</strong></div>
          <div class="telemetry-meter"><div class="telemetry-fill ${cpuPct > 75 ? "warn" : "ok"}" style="width:${cpuPct}%"></div></div>
        </div>
        <div class="telemetry-row">
          <div class="telemetry-label"><span>RAM</span><strong>${escapeHtml(`${stats.ramUsage || "0GB"} / ${stats.ramTotal || "0GB"}`)}</strong></div>
          <div class="telemetry-meter"><div class="telemetry-fill ${ramPct > 80 ? "warn" : "ok"}" style="width:${ramPct}%"></div></div>
        </div>
        <div class="telemetry-row">
          <div class="telemetry-label"><span>S3 Data</span><strong>${escapeHtml(storageVal)}</strong></div>
          <div class="telemetry-meter"><div class="telemetry-fill ${storagePct > 75 ? "warn" : "ok"}" style="width:${storagePct}%"></div></div>
        </div>
      </div>
    `;
  }

  const statusMap = document.getElementById("systemRequestStatusMap");
  if (statusMap) {
    statusMap.innerHTML = [
      ["Active Pipeline", stats.activeRequests ?? 0],
      ["Failed / Stopped", stats.failedRequests ?? 0],
      ["Completed", stats.completedRequests ?? 0],
      ["Queued", stats.queuedJobs ?? 0],
    ].map(([label, value]) => `
      <div class="status-row">
        <span>${escapeHtml(label)}</span>
        <strong>${escapeHtml(formatNumber(value))}</strong>
      </div>
    `).join("");
  }

  const systemRefreshValue = document.getElementById("systemRefreshValue");
  if (systemRefreshValue) {
    systemRefreshValue.textContent = lastRefreshAt ? formatRequestDate(lastRefreshAt) : "NEVER";
  }
  const systemSuspendedValue = document.getElementById("systemSuspendedValue");
  if (systemSuspendedValue) {
    systemSuspendedValue.textContent = formatNumber(stats.suspendedUsers ?? 0);
  }
  const systemAdminUsersValue = document.getElementById("systemAdminUsersValue");
  if (systemAdminUsersValue) {
    systemAdminUsersValue.textContent = formatNumber(stats.adminUsers ?? 0);
  }
  const systemSubscriptionMixValue = document.getElementById("systemSubscriptionMixValue");
  if (systemSubscriptionMixValue) {
    systemSubscriptionMixValue.textContent = `Free: ${formatNumber(stats.noMembershipUsers ?? 0)}  ·  Pro: ${formatNumber(stats.proUsers ?? 0)}  ·  Max: ${formatNumber(stats.maxUsers ?? 0)}  ·  Ent: ${formatNumber(stats.enterpriseUsers ?? 0)}`;
  }
}

async function bootstrapModules() {
  if (!confirm("Re-scan the correction/ directory and register all scientific modules?")) return;
  try {
    const result = await fetchAdminJSON("/api/admin/bootstrap-modules", { method: "POST" });
    if (result.message) {
      window.toast("Modules bootstrapped: " + (result.registered?.length || 0), "success");
    } else {
      window.toast(result.error || "Bootstrap failed.", "error");
    }
  } catch (err) {
    window.toast("Bootstrap request failed.", "error");
  }
}

const btnBootstrap = document.getElementById("btnBootstrapModules");
if (btnBootstrap) {
  btnBootstrap.onclick = bootstrapModules;
}

function renderSettingsOverview() {
  const stats = currentStats || {};
  const quotaDefault = Number(stats.quotaDefault) || DEFAULT_STORAGE_LIMIT;
  const overrideCount = allUsers.filter(user => Number(user.storageLimit || 0) !== quotaDefault).length;
  const threadValues = allUsers.map(user => Number(user.threadLimit || 0)).filter(Number.isFinite);
  const uniqueThreadValues = Array.from(new Set(threadValues));
  const threadBaseline = uniqueThreadValues.length === 1 && uniqueThreadValues[0] > 0
    ? String(uniqueThreadValues[0])
    : "Mixed (default 4)";

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  setText("policyRoleGateValue", "Admin Role or Primary Email");
  setText("policySuspensionValue", "Active on API");
  setText("policyAdminUsersValue", formatNumber(stats.adminUsers ?? allUsers.filter(user => String(user.role || "").toUpperCase() === "ADMIN").length));
  setText("policySuspendedUsersValue", formatNumber(stats.suspendedUsers ?? allUsers.filter(user => String(user.status || "").toUpperCase() === "SUSPENDED").length));
  setText("policyQuotaDefaultValue", formatStorageLimit(quotaDefault));
  setText("policyQuotaOverridesValue", formatNumber(overrideCount));
  setText("policyThreadBaselineValue", threadBaseline);
  setText("policySubscriptionMixValue", `Free: ${formatNumber(stats.noMembershipUsers ?? allUsers.filter(user => String(user.subscription || "").toUpperCase() === "NONE").length)}  ·  Pro: ${formatNumber(stats.proUsers ?? allUsers.filter(user => String(user.subscription || "").toUpperCase() === "PRO").length)}  ·  Max: ${formatNumber(stats.maxUsers ?? allUsers.filter(user => String(user.subscription || "").toUpperCase() === "MAX").length)}  ·  Ent: ${formatNumber(stats.enterpriseUsers ?? allUsers.filter(user => String(user.subscription || "").toUpperCase() === "ENTERPRISE").length)}`);
  setText("policyRefreshValue", `Every ${Math.round(REFRESH_INTERVAL_MS / 1000)} seconds`);
  setText("policyRequestActionsValue", "View / Cancel / Restart / Delete");
  setText("policyCleanupValue", "Manual purge");
  syncThemeProfile();
}

async function refreshAdminDataBundle() {
  await Promise.all([loadOverviewData(), loadUsers(true)]);
  renderDashboard();
}

function openAddPlanDialog() {
  // Catalog IDs that exist on the server; existing configured ones can still be re-created
  const CATALOG_IDS = ["FREE", "PRO", "MAX", "ENT"];
  const existing = new Set((membershipOverview?.plans || []).map(p => p.id));
  const available = CATALOG_IDS.filter(id => !existing.has(id));

  if (available.length === 0) {
    window.toast("All catalog plans are already configured. Use Edit Plan to modify them.", "info");
    return;
  }

  showDialog({
    eyebrow: "NEW_PLAN",
    title: "Add Membership Plan",
    content: `
      <form id="addPlanForm" class="dialog-form">
        <div class="dialog-grid">
          <div class="dialog-field">
            <label for="newPlanId">PLAN_ID</label>
            <select id="newPlanId" class="tui-input">
              ${available.map(id => `<option value="${id}">${id}</option>`).join("")}
            </select>
            <small style="color:var(--fg-dark);font-size:0.62rem;">Catalog tier — determines which defaults apply.</small>
          </div>
          <div class="dialog-field">
            <label for="newPlanLabel">LABEL</label>
            <input id="newPlanLabel" class="tui-input" type="text" placeholder="e.g. Pro Membership">
          </div>
          <div class="dialog-field">
            <label for="newPlanHeadline">HEADLINE</label>
            <input id="newPlanHeadline" class="tui-input" type="text" placeholder="One-line marketing copy">
          </div>
          <div class="dialog-field">
            <label for="newPlanPrice">PRICE_LABEL</label>
            <input id="newPlanPrice" class="tui-input" type="text" placeholder="e.g. ₹499/mo">
          </div>
          <div class="dialog-field">
            <label for="newPlanMonthly">Price (INR)</label>
            <input id="newPlanMonthly" class="tui-input" type="number" min="0" step="100" placeholder="0 = free">
          </div>
          <div class="dialog-field">
            <label for="newPlanStorage">Storage (GB)</label>
            <input id="newPlanStorage" class="tui-input" type="number" min="0" step="0.5" placeholder="e.g. 10">
          </div>
          <div class="dialog-field">
            <label for="newPlanUpload">Upload Limit (MB)</label>
            <input id="newPlanUpload" class="tui-input" type="number" min="0" step="50" placeholder="e.g. 2000">
          </div>
          <div class="dialog-field">
            <label for="newPlanThreads">Thread Limit</label>
            <input id="newPlanThreads" class="tui-input" type="number" min="1" max="32" step="1" placeholder="e.g. 4">
          </div>
          <div class="dialog-field">
            <label for="newPlanActive">PUBLIC_STATUS</label>
            <select id="newPlanActive" class="tui-input">
              <option value="true">VISIBLE</option>
              <option value="false">HIDDEN</option>
            </select>
          </div>
          <div class="dialog-field">
            <label for="newPlanDiscussion">APPROVAL_FLOW</label>
            <select id="newPlanDiscussion" class="tui-input">
              <option value="false">STANDARD_APPROVAL</option>
              <option value="true">DISCUSSION_REQUIRED</option>
            </select>
          </div>
          <div class="dialog-field dialog-wide">
            <label for="newPlanDescription">DESCRIPTION</label>
            <textarea id="newPlanDescription" class="tui-input" rows="4" placeholder="Public plan description shown on the pricing page…"></textarea>
          </div>
          <div class="dialog-field dialog-wide">
            <label>Data Sources</label>
            <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:4px;">
              <label style="display:flex;align-items:center;gap:4px;font-size:0.75rem;cursor:default;opacity:0.6;"><input type="checkbox" checked disabled> Upload (always)</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:0.75rem;cursor:pointer;"><input type="checkbox" id="newPlanSrcEra5"> ERA5</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:0.75rem;cursor:pointer;"><input type="checkbox" id="newPlanSrcCmip6"> CMIP6</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:0.75rem;cursor:pointer;"><input type="checkbox" id="newPlanSrcAws"> AWS Open Data</label>
              <label style="display:flex;align-items:center;gap:4px;font-size:0.75rem;cursor:pointer;"><input type="checkbox" id="newPlanSrcEsgf"> ESGF</label>
            </div>
          </div>
        </div>
        <div class="dialog-actions">
          <button type="button" id="btnAddPlanCancel" class="btn btn-ghost">Cancel</button>
          <button type="submit" id="btnAddPlanSave" class="btn btn-primary">Create Plan</button>
        </div>
      </form>
    `,
    onMount(root) {
      root.querySelector("#btnAddPlanCancel")?.addEventListener("click", () => closeDialog(false));
      root.querySelector("#addPlanForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        const saveBtn = root.querySelector("#btnAddPlanSave");
        try {
          setActionBusy(saveBtn, true);
          const planId = root.querySelector("#newPlanId")?.value;
          const storageGb  = Number(root.querySelector("#newPlanStorage")?.value  || 0);
          const uploadMb   = Number(root.querySelector("#newPlanUpload")?.value   || 0);
          const threads    = Number(root.querySelector("#newPlanThreads")?.value  || 0);
          const priceInr   = Number(root.querySelector("#newPlanMonthly")?.value  || 0);
          const allowedSources = ["upload"];
          if (root.querySelector("#newPlanSrcEra5")?.checked)  allowedSources.push("era5");
          if (root.querySelector("#newPlanSrcCmip6")?.checked) allowedSources.push("cmip6");
          if (root.querySelector("#newPlanSrcAws")?.checked)   allowedSources.push("aws");
          if (root.querySelector("#newPlanSrcEsgf")?.checked)  allowedSources.push("esgf");
          await fetchAdminJSON(`/api/admin/membership/plans/${encodeURIComponent(planId)}`, {
            method: "PUT",
            body: {
              label:             root.querySelector("#newPlanLabel")?.value.trim() || planId,
              headline:          root.querySelector("#newPlanHeadline")?.value.trim() || "",
              description:       root.querySelector("#newPlanDescription")?.value.trim() || "",
              priceLabel:        root.querySelector("#newPlanPrice")?.value.trim() || "",
              monthlyPriceInr:   priceInr  > 0 ? priceInr  : null,
              storageLimit:      storageGb > 0 ? Math.round(storageGb * (1024 ** 3)) : null,
              uploadLimit:       uploadMb  > 0 ? Math.round(uploadMb  * (1024 ** 2)) : null,
              threadLimit:       threads   > 0 ? threads   : null,
              active:            root.querySelector("#newPlanActive")?.value !== "false",
              discussionRequired:root.querySelector("#newPlanDiscussion")?.value === "true",
              allowedSources,
              sourceLimits: {},
            },
          });
          closeDialog(false);
          window.toast(`Plan ${planId} created.`, "success");
          await loadOverviewData();
        } catch (err) {
          window.toast(err.message || "Failed to create plan.", "error");
        } finally {
          setActionBusy(saveBtn, false);
        }
      });
    },
  });
}

async function openMembershipPlanEditor(planId) {
  const plan = Array.isArray(membershipOverview?.plans)
    ? membershipOverview.plans.find(entry => entry.id === planId)
    : null;
  if (!plan) {
    window.toast("Membership plan not found.", "error");
    return;
  }

  showDialog({
    eyebrow: "MEMBERSHIP_PLAN_EDITOR",
    title: `Edit ${plan.label || plan.id}`,
    content: `
      <form id="membershipPlanForm" class="dialog-form">
        <div class="dialog-grid">
          <div class="dialog-field">
            <label for="planLabelInput">LABEL</label>
            <input id="planLabelInput" class="tui-input" type="text" value="${escapeHtml(plan.label || "")}">
          </div>
          <div class="dialog-field">
            <label for="planHeadlineInput">HEADLINE</label>
            <input id="planHeadlineInput" class="tui-input" type="text" value="${escapeHtml(plan.headline || "")}">
          </div>
          <div class="dialog-field">
            <label for="planPriceInput">PRICE_LABEL</label>
            <input id="planPriceInput" class="tui-input" type="text" value="${escapeHtml(plan.priceLabel || "")}">
          </div>
          <div class="dialog-field">
            <label for="planMonthlyPriceInput">Price (INR)</label>
            <input id="planMonthlyPriceInput" class="tui-input" type="number" min="0" step="100" value="${escapeHtml(String(plan.monthlyPriceInr ?? ""))}">
          </div>
          <div class="dialog-field">
            <label for="planStorageInput">Storage (GB)</label>
            <input id="planStorageInput" class="tui-input" type="number" min="0" step="0.5" value="${escapeHtml(String(plan.storageLimitGb ?? ""))}">
          </div>
          <div class="dialog-field">
            <label for="planUploadInput">Upload Limit (MB)</label>
            <input id="planUploadInput" class="tui-input" type="number" min="0" step="50" value="${escapeHtml(String(plan.uploadLimitMb ?? ""))}">
            <small style="color: var(--fg-dark); font-size: 0.62rem;">Max size of a single upload. Blank = plan default.</small>
          </div>
          <div class="dialog-field">
            <label for="planThreadInput">Thread Limit</label>
            <input id="planThreadInput" class="tui-input" type="number" min="0" max="32" step="1" value="${escapeHtml(String(plan.threadLimit ?? ""))}">
          </div>
          <div class="dialog-field">
            <label for="planActiveInput">PUBLIC_STATUS</label>
            <select id="planActiveInput" class="tui-input">
              <option value="true" ${plan.active === false ? "" : "selected"}>VISIBLE</option>
              <option value="false" ${plan.active === false ? "selected" : ""}>HIDDEN</option>
            </select>
          </div>
          <div class="dialog-field">
            <label for="planDiscussionInput">APPROVAL_FLOW</label>
            <select id="planDiscussionInput" class="tui-input">
              <option value="false" ${plan.discussionRequired ? "" : "selected"}>STANDARD_APPROVAL</option>
              <option value="true" ${plan.discussionRequired ? "selected" : ""}>DISCUSSION_REQUIRED</option>
            </select>
          </div>
          <div class="dialog-field dialog-wide">
            <label for="planDescriptionInput">DESCRIPTION</label>
            <textarea id="planDescriptionInput" class="tui-input" rows="5">${escapeHtml(plan.description || "")}</textarea>
          </div>
          <div class="dialog-field dialog-wide">
            <label>Data Sources</label>
            <div style="display:flex; gap:16px; flex-wrap:wrap; margin-top:4px;">
              <label style="display:flex; align-items:center; gap:4px; font-size:0.75rem; cursor:default; opacity:0.6;">
                <input type="checkbox" checked disabled> Upload (always)
              </label>
              <label style="display:flex; align-items:center; gap:4px; font-size:0.75rem; cursor:pointer;">
                <input type="checkbox" id="planSourceEra5" ${(plan.allowedSources || []).includes("era5") ? "checked" : ""}> ERA5
              </label>
              <label style="display:flex; align-items:center; gap:4px; font-size:0.75rem; cursor:pointer;">
                <input type="checkbox" id="planSourceCmip6" ${(plan.allowedSources || []).includes("cmip6") ? "checked" : ""}> CMIP6
              </label>
              <label style="display:flex; align-items:center; gap:4px; font-size:0.75rem; cursor:pointer;">
                <input type="checkbox" id="planSourceAws" ${(plan.allowedSources || []).includes("aws") ? "checked" : ""}> AWS Open Data
              </label>
              <label style="display:flex; align-items:center; gap:4px; font-size:0.75rem; cursor:pointer;">
                <input type="checkbox" id="planSourceEsgf" ${(plan.allowedSources || []).includes("esgf") ? "checked" : ""}> ESGF
              </label>
            </div>
          </div>
          <div class="dialog-field" id="planLimitEra5Wrap" style="${(plan.allowedSources || []).includes("era5") ? "" : "display:none"}">
            <label for="planLimitEra5Years">ERA5 Max Years</label>
            <input id="planLimitEra5Years" class="tui-input" type="number" min="1" max="100" step="1" value="${escapeHtml(String(plan.sourceLimits?.era5?.maxYears ?? ""))}">
            <small style="color:var(--fg-dark); font-size:0.62rem;">Blank = unlimited</small>
          </div>
          <div class="dialog-field" id="planLimitCmip6Wrap" style="${(plan.allowedSources || []).includes("cmip6") ? "" : "display:none"}">
            <label for="planLimitCmip6Models">CMIP6 Max Models</label>
            <input id="planLimitCmip6Models" class="tui-input" type="number" min="1" max="50" step="1" value="${escapeHtml(String(plan.sourceLimits?.cmip6?.maxModels ?? ""))}">
            <small style="color:var(--fg-dark); font-size:0.62rem;">Blank = unlimited</small>
          </div>
        </div>
        <div class="dialog-actions">
          <button type="button" id="btnMembershipPlanCancel" class="btn btn-ghost">Cancel</button>
          <button type="submit" id="btnMembershipPlanSave" class="btn btn-primary">Save Plan</button>
        </div>
      </form>
    `,
    onMount(root) {
      root.querySelector("#btnMembershipPlanCancel")?.addEventListener("click", () => closeDialog(false));
      const era5Cb = root.querySelector("#planSourceEra5");
      const cmip6Cb = root.querySelector("#planSourceCmip6");
      const era5Wrap = root.querySelector("#planLimitEra5Wrap");
      const cmip6Wrap = root.querySelector("#planLimitCmip6Wrap");
      era5Cb?.addEventListener("change", () => { if (era5Wrap) era5Wrap.style.display = era5Cb.checked ? "" : "none"; });
      cmip6Cb?.addEventListener("change", () => { if (cmip6Wrap) cmip6Wrap.style.display = cmip6Cb.checked ? "" : "none"; });
      root.querySelector("#membershipPlanForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        const saveButton = root.querySelector("#btnMembershipPlanSave");
        try {
          setActionBusy(saveButton, true);
          const storageGb = Number(root.querySelector("#planStorageInput")?.value || 0);
          const uploadMb = Number(root.querySelector("#planUploadInput")?.value || 0);
          const threadLimit = Number(root.querySelector("#planThreadInput")?.value || 0);
          const monthlyPriceInr = Number(root.querySelector("#planMonthlyPriceInput")?.value || 0);
          const allowedSources = ["upload"];
          if (root.querySelector("#planSourceEra5")?.checked) allowedSources.push("era5");
          if (root.querySelector("#planSourceCmip6")?.checked) allowedSources.push("cmip6");
          if (root.querySelector("#planSourceAws")?.checked) allowedSources.push("aws");
          if (root.querySelector("#planSourceEsgf")?.checked) allowedSources.push("esgf");
          const sourceLimits = {};
          const era5MaxYears = Number(root.querySelector("#planLimitEra5Years")?.value || 0);
          if (era5MaxYears > 0) sourceLimits.era5 = { maxYears: era5MaxYears };
          const cmip6MaxModels = Number(root.querySelector("#planLimitCmip6Models")?.value || 0);
          if (cmip6MaxModels > 0) sourceLimits.cmip6 = { maxModels: cmip6MaxModels };
          await fetchAdminJSON(`/api/admin/membership/plans/${encodeURIComponent(plan.id)}`, {
            method: "PUT",
            body: {
              label: root.querySelector("#planLabelInput")?.value.trim() || plan.label,
              headline: root.querySelector("#planHeadlineInput")?.value.trim() || "",
              description: root.querySelector("#planDescriptionInput")?.value.trim() || "",
              priceLabel: root.querySelector("#planPriceInput")?.value.trim() || "",
              monthlyPriceInr: monthlyPriceInr > 0 ? monthlyPriceInr : null,
              storageLimit: storageGb > 0 ? Math.round(storageGb * (1024 ** 3)) : null,
              uploadLimit: uploadMb > 0 ? Math.round(uploadMb * (1024 ** 2)) : null,
              threadLimit: threadLimit > 0 ? threadLimit : null,
              active: root.querySelector("#planActiveInput")?.value !== "false",
              discussionRequired: root.querySelector("#planDiscussionInput")?.value === "true",
              allowedSources,
              sourceLimits,
            },
          });
          closeDialog(false);
          window.toast("Membership plan updated.", "success");
          await loadOverviewData();
        } catch (err) {
          window.toast(err.message || "Failed to update membership plan.", "error");
        } finally {
          setActionBusy(saveButton, false);
        }
      });
    },
  });
}

async function openMembershipConfigEditor() {
  const config = membershipOverview?.config || {};
  showDialog({
    eyebrow: "MEMBERSHIP_GATEWAY",
    title: "Edit membership approval gateway",
    content: `
      <form id="membershipConfigForm" class="dialog-form">
        <div class="dialog-grid">
          <div class="dialog-field">
          </div>
          <div class="dialog-field">
            <label for="membershipTermInput">Default Term (Days)</label>
            <input id="membershipTermInput" class="tui-input" type="number" min="1" max="3650" step="1" value="${escapeHtml(String(config.defaultTermDays || 30))}">
          </div>
          <div class="dialog-field dialog-field-wide">
            <label for="paymentLinkInput">PAYMENT_LINK (URL)</label>
            <input id="paymentLinkInput" class="tui-input" type="url" value="${escapeHtml(String(config.paymentLink || ""))}" placeholder="https://buy.stripe.com/...">
          </div>
        </div>
        <div class="dialog-note">The Payment Link is displayed to users in the setup wizard after they select a plan.</div>
        <div class="dialog-actions">
          <button type="button" id="btnMembershipConfigCancel" class="btn btn-ghost">Cancel</button>
          <button type="submit" id="btnMembershipConfigSave" class="btn btn-primary">Save Settings</button>
        </div>
      </form>
    `,
    onMount(root) {
      root.querySelector("#btnMembershipConfigCancel")?.addEventListener("click", () => closeDialog(false));

      root.querySelector("#btnMembershipConfigTest")?.addEventListener("click", async () => {
        const testBtn = root.querySelector("#btnMembershipConfigTest");

        if (!phoneId || !token || !adminPhone) {
          window.toast("Please fill all fields to test.", "error");
          return;
        }

        try {
          setActionBusy(testBtn, true);
          const result = await fetch("/api/admin/membership/config/test", {
            method: "POST",
            body: JSON.stringify({ phoneId, token, adminPhone }),
          });

          if (result.ok) {
            window.toast("Test successful!", "success");
          }
        } catch (err) {
          window.toast(`Test Failed: ${err.message}`, "error");
        } finally {
          setActionBusy(testBtn, false);
          if (testBtn) testBtn.textContent = "TEST_CONNECTIVITY";
        }
      });

      root.querySelector("#membershipConfigForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        const saveButton = root.querySelector("#btnMembershipConfigSave");
        try {
          setActionBusy(saveButton, true);
          await fetchAdminJSON("/api/admin/membership/config", {
            method: "PUT",
            body: {
              defaultTermDays: Number(root.querySelector("#membershipTermInput")?.value || 30),
              paymentLink: root.querySelector("#paymentLinkInput")?.value.trim() || "",
            },
          });
          closeDialog(false);
          window.toast("Membership gateway updated.", "success");
          await loadOverviewData();
        } catch (err) {
          window.toast(err.message || "Failed to update membership gateway.", "error");
        } finally {
          setActionBusy(saveButton, false);
        }
      });
    },
  });
}

async function openMembershipApprovalDialog(requestId) {
  const request = getMembershipRequestById(requestId);
  if (!request) {
    window.toast("Membership request not found.", "error");
    return;
  }

  const defaultStorageGb = Number(request.requestedStorageLimitGb || 0);
  const defaultThreads = Number(request.requestedThreadLimit || 0);
  const defaultTermDays = Number(membershipOverview?.config?.defaultTermDays || 30);

  showDialog({
    eyebrow: "MEMBERSHIP_APPROVAL",
    title: `Approve ${request.requestedPlanLabel || request.requestedPlanId || "Membership"}`,
    content: `
      <form id="membershipApproveForm" class="dialog-form">
        <div class="dialog-note">
          ${escapeHtml(request.fullName || request.email || request.uid || "User")} / ${escapeHtml(request.phone || "No phone")}
        </div>
        <div class="dialog-grid">
          <div class="dialog-field">
            <label for="approveStorageInput">Storage (GB)</label>
            <input id="approveStorageInput" class="tui-input" type="number" min="0" step="0.5" value="${escapeHtml(String(defaultStorageGb || ""))}">
          </div>
          <div class="dialog-field">
            <label for="approveThreadInput">Thread Limit</label>
            <input id="approveThreadInput" class="tui-input" type="number" min="0" max="32" step="1" value="${escapeHtml(String(defaultThreads || ""))}">
          </div>
          <div class="dialog-field">
            <label for="approveTermInput">Term (Days)</label>
            <input id="approveTermInput" class="tui-input" type="number" min="1" max="3650" step="1" value="${escapeHtml(String(defaultTermDays))}">
          </div>
          <div class="dialog-field dialog-wide">
            <label for="approveMembershipNote">ADMIN_NOTE</label>
            <textarea id="approveMembershipNote" class="tui-input" rows="4" placeholder="Optional approval note..."></textarea>
          </div>
        </div>
        <div class="dialog-actions">
          <button type="button" id="btnApproveMembershipCancel" class="btn btn-ghost">Cancel</button>
          <button type="submit" id="btnApproveMembershipSave" class="btn btn-primary">Approve Membership</button>
        </div>
      </form>
    `,
    onMount(root) {
      root.querySelector("#btnApproveMembershipCancel")?.addEventListener("click", () => closeDialog(false));
      root.querySelector("#membershipApproveForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        const saveButton = root.querySelector("#btnApproveMembershipSave");
        try {
          setActionBusy(saveButton, true);
          const storageGb = Number(root.querySelector("#approveStorageInput")?.value || 0);
          const threadLimit = Number(root.querySelector("#approveThreadInput")?.value || 0);
          await fetchAdminJSON(`/api/admin/membership/requests/${encodeURIComponent(request.id)}/approve`, {
            method: "POST",
            body: {
              storageLimit: storageGb > 0 ? Math.round(storageGb * (1024 ** 3)) : null,
              threadLimit: threadLimit > 0 ? threadLimit : null,
              termDays: Number(root.querySelector("#approveTermInput")?.value || defaultTermDays),
              adminNote: root.querySelector("#approveMembershipNote")?.value.trim() || "",
            },
          });
          closeDialog(false);
          window.toast("Membership approved.", "success");
          await refreshAdminDataBundle();
        } catch (err) {
          window.toast(err.message || "Failed to approve membership.", "error");
        } finally {
          setActionBusy(saveButton, false);
        }
      });
    },
  });
}

async function declineMembershipRequestAction(requestId, button = null) {
  const request = getMembershipRequestById(requestId);
  if (!request) {
    window.toast("Membership request not found.", "error");
    return;
  }

  const confirmed = await askConfirm({
    eyebrow: "Membership Decline",
    title: `Decline / ${request.requestedPlanId || "Plan"}`,
    message: `Decline the membership request for ${request.fullName || request.email || request.uid}?`,
    confirmLabel: "Decline Request",
  });

  if (!confirmed) return;

  try {
    setActionBusy(button, true);
    await fetchAdminJSON(`/api/admin/membership/requests/${encodeURIComponent(request.id)}/decline`, {
      method: "POST",
      body: { adminNote: "Declined from admin console." },
    });
    window.toast("Membership request declined.", "success");
    await refreshAdminDataBundle();
  } catch (err) {
    window.toast(err.message || "Failed to decline membership request.", "error");
  } finally {
    setActionBusy(button, false);
  }
}

async function expireMembershipAction(uid, button = null) {
  const user = allUsers.find(entry => entry.uid === uid);
  const confirmed = await askConfirm({
    eyebrow: "Membership Expiry",
    title: `Expire / ${(user?.displayName || uid || "User").slice(0, 24)}`,
    message: "This will immediately stop protected processing access for this user until renewal.",
    confirmLabel: "Expire Now",
  });

  if (!confirmed) return;

  try {
    setActionBusy(button, true);
    await fetchAdminJSON(`/api/admin/membership/users/${encodeURIComponent(uid)}/expire`, {
      method: "POST",
      body: { adminNote: "Expired from admin console." },
    });
    window.toast("Membership expired.", "success");
    await refreshAdminDataBundle();
  } catch (err) {
    window.toast(err.message || "Failed to expire membership.", "error");
  } finally {
    setActionBusy(button, false);
  }
}

async function loadOverviewData() {
  try {
    const bundle = await fetchAdminJSON("/api/admin/overview-bundle");
    const stats = bundle?.stats || {};
    const requests = Array.isArray(bundle?.requests) ? bundle.requests : [];
    const membership = bundle?.membership || {};

    currentStats = stats;
    membershipOverview = membership;
    allRequests = (Array.isArray(requests) ? requests : [])
      .map(normalizeAdminRequestRecord)
      .filter(Boolean);
    lastRefreshAt = Date.now();
    queuePage = Math.min(queuePage, Math.max(Math.ceil(getQueueRequests().length / QUEUE_PAGE_SIZE), 1));

    try { updateOverviewStats(stats); } catch (e) { console.warn("updateOverviewStats failed", e); }
    try { renderQueue(); } catch (e) { console.warn("renderQueue failed", e); }
    try { renderAttentionQueue(); } catch (e) { console.warn("renderAttentionQueue failed", e); }
    try { renderRequestSummary(); } catch (e) { console.warn("renderRequestSummary failed", e); }
    try { renderRequests(); } catch (e) { console.warn("renderRequests failed", e); }
    try { renderSystemHealth(); } catch (e) { console.warn("renderSystemHealth failed", e); }
    try { renderSettingsOverview(); } catch (e) { console.warn("renderSettingsOverview failed", e); }
    try { renderMembershipConfigurations(); } catch (e) { console.warn("renderMembershipConfigurations failed", e); }
    try { renderMembershipAdmin(); } catch (e) { console.warn("renderMembershipAdmin failed", e); }
    try { renderDashboard(); } catch (e) { console.warn("renderDashboard failed", e); }
    // Refresh audit log in background — non-blocking
    fetchAdminJSON("/api/admin/audit-log?limit=500").then(d => {
      allAdminAuditEntries = Array.isArray(d.entries) ? d.entries : [];
    }).catch(() => {});
  } catch (err) {
    console.error("Failed to refresh admin overview.", err);
    if (!currentStats) {
      window.toast("Failed to load admin overview.", "error");
    }
  }
}

function setActionBusy(button, busy = true) {
  if (!button) return;
  if (busy) {
    button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
  } else {
    button.disabled = false;
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
    }
  }
}

function findRequest(jobId) {
  return allRequests.find(request => request.id === jobId) || null;
}

async function openRequestDetails(jobId) {
  const request = findRequest(jobId);
  if (!request) {
    window.toast("Request record no longer exists in the current admin cache.", "error");
    return;
  }

  const isCancelled = ["cancelled", "interrupted"].includes(String(request.status || "").toLowerCase());
  const cancelledByLabel = { user: "User", admin: "Admin", timeout: "Timeout / System", system: "System" };

  showDialog({
    eyebrow: "REQUEST_AUDIT",
    title: `${getRequestJobId(request)} / ${getRequestType(request)}`,
    content: `
      <div class="dialog-stack">
        <div class="dialog-stat-grid">
          <div class="dialog-stat"><span>Status</span><strong>${escapeHtml(String(request.status || "unknown").toUpperCase())}</strong></div>
          <div class="dialog-stat"><span>PROGRESS</span><strong>${escapeHtml(String(getRequestPercent(request)))}%</strong></div>
          <div class="dialog-stat"><span>LIVE_STREAM</span><strong>${request._isLive ? "YES" : "NO"}</strong></div>
          <div class="dialog-stat"><span>UPDATED</span><strong>${escapeHtml(formatRelativeTime(request.updatedAt || request.timestamp))}</strong></div>
        </div>
        <div class="dialog-grid">
          <div class="dialog-stack">
            <div class="dialog-section-title">REQUEST_META</div>
            <div class="detail-list">
              <div class="detail-row"><span>JOB_ID</span><strong>${escapeHtml(request.id)}</strong></div>
              <div class="detail-row"><span>USER_UID</span><strong>${escapeHtml(request.uid || "—")}</strong></div>
              <div class="detail-row"><span>SOURCE_FILE</span><strong>${escapeHtml(request.filename || "—")}</strong></div>
              <div class="detail-row"><span>OUTPUT_FILE</span><strong>${escapeHtml(request.outputFilename || "—")}</strong></div>
              <div class="detail-row"><span>MODE</span><strong>${escapeHtml(String(request.mode || "unknown").toUpperCase())}</strong></div>
              <div class="detail-row"><span>UPDATED_AT</span><strong>${escapeHtml(formatRequestDate(request.updatedAt || request.timestamp))}</strong></div>
            </div>
          </div>
          <div class="dialog-stack">
            <div class="dialog-section-title">PIPELINE_STATE</div>
            <div class="detail-list">
              <div class="detail-row"><span>PHASE</span><strong>${escapeHtml(request.phase || "—")}</strong></div>
              <div class="detail-row"><span>DONE / TOTAL</span><strong>${escapeHtml(String(request.done || 0))} / ${escapeHtml(String(request.total || 0))}</strong></div>
              <div class="detail-row"><span>CSV_SIZE</span><strong>${escapeHtml(formatBytes(request.csvSize || 0))}</strong></div>
              <div class="detail-row"><span>ZIP_SIZE</span><strong>${escapeHtml(formatBytes(request.zipSize || 0))}</strong></div>
              <div class="detail-row"><span>FILES_PRODUCED</span><strong>${escapeHtml(String((request.files || []).length || 0))}</strong></div>
              <div class="detail-row"><span>ERROR_COUNT</span><strong>${escapeHtml(String((request.errors || []).length || 0))}</strong></div>
            </div>
          </div>
          ${isCancelled ? `
          <div class="dialog-stack dialog-wide">
            <div class="dialog-section-title" style="color:var(--warn);">CANCELLATION_REASON</div>
            <div class="detail-list">
              <div class="detail-row"><span>CANCELLED_BY</span><strong style="color:var(--warn);">${escapeHtml(cancelledByLabel[request.cancelledBy] || request.cancelledBy || "Unknown")}</strong></div>
              <div class="detail-row"><span>REASON</span><strong style="color:var(--warn);">${escapeHtml(request.cancelReason || "No reason recorded")}</strong></div>
            </div>
          </div>` : ""}
          <div class="dialog-stack dialog-wide">
            <div class="dialog-section-title">ERROR_LOG</div>
            ${(request.errors || []).length > 0
              ? `<div class="detail-code">${escapeHtml((request.errors || []).join("\n"))}</div>`
              : '<div class="dialog-empty">No captured errors for this request.</div>'}
          </div>
          <div class="dialog-stack dialog-wide">
            <div class="dialog-section-title" style="display:flex;align-items:center;justify-content:space-between;">
              <span>JOB_LOG</span>
              <button type="button" id="btnLoadJobLog" class="btn btn-ghost btn-sm" style="font-size:0.65rem;">Load Logs</button>
            </div>
            <div id="jobLogViewer" class="detail-code" style="max-height:220px;overflow-y:auto;font-size:0.65rem;line-height:1.6;">
              <span style="color:var(--muted);">Click "Load Logs" to fetch live log buffer for this job.</span>
            </div>
          </div>
          <div class="dialog-stack dialog-wide">
            <div class="dialog-section-title">OUTPUT_FILE_LIST</div>
            ${(request.files || []).length > 0
              ? `<div class="detail-code">${escapeHtml((request.files || []).join("\n"))}</div>`
              : '<div class="dialog-empty">No generated file list stored.</div>'}
          </div>
          <div class="dialog-actions dialog-wide">
            ${canCancelRequest(request) ? '<button type="button" id="btnDialogRequestCancel" class="btn btn-ghost">Cancel Request</button>' : ""}
            ${canRestartRequest(request) ? '<button type="button" id="btnDialogRequestRestart" class="btn btn-ghost">RESTART_REQUEST</button>' : ""}
            ${canDeleteRequest(request) ? '<button type="button" id="btnDialogRequestDelete" class="btn btn-primary">DELETE_REQUEST</button>' : ""}
          </div>
        </div>
      </div>
    `,
    onMount(root) {
      root.querySelector("#btnDialogRequestCancel")?.addEventListener("click", async () => {
        closeDialog(false);
        await handleRequestOperation("cancel", jobId);
      });
      root.querySelector("#btnDialogRequestRestart")?.addEventListener("click", async () => {
        closeDialog(false);
        await handleRequestOperation("restart", jobId);
      });
      root.querySelector("#btnDialogRequestDelete")?.addEventListener("click", async () => {
        closeDialog(false);
        await handleRequestOperation("delete", jobId);
      });
      root.querySelector("#btnLoadJobLog")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        const viewer = root.querySelector("#jobLogViewer");
        if (!viewer) return;
        btn.textContent = "Loading…";
        btn.disabled = true;
        try {
          const data = await fetchAdminJSON(`/api/admin/jobs/${encodeURIComponent(jobId)}/logs`);
          if (!data.ok) throw new Error(data.error || "Failed");
          const logs = data.logs || [];
          if (!logs.length) {
            viewer.innerHTML = '<span style="color:var(--muted);">No log lines in buffer (job may be completed or not yet started).</span>';
          } else {
            const levelColor = { phase: "var(--cyan)", info: "var(--fg)", error: "var(--danger)", progress: "var(--success)", done: "var(--success)" };
            viewer.innerHTML = logs.map(l => {
              const t = new Date(l.ts).toLocaleTimeString();
              const c = levelColor[l.level] || "var(--fg)";
              return `<div><span style="color:var(--muted);user-select:none;">[${t}]</span> <span style="color:${c};">${escapeHtml(l.message)}</span></div>`;
            }).join("");
            viewer.scrollTop = viewer.scrollHeight;
          }
          btn.textContent = "Refresh";
          btn.disabled = false;
        } catch (err) {
          viewer.innerHTML = `<span style="color:var(--danger);">Error: ${escapeHtml(err.message)}</span>`;
          btn.textContent = "Retry";
          btn.disabled = false;
        }
      });
    },
  });
}

async function handleRequestOperation(action, jobId, button = null) {
  const request = findRequest(jobId);
  const labels = {
    cancel: "Cancel Request",
    restart: "Restart Request",
    delete: "Delete Request",
  };
  const verbs = {
    cancel: "cancel",
    restart: "restart",
    delete: "delete",
  };

  const confirmed = await askConfirm({
    eyebrow: "REQUEST_CONTROL",
    title: `${labels[action] || "REQUEST_ACTION"} / ${getRequestJobId(request || { id: jobId })}`,
    message: `This will ${verbs[action] || "update"} request ${getRequestJobId(request || { id: jobId })}. Continue?`,
    confirmLabel: labels[action] || "CONFIRM",
  });

  if (!confirmed) return;

  try {
    setActionBusy(button, true);
    if (action === "cancel") {
      await fetchAdminJSON(`/api/admin/requests/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
      window.toast("Cancellation signal sent.", "success");
    } else if (action === "restart") {
      await fetchAdminJSON(`/api/admin/requests/${encodeURIComponent(jobId)}/restart`, { method: "POST" });
      window.toast("Restart initiated.", "success");
    } else if (action === "delete") {
      await fetchAdminJSON(`/api/admin/requests/${encodeURIComponent(jobId)}`, { method: "DELETE" });
      window.toast("Request deleted.", "success");
    }

    await loadOverviewData();
    if (allUsers.length > 0) {
      await loadUsers(true);
    }
  } catch (err) {
    window.toast(err.message || "Request operation failed.", "error");
  } finally {
    setActionBusy(button, false);
  }
}

async function openUserDetails(uid) {
  try {
    const payload = await fetchAdminJSON(`/api/admin/users/${encodeURIComponent(uid)}`);
    const user = payload.user;
    const recentRequests = Array.isArray(payload.recentRequests) ? payload.recentRequests : [];

    showDialog({
      eyebrow: "USER_INSPECTOR",
      title: user.displayName || uid,
      content: `
        <div class="dialog-stack">
          <div class="dialog-stat-grid">
            <div class="dialog-stat"><span>ROLE</span><strong>${escapeHtml(String(user.role || "USER").toUpperCase())}</strong></div>
            <div class="dialog-stat"><span>Status</span><strong>${escapeHtml(String(user.status || "ACTIVE").toUpperCase())}</strong></div>
            <div class="dialog-stat"><span>Requests</span><strong>${escapeHtml(formatNumber(user.requestCount || 0))}</strong></div>
            <div class="dialog-stat"><span>STORAGE_USED</span><strong>${escapeHtml(formatBytes(user.storageUsed || 0))}</strong></div>
          </div>
          <div class="dialog-grid">
            <div class="dialog-stack">
              <div class="dialog-section-title">PROFILE</div>
              <div class="detail-list">
                <div class="detail-row"><span>EMAIL</span><strong>${escapeHtml(user.email || "—")}</strong></div>
                <div class="detail-row"><span>Phone</span><strong>${escapeHtml(user.phone || "—")}</strong></div>
                <div class="detail-row"><span>Background</span><strong>${escapeHtml(user.background || "—")}</strong></div>
                <div class="detail-row"><span>SUBSCRIPTION</span><strong>${escapeHtml(String(user.subscription || "NONE").toUpperCase())}</strong></div>
                <div class="detail-row"><span>MEMBERSHIP_STATE</span><strong>${escapeHtml(String(user.membershipStatus || "NONE").toUpperCase())}</strong></div>
                <div class="detail-row"><span>Membership Expiry</span><strong>${escapeHtml(formatRequestDate(user.membershipExpiresAt))}</strong></div>
                <div class="detail-row"><span>Storage Limit</span><strong>${escapeHtml(formatStorageLimit(user.storageLimit))}</strong></div>
                <div class="detail-row"><span>Thread Limit</span><strong>${escapeHtml(String(user.threadLimit || 4))}</strong></div>
              </div>
            </div>
            <div class="dialog-stack">
              <div class="dialog-section-title">EFFECTIVE_ACCESS</div>
              <div class="detail-list">
                ${(() => {
                  const effectiveSources = Array.isArray(user.effectiveAllowedSources) ? user.effectiveAllowedSources : ["upload"];
                  const overrideSources = Array.isArray(user.allowedSources) ? user.allowedSources : null;
                  const limits = user.sourceLimits || {};
                  const SOURCE_LABELS = { upload: "Upload Archive", era5: "ERA5 Reanalysis", cmip6: "CMIP6 Projections", aws: "AWS Open Data", esgf: "ESGF Federation" };
                  const ALL = ["upload", "era5", "cmip6", "aws", "esgf"];
                  const rows = ALL.map(src => {
                    const allowed = effectiveSources.includes(src);
                    const limitNote = src === "era5" && limits.era5?.maxYears ? ` (max ${limits.era5.maxYears} yr)` : src === "cmip6" && limits.cmip6?.maxModels ? ` (max ${limits.cmip6.maxModels} models)` : "";
                    return `<div class="detail-row"><span>${escapeHtml(SOURCE_LABELS[src] || src)}</span><strong style="color:${allowed ? "var(--green)" : "var(--red)"}">${allowed ? "✓ ALLOWED" : "✗ LOCKED"}${escapeHtml(limitNote)}</strong></div>`;
                  }).join("");
                  const overrideNote = overrideSources
                    ? `<div class="detail-row" style="opacity:0.7"><span>Override</span><strong>Admin override active</strong></div>`
                    : `<div class="detail-row" style="opacity:0.7"><span>Override</span><strong>Using plan defaults</strong></div>`;
                  return rows + overrideNote;
                })()}
              </div>
            </div>
            <div class="dialog-stack">
              <div class="dialog-section-title">ACTIVITY</div>
              <div class="detail-list">
                <div class="detail-row"><span>ACTIVE_REQUESTS</span><strong>${escapeHtml(formatNumber(user.activeRequests || 0))}</strong></div>
                <div class="detail-row"><span>FAILED_REQUESTS</span><strong>${escapeHtml(formatNumber(user.failedRequests || 0))}</strong></div>
                <div class="detail-row"><span>COMPLETED_REQUESTS</span><strong>${escapeHtml(formatNumber(user.completedRequests || 0))}</strong></div>
                <div class="detail-row"><span>LAST_ACTIVITY</span><strong>${escapeHtml(formatRequestDate(user.lastActivityAt))}</strong></div>
                <div class="detail-row"><span>PROFILE_UPDATED</span><strong>${escapeHtml(formatRequestDate(user.updatedAt))}</strong></div>
                <div class="detail-row"><span>CREATED_AT</span><strong>${escapeHtml(formatRequestDate(user.createdAt))}</strong></div>
              </div>
            </div>
            <div class="dialog-stack dialog-wide">
              <div class="dialog-section-title">PURPOSE</div>
              ${user.purpose
                ? `<div class="detail-code">${escapeHtml(user.purpose)}</div>`
                : '<div class="dialog-empty">No stored purpose for this user.</div>'}
            </div>
            <div class="dialog-stack dialog-wide">
              <div class="dialog-section-title">RECENT_REQUESTS</div>
              ${recentRequests.length > 0
                ? `<div class="detail-code">${escapeHtml(recentRequests.map(request => `${getRequestJobId(request)} | ${String(request.status || "unknown").toUpperCase()} | ${formatRequestDate(request.updatedAt || request.timestamp)}`).join("\n"))}</div>`
                : '<div class="dialog-empty">No recent requests were found for this user.</div>'}
            </div>
            <div class="dialog-actions dialog-wide">
              <button type="button" id="btnDialogEditUser" class="btn btn-primary">EDIT_USER</button>
            </div>
          </div>
        </div>
      `,
      onMount(root) {
        root.querySelector("#btnDialogEditUser")?.addEventListener("click", async () => {
          closeDialog(false);
          await openUserEditor(uid);
        });
      },
    });
  } catch (err) {
    window.toast(err.message || "Failed to inspect user.", "error");
  }
}

async function openUserEditor(uid) {
  try {
    const payload = await fetchAdminJSON(`/api/admin/users/${encodeURIComponent(uid)}`);
    const user = payload.user;
    const storageLimitGb = ((Number(user.storageLimit) || DEFAULT_STORAGE_LIMIT) / (1024 ** 3)).toFixed(1);

    showDialog({
      eyebrow: "USER_EDITOR",
      title: `Edit ${user.displayName || uid}`,
      content: `
        <form id="adminUserEditForm" class="dialog-form">
          <div class="dialog-grid">
            <div class="dialog-field">
              <label for="editDisplayName">DISPLAY_NAME</label>
              <input id="editDisplayName" class="tui-input" type="text" value="${escapeHtml(user.displayName || "")}">
            </div>
            <div class="dialog-field">
              <label for="editEmailReadonly">EMAIL_ID</label>
              <input id="editEmailReadonly" class="tui-input" type="text" value="${escapeHtml(user.email || "—")}" disabled>
            </div>
            <div class="dialog-field">
              <label for="editPhone">PHONE</label>
              <input id="editPhone" class="tui-input" type="text" value="${escapeHtml(user.phone || "")}">
            </div>
            <div class="dialog-field">
              <label for="editBackground">BACKGROUND</label>
              <input id="editBackground" class="tui-input" type="text" value="${escapeHtml(user.background || "")}">
            </div>
            <div class="dialog-field">
              <label for="editStatus">STATUS</label>
              <select id="editStatus" class="tui-input">
                <option value="ACTIVE" ${String(user.status).toUpperCase() === "ACTIVE" ? "selected" : ""}>ACTIVE</option>
                <option value="SUSPENDED" ${String(user.status).toUpperCase() === "SUSPENDED" ? "selected" : ""}>SUSPENDED</option>
                <option value="REVIEW" ${String(user.status).toUpperCase() === "REVIEW" ? "selected" : ""}>REVIEW</option>
                <option value="PENDING" ${String(user.status).toUpperCase() === "PENDING" ? "selected" : ""}>PENDING</option>
              </select>
            </div>
            <div class="dialog-field">
              <label for="editRole">ROLE</label>
              <select id="editRole" class="tui-input">
                <option value="user" ${String(user.roleKey || "").toLowerCase() === "user" ? "selected" : ""}>USER</option>
                <option value="admin" ${String(user.roleKey || "").toLowerCase() === "admin" ? "selected" : ""}>ADMIN</option>
              </select>
            </div>
            <div class="dialog-field">
              <label for="editSubscription">SUBSCRIPTION</label>
              <select id="editSubscription" class="tui-input">
                <option value="NONE" ${String(user.subscription).toUpperCase() === "NONE" ? "selected" : ""}>NONE</option>
                <option value="FREE" ${String(user.subscription).toUpperCase() === "FREE" ? "selected" : ""}>FREE</option>
                <option value="PRO" ${String(user.subscription).toUpperCase() === "PRO" ? "selected" : ""}>PRO</option>
                <option value="MAX" ${String(user.subscription).toUpperCase() === "MAX" ? "selected" : ""}>MAX</option>
                <option value="ENTERPRISE" ${String(user.subscription).toUpperCase() === "ENTERPRISE" ? "selected" : ""}>ENTERPRISE</option>
                <option value="RESEARCHER" ${String(user.subscription).toUpperCase() === "RESEARCHER" ? "selected" : ""}>RESEARCHER</option>
                <option value="DATA_ACCESS" ${String(user.subscription).toUpperCase() === "DATA_ACCESS" ? "selected" : ""}>DATA_ACCESS</option>
              </select>
            </div>
            <div class="dialog-field">
              <label for="editStorageLimit">STORAGE_LIMIT_GB</label>
              <input id="editStorageLimit" class="tui-input" type="number" min="1" step="0.5" value="${escapeHtml(storageLimitGb)}">
            </div>
            <div class="dialog-field">
              <label for="editThreadLimit">Thread Limit</label>
              <input id="editThreadLimit" class="tui-input" type="number" min="1" max="32" step="1" value="${escapeHtml(String(user.threadLimit || 4))}">
            </div>
            <div class="dialog-field dialog-wide">
              <label>SOURCE_ACCESS_OVERRIDE <span style="font-weight:400;opacity:0.6">(overrides plan — leave all unchecked to use plan defaults)</span></label>
              <div class="plan-source-checks" style="display:flex;flex-wrap:wrap;gap:10px 20px;margin-top:6px;">
                ${(() => {
                  const overrideSources = Array.isArray(user.allowedSources) ? user.allowedSources : null;
                  const hasOverride = overrideSources !== null;
                  const effectiveSources = Array.isArray(user.effectiveAllowedSources) ? user.effectiveAllowedSources : (user.planAllowedSources || ["upload"]);
                  const ALL_SOURCES = [
                    { id: "upload", label: "Upload" },
                    { id: "era5",   label: "ERA5" },
                    { id: "cmip6",  label: "CMIP6" },
                    { id: "aws",    label: "AWS Open Data" },
                    { id: "esgf",   label: "ESGF" },
                  ];
                  return ALL_SOURCES.map(src => `
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                      <input type="checkbox" id="editSrc_${src.id}" value="${src.id}"
                        ${effectiveSources.includes(src.id) ? "checked" : ""}
                        ${src.id === "upload" ? "disabled" : ""}>
                      ${escapeHtml(src.label)}
                    </label>
                  `).join("");
                })()}
              </div>
              <div style="margin-top:6px;font-size:0.65rem;opacity:0.55;">
                ${Array.isArray(user.allowedSources) && user.allowedSources.length > 0
                  ? `Override active: <strong>${escapeHtml(user.allowedSources.join(", "))}</strong>`
                  : `Using plan defaults. Check sources above to set a per-user override.`}
              </div>
            </div>
            <div class="dialog-field dialog-wide">
              <label for="editPurpose">PURPOSE</label>
              <textarea id="editPurpose" class="tui-input" rows="5">${escapeHtml(user.purpose || "")}</textarea>
            </div>
          </div>
          <div class="dialog-note">Status changes now affect protected API access. Storage limits are enforced for uploads. Role changes affect admin access checks. Source overrides beat plan defaults — uncheck all non-upload sources and save to revert to plan.</div>
          <div class="dialog-actions">
            <button type="button" id="btnDialogCancelEdit" class="btn btn-ghost">Cancel</button>
            <button type="submit" id="btnDialogSaveUser" class="btn btn-primary">SAVE_USER</button>
          </div>
        </form>
      `,
      onMount(root) {
        root.querySelector("#btnDialogCancelEdit")?.addEventListener("click", () => closeDialog(false));
        root.querySelector("#adminUserEditForm")?.addEventListener("submit", async event => {
          event.preventDefault();
          const saveButton = root.querySelector("#btnDialogSaveUser");
          try {
            setActionBusy(saveButton, true);
            const limitGb = Number(root.querySelector("#editStorageLimit")?.value || 0);
            const threadLimit = Number(root.querySelector("#editThreadLimit")?.value || 4);
            const checkedSources = ["upload"];
            ["era5", "cmip6", "aws", "esgf"].forEach(src => {
              if (root.querySelector(`#editSrc_${src}`)?.checked) checkedSources.push(src);
            });
            // Null means "remove override, fall back to plan". Non-null array = explicit override.
            const sourceOverride = checkedSources.length > 1 || checkedSources[0] !== "upload"
              ? checkedSources
              : (Array.isArray(user.allowedSources) && user.allowedSources.length > 0 ? null : undefined);
            const body = {
              displayName: root.querySelector("#editDisplayName")?.value.trim() || user.displayName || "",
              phone: root.querySelector("#editPhone")?.value.trim() || "",
              background: root.querySelector("#editBackground")?.value.trim() || "",
              purpose: root.querySelector("#editPurpose")?.value.trim() || "",
              status: root.querySelector("#editStatus")?.value || "ACTIVE",
              role: root.querySelector("#editRole")?.value || "user",
              subscription: root.querySelector("#editSubscription")?.value || "NONE",
              storageLimit: Math.round(Math.max(1, limitGb || 1) * (1024 ** 3)),
              threadLimit: Math.max(1, Math.min(32, Math.round(threadLimit || 4))),
            };
            if (sourceOverride !== undefined) body.allowedSources = sourceOverride;
            await fetchAdminJSON(`/api/admin/users/${encodeURIComponent(uid)}`, {
              method: "PUT",
              body,
            });
            closeDialog(false);
            window.toast("User profile updated.", "success");
            await Promise.all([loadUsers(true), loadOverviewData()]);
          } catch (err) {
            window.toast(err.message || "Failed to update user.", "error");
          } finally {
            setActionBusy(saveButton, false);
          }
        });
      },
    });
  } catch (err) {
    window.toast(err.message || "Failed to open user editor.", "error");
  }
}

async function toggleUserStatus(uid, nextStatus, button = null) {
  const confirmed = await askConfirm({
    eyebrow: "USER_ACCESS_CONTROL",
    title: `${nextStatus === "SUSPENDED" ? "SUSPEND_USER" : "ACTIVATE_USER"} / ${uid.slice(0, 8)}`,
    message: nextStatus === "SUSPENDED"
      ? "This user will be blocked from protected API actions until reactivated."
      : "This user will regain protected API access.",
    confirmLabel: nextStatus === "SUSPENDED" ? "SUSPEND_USER" : "ACTIVATE_USER",
  });

  if (!confirmed) return;

  try {
    setActionBusy(button, true);
    await fetchAdminJSON(`/api/admin/users/${encodeURIComponent(uid)}`, {
      method: "PUT",
      body: { status: nextStatus },
    });
    window.toast(`User status changed to ${nextStatus}.`, "success");
    await Promise.all([loadUsers(true), loadOverviewData()]);
  } catch (err) {
    window.toast(err.message || "Failed to update user status.", "error");
  } finally {
    setActionBusy(button, false);
  }
}

async function handleUserTableAction(action, uid, button, nextStatus = "") {
  if (action === "inspect") {
    await openUserDetails(uid);
    return;
  }
  if (action === "edit") {
    await openUserEditor(uid);
    return;
  }
  if (action === "toggle-status") {
    await toggleUserStatus(uid, nextStatus || "SUSPENDED", button);
  }
}

function showAdminPanel() {
  adminAuthOverlay?.classList.add("hidden");
  adminApp?.classList.remove("hidden");
  document.getElementById("adminName").textContent = currentAdmin?.displayName || "SUPER_ADMIN";
  document.getElementById("adminAvatar").src =
    currentAdmin?.photoURL ||
    ADMIN_BRAND_MARK;

  const isSubdomain = window.location.hostname.startsWith("admin.");
  const pathParts = window.location.pathname.split("/").filter(Boolean);
  // If subdomain: first part is the view (e.g., /requests -> "requests")
  // If path-based: first part is "admin", second is the view (e.g., /admin/requests -> "requests")
  const view = isSubdomain ? (pathParts[0] || "dashboard") : (pathParts[1] || "dashboard");
  const pageId = `page${view.charAt(0).toUpperCase() + view.slice(1)}`;
  const targetPage = document.getElementById(pageId);
  
  if (targetPage) {
    const navBtn = document.querySelector(`[data-page="${pageId}"]`);
    if (navBtn) {
      switchPage(pageId, navBtn.dataset.title, false);
    } else {
      switchPage(pageId, pageId.replace("page", ""), false);
    }
  } else {
    const activeNav = document.querySelector(".nav-item.active") || navItems[0];
    if (activeNav) {
      switchPage(activeNav.dataset.page, activeNav.dataset.title, false);
    }
  }
}

window.addEventListener("popstate", () => {
  if (!adminApp || adminApp.classList.contains("hidden")) return;
  
  const isSubdomain = window.location.hostname.startsWith("admin.");
  const pathParts = window.location.pathname.split("/").filter(Boolean);
  const view = isSubdomain ? (pathParts[0] || "dashboard") : (pathParts[1] || "dashboard");
  const pageId = `page${view.charAt(0).toUpperCase() + view.slice(1)}`;
  const targetPage = document.getElementById(pageId);
  
  if (targetPage) {
    const navBtn = document.querySelector(`[data-page="${pageId}"]`);
    if (navBtn) {
      switchPage(pageId, navBtn.dataset.title, false);
    } else {
      switchPage(pageId, pageId.replace("page", ""), false);
    }
  }
});

function showAuthOverlay() {
  adminApp?.classList.add("hidden");
  adminAuthOverlay?.classList.remove("hidden");
  closeDialog(false);
}

function handleAuthError(message) {
  window.toast(message, "error");
  if (auth.currentUser) {
    signOut(auth).catch(() => undefined);
  }
}

function startRefreshLoop() {
  if (refreshHandle) return;
  refreshHandle = window.setInterval(async () => {
    await loadOverviewData();
    if (getActivePageId() === "pageUsers" && allUsers.length > 0) {
      await loadUsers(true);
    }
  }, REFRESH_INTERVAL_MS);
}

function stopRefreshLoop() {
  if (refreshHandle) {
    clearInterval(refreshHandle);
    refreshHandle = null;
  }
}

function switchPage(pageId, title, updateUrl = true) {
  const targetPage = document.getElementById(pageId);
  if (!targetPage) {
    window.toast(`View "${title || pageId}" is not available in this build.`, "error");
    return;
  }

  pages.forEach(page => page.classList.add("hidden"));
  navItems.forEach(item => item.classList.remove("active"));
  targetPage.classList.remove("hidden");

  const navBtn = document.querySelector(`[data-page="${pageId}"]`);
  if (navBtn) {
    navBtn.classList.add("active");
    // Expand the accordion group containing this nav item
    const parentGroup = navBtn.closest?.(".nav-group[data-group]");
    if (parentGroup) {
      document.querySelectorAll(".nav-group[data-group]").forEach(g => {
        g.classList.toggle("collapsed", g !== parentGroup);
      });
      localStorage.setItem("admin-nav-open-group", parentGroup.dataset.group);
    }
  }

  if (currentPageTitle) {
    currentPageTitle.textContent = title || pageId;
  }

  if (updateUrl) {
    const pageName = pageId.replace("page", "").toLowerCase();
    const isSubdomain = window.location.hostname.startsWith("admin.");
    const newPath = isSubdomain ? `/${pageName}` : `/admin/${pageName}`;
    window.history.replaceState({}, "", newPath);
  }

  if (pageId === "pageDashboard") {
    try { renderDashboard(); } catch(e) { console.error("renderDashboard error:", e); }
  } else if (pageId === "pageUsers") {
    void ensureUsersLoaded();
  } else if (pageId === "pageRequests") {
    try { renderRequestSummary(); } catch(e) { console.error("renderRequestSummary error:", e); }
    try { renderRequests(); } catch(e) { console.error("renderRequests error:", e); }
  } else if (pageId === "pageMemberships") {
    try { renderMembershipAdmin(); } catch(e) { console.error("renderMembershipAdmin error:", e); }
  } else if (pageId === "pageAnalytics") {
    try { renderAnalytics(); } catch(e) { console.error("renderAnalytics error:", e); }
  } else if (pageId === "pageActivity") {
    try { renderActivityLog(true); } catch(e) { console.error("renderActivityLog error:", e); }
  } else if (pageId === "pageSystem") {
    try { renderSystemHealth(); } catch(e) { console.error("renderSystemHealth error:", e); }
    void renderServerConfig();
    startServiceHealthPolling();
  } else if (pageId === "pageConfigs") {
    try { renderMembershipConfigurations(); } catch(e) { console.error("renderMembershipConfigurations error:", e); }
    void renderServerConfig();
  } else if (pageId === "pagePolicies") {
    void ensureUsersLoaded().then(() => { try { renderSettingsOverview(); } catch(e) { console.error("renderSettingsOverview error:", e); } }).catch(() => undefined);
  } else if (pageId === "pageNodes") {
    void renderNodes();
    void renderDiskAnalytics();
  } else if (pageId === "pageDisk") {
    void renderDiskAnalytics();
  } else if (pageId === "pageGuideNodes") {
    try { updateNodeGuide(); } catch(e) { console.error("updateNodeGuide error:", e); }
  } else if (pageId === "pageMiddleware") {
    mwState.offset = 0;
    void renderMiddlewareLogs();
  } else if (pageId === "pageGuideDevRef") {
    void loadAdminDevReference();
  }
}

// ── Compute / storage nodes ───────────────────────────────────────────────

function formatLastSeen(ts) {
  if (!ts) return "never";
  const secs = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.round(secs / 3600)}h ago`;
  return `${Math.round(secs / 86400)}d ago`;
}

async function renderNodes() {
  const body = document.getElementById("nodesBody");
  const policyList = document.getElementById("nodePolicyList");
  const warning = document.getElementById("nodeDispatchWarning");
  if (!body) return;

  let data;
  try {
    data = await fetchAdminJSON("/api/admin/nodes");
  } catch (err) {
    body.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--danger);">${escapeHtml(err.message)}</td></tr>`;
    return;
  }
  latestNodesData = data;
  updateCoreTile();

  // An enrolled node that can never be reached is a silent misconfiguration —
  // it would sit "online" and never receive work with no explanation.
  warning.innerHTML = data.dispatchReady
    ? ""
    : `<div style="padding:10px 12px; border:1px solid var(--warn, #b58900); color:var(--warn, #b58900); font-size:.7rem; margin-bottom:12px;">
         PUBLIC_BASE_URL / APP_DOMAIN is not set, so nodes cannot fetch job input or return output.
         Remote dispatch is disabled and every job runs on this server.
       </div>`;

  const p = data.policy || {};
  const thresholdLabel = p.localArchiveThresholdBytes === 0
    ? "0 (force all remote)"
    : `${(p.localArchiveThresholdBytes / (1024 ** 3)).toFixed(2)} GB`;

  policyList.innerHTML = `
    <div class="policy-row">
      <span>Remote Dispatch</span>
      <strong><button class="btn btn-ghost btn-sm" id="btnToggleNodePolicy">
        ${p.enabled ? "Enabled" : "Disabled"}
      </button></strong>
    </div>
    <div class="policy-row">
      <span title="Uploaded archives larger than this stay on the server: shipping them to a home machine and back is usually slower than converting here. Downloads are exempt.">Local Archive Threshold</span>
      <strong><button class="btn btn-ghost btn-sm" id="btnEditNodeThreshold">${escapeHtml(thresholdLabel)}</button></strong>
    </div>
    <div class="policy-row"><span>Dispatchable Kinds</span><strong>${escapeHtml((p.allowedKinds || []).join(", ") || "None")}</strong></div>
  `;

  // Fetch disk resource data to merge into node rows
  let diskNodes = [];
  try {
    const diskData = await fetchAdminJSON("/api/admin/disk");
    diskNodes = diskData.nodes || [];
  } catch (_) { /* non-fatal — resource cols show "—" */ }
  const diskMap = Object.fromEntries(diskNodes.map(n => [n.id, n]));

  const nodeCount = document.getElementById("diskNodeCount");
  const nodes = data.nodes || [];
  if (nodeCount) nodeCount.textContent = nodes.length ? `${nodes.length} node${nodes.length !== 1 ? "s" : ""}` : "";

  body.innerHTML = nodes.length
    ? nodes.map((n, i) => {
        const roles = Object.entries(n.roles || {}).filter(([, on]) => on).map(([r]) => r.toUpperCase()).join(" + ");
        const loadPct = n.concurrency > 0 ? Math.round((n.activeJobs / n.concurrency) * 100) : 0;
        const loadColor = loadPct >= 90 ? "danger" : loadPct >= 60 ? "warn" : "";
        const rowBg = i % 2 === 1 ? `style="background:var(--admin-panel-soft)"` : "";
        const res = diskMap[n.id] || {};

        // FREE DISK cell
        const diskPct = (res.freeDiskBytes != null && res.totalDiskBytes) ? Math.round((1 - res.freeDiskBytes / res.totalDiskBytes) * 100) : null;
        const diskCls = diskPct != null && diskPct >= 90 ? "danger" : diskPct != null && diskPct >= 75 ? "warn" : "";
        const diskCell = res.freeDiskBytes != null
          ? `<div class="mini-bar-wrap"><div class="mini-bar"><div class="mini-bar-fill ${diskCls}" style="width:${diskPct ?? 0}%;"></div></div><span style="font-size:0.65rem;font-family:'JetBrains Mono',monospace;">${fmtBytes(res.freeDiskBytes)} free</span></div>`
          : "—";

        // RAM cell
        const ramCell = res.totalMemBytes != null
          ? `<span style="font-size:0.68rem;font-family:'JetBrains Mono',monospace;">${fmtBytes(res.totalMemBytes)}</span>`
          : "—";

        // CORES
        const coresVal = res.cores ?? n.liveCapabilities?.cores ?? "—";

        return `
        <tr ${rowBg}>
          <td><strong style="font-family:'JetBrains Mono',monospace;font-size:0.8rem;">${escapeHtml(n.name)}</strong><br><span style="font-size:.58rem;color:var(--fg-dark);font-family:'JetBrains Mono',monospace;">${escapeHtml(n.id.slice(0,12))}…</span></td>
          <td>
            <span style="display:inline-flex;align-items:center;gap:5px;font-size:0.72rem;font-weight:600;">
              <span style="width:7px;height:7px;border-radius:50%;background:${n.online ? "var(--admin-green)" : "var(--fg-dark)"};flex-shrink:0;${n.online ? "box-shadow:0 0 6px var(--admin-green);" : ""}"></span>
              ${n.online ? "Online" : "Offline"}
            </span>
            ${n.enabled ? "" : '<span class="status-badge status-suspended" style="margin-left:4px;font-size:0.6rem;">Disabled</span>'}
          </td>
          <td style="font-size:0.72rem;">${escapeHtml(n.platform || "—")}</td>
          <td style="font-size:0.7rem;font-family:'JetBrains Mono',monospace;">${escapeHtml(roles || "—")}</td>
          <td>${diskCell}</td>
          <td>${ramCell}</td>
          <td style="font-size:0.72rem;font-family:'JetBrains Mono',monospace;">${coresVal}</td>
          <td>
            <div class="mini-bar-wrap">
              <div class="mini-bar"><div class="mini-bar-fill ${loadColor}" style="width:${loadPct}%;"></div></div>
              <span style="font-size:0.68rem;font-family:'JetBrains Mono',monospace;">${n.activeJobs}/${n.concurrency}</span>
            </div>
          </td>
          <td style="font-size:0.68rem;color:var(--fg-dim);">${escapeHtml(formatLastSeen(n.lastSeenAt))}</td>
          <td class="table-actions">
            <button class="btn btn-ghost btn-sm node-toggle" data-node="${escapeHtml(n.id)}" data-enabled="${n.enabled}" data-tooltip="${n.enabled ? "Disable node" : "Enable node"}">${n.enabled ? "Disable" : "Enable"}</button>
            <button class="btn btn-ghost btn-sm node-delete" data-node="${escapeHtml(n.id)}" data-name="${escapeHtml(n.name)}" data-tooltip="Revoke node token">Revoke</button>
          </td>
        </tr>`;
      }).join("")
    : `<tr><td colspan="10" class="table-empty-cell"><div class="empty-state-full"><i class="fa-solid fa-network-wired"></i><p>No nodes enrolled — click Add Node to register a machine.</p></div></td></tr>`;

  document.getElementById("btnToggleNodePolicy")?.addEventListener("click", async () => {
    await fetchAdminJSON("/api/admin/nodes-policy", { method: "PUT", body: { enabled: !p.enabled } });
    void renderNodes();
  });

  document.getElementById("btnEditNodeThreshold")?.addEventListener("click", async () => {
    const gb = window.prompt(
      "Archives larger than this stay on the server (GB).\nUse 0 to send everything to nodes regardless of transfer cost.",
      String(p.localArchiveThresholdBytes / (1024 ** 3))
    );
    if (gb === null) return;
    const parsed = Number(gb);
    if (!Number.isFinite(parsed) || parsed < 0) { window.toast("Enter a number of GB, or 0.", "error"); return; }
    await fetchAdminJSON("/api/admin/nodes-policy", {
      method: "PUT", body: { localArchiveThresholdBytes: Math.round(parsed * (1024 ** 3)) },
    });
    void renderNodes();
  });

  body.querySelectorAll(".node-toggle").forEach(btn => {
    btn.addEventListener("click", async () => {
      await fetchAdminJSON(`/api/admin/nodes/${encodeURIComponent(btn.dataset.node)}`, {
        method: "PUT", body: { enabled: btn.dataset.enabled !== "true" },
      });
      void renderNodes();
    });
  });

  body.querySelectorAll(".node-delete").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!window.confirm(`Revoke "${btn.dataset.name}"? Its token stops working immediately and it is disconnected.`)) return;
      await fetchAdminJSON(`/api/admin/nodes/${encodeURIComponent(btn.dataset.node)}`, { method: "DELETE" });
      window.toast("Node revoked.", "success");
      void renderNodes();
    });
  });
}

document.getElementById("btnEnrolNode")?.addEventListener("click", () => {
  showDialog({
    eyebrow: "NODES",
    title: "Enrol Node",
    content: `
      <div class="dialog-stack">
        <div class="enrol-field">
          <label>Node Name</label>
          <input type="text" id="enrolNodeName" class="tui-input" placeholder="e.g. soumalya-macbook" autocomplete="off">
          <span class="enrol-hint">Identifier shown in the Connected Nodes table</span>
        </div>

        <div class="enrol-field">
          <label>Roles</label>
          <div class="enrol-roles">
            <label class="enrol-role-row">
              <input type="checkbox" id="enrolRoleCompute" checked>
              <div>
                <div class="enrol-role-name">Compute</div>
                <div class="enrol-hint">Accept and run conversion jobs dispatched from this server</div>
              </div>
            </label>
            <label class="enrol-role-row">
              <input type="checkbox" id="enrolRoleStorage">
              <div>
                <div class="enrol-role-name">Storage</div>
                <div class="enrol-hint">Act as a remote file store for job outputs</div>
              </div>
            </label>
          </div>
        </div>

        <div id="enrolStorageSub" class="enrol-storage-sub">
          <div class="enrol-row-2">
            <div class="enrol-field">
              <label>Storage Quota (GB)</label>
              <input type="number" id="enrolStorageGB" class="tui-input" value="50" min="1">
            </div>
            <div class="enrol-field">
              <label>Storage Path</label>
              <input type="text" id="enrolStoragePath" class="tui-input" value="/data/netcdf-store">
            </div>
          </div>
          <span class="enrol-hint">Absolute path on the remote machine where output files will be stored</span>
        </div>

        <div class="enrol-row-2">
          <div class="enrol-field">
            <label>Cores to Utilize</label>
            <input type="number" id="enrolCores" class="tui-input" placeholder="All" min="1">
            <span class="enrol-hint">Blank = all available cores</span>
          </div>
          <div class="enrol-field">
            <label>Max Parallel Jobs</label>
            <input type="number" id="enrolConcurrency" class="tui-input" value="2" min="1" max="32">
            <span class="enrol-hint">Jobs running simultaneously</span>
          </div>
        </div>

        <div class="dialog-actions">
          <button type="button" id="btnEnrolCancel" class="btn btn-ghost">Cancel</button>
          <button type="button" id="btnEnrolSubmit" class="btn btn-primary">Enrol Node</button>
        </div>
      </div>
    `,
    onMount(root) {
      root.querySelector("#enrolRoleStorage")?.addEventListener("change", e => {
        root.querySelector("#enrolStorageSub").style.display = e.target.checked ? "flex" : "none";
      });
      root.querySelector("#btnEnrolCancel")?.addEventListener("click", () => closeDialog(false));
      root.querySelector("#btnEnrolSubmit")?.addEventListener("click", async () => {
        const name = root.querySelector("#enrolNodeName")?.value.trim();
        if (!name) { window.toast("Enter a node name.", "error"); return; }
        const compute = root.querySelector("#enrolRoleCompute")?.checked ?? true;
        const storage = root.querySelector("#enrolRoleStorage")?.checked ?? false;
        if (!compute && !storage) { window.toast("Select at least one role.", "error"); return; }
        const concurrency = Math.max(1, parseInt(root.querySelector("#enrolConcurrency")?.value || "2", 10));
        const coresVal = parseInt(root.querySelector("#enrolCores")?.value || "0", 10);
        const storageGB = parseInt(root.querySelector("#enrolStorageGB")?.value || "50", 10);
        const storagePath = root.querySelector("#enrolStoragePath")?.value.trim() || "/data/netcdf-store";

        const submitBtn = root.querySelector("#btnEnrolSubmit");
        submitBtn.disabled = true; submitBtn.textContent = "Enrolling…";

        try {
          const body = { name, roles: { compute, storage }, concurrency };
          if (coresVal > 0) body.cores = coresVal;
          if (storage) { body.storageQuotaGB = storageGB; body.storagePath = storagePath; }
          const res = await fetchAdminJSON("/api/admin/nodes", { method: "POST", body });
          const token = res.token;
          const serverUrl = getPrimaryDomainUrl();
          const cmd = `netcdf-studio-node --server ${serverUrl} --token ${token}`;
          const curlCmd = `curl -fsSL ${serverUrl}/netcdf-studio-node.sh | bash -s -- --server ${serverUrl} --token ${token}`;

          closeDialog(false);
          showDialog({
            eyebrow: "NODES",
            title: "Node Enrolled",
            content: `
              <div class="dialog-stack">
                <div class="dialog-note" style="color:var(--yellow);border-color:var(--yellow);">
                  Token shown <strong>once only</strong> — it cannot be recovered. Copy and run on <strong>${escapeHtml(name)}</strong>.
                </div>

                <h4 style="font-size:0.85rem;font-weight:700;margin:16px 0 8px;">⚡ One-Liner Auto-Install (Recommended)</h4>
                <div class="enrol-token-block" style="position:relative;">
                  <pre style="margin:0;white-space:pre-wrap;word-break:break-all;">${escapeHtml(curlCmd)}</pre>
                  <button id="btnCopyCurl" class="btn btn-ghost btn-sm" style="position:absolute;top:8px;right:8px;"><i class="fa-regular fa-copy"></i></button>
                </div>
                <p style="font-size:0.72rem;color:var(--muted);margin:6px 0;">Auto-installs Node.js, netcdf-studio-node, configures, and starts as a service</p>

                <h4 style="font-size:0.85rem;font-weight:700;margin:16px 0 8px;">Manual Command</h4>
                <div class="enrol-token-block">${escapeHtml(cmd)}</div>
                <div class="enrol-token-copy">
                  <button id="btnCopyNodeToken" class="btn btn-ghost btn-sm"><i class="fa-regular fa-copy"></i> Copy Manual Command</button>
                </div>

                <div class="dialog-actions">
                  <button type="button" id="btnTokenDone" class="btn btn-primary">I've copied it</button>
                </div>
              </div>
            `,
            onMount(r) {
              r.querySelector("#btnCopyCurl")?.addEventListener("click", () => {
                navigator.clipboard.writeText(curlCmd).then(() => window.toast("One-liner copied!", "success"));
              });
              r.querySelector("#btnCopyNodeToken")?.addEventListener("click", () => {
                navigator.clipboard.writeText(cmd).then(() => window.toast("Manual command copied!", "success"));
              });
              r.querySelector("#btnTokenDone")?.addEventListener("click", () => closeDialog(false));
            },
          });
          void renderNodes();
        } catch (err) {
          submitBtn.disabled = false; submitBtn.textContent = "Enrol Node";
          window.toast(err.message || "Failed to enrol node.", "error");
        }
      });
    },
  });
});

navItems.forEach(item => {
  item.addEventListener("click", () => {
    switchPage(item.dataset.page, item.dataset.title || item.textContent.trim());
    if (window.innerWidth <= 900) {
      toggleMobileSidebar(false);
    }
  });
});

// Redirect merged pages
const _origSwitchPage = switchPage;
window.switchPage = function(pageId, title, updateUrl) {
  if (pageId === "pagePolicies") return _origSwitchPage("pageConfigs", "Settings", updateUrl);
  if (pageId === "pageDisk")    return _origSwitchPage("pageNodes", "Infrastructure", updateUrl);
  return _origSwitchPage(pageId, title, updateUrl);
};

// Wire up data-page-link buttons (e.g. "View Nodes" link in Settings)
document.querySelectorAll("[data-page-link]").forEach(el => {
  el.addEventListener("click", () => {
    const target = el.dataset.pageLink;
    if (target) switchPage(target, document.querySelector(`[data-page="${target}"]`)?.dataset.title || target);
  });
});

// Accordion nav groups — one open at a time
(function initNavAccordion() {
  const groups = Array.from(document.querySelectorAll(".nav-group[data-group]"));
  const STORAGE_KEY = "admin-nav-open-group";
  const saved = localStorage.getItem(STORAGE_KEY) || "operations";

  function setGroup(openId) {
    groups.forEach(g => {
      const id = g.dataset.group;
      if (id === openId) {
        g.classList.remove("collapsed");
      } else {
        g.classList.add("collapsed");
      }
    });
    localStorage.setItem(STORAGE_KEY, openId);
  }

  setGroup(saved);

  groups.forEach(g => {
    const toggle = g.querySelector(".nav-group-toggle");
    toggle?.addEventListener("click", () => {
      const isCollapsed = g.classList.contains("collapsed");
      setGroup(isCollapsed ? g.dataset.group : "__none__");
    });
  });

  // When a nav item inside a collapsed group is activated, expand its group
  const origSwitchPage = window.switchPage;
  if (typeof switchPage === "function") {
    const _switch = switchPage;
    window._expandNavGroupForPage = (pageId) => {
      const btn = document.querySelector(`.nav-item[data-page="${pageId}"]`);
      const group = btn?.closest(".nav-group[data-group]");
      if (group) setGroup(group.dataset.group);
    };
  }
})();

document.getElementById("btnPrevQueue")?.addEventListener("click", () => {
  if (queuePage > 1) {
    queuePage -= 1;
    renderQueue();
  }
});

document.getElementById("btnNextQueue")?.addEventListener("click", () => {
  const pageCount = Math.max(Math.ceil(getQueueRequests().length / QUEUE_PAGE_SIZE), 1);
  if (queuePage < pageCount) {
    queuePage += 1;
    renderQueue();
  }
});


[
  userSearch,
  userStatusFilter,
  userRoleFilter,
].forEach(input => {
  input?.addEventListener("input", () => renderUsers());
  input?.addEventListener("change", () => renderUsers());
});

[
  requestSearch,
  requestStatusFilter,
  requestTypeFilter,
  requestLiveOnly,
].forEach(input => {
  input?.addEventListener("input", () => renderRequests());
  input?.addEventListener("change", () => renderRequests());
});


document.getElementById("btnCloseUserDetail")?.addEventListener("click", () => {
  document.getElementById("userDetailPanel")?.classList.add("hidden");
});

document.getElementById("btnCloseRequestDetail")?.addEventListener("click", () => {
  document.getElementById("requestDetailPanel")?.classList.add("hidden");
});

document.getElementById("btnCloseActivityDetail")?.addEventListener("click", () => {
  document.getElementById("activityDetailPanel")?.classList.add("hidden");
});

requestBody?.addEventListener("click", async event => {
  const button = event.target.closest("[data-request-action]");
  if (!button) return;

  const action = button.dataset.requestAction;
  const jobId = button.dataset.jobId;
  if (!action || !jobId) return;

  if (action === "inspect") {
    await openRequestDetails(jobId);
    return;
  }

  await handleRequestOperation(action, jobId, button);
});

userBody?.addEventListener("click", async event => {
  const button = event.target.closest("[data-user-action]");
  if (!button) return;

  const action = button.dataset.userAction;
  const uid = button.dataset.uid;
  if (!action || !uid) return;

  await handleUserTableAction(action, uid, button, button.dataset.nextStatus || "");
});

userCardsMobile?.addEventListener("click", async event => {
  const button = event.target.closest("[data-user-action]");
  if (!button) return;

  const action = button.dataset.userAction;
  const uid = button.dataset.uid;
  if (!action || !uid) return;

  await handleUserTableAction(action, uid, button, button.dataset.nextStatus || "");
});

[membershipPlanGrid, membershipApprovalList].forEach(container => {
  container?.addEventListener("click", async event => {
    const button = event.target.closest("[data-membership-action]");
    if (!button) return;

    const action = button.dataset.membershipAction;
    if (!action) return;

    if (action === "edit-plan") {
      await openMembershipPlanEditor(button.dataset.planId || "");
      return;
    }
    if (action === "delete-plan") {
      const planId = button.dataset.planId || "";
      if (!planId) return;
      const confirmed = await askConfirm({
        eyebrow: "MEMBERSHIP PLANS",
        title: `Delete ${planId} plan?`,
        message: `This will hide the ${planId} plan from the docs page and block new applications. Existing users are unaffected.`,
        confirmLabel: "Delete Plan",
      });
      if (!confirmed) return;
      try {
        await fetchAdminJSON(`/api/admin/membership/plans/${encodeURIComponent(planId)}`, { method: "DELETE" });
        window.toast(`${planId} plan deleted.`, "success");
        await loadOverviewData();
      } catch (err) {
        window.toast(err.message || "Failed to delete plan.", "error");
      }
      return;
    }
    if (action === "approve-request") {
      const requestId = button.dataset.requestId || "";
      if (requestId) {
        await openMembershipApprovalDialog(requestId);
      }
      return;
    }
    if (action === "decline-request") {
      const requestId = button.dataset.requestId || "";
      if (requestId) {
        await declineMembershipRequestAction(requestId, button);
      }
      return;
    }
    if (action === "expire-user") {
      const uid = button.dataset.uid || "";
      if (uid) {
        await expireMembershipAction(uid, button);
      }
    }
  });
});

btnEditMembershipConfig?.addEventListener("click", () => openAddPlanDialog());

document.getElementById("btnEditMembershipConfigConfigs")?.addEventListener("click", async () => {
  await openMembershipConfigEditor();
});

document.getElementById("btnEditServerConfig")?.addEventListener("click", () => {
  showDialog({
    eyebrow: "SERVER_CONFIG",
    title: "Environment Variables",
    content: `
      <div class="dialog-info-block">
        <p style="font-size:0.72rem;color:var(--fg-dim);margin-bottom:12px;">
          Server configuration is set via environment variables and requires a server restart to change.
          Common variables are listed below.
        </p>
        <div class="config-item"><span class="config-label">PORT</span><span class="config-value">3000 (default)</span></div>
        <div class="config-item"><span class="config-label">SERVER_SECRET</span><span class="config-value">AES encryption key</span></div>
        <div class="config-item"><span class="config-label">S3_ENDPOINT</span><span class="config-value">S3 / MinIO endpoint URL</span></div>
        <div class="config-item"><span class="config-label">S3_BUCKET</span><span class="config-value">bucket name (default: netcdfstudio)</span></div>
        <div class="config-item"><span class="config-label">S3_ACCESS_KEY / S3_SECRET_KEY</span><span class="config-value">S3 credentials</span></div>
        <div class="config-item"><span class="config-label">PUBLIC_BASE_URL</span><span class="config-value">canonical origin URL</span></div>
        <div class="config-item"><span class="config-label">PYTHON_BIN</span><span class="config-value">python3 binary path</span></div>
        <div class="config-item"><span class="config-label">LOG_LEVEL</span><span class="config-value">info | debug | warn | error</span></div>
      </div>
    `,
  });
});

btnToggleTheme?.addEventListener("click", () => {
  const currentTheme = document.documentElement.getAttribute("data-theme") || "dark";
  const nextTheme = currentTheme === "dark" ? "light" : "dark";
  applyTheme(nextTheme);
});

document.getElementById("btnToggleThemeMobile")?.addEventListener("click", () => {
  const currentTheme = document.documentElement.getAttribute("data-theme") || "dark";
  applyTheme(currentTheme === "dark" ? "light" : "dark");
});

applyTheme(localStorage.getItem("admin-theme") || "dark");

const handleAdminLogin = async () => {
  const email = adminEmailInput.value.trim();
  const pass = adminPassInput.value;
  if (!email || !pass) {
    window.toast("Credentials required.", "error");
    return;
  }

  try {
    btnAdminLogin.disabled = true;
    btnAdminLogin.textContent = "VERIFYING...";
    await signInWithEmailAndPassword(auth, email, pass);
  } catch (err) {
    window.toast(`Authentication Failed: ${err.message}`, "error");
  } finally {
    btnAdminLogin.disabled = false;
    btnAdminLogin.innerHTML = '<i class="fa-solid fa-key"></i> AUTHENTICATE_SYSTEM';
  }
};

btnAdminLogin?.addEventListener("click", handleAdminLogin);
document.getElementById("adminLoginForm")?.addEventListener("submit", (e) => { e.preventDefault(); handleAdminLogin(); });

onAuthStateChanged(auth, async user => {
  // Hide loading overlay immediately
  const loadingOverlay = document.getElementById("adminLoadingOverlay");
  if (loadingOverlay) loadingOverlay.classList.add("hidden");

  if (!user) {
    currentAdmin = null;
    stopRefreshLoop();
    showAuthOverlay();
    return;
  }

  // Show loading state while verifying
  adminAuthOverlay?.classList.add("hidden");
  adminApp?.classList.remove("hidden");

  try {
    const verify = await fetchAdminJSON("/api/admin/verify");
    if (!verify?.ok) {
      throw new Error("Access denied: you are not an authorized super admin.");
    }

    currentAdmin = user;
    await Promise.all([loadOverviewData(), ensureUsersLoaded(true)]);
    showAdminPanel();
    startRefreshLoop();
    startServiceHealthPolling();
  } catch (err) {
    handleAuthError(err.message || "System error: failed to verify admin credentials.");
  }
});

if (btnRunCleanup) {
  btnRunCleanup.addEventListener("click", async () => {
    const confirmed = await askConfirm({
      eyebrow: "STORAGE_MAINTENANCE",
      title: "TRIGGER_MANUAL_PURGE",
      message: "This will remove expired persisted jobs and refresh retained admin job history.",
      confirmLabel: "RUN_PURGE",
    });

    if (!confirmed) return;

    try {
      btnRunCleanup.disabled = true;
      btnRunCleanup.textContent = "PURGING...";
      const result = await fetchAdminJSON("/api/admin/cleanup", { method: "POST" });
      window.toast(result.message || "Cleanup finished.", "success");
      currentStats = null;
      await loadOverviewData();
      if (allUsers.length > 0) {
        await loadUsers(true);
      }
    } catch (err) {
      window.toast(err.message || "Cleanup failed.", "error");
    } finally {
      btnRunCleanup.disabled = false;
      btnRunCleanup.textContent = "TRIGGER_MANUAL_PURGE";
    }
  });
}

const exitAdminAction = async () => {
  try {
    if (auth.currentUser) await signOut(auth);
  } catch (err) {
    console.warn("Admin sign-out failed:", err);
  } finally {
    window.location.href = "../";
  }
};
btnExitAdmin?.addEventListener("click", exitAdminAction);
document.getElementById("btnExitAdminMobile")?.addEventListener("click", exitAdminAction);

btnAdminBack?.addEventListener("click", () => {
  window.location.href = "../";
});

document.getElementById("qaRefreshAll")?.addEventListener("click", async () => {
  window.toast("Refreshing all data...", "info");
  currentStats = null;
  await refreshAdminDataBundle();
  window.toast("Data refreshed.", "success");
});

document.getElementById("qaClearCache")?.addEventListener("click", async () => {
  const confirmed = await askConfirm({
    eyebrow: "CACHE_CLEAR",
    title: "CLEAR_CACHE",
    message: "This will clear cached data. Continue?",
    confirmLabel: "CLEAR",
  });
  if (confirmed) {
    caches?.keys?.().then(keys => keys.forEach(key => caches.delete(key)));
    window.toast("Cache cleared.", "success");
  }
});

document.getElementById("qaExportUsers")?.addEventListener("click", () => {
  const csv = "uid,email,role,status,createdAt\n" + allUsers.map(u => 
    `${u.uid},${u.email || ""},${u.role || ""},${u.status || ""},${u.createdAt || ""}`
  ).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `users_${new Date().toISOString().split("T")[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  window.toast("Users exported.", "success");
});

document.getElementById("qaExportJobs")?.addEventListener("click", () => {
  const csv = "id,uid,filename,status,jobType,createdAt,updatedAt\n" + allRequests.map(r => 
    `${r.id},${r.uid},${r.filename || ""},${r.status || ""},${r.jobType || ""},${r.createdAt || ""},${r.updatedAt || ""}`
  ).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `jobs_${new Date().toISOString().split("T")[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  window.toast("Jobs exported.", "success");
});

document.getElementById("qaBulkNotify")?.addEventListener("click", () => {
  const plans = Array.isArray(membershipOverview?.plans) ? membershipOverview.plans : [];
  const planOptions = plans.map(p =>
    `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.id)}</option>`
  ).join("");

  showDialog({
    eyebrow: "ADMIN_ACTION",
    title: "BROADCAST_NOTIFICATION",
    content: `
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <label class="form-label">Message</label>
          <textarea id="bulkNotifyMessage" class="tui-input" rows="3" maxlength="300"
            placeholder="Enter message to send to users..." style="width:100%;resize:vertical;"></textarea>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
          <div>
            <label class="form-label">Level</label>
            <select id="bulkNotifyLevel" class="tui-input" style="width:100%;">
              <option value="info">Info</option>
              <option value="success">Success</option>
              <option value="warning">Warning</option>
              <option value="error">Error</option>
            </select>
          </div>
          <div>
            <label class="form-label">Target</label>
            <select id="bulkNotifyTarget" class="tui-input" style="width:100%;">
              <option value="all">All Users</option>
              <option value="active">Active Members</option>
              ${planOptions}
            </select>
          </div>
        </div>
        <div id="bulkNotifyStatus" style="display:none;font-size:0.85em;opacity:0.7;"></div>
        <button id="bulkNotifySend" class="btn btn-primary" style="align-self:flex-end;">
          <i class="fa-solid fa-paper-plane"></i> Send Notification
        </button>
      </div>
    `,
    onMount(body) {
      body.querySelector("#bulkNotifySend")?.addEventListener("click", async () => {
        const message = body.querySelector("#bulkNotifyMessage")?.value?.trim();
        const level = body.querySelector("#bulkNotifyLevel")?.value || "info";
        const targetGroup = body.querySelector("#bulkNotifyTarget")?.value || "all";
        const statusEl = body.querySelector("#bulkNotifyStatus");
        if (!message) { window.toast("Message is required.", "error"); return; }

        const btn = body.querySelector("#bulkNotifySend");
        btn.disabled = true;
        btn.textContent = "Sending...";
        try {
          const data = await fetchAdminJSON("/api/admin/notify/broadcast", {
            method: "POST",
            body: { message, level, targetGroup },
          });
          const label = targetGroup === "all" ? "all connected users" : `${data.count} user(s)`;
          if (statusEl) { statusEl.textContent = `Sent to ${label}.`; statusEl.style.display = "block"; }
          window.toast(`Notification sent to ${label}.`, "success");
          btn.textContent = "Sent";
        } catch (err) {
          window.toast(err.message || "Failed to send notification.", "error");
          btn.disabled = false;
          btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Send Notification';
        }
      });
    },
  });
});

document.getElementById("qaSystemHealth")?.addEventListener("click", async () => {
  window.toast("Running health check...", "info");
  await refreshAdminDataBundle();
  const health = currentStats;
  if (health) {
    const cpu = health.cpuUsage || 0;
    const ram = ((health.ramUsedBytes || 0) / (health.ramTotalBytes || 1) * 100).toFixed(1);
    window.toast(`Health: CPU ${cpu.toFixed(1)}% | RAM ${ram}%`, "success");
  }
});

document.getElementById("btnRefreshData")?.addEventListener("click", async () => {
  window.toast("Refreshing...", "info");
  await refreshAdminDataBundle();
  window.toast("Data refreshed.", "success");
});

document.getElementById("btnNotifications")?.addEventListener("click", () => {
  window.toast("No new notifications.", "info");
});

const globalSearch = document.getElementById("globalSearch");
let searchDropdown = null;
let searchTimeout = null;

function createSearchDropdown() {
  if (searchDropdown) return searchDropdown;
  searchDropdown = document.createElement("div");
  searchDropdown.className = "search-dropdown hidden";
  searchDropdown.id = "globalSearchDropdown";
  return searchDropdown;
}

function showSearchResults(results) {
  let dropdown = document.getElementById("globalSearchDropdown");
  if (!dropdown) {
    dropdown = createSearchDropdown();
    const searchBox = globalSearch?.parentElement;
    if (searchBox) {
      searchBox.appendChild(dropdown);
    }
  }
  
  if (results.users.length === 0 && results.jobs.length === 0 && results.requests.length === 0) {
    dropdown.innerHTML = '<div class="search-no-results">No results found</div>';
  } else {
    let html = "";
    
    if (results.users.length > 0) {
      html += `<div class="search-section"><div class="search-section-title">USERS</div>`;
      results.users.slice(0, 5).forEach(user => {
        html += `
          <div class="search-result-item" data-action="user" data-id="${user.uid}">
            <div class="search-result-icon user"><i class="fa-solid fa-user"></i></div>
            <div class="search-result-info">
              <strong>${escapeHtml(user.profile?.fullName || user.email || user.uid)}</strong>
              <span>${escapeHtml(user.email || user.uid)}</span>
            </div>
          </div>
        `;
      });
      html += `</div>`;
    }
    
    if (results.jobs.length > 0) {
      html += `<div class="search-section"><div class="search-section-title">JOBS</div>`;
      results.jobs.slice(0, 5).forEach(job => {
        html += `
          <div class="search-result-item" data-action="job" data-id="${job.id}">
            <div class="search-result-icon job"><i class="fa-solid fa-gear"></i></div>
            <div class="search-result-info">
              <strong>${escapeHtml(job.id?.slice(0, 12))}...</strong>
              <span>${escapeHtml(job.filename || "Unknown")} - ${job.status}</span>
            </div>
          </div>
        `;
      });
      html += `</div>`;
    }
    
    dropdown.innerHTML = html;
    
    dropdown.querySelectorAll(".search-result-item").forEach(item => {
      item.addEventListener("click", () => {
        const action = item.dataset.action;
        const id = item.dataset.id;
        dropdown.classList.add("hidden");
        globalSearch.value = "";
        
        if (action === "user") {
          switchPage("pageUsers", "USERS");
          document.getElementById("userSearch").value = id;
          ensureUsersLoaded();
        } else if (action === "job") {
          switchPage("pageRequests", "REQUESTS");
          openRequestDetails(id);
        }
      });
    });
  }
  
  dropdown.classList.remove("hidden");
}

function performSearch(query) {
  if (!query || query.length < 2) {
    const dropdown = document.getElementById("globalSearchDropdown");
    if (dropdown) dropdown.classList.add("hidden");
    return;
  }
  
  const q = query.toLowerCase();
  
  const userResults = allUsers.filter(user => {
    const name = (user.profile?.fullName || "").toLowerCase();
    const email = (user.email || "").toLowerCase();
    const uid = (user.uid || "").toLowerCase();
    return name.includes(q) || email.includes(q) || uid.includes(q);
  });
  
  const jobResults = allRequests.filter(req => {
    const filename = (req.filename || "").toLowerCase();
    const id = (req.id || "").toLowerCase();
    const uid = (req.uid || "").toLowerCase();
    return filename.includes(q) || id.includes(q) || uid.includes(q);
  });
  
  showSearchResults({ users: userResults, jobs: jobResults, requests: [] });
}

globalSearch?.addEventListener("input", (e) => {
  clearTimeout(searchTimeout);
  const query = e.target.value.trim();
  
  if (query.length < 2) {
    const dropdown = document.getElementById("globalSearchDropdown");
    if (dropdown) dropdown.classList.add("hidden");
    return;
  }
  
  searchTimeout = setTimeout(() => {
    performSearch(query);
  }, 300);
});

globalSearch?.addEventListener("keypress", async (e) => {
  if (e.key === "Enter") {
    const query = e.target.value.trim();
    if (query) {
      const dropdown = document.getElementById("globalSearchDropdown");
      if (dropdown) dropdown.classList.add("hidden");
      
      switchPage("pageUsers", "USERS");
      document.getElementById("userSearch").value = query;
      await ensureUsersLoaded();
    }
  }
});

globalSearch?.addEventListener("blur", () => {
  setTimeout(() => {
    const dropdown = document.getElementById("globalSearchDropdown");
    if (dropdown) dropdown.classList.add("hidden");
  }, 200);
});

globalSearch?.addEventListener("focus", () => {
  const query = globalSearch.value.trim();
  if (query.length >= 2) {
    performSearch(query);
  }
});

function toggleMobileSidebar(show) {
  document.body.classList.toggle("sidebar-active", show);
}

btnMobileNav?.addEventListener("click", () => toggleMobileSidebar(true));
sidebarOverlay?.addEventListener("click", () => toggleMobileSidebar(false));
btnCloseAdminDialog?.addEventListener("click", () => closeDialog(false));
adminDialogLayer?.addEventListener("click", event => {
  if (event.target === adminDialogLayer) {
    closeDialog(false);
  }
});

window.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    if (!adminDialogLayer?.classList.contains("hidden")) {
      closeDialog(false);
      return;
    }

    if (document.body.classList.contains("sidebar-active")) {
      toggleMobileSidebar(false);
    }
  }
});

// Activity log filters — reset to page 1 and re-render on any change
["activityTypeFilter", "activityTypeFilter2", "activityLevelFilter", "activityTimeFilter"].forEach(id => {
  document.getElementById(id)?.addEventListener("change", () => renderActivityLog(true));
});
document.getElementById("activitySearch")?.addEventListener("input", () => renderActivityLog(true));

// No service worker on admin: either accessed via /admin path or via admin.* subdomain.
const _isAdminContext = window.location.pathname.startsWith("/admin") ||
  window.location.hostname.startsWith("admin.");
if (!_isAdminContext && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("../sw.js").then(reg => {
      console.log("Admin Service Worker registered", reg);
    }).catch(err => {
      console.error("Admin Service Worker failed", err);
    });
}

// ── Disk Analytics ────────────────────────────────────────────────────────────

function fmtBytes(bytes) {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes >= 1099511627776) return (bytes / 1099511627776).toFixed(1) + " TB";
  if (bytes >= 1073741824)    return (bytes / 1073741824).toFixed(1) + " GB";
  if (bytes >= 1048576)       return (bytes / 1048576).toFixed(0) + " MB";
  return (bytes / 1024).toFixed(0) + " KB";
}

function diskBar(pct, warn = 80, danger = 90) {
  const color = pct >= danger ? "#e05252" : pct >= warn ? "#f0a030" : "#4caf8a";
  return `<div style="display:flex;align-items:center;gap:8px;">
    <div style="flex:1;height:8px;background:var(--border);border-radius:2px;min-width:80px;">
      <div style="width:${Math.min(100,pct).toFixed(1)}%;height:100%;background:${color};border-radius:2px;"></div>
    </div>
    <span style="font-size:0.7rem;width:38px;text-align:right;">${pct.toFixed(1)}%</span>
  </div>`;
}

async function renderDiskAnalytics() {
  const primaryPanel = document.getElementById("diskPrimaryPanel");
  const mountsBody   = document.getElementById("diskMountsBody");
  const mountCount   = document.getElementById("diskMountCount");

  if (primaryPanel) primaryPanel.innerHTML = '<div class="empty-state">Loading…</div>';
  if (mountsBody)   mountsBody.innerHTML   = '<tr><td colspan="6" class="table-empty-cell"><div class="empty-state-full"><i class="fa-solid fa-spinner fa-spin"></i><p>Loading…</p></div></td></tr>';
  if (nodesBody)    nodesBody.innerHTML    = '<tr><td colspan="7" class="table-empty-cell"><div class="empty-state-full"><i class="fa-solid fa-spinner fa-spin"></i><p>Loading…</p></div></td></tr>';

  let data;
  try {
    data = await fetchAdminJSON("/api/admin/disk");
    if (!data.ok) throw new Error(data.error || "API error");
  } catch (err) {
    const msg = `<div class="empty-state" style="color:var(--danger);">Failed to load disk data: ${err.message}</div>`;
    if (primaryPanel) primaryPanel.innerHTML = msg;
    if (mountsBody)   mountsBody.innerHTML   = `<tr><td colspan="6" class="table-empty-cell">${msg}</td></tr>`;
    if (nodesBody)    nodesBody.innerHTML    = `<tr><td colspan="7" class="table-empty-cell">${msg}</td></tr>`;
    return;
  }

  // Primary storage (S3 or local)
  if (primaryPanel) {
    if (data.s3) {
      const s = data.s3;
      const usedPct = s.usedPct ?? 0;
      const barGradient = usedPct >= 90
        ? "linear-gradient(90deg, #e05252, #f87171)"
        : usedPct >= 75
        ? "linear-gradient(90deg, #4caf8a, #f0a030)"
        : "linear-gradient(90deg, #4caf8a, #34d399)";
      const availColor = usedPct >= 90 ? "var(--danger)" : usedPct >= 75 ? "var(--admin-yellow)" : "var(--admin-green)";
      const noQuota = !s.bucketQuotaSet;
      primaryPanel.innerHTML = `
        <div class="infra-s3-hero">
          ${noQuota ? `<div style="font-size:0.68rem;color:var(--admin-yellow);background:rgba(226,191,89,0.08);border:1px solid rgba(226,191,89,0.25);border-radius:6px;padding:7px 12px;margin-bottom:12px;"><i class="fa-solid fa-triangle-exclamation" style="margin-right:6px;"></i>No bucket quota configured on MinIO — set one with <code>mc admin quota set ${escapeHtml(s.bucket || "myminio")}/${escapeHtml(s.bucket || "bucket")} --size &lt;GB&gt;GiB</code></div>` : ""}
          <div class="infra-s3-tiles">
            <div class="infra-s3-tile">
              <span class="infra-s3-tile-label">Used</span>
              <span class="infra-s3-tile-value">${fmtBytes(s.usedBytes ?? 0)}</span>
            </div>
            <div class="infra-s3-tile">
              <span class="infra-s3-tile-label">Available</span>
              <span class="infra-s3-tile-value" style="color:${noQuota ? "var(--fg-dim)" : availColor};">${noQuota ? "—" : fmtBytes(s.availableBytes ?? 0)}</span>
            </div>
            <div class="infra-s3-tile">
              <span class="infra-s3-tile-label">Bucket Quota</span>
              <span class="infra-s3-tile-value" style="${noQuota ? "color:var(--fg-dim);font-size:0.85rem;" : ""}">${noQuota ? "Not set" : fmtBytes(s.totalQuotaBytes ?? 0)}</span>
            </div>
          </div>
          ${!noQuota ? `
          <div class="infra-s3-bar-wrap">
            <div class="infra-s3-bar-fill" style="width:${Math.min(100,usedPct).toFixed(1)}%;background:${barGradient};"></div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <span style="font-size:0.65rem;color:var(--fg-dim);">Bucket utilization</span>
            <span style="font-size:0.8rem;font-weight:800;font-family:'JetBrains Mono',monospace;color:${availColor};">${usedPct.toFixed(1)}%</span>
          </div>` : ""}
          <div class="infra-s3-meta">
            <span class="infra-s3-pill"><i class="fa-solid fa-bucket"></i>${escapeHtml(s.bucket || "—")}</span>
            <span class="infra-s3-pill"><i class="fa-solid fa-link"></i>${escapeHtml(s.endpoint || "—")}</span>
            <span class="infra-s3-pill"><i class="fa-solid fa-users"></i>${formatNumber(s.userCount ?? 0)} users</span>
          </div>
        </div>`;
    } else {
      const d = data.primary;
      if (!d) {
        primaryPanel.innerHTML = '<div class="empty-state">Storage metrics unavailable on this platform.</div>';
      } else {
        primaryPanel.innerHTML = `
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-bottom:14px;">
            <div style="text-align:center;">
              <div style="font-size:0.65rem;color:var(--muted);margin-bottom:4px;">Total</div>
              <div style="font-size:1.1rem;font-weight:700;">${fmtBytes(d.total)}</div>
            </div>
            <div style="text-align:center;">
              <div style="font-size:0.65rem;color:var(--muted);margin-bottom:4px;">Used</div>
              <div style="font-size:1.1rem;font-weight:700;">${fmtBytes(d.used)}</div>
            </div>
            <div style="text-align:center;">
              <div style="font-size:0.65rem;color:var(--muted);margin-bottom:4px;">Free</div>
              <div style="font-size:1.1rem;font-weight:700;color:var(--success);">${fmtBytes(d.free)}</div>
            </div>
          </div>
          ${diskBar(d.usedPercent)}`;
      }
    }
  }

  // Hide mounts table in S3 mode
  const mountsCard = document.getElementById("diskMountsCard");
  if (mountsCard) mountsCard.style.display = data.s3 ? "none" : "";

  // Mounted filesystems
  if (mountsBody && !data.s3) {
    const mounts = data.mounts || [];
    if (mountCount) mountCount.textContent = `${mounts.length} mount${mounts.length !== 1 ? "s" : ""}`;
    if (!mounts.length) {
      mountsBody.innerHTML = '<tr><td colspan="6" class="table-empty-cell"><div class="empty-state-full"><i class="fa-solid fa-hard-drive"></i><p>No mount data returned.</p></div></td></tr>';
    } else {
      mountsBody.innerHTML = mounts.map(m => `
        <tr>
          <td><code style="font-size:0.72rem;">${m.mountPoint}</code></td>
          <td style="font-size:0.68rem;color:var(--muted);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${m.filesystem}">${m.filesystem}</td>
          <td>${fmtBytes(m.total)}</td>
          <td>${fmtBytes(m.used)}</td>
          <td style="color:var(--success);">${fmtBytes(m.free)}</td>
          <td style="min-width:140px;">${diskBar(m.usedPercent)}</td>
        </tr>`).join("");
    }
  }

}

document.getElementById("btnRefreshDisk")?.addEventListener("click", () => void renderDiskAnalytics());

// ── Middleware Logs ───────────────────────────────────────────────────────────

const MW_HEAT_PAGE_SIZE = 15;
const mwState = {
  offset: 0, limit: 200, liveInterval: null, liveOn: false, activeTab: "traffic",
  heatPage: { calls: 0, slow: 0, cat: 0 },
  heatData: { calls: [], slow: [], cat: [] },
};

// ── Middleware tab switching ───────────────────────────────────────────────
document.querySelectorAll(".mw-tab").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".mw-tab").forEach(t => t.classList.remove("active"));
    btn.classList.add("active");
    mwState.activeTab = btn.dataset.mwtab;
    document.getElementById("mwTabTraffic")?.classList.toggle("hidden", mwState.activeTab !== "traffic");
    document.getElementById("mwTabLog")?.classList.toggle("hidden",     mwState.activeTab !== "log");
    document.getElementById("mwTabAudit")?.classList.toggle("hidden",   mwState.activeTab !== "audit");
    if (mwState.activeTab === "audit") renderAuditLog();
    else renderMiddlewareLogs();
  });
});

// ── Heatmap helpers ───────────────────────────────────────────────────────
const CATEGORY_ICONS = {
  nodes: "fa-network-wired", storage: "fa-database", users: "fa-users",
  membership: "fa-id-card", jobs: "fa-bolt", convert: "fa-arrows-rotate",
  admin: "fa-shield-halved", auth: "fa-key", api: "fa-plug", static: "fa-file",
};
const CATEGORY_COLORS = {
  nodes: "#60a5fa", storage: "#34d399", users: "#a78bfa",
  membership: "#f472b6", jobs: "#fb923c", convert: "#facc15",
  admin: "#94a3b8", auth: "#f87171", api: "#67e8f9", static: "#6b7280",
};

function normPath(path) {
  return path
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "/:id")
    .replace(/\/[0-9a-zA-Z_-]{20,}/g, "/:id")
    .replace(/\?.*$/, "");
}

function renderHeatmapPage(containerId, key, labelFn, valueFn, barColorFn) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const rows = mwState.heatData[key] || [];
  if (!rows.length) { el.innerHTML = '<div style="font-size:0.68rem;color:var(--muted);padding:8px 0;">No data</div>'; return; }
  const page   = mwState.heatPage[key] || 0;
  const total  = rows.length;
  const pages  = Math.ceil(total / MW_HEAT_PAGE_SIZE);
  const slice  = rows.slice(page * MW_HEAT_PAGE_SIZE, (page + 1) * MW_HEAT_PAGE_SIZE);
  const maxVal = valueFn(rows[0]);

  const bars = slice.map(r => {
    const pct   = maxVal > 0 ? Math.min((valueFn(r) / maxVal) * 100, 100) : 0;
    const color = typeof barColorFn === "function" ? barColorFn(r) : barColorFn;
    return `<div class="mw-heatrow">
      <span class="mw-heatrow-label" title="${escapeHtml(String(labelFn(r)))}">${escapeHtml(String(labelFn(r)))}</span>
      <div class="mw-heatrow-bar-wrap">
        <div class="mw-heatrow-bar" style="width:${pct.toFixed(1)}%;background:${color};"></div>
      </div>
      <span class="mw-heatrow-val">${valueFn(r)}</span>
    </div>`;
  }).join("");

  const from = page * MW_HEAT_PAGE_SIZE + 1;
  const to   = Math.min(from + MW_HEAT_PAGE_SIZE - 1, total);
  const pager = pages > 1 ? `
    <div class="mw-heat-pager">
      <button class="mw-heat-nav" ${page === 0 ? "disabled" : ""} onclick="mwHeatNav('${key}',-1)">&#8249;</button>
      <span>${from}–${to} / ${total}</span>
      <button class="mw-heat-nav" ${page >= pages - 1 ? "disabled" : ""} onclick="mwHeatNav('${key}',1)">&#8250;</button>
    </div>` : "";

  el.innerHTML = bars + pager;
}

function mwHeatNav(key, dir) {
  const total = mwState.heatData[key]?.length || 0;
  const pages = Math.ceil(total / MW_HEAT_PAGE_SIZE);
  mwState.heatPage[key] = Math.max(0, Math.min((mwState.heatPage[key] || 0) + dir, pages - 1));
  // Re-render just this heatmap
  const idMap = { calls: ["mwHeatmapCalls", r => r.p, r => r.c, "var(--admin-cyan)"],
                  slow:  ["mwHeatmapSlow",  r => r.p, r => r.avg, "#fb923c"],
                  cat:   ["mwHeatmapCategory", r => r[0], r => r[1], r => CATEGORY_COLORS[r[0]] || "var(--admin-green)"] };
  const [cid, lFn, vFn, bFn] = idMap[key];
  renderHeatmapPage(cid, key, lFn, vFn, bFn);
}

// ── Main traffic log renderer ─────────────────────────────────────────────
async function renderMiddlewareLogs() {
  const level    = document.getElementById("mwFilterLevel")?.value || "all";
  const method   = document.getElementById("mwFilterMethod")?.value || "";
  const prefix   = document.getElementById("mwFilterPrefix")?.value || "";
  const category = document.getElementById("mwFilterCategory")?.value || "";

  let url = `/api/admin/middleware/logs?level=${encodeURIComponent(level)}&limit=${mwState.limit}&offset=${mwState.offset}`;
  if (prefix) url += `&prefix=${encodeURIComponent(prefix)}`;

  let data;
  try {
    data = await fetchAdminJSON(url);
  } catch (err) {
    const tbody = document.getElementById("middlewareLogsBody");
    if (tbody) tbody.innerHTML = `<tr><td colspan="8" class="table-empty-cell"><div class="empty-state" style="color:var(--danger);">Failed: ${escapeHtml(err.message)}</div></td></tr>`;
    return;
  }

  const logs = Array.isArray(data.logs) ? data.logs : [];
  const total = data.total || 0;

  // Client-side filters
  let filtered = logs;
  if (method)   filtered = filtered.filter(e => e.method === method);
  if (category) filtered = filtered.filter(e => e.category === category);

  // Stats
  const all4xx = filtered.filter(e => e.status >= 400 && e.status < 500).length;
  const all5xx = filtered.filter(e => e.status >= 500).length;
  const all429 = filtered.filter(e => e.status === 429).length;
  const msList = filtered.map(e => e.ms || 0).sort((a, b) => a - b);
  const avgMs  = msList.length ? Math.round(msList.reduce((s, v) => s + v, 0) / msList.length) : 0;
  const p95Ms  = msList.length ? msList[Math.floor(msList.length * 0.95)] : 0;

  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setText("mwStatTotal", total.toLocaleString());
  setText("mwStat4xx",   all4xx.toLocaleString());
  setText("mwStat5xx",   all5xx.toLocaleString());
  setText("mwStatAvgMs", avgMs + " ms");
  setText("mwStat429",   all429.toLocaleString());
  setText("mwStatP95",   p95Ms + " ms");

  // Route heatmap — top 7 by call count
  const routeCounts = {};
  const routeMs = {};
  const catCounts = {};
  for (const e of filtered) {
    const r = normPath(e.path || "");
    routeCounts[r] = (routeCounts[r] || 0) + 1;
    routeMs[r] = (routeMs[r] || []);
    routeMs[r].push(e.ms || 0);
    const cat = e.category || "api";
    catCounts[cat] = (catCounts[cat] || 0) + 1;
  }
  mwState.heatData.calls = Object.entries(routeCounts).sort((a, b) => b[1] - a[1]).map(([p, c]) => ({ p, c }));
  mwState.heatData.slow  = Object.entries(routeMs).map(([p, ms]) => ({ p, avg: Math.round(ms.reduce((s, v) => s + v, 0) / ms.length) })).sort((a, b) => b.avg - a.avg);
  mwState.heatData.cat   = Object.entries(catCounts).sort((a, b) => b[1] - a[1]);
  // Reset to page 0 on fresh data load
  mwState.heatPage.calls = 0; mwState.heatPage.slow = 0; mwState.heatPage.cat = 0;

  renderHeatmapPage("mwHeatmapCalls",    "calls", r => r.p, r => r.c,   "var(--admin-cyan)");
  renderHeatmapPage("mwHeatmapSlow",     "slow",  r => r.p, r => r.avg, "#fb923c");
  renderHeatmapPage("mwHeatmapCategory", "cat",   r => r[0], r => r[1], r => CATEGORY_COLORS[r[0]] || "var(--admin-green)");

  // Log table
  const tbody = document.getElementById("middlewareLogsBody");
  if (!tbody) return;

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="table-empty-cell"><div class="empty-state-full"><i class="fa-solid fa-wave-square"></i><p>No entries match.</p></div></td></tr>`;
  } else {
    const statusCls = s => s >= 500 ? "row-error" : s >= 400 ? "row-warn" : s >= 300 ? "row-info" : "row-ok";
    const msCls     = ms => ms > 2000 ? "style=\"color:var(--danger)\"" : ms > 500 ? "style=\"color:var(--admin-yellow)\"" : "";
    tbody.innerHTML = filtered.map(e => {
      const time = e.ts ? new Date(e.ts).toLocaleTimeString("en-GB", { hour12: false, fractionalSecondDigits: 2 }) : "—";
      const uid  = e.uid ? (e.uid.length > 10 ? e.uid.slice(0, 8) + "…" : e.uid) : "—";
      const cat  = e.category || "api";
      const catIcon = CATEGORY_ICONS[cat] || "fa-plug";
      const catColor = CATEGORY_COLORS[cat] || "var(--fg-dim)";
      return `<tr class="${statusCls(e.status)}">
        <td class="mw-col-time">${escapeHtml(time)}</td>
        <td><i class="fa-solid ${catIcon}" title="${escapeHtml(cat)}" style="color:${catColor};font-size:0.7rem;"></i></td>
        <td><span class="mw-method-badge mw-method-${(e.method||"").toLowerCase()}">${escapeHtml(e.method || "")}</span></td>
        <td class="mw-col-path" title="${escapeHtml(e.path || "")}">${escapeHtml(e.path || "")}</td>
        <td><span class="badge ${e.status >= 500 ? "badge-error" : e.status >= 400 ? "badge-warn" : "badge-ok"}">${e.status}</span></td>
        <td class="mw-col-ms" ${msCls(e.ms ?? 0)}>${e.ms ?? "—"}</td>
        <td class="mw-col-uid">${escapeHtml(uid)}</td>
        <td class="mw-col-ip">${escapeHtml(e.ip || "—")}</td>
      </tr>`;
    }).join("");
  }

  const from = total === 0 ? 0 : mwState.offset + 1;
  const to   = Math.min(mwState.offset + mwState.limit, total);
  setText("mwPaginationLabel", total === 0 ? "No entries" : `${from}–${to} of ${total.toLocaleString()}`);
  document.getElementById("btnMwPrev").disabled = mwState.offset === 0;
  document.getElementById("btnMwNext").disabled = mwState.offset + mwState.limit >= total;
}

// ── Audit log renderer ────────────────────────────────────────────────────
const AUDIT_LABELS = {
  "node.create": ["fa-plus-circle #60a5fa", "Enrolled node"],
  "node.update": ["fa-pen #60a5fa",        "Updated node"],
  "node.delete": ["fa-trash #f87171",      "Revoked node"],
  "node.policy.update": ["fa-sliders #60a5fa", "Changed dispatch policy"],
  "storage.cleanup": ["fa-broom #34d399",       "Ran storage cleanup"],
  "storage.policy.update": ["fa-database #34d399", "Updated storage policy"],
  "user.update": ["fa-user-pen #a78bfa",    "Updated user"],
  "user.resources.update": ["fa-gauge #a78bfa", "Updated user quota"],
  "job.cancel": ["fa-stop #fb923c",         "Cancelled job"],
  "job.restart": ["fa-rotate-right #fb923c","Restarted job"],
  "job.delete": ["fa-trash #f87171",        "Deleted job"],
  "membership.plan.update": ["fa-id-card #f472b6",   "Updated plan"],
  "membership.config.update": ["fa-sliders #f472b6", "Updated membership config"],
  "membership.request.approve": ["fa-check #34d399", "Approved membership"],
  "membership.request.decline": ["fa-times #f87171", "Declined membership"],
  "membership.expire": ["fa-calendar-xmark #f87171", "Expired membership"],
  "notify.broadcast": ["fa-bullhorn #facc15", "Sent broadcast"],
  "modules.bootstrap": ["fa-box-open #94a3b8", "Bootstrapped modules"],
};

async function renderAuditLog() {
  const el = document.getElementById("auditTimeline");
  if (!el) return;
  el.innerHTML = '<div class="empty-state">Loading…</div>';

  let data;
  try {
    data = await fetchAdminJSON("/api/admin/audit-log?limit=200");
  } catch (err) {
    el.innerHTML = `<div class="empty-state" style="color:var(--danger);">Failed: ${escapeHtml(err.message)}</div>`;
    return;
  }

  const entries = Array.isArray(data.entries) ? data.entries : [];

  const setText = (id, v) => { const el2 = document.getElementById(id); if (el2) el2.textContent = v; };
  setText("auditStatTotal",   entries.length.toLocaleString());
  setText("auditStatNodes",   entries.filter(e => e.action?.startsWith("node.")).length);
  setText("auditStatStorage", entries.filter(e => e.action?.startsWith("storage.")).length);
  setText("auditStatUsers",   entries.filter(e => e.action?.startsWith("user.") || e.action?.startsWith("membership.")).length);
  setText("auditStatJobs",    entries.filter(e => e.action?.startsWith("job.")).length);

  if (!entries.length) {
    el.innerHTML = '<div class="empty-state-full"><i class="fa-solid fa-clipboard-list"></i><p>No admin actions recorded yet.</p></div>';
    return;
  }

  el.innerHTML = entries.map(e => {
    const [iconSpec = "fa-circle #94a3b8", label = e.action] = AUDIT_LABELS[e.action] || [];
    const [icon, color] = iconSpec.split(" ");
    const time = e.ts ? new Date(e.ts).toLocaleString("en-GB", { hour12: false, dateStyle: "short", timeStyle: "medium" }) : "—";
    const details = Object.entries(e.details || {}).map(([k, v]) => `<span class="audit-detail"><em>${escapeHtml(k)}</em> ${escapeHtml(String(v))}</span>`).join("");
    return `<div class="audit-entry">
      <div class="audit-icon-col">
        <i class="fa-solid ${icon}" style="color:${color || "#94a3b8"};font-size:0.9rem;"></i>
        <div class="audit-line"></div>
      </div>
      <div class="audit-body">
        <div class="audit-header">
          <strong class="audit-action">${escapeHtml(label)}</strong>
          <span class="audit-meta">${escapeHtml(e.email || e.uid || "—")} · ${escapeHtml(time)}</span>
        </div>
        ${details ? `<div class="audit-details">${details}</div>` : ""}
      </div>
    </div>`;
  }).join("");
}

// Middleware page wiring
document.getElementById("btnRefreshMiddleware")?.addEventListener("click", () => {
  mwState.offset = 0;
  void renderMiddlewareLogs();
});

document.getElementById("btnApplyMwFilter")?.addEventListener("click", () => {
  mwState.offset = 0;
  void renderMiddlewareLogs();
});

document.getElementById("btnMwPrev")?.addEventListener("click", () => {
  mwState.offset = Math.max(0, mwState.offset - mwState.limit);
  void renderMiddlewareLogs();
});

document.getElementById("btnMwNext")?.addEventListener("click", () => {
  mwState.offset += mwState.limit;
  void renderMiddlewareLogs();
});

document.getElementById("btnMiddlewareLive")?.addEventListener("click", () => {
  const btn = document.getElementById("btnMiddlewareLive");
  const dot = btn?.querySelector("i");
  mwState.liveOn = !mwState.liveOn;
  if (mwState.liveOn) {
    dot?.style.setProperty("color", "var(--badge-green)");
    btn.title = "Stop live refresh";
    mwState.liveInterval = setInterval(() => {
      if (document.getElementById("pageMiddleware")?.classList.contains("hidden")) return;
      void renderMiddlewareLogs();
    }, 5000);
  } else {
    dot?.style.removeProperty("color");
    btn.title = "Toggle live refresh";
    clearInterval(mwState.liveInterval);
    mwState.liveInterval = null;
  }
});

// ── H-17: Add User (invite) ──────────────────────────────────────────────────
document.getElementById("btnAddUser")?.addEventListener("click", () => {
  const email = window.prompt("Enter the email address to invite:");
  if (!email?.trim()) return;
  fetchAdminJSON("/api/admin/users/invite", { method: "POST", body: JSON.stringify({ email: email.trim() }) })
    .then(data => {
      if (data?.ok) {
        window.toast(`Invitation created for ${email.trim()}. Share the password-reset link with them.`, "success");
        void loadOverviewData();
      } else {
        window.toast(data?.error || "Failed to create invitation.", "error");
      }
    })
    .catch(err => window.toast(err.message || "Network error.", "error"));
});

// ── H-18: System buttons ─────────────────────────────────────────────────────
document.getElementById("btnClearLogs")?.addEventListener("click", () => {
  if (!window.confirm("Clear all middleware request logs? This cannot be undone.")) return;
  fetchAdminJSON("/api/admin/system/clear-logs", { method: "POST" })
    .then(data => {
      if (data?.ok) {
        window.toast(`Cleared ${data.cleared} log entries.`, "success");
        void renderMiddlewareLogs();
      } else {
        window.toast(data?.error || "Failed to clear logs.", "error");
      }
    })
    .catch(err => window.toast(err.message || "Network error.", "error"));
});

document.getElementById("btnRestartWorkers")?.addEventListener("click", () => {
  if (!window.confirm("Cancel all queued jobs and drain the worker queue? Running conversions are not affected.")) return;
  fetchAdminJSON("/api/admin/system/restart-workers", { method: "POST" })
    .then(data => {
      if (data?.ok) {
        window.toast(`Workers drained. ${data.cancelledQueued} queued job(s) cancelled.`, "success");
        void loadOverviewData();
      } else {
        window.toast(data?.error || "Failed to restart workers.", "error");
      }
    })
    .catch(err => window.toast(err.message || "Network error.", "error"));
});

// ── Guide: Developer Reference loader ────────────────────────────────────────
let _adminDevRefLoaded = false;
async function loadAdminDevReference() {
  if (_adminDevRefLoaded) return;
  const container = document.getElementById("adminDevRefContent");
  if (!container) return;
  try {
    const user = auth.currentUser;
    const token = user ? await user.getIdToken() : null;
    const res = await fetch(`${CONFIG.API_BASE}/api/docs/correction-engine`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const md = await res.text();
    const escaped = md.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    container.innerHTML = `<pre style="white-space:pre-wrap;word-break:break-word;font-size:0.78rem;line-height:1.7;">${escaped}</pre>`;
    _adminDevRefLoaded = true;
  } catch (err) {
    container.innerHTML = `<p style="color:var(--red);">Failed to load specification: ${err.message}</p>`;
  }
}

// ── Helper: Get primary domain URL (strip admin/app subdomain) ─────────────────────
function getPrimaryDomainUrl() {
  const origin = window.location.origin;
  // Remove admin. or app. prefix if present
  return origin.replace(/^https?:\/\/(admin|app)\./, (match, subdomain) => {
    return match.replace(subdomain + ".", "");
  });
}

// ── Guide: Compute Nodes - Update server URL in quick install ─────────────────────
function updateNodeGuide() {
  const quickInstallEl = document.getElementById("quickInstallCommand");
  if (!quickInstallEl) return;

  const serverUrl = getPrimaryDomainUrl();
  const installCmd = `curl -fsSL ${serverUrl}/netcdf-studio-node.sh | bash -s -- --server ${serverUrl} --token YOUR_API_TOKEN`;

  quickInstallEl.textContent = installCmd;
}

