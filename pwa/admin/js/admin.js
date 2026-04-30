/**
 * IMDAA_CORE // ADMIN_CONSOLE
 * --------------------------
 * Logic for the Admin Dashboard.
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";

// Configuration
const firebaseConfig = window.firebaseConfig;
if (!firebaseConfig) {
    console.error("Firebase configuration missing!");
}

// Set this to the URL of your main API server if deployed on a separate subdomain
const CONFIG = {
    API_BASE: window.location.hostname.includes("admin") 
        ? "https://mynetcdf.soumalya.in" // Target main API from admin subdomain
        : window.location.origin        // Use same origin if local/combined
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

// DOM Elements
const adminApp = document.getElementById("adminApp");
const adminAuthOverlay = document.getElementById("adminAuthOverlay");
const adminAuthUI = document.getElementById("adminAuthUI");
const currentPageTitle = document.getElementById("currentPageTitle");
const navItems = document.querySelectorAll(".nav-item");
const pages = document.querySelectorAll(".admin-page");
const btnExitAdmin = document.getElementById("btnExitAdmin");
const btnAdminBack = document.getElementById("btnAdminBack");

// Inject Email/Password Login Form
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

btnAdminLogin.onclick = async () => {
    const email = adminEmailInput.value.trim();
    const pass = adminPassInput.value;
    if (!email || !pass) return window.toast?.("Credentials required.", "error");
    
    try {
        btnAdminLogin.disabled = true;
        btnAdminLogin.textContent = "VERIFYING...";
        await signInWithEmailAndPassword(auth, email, pass);
    } catch (err) {
        window.toast?.("Authentication Failed: " + err.message, "error");
    } finally {
        btnAdminLogin.disabled = false;
        btnAdminLogin.innerHTML = `<i class="fa-solid fa-key"></i> AUTHENTICATE_SYSTEM`;
    }
};

// State
let currentAdmin = null;
let queuePage = 1;
const QUEUE_PAGE_SIZE = 10;
let allRequests = [];

// Theme Logic
const btnToggleTheme = document.getElementById("btnToggleTheme");
btnToggleTheme.onclick = () => {
    const currentTheme = document.documentElement.getAttribute("data-theme");
    const nextTheme = currentTheme === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", nextTheme);
    localStorage.setItem("admin-theme", nextTheme);
    btnToggleTheme.innerHTML = nextTheme === "dark" ? '<i class="fa-solid fa-moon"></i> THEME_SWITCH' : '<i class="fa-solid fa-sun"></i> THEME_SWITCH';
};

// Apply saved theme
const savedTheme = localStorage.getItem("admin-theme") || "dark";
document.documentElement.setAttribute("data-theme", savedTheme);
btnToggleTheme.innerHTML = savedTheme === "dark" ? '<i class="fa-solid fa-moon"></i> THEME_SWITCH' : '<i class="fa-solid fa-sun"></i> THEME_SWITCH';

// Initialize
onAuthStateChanged(auth, async (user) => {
    if (user) {
        try {
            const token = await user.getIdToken();
            const res = await fetch(`${CONFIG.API_BASE}/api/admin/verify`, {
                headers: { "Authorization": `Bearer ${token}` }
            });
            if (res.ok) {
                currentAdmin = user;
                showAdminPanel();
                loadOverviewData();
                setInterval(loadOverviewData, 5000); // Auto refresh
            } else {
                handleAuthError("Access Denied: You are not an authorized Super Admin.");
            }
        } catch (err) {
            handleAuthError("System Error: Failed to verify admin credentials.");
        }
    } else {
        showAuthOverlay();
    }
});

function showAdminPanel() {
    adminAuthOverlay.classList.add("hidden");
    adminApp.classList.remove("hidden");
    document.getElementById("adminName").textContent = currentAdmin.displayName || "SUPER_ADMIN";
    document.getElementById("adminAvatar").src = currentAdmin.photoURL || `https://api.dicebear.com/7.x/identicon/svg?seed=${currentAdmin.uid}`;
}

function showAuthOverlay() {
    adminApp.classList.add("hidden");
    adminAuthOverlay.classList.remove("hidden");
}

function handleAuthError(msg) {
    window.toast?.(msg, "error");
    auth.signOut();
}

// Navigation
navItems.forEach(item => {
    item.addEventListener("click", () => {
        const targetPage = item.dataset.page;
        switchPage(targetPage, item.textContent.trim());
    });
});

function switchPage(pageId, title) {
    pages.forEach(p => p.classList.add("hidden"));
    navItems.forEach(i => i.classList.remove("active"));
    
    document.getElementById(pageId).classList.remove("hidden");
    const navBtn = document.querySelector(`[data-page="${pageId}"]`);
    if (navBtn) navBtn.classList.add("active");
    currentPageTitle.textContent = title;
    
    if (pageId === "pageUsers") loadUsers();
    if (pageId === "pageSystem") loadSystemHealth();
}

// Pagination Controls
document.getElementById("btnPrevQueue").onclick = () => {
    if (queuePage > 1) {
        queuePage--;
        renderQueue();
    }
};

document.getElementById("btnNextQueue").onclick = () => {
    if (queuePage * QUEUE_PAGE_SIZE < allRequests.length) {
        queuePage++;
        renderQueue();
    }
};

// Data Fetching
async function loadOverviewData() {
    try {
        const token = await auth.currentUser.getIdToken();
        const statsRes = await fetch(`${CONFIG.API_BASE}/api/admin/stats`, {
            headers: { "Authorization": `Bearer ${token}` }
        });
        if (!statsRes.ok) throw new Error("Failed to fetch system stats.");
        
        const stats = await statsRes.json();
        
        document.getElementById("statActiveUsers").textContent = stats.activeUsers;
        document.getElementById("statTotalUsers").textContent = stats.totalUsers;
        document.getElementById("statQueuedRequests").textContent = stats.queuedJobs;
        document.getElementById("statProcessingRequests").textContent = stats.processingJobs;
        document.getElementById("statServerLoad").textContent = stats.serverLoad;
        document.getElementById("statCpuCount").textContent = stats.cpuCount;
        document.getElementById("statRamUsage").textContent = stats.ramUsage;
        document.getElementById("statRamTotal").textContent = stats.ramTotal;

        // Load Queue
        const reqsRes = await fetch(`${CONFIG.API_BASE}/api/admin/requests`, {
            headers: { "Authorization": `Bearer ${token}` }
        });
        if (reqsRes.ok) {
            allRequests = await reqsRes.json();
            renderQueue();
        }
    } catch (err) {
        console.error(err);
    }
}

function renderQueue() {
    const queueBody = document.getElementById("queueBody");
    const start = (queuePage - 1) * QUEUE_PAGE_SIZE;
    const end = start + QUEUE_PAGE_SIZE;
    const pageItems = allRequests.slice(start, end);

    document.getElementById("queuePageInfo").textContent = `Page ${queuePage} of ${Math.ceil(allRequests.length / QUEUE_PAGE_SIZE) || 1}`;
    document.getElementById("btnPrevQueue").disabled = queuePage <= 1;
    document.getElementById("btnNextQueue").disabled = end >= allRequests.length;

    if (pageItems.length === 0) {
        queueBody.innerHTML = "<tr><td colspan='5' style='text-align:center;'>No recent requests.</td></tr>";
    } else {
        queueBody.innerHTML = pageItems.map(r => `
            <tr>
                <td><code>${r.id.slice(0, 8)}</code></td>
                <td><span style="font-size:0.7rem;">${r.uid?.slice(0, 8) || '—'}</span></td>
                <td><span class="badge ${r.jobType === 'correction' ? 'badge-magenta' : 'badge-blue'}">${(r.jobType || 'conv').toUpperCase()}</span></td>
                <td><span class="badge ${getStatusBadgeClass(r.status)}">${r.status.toUpperCase()}</span></td>
                <td>
                    <div class="prog-bar-bg" style="height:4px; width:60px;">
                        <div class="prog-bar-fill admin-prog ${r._isLive ? 'active' : ''}" style="width: ${r.percent || 0}%"></div>
                    </div>
                </td>
            </tr>
        `).join("");
    }
}

function getStatusBadgeClass(status) {
    switch (status) {
        case "done": return "badge-green";
        case "converting":
        case "peeking": return "badge-blue";
        case "queued": return "badge-orange";
        case "failed":
        case "interrupted": return "badge-red";
        default: return "badge-ghost";
    }
}

async function loadUsers() {
    const userBody = document.getElementById("userBody");
    userBody.innerHTML = "<tr><td colspan='6' style='text-align:center;'>Loading user database...</td></tr>";
    
    try {
        const token = await auth.currentUser.getIdToken();
        const res = await fetch(`${CONFIG.API_BASE}/api/admin/users`, {
            headers: { "Authorization": `Bearer ${token}` }
        });
        if (!res.ok) throw new Error("Failed to fetch user list.");
        
        const users = await res.json();
        
        userBody.innerHTML = users.map(u => `
            <tr>
                <td><code>${u.uid.slice(0, 8)}...</code></td>
                <td>
                    <div style="font-weight:700;">${u.displayName}</div>
                    <div style="font-size:0.6rem; color:var(--fg-dim);">${u.email}</div>
                </td>
                <td><span class="badge ${u.status === 'ACTIVE' ? 'badge-green' : 'badge-orange'}">${u.status}</span></td>
                <td>${(u.storageLimit / (1024**3)).toFixed(1)}GB</td>
                <td><span class="badge badge-blue">${u.subscription}</span></td>
                <td>
                    <button class="btn-icon" title="Edit" onclick="editUser('${u.uid}')"><i class="fa-solid fa-pen-to-square"></i></button>
                    <button class="btn-icon cancel" title="Suspend"><i class="fa-solid fa-ban"></i></button>
                </td>
            </tr>
        `).join("");
    } catch (err) {
        userBody.innerHTML = `<tr><td colspan='6' style='text-align:center; color:var(--red);'>${err.message}</td></tr>`;
    }
}

// Exit Admin
btnExitAdmin.onclick = () => window.location.href = "../";
btnAdminBack.onclick = () => window.location.href = "../";

// ── Mobile Navigation Logic ────────────────────────────────────────────────
const btnMobileNav = document.getElementById("btnMobileNav");
const sidebarOverlay = document.querySelector(".sidebar-overlay");

function toggleMobileSidebar(show) {
    document.body.classList.toggle("sidebar-active", show);
}

btnMobileNav.onclick = () => toggleMobileSidebar(true);
sidebarOverlay.onclick = () => toggleMobileSidebar(false);

// Auto-close sidebar on nav click (mobile)
navItems.forEach(item => {
    item.addEventListener("click", () => {
        if (window.innerWidth <= 900) toggleMobileSidebar(false);
    });
});

// Toast helper
window.toast = (msg, type = "info") => {
    const wrap = document.getElementById("toastWrap");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = `[ ${type.toUpperCase()} ] ${msg}`;
    wrap.appendChild(el);
    setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 400); }, 4000);
};
// ── PWA Service Worker Registration ────────────────────────────────────────
if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        // Using the same service worker as main app but relative to admin root
        navigator.serviceWorker.register("../sw.js").then(reg => {
            console.log("Admin Service Worker registered", reg);
        }).catch(err => {
            console.error("Admin Service Worker failed", err);
        });
    });
}
