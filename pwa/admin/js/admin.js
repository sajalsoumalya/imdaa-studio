/**
 * IMDAA_CORE // ADMIN_CONSOLE
 * --------------------------
 * Logic for the Admin Dashboard.
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";

const firebaseConfig = window.firebaseConfig;
if (!firebaseConfig) {
    console.error("Firebase configuration missing!");
}

const CONFIG = {
    API_BASE: window.location.hostname.includes("admin")
        ? "https://mynetcdf.soumalya.in"
        : window.location.origin
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const THEME_META_COLORS = {
    dark: "#09090b",
    light: "#fffdfa"
};

const ACTIVE_REQUEST_STATUSES = new Set(["queued", "converting", "peeking"]);
const FAILED_REQUEST_STATUSES = new Set(["failed", "error", "interrupted", "cancelled"]);
const QUEUE_PAGE_SIZE = 10;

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
const themeProfileValue = document.getElementById("themeProfileValue");

adminAuthUI.innerHTML = `
    <div style="text-align: left; margin-top: 20px;">
        <div style="margin-bottom: 12px;">
            <label style="font-size:0.6rem; font-weight:800; color:var(--fg-dark); letter-spacing:1px; display:block; margin-bottom:4px;">ADMIN_EMAIL</label>
            <input type="email" id="adminEmailInput" class="tui-input" placeholder="Enter admin email..." style="width:100%; box-sizing:border-box; padding:10px;">
        </div>
        <div style="margin-bottom: 20px;">
            <label style="font-size:0.6rem; font-weight:800; color:var(--fg-dark); letter-spacing:1px; display:block; margin-bottom:4px;">ADMIN_PASSWORD</label>
            <input type="password" id="adminPassInput" class="tui-input" placeholder="••••••••" style="width:100%; box-sizing:border-box; padding:10px;">
        </div>
        <button id="btnAdminLogin" class="btn btn-primary" style="width:100%;">
            <i class="fa-solid fa-key"></i> AUTHENTICATE_SYSTEM
        </button>
    </div>
`;

const btnAdminLogin = document.getElementById("btnAdminLogin");
const adminEmailInput = document.getElementById("adminEmailInput");
const adminPassInput = document.getElementById("adminPassInput");

let currentAdmin = null;
let currentStats = null;
let queuePage = 1;
let allRequests = [];
let allUsers = [];
let refreshHandle = null;

function escapeHtml(value) {
    return String(value ?? "—").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#39;"
    })[char]);
}

function getThemeToggleMarkup(theme) {
    return theme === "dark"
        ? '<i class="fa-solid fa-sun"></i> LIGHT_MODE'
        : '<i class="fa-solid fa-moon"></i> DARK_MODE';
}

function syncThemeProfile(theme = document.documentElement.getAttribute("data-theme") || "dark") {
    if (themeProfileValue) {
        themeProfileValue.textContent = theme === "dark" ? "DARK_MODE" : "LIGHT_MODE";
    }
}

function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("admin-theme", theme);
    btnToggleTheme.innerHTML = getThemeToggleMarkup(theme);
    syncThemeProfile(theme);

    if (themeColorMeta) {
        themeColorMeta.setAttribute("content", THEME_META_COLORS[theme] || THEME_META_COLORS.dark);
    }
}

btnToggleTheme.onclick = () => {
    const currentTheme = document.documentElement.getAttribute("data-theme") || "dark";
    const nextTheme = currentTheme === "dark" ? "light" : "dark";
    applyTheme(nextTheme);
};

applyTheme(localStorage.getItem("admin-theme") || "dark");

btnAdminLogin.onclick = async () => {
    const email = adminEmailInput.value.trim();
    const pass = adminPassInput.value;
    if (!email || !pass) {
        window.toast?.("Credentials required.", "error");
        return;
    }

    try {
        btnAdminLogin.disabled = true;
        btnAdminLogin.textContent = "VERIFYING...";
        await signInWithEmailAndPassword(auth, email, pass);
    } catch (err) {
        window.toast?.(`Authentication Failed: ${err.message}`, "error");
    } finally {
        btnAdminLogin.disabled = false;
        btnAdminLogin.innerHTML = '<i class="fa-solid fa-key"></i> AUTHENTICATE_SYSTEM';
    }
};

onAuthStateChanged(auth, async user => {
    if (!user) {
        currentAdmin = null;
        if (refreshHandle) {
            clearInterval(refreshHandle);
            refreshHandle = null;
        }
        showAuthOverlay();
        return;
    }

    try {
        const verify = await fetchAdminJSON("/api/admin/verify");
        if (!verify?.ok) {
            throw new Error("Access Denied: You are not an authorized Super Admin.");
        }

        currentAdmin = user;
        showAdminPanel();
        await loadOverviewData();

        if (!refreshHandle) {
            refreshHandle = setInterval(loadOverviewData, 5000);
        }
    } catch (err) {
        handleAuthError(err.message || "System Error: Failed to verify admin credentials.");
    }
});

function showAdminPanel() {
    adminAuthOverlay.classList.add("hidden");
    adminApp.classList.remove("hidden");
    document.getElementById("adminName").textContent = currentAdmin?.displayName || "SUPER_ADMIN";
    document.getElementById("adminAvatar").src = currentAdmin?.photoURL || `https://api.dicebear.com/7.x/identicon/svg?seed=${currentAdmin?.uid || "admin"}`;

    const activeNav = document.querySelector(".nav-item.active") || navItems[0];
    if (activeNav) {
        switchPage(activeNav.dataset.page, activeNav.dataset.title);
    }
}

function showAuthOverlay() {
    adminApp.classList.add("hidden");
    adminAuthOverlay.classList.remove("hidden");
}

function handleAuthError(message) {
    window.toast?.(message, "error");
    auth.signOut();
}

navItems.forEach(item => {
    item.addEventListener("click", () => {
        switchPage(item.dataset.page, item.dataset.title || item.textContent.trim());
    });
});

function switchPage(pageId, title) {
    const targetPage = document.getElementById(pageId);
    if (!targetPage) {
        window.toast?.(`View "${title || pageId}" is not available in this build.`, "error");
        return;
    }

    pages.forEach(page => page.classList.add("hidden"));
    navItems.forEach(item => item.classList.remove("active"));

    targetPage.classList.remove("hidden");
    const navBtn = document.querySelector(`[data-page="${pageId}"]`);
    if (navBtn) {
        navBtn.classList.add("active");
    }

    currentPageTitle.textContent = title || pageId;

    if (pageId === "pageUsers") {
        loadUsers();
    }
    if (pageId === "pageRequests") {
        renderRequestSummary();
        renderRequests();
    }
    if (pageId === "pageSystem") {
        loadSystemHealth();
    }
    if (pageId === "pageSettings") {
        syncThemeProfile();
    }
}

document.getElementById("btnPrevQueue").onclick = () => {
    if (queuePage > 1) {
        queuePage -= 1;
        renderQueue();
    }
};

document.getElementById("btnNextQueue").onclick = () => {
    if (queuePage * QUEUE_PAGE_SIZE < allRequests.length) {
        queuePage += 1;
        renderQueue();
    }
};

async function fetchAdminJSON(path, options = {}) {
    const user = auth.currentUser;
    if (!user) {
        throw new Error("Unauthorized.");
    }

    const token = await user.getIdToken();
    const res = await fetch(`${CONFIG.API_BASE}${path}`, {
        ...options,
        headers: {
            ...(options.headers || {}),
            Authorization: `Bearer ${token}`
        }
    });

    if (!res.ok) {
        let message = `Request failed with status ${res.status}.`;
        try {
            const errData = await res.json();
            if (errData?.error) {
                message = errData.error;
            }
        } catch (_err) {
            // Ignore parsing errors and fall back to the generic message.
        }
        throw new Error(message);
    }

    return res.json();
}

async function loadOverviewData() {
    try {
        const [stats, requests] = await Promise.all([
            fetchAdminJSON("/api/admin/stats"),
            fetchAdminJSON("/api/admin/requests")
        ]);

        currentStats = stats;
        allRequests = Array.isArray(requests) ? requests : [];
        queuePage = Math.min(queuePage, Math.max(Math.ceil(allRequests.length / QUEUE_PAGE_SIZE), 1));

        updateOverviewStats(stats);
        renderQueue();
        renderPendingApprovals();
        renderRequestSummary();
        renderRequests();
        renderSystemHealth();
    } catch (err) {
        console.error("Failed to refresh admin overview.", err);
        if (!currentStats) {
            window.toast?.("Failed to load admin overview.", "error");
        }
    }
}

function updateOverviewStats(stats) {
    document.getElementById("statActiveUsers").textContent = stats.activeUsers ?? 0;
    document.getElementById("statTotalUsers").textContent = stats.totalUsers ?? 0;
    document.getElementById("statQueuedRequests").textContent = stats.queuedJobs ?? 0;
    document.getElementById("statProcessingRequests").textContent = stats.processingJobs ?? 0;
    document.getElementById("statServerLoad").textContent = stats.serverLoad ?? "0.0%";
    document.getElementById("statCpuCount").textContent = stats.cpuCount ?? 0;
    document.getElementById("statRamUsage").textContent = stats.ramUsage ?? "0GB";
    document.getElementById("statRamTotal").textContent = stats.ramTotal ?? "0GB";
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
            return "badge-orange";
        case "failed":
        case "error":
        case "cancelled":
        case "interrupted":
            return "badge-red";
        default:
            return "badge-ghost";
    }
}

function formatRequestDate(timestamp) {
    if (!timestamp) {
        return "—";
    }

    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
        return "—";
    }

    return date.toLocaleString([], {
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
    });
}

function getRequestJobId(request) {
    return request?.id ? request.id.slice(0, 8) : "UNKNOWN";
}

function getRequestUser(request) {
    return request?.uid ? request.uid.slice(0, 8) : "—";
}

function getRequestType(request) {
    return (request?.jobType || "conv").toUpperCase();
}

function getRequestPercent(request) {
    return Math.max(0, Math.min(Number(request?.percent) || 0, 100));
}

function buildProgressMarkup(request) {
    const percent = getRequestPercent(request);
    return `
        <div class="progress-cell">
            <div class="prog-bar-bg compact-progress">
                <div class="prog-bar-fill admin-prog ${request?._isLive ? "active" : ""}" style="width: ${percent}%"></div>
            </div>
            <span>${percent}%</span>
        </div>
    `;
}

function buildRequestRow(request, includeUpdatedColumn = false) {
    const updatedColumn = includeUpdatedColumn
        ? `<td>${escapeHtml(formatRequestDate(request.updatedAt || request.timestamp))}</td>`
        : "";

    return `
        <tr>
            <td><code>${escapeHtml(getRequestJobId(request))}</code></td>
            <td><span class="mono-soft">${escapeHtml(getRequestUser(request))}</span></td>
            <td><span class="badge ${request?.jobType === "correction" ? "badge-magenta" : "badge-blue"}">${escapeHtml(getRequestType(request))}</span></td>
            <td><span class="badge ${getStatusBadgeClass(request?.status)}">${escapeHtml(String(request?.status || "unknown").toUpperCase())}</span></td>
            <td>${buildProgressMarkup(request)}</td>
            ${updatedColumn}
        </tr>
    `;
}

function renderQueue() {
    const queueBody = document.getElementById("queueBody");
    const pageCount = Math.max(Math.ceil(allRequests.length / QUEUE_PAGE_SIZE), 1);
    const start = (queuePage - 1) * QUEUE_PAGE_SIZE;
    const end = start + QUEUE_PAGE_SIZE;
    const pageItems = allRequests.slice(start, end);

    document.getElementById("queuePageInfo").textContent = `Page ${queuePage} of ${pageCount}`;
    document.getElementById("btnPrevQueue").disabled = queuePage <= 1;
    document.getElementById("btnNextQueue").disabled = end >= allRequests.length;

    if (pageItems.length === 0) {
        queueBody.innerHTML = "<tr><td colspan='5' class='table-empty'>No recent requests.</td></tr>";
        return;
    }

    queueBody.innerHTML = pageItems.map(request => buildRequestRow(request)).join("");
}

function renderPendingApprovals() {
    const list = document.getElementById("pendingApprovalsList");
    const pending = allRequests
        .filter(request => ["queued", "uploaded", "peeked", "peeking"].includes(normalizeStatus(request.status)))
        .slice(0, 5);

    if (pending.length === 0) {
        list.innerHTML = '<div class="empty-state">No pending approvals.</div>';
        return;
    }

    list.innerHTML = pending.map(request => `
        <div class="approval-item">
            <div>
                <div class="approval-title">${escapeHtml(getRequestJobId(request))} / ${escapeHtml(getRequestType(request))}</div>
                <div class="approval-meta">${escapeHtml(formatRequestDate(request.updatedAt || request.timestamp))} / USER ${escapeHtml(getRequestUser(request))}</div>
            </div>
            <span class="badge ${getStatusBadgeClass(request.status)}">${escapeHtml(String(request.status || "unknown").toUpperCase())}</span>
        </div>
    `).join("");
}

function renderRequestSummary() {
    document.getElementById("statRequestTotal").textContent = allRequests.length;
    document.getElementById("statRequestLive").textContent = allRequests.filter(request => Boolean(request._isLive)).length;
    document.getElementById("statRequestActive").textContent = allRequests.filter(request => ACTIVE_REQUEST_STATUSES.has(normalizeStatus(request.status))).length;
    document.getElementById("statRequestFailed").textContent = allRequests.filter(request => FAILED_REQUEST_STATUSES.has(normalizeStatus(request.status))).length;
}

function renderRequests() {
    const requestBody = document.getElementById("requestBody");
    if (!requestBody) {
        return;
    }

    if (allRequests.length === 0) {
        requestBody.innerHTML = "<tr><td colspan='6' class='table-empty'>No request history available.</td></tr>";
        return;
    }

    requestBody.innerHTML = allRequests.map(request => buildRequestRow(request, true)).join("");
}

async function loadUsers() {
    const userBody = document.getElementById("userBody");
    userBody.innerHTML = "<tr><td colspan='6' class='table-empty'>Loading user database...</td></tr>";

    try {
        allUsers = await fetchAdminJSON("/api/admin/users");
        renderUsers();
    } catch (err) {
        userBody.innerHTML = `<tr><td colspan='6' class='table-empty table-empty-error'>${escapeHtml(err.message)}</td></tr>`;
    }
}

function getFilteredUsers() {
    const query = userSearch?.value.trim().toLowerCase() || "";
    if (!query) {
        return allUsers;
    }

    return allUsers.filter(user => {
        const haystack = [
            user.uid,
            user.displayName,
            user.email,
            user.subscription,
            user.status
        ].join(" ").toLowerCase();
        return haystack.includes(query);
    });
}

function renderUsers() {
    const userBody = document.getElementById("userBody");
    const filteredUsers = getFilteredUsers();

    if (filteredUsers.length === 0) {
        userBody.innerHTML = "<tr><td colspan='6' class='table-empty'>No users match the current search.</td></tr>";
        return;
    }

    userBody.innerHTML = filteredUsers.map(user => `
        <tr>
            <td><code>${escapeHtml(user.uid.slice(0, 8))}...</code></td>
            <td>
                <div class="user-name">${escapeHtml(user.displayName || "User")}</div>
                <div class="mono-soft user-email">${escapeHtml(user.email || "—")}</div>
            </td>
            <td><span class="badge ${user.status === "ACTIVE" ? "badge-green" : "badge-orange"}">${escapeHtml(user.status || "UNKNOWN")}</span></td>
            <td>${escapeHtml(formatStorageLimit(user.storageLimit))}</td>
            <td><span class="badge badge-blue">${escapeHtml(user.subscription || "FREE")}</span></td>
            <td>
                <button class="btn-icon" title="Edit" onclick="editUser('${escapeHtml(user.uid)}')"><i class="fa-solid fa-pen-to-square"></i></button>
                <button class="btn-icon cancel" title="Suspend"><i class="fa-solid fa-ban"></i></button>
            </td>
        </tr>
    `).join("");
}

function formatStorageLimit(bytes) {
    if (!Number.isFinite(bytes)) {
        return "—";
    }
    return `${(bytes / (1024 ** 3)).toFixed(1)}GB`;
}

if (userSearch) {
    userSearch.addEventListener("input", () => {
        if (allUsers.length > 0) {
            renderUsers();
        }
    });
}

async function loadSystemHealth() {
    try {
        if (!currentStats) {
            currentStats = await fetchAdminJSON("/api/admin/stats");
        }
        renderSystemHealth();
    } catch (err) {
        window.toast?.(err.message || "Failed to load system health.", "error");
    }
}

function renderSystemHealth() {
    const stats = currentStats || {};
    const storagePct = Math.max(0, Math.min(Number(stats.storagePct) || 0, 100));

    document.getElementById("systemCpuValue").textContent = stats.serverLoad || "0.0%";
    document.getElementById("systemRamValue").textContent = `${stats.ramUsage || "0GB"} / ${stats.ramTotal || "0GB"}`;
    document.getElementById("systemWorkerValue").textContent = String(stats.processingJobs ?? 0);
    document.getElementById("systemStorageValue").textContent = stats.storageUsed || "0GB";
    document.getElementById("cpuChart").textContent = `CPU_LOAD: ${stats.serverLoad || "0.0%"} / ${stats.cpuCount || 0} CORES`;
    document.getElementById("cleanupProgress").style.width = `${storagePct}%`;
    document.getElementById("cleanupStatusText").textContent = `${storagePct}% of current allowance used`;
}

if (btnRunCleanup) {
    btnRunCleanup.addEventListener("click", async () => {
        try {
            btnRunCleanup.disabled = true;
            btnRunCleanup.textContent = "PURGING...";
            const result = await fetchAdminJSON("/api/admin/cleanup", { method: "POST" });
            window.toast?.(result.message || "Cleanup finished.", "success");
            currentStats = null;
            await loadOverviewData();
        } catch (err) {
            window.toast?.(err.message || "Cleanup failed.", "error");
        } finally {
            btnRunCleanup.disabled = false;
            btnRunCleanup.textContent = "TRIGGER_MANUAL_PURGE";
        }
    });
}

window.editUser = uid => {
    window.toast?.(`User editor for ${uid.slice(0, 8)} is not wired yet.`, "info");
};

btnExitAdmin.onclick = () => {
    window.location.href = "../";
};

btnAdminBack.onclick = () => {
    window.location.href = "../";
};

function toggleMobileSidebar(show) {
    document.body.classList.toggle("sidebar-active", show);
}

btnMobileNav.onclick = () => toggleMobileSidebar(true);
sidebarOverlay.onclick = () => toggleMobileSidebar(false);

navItems.forEach(item => {
    item.addEventListener("click", () => {
        if (window.innerWidth <= 900) {
            toggleMobileSidebar(false);
        }
    });
});

window.toast = (message, type = "info") => {
    const wrap = document.getElementById("toastWrap");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = `[ ${type.toUpperCase()} ] ${message}`;
    wrap.appendChild(el);
    setTimeout(() => {
        el.style.opacity = "0";
        setTimeout(() => el.remove(), 400);
    }, 4000);
};

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("../sw.js").then(reg => {
            console.log("Admin Service Worker registered", reg);
        }).catch(err => {
            console.error("Admin Service Worker failed", err);
        });
    });
}
