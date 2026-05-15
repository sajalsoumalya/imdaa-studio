/**
 * IMDAA System Control (Settings) Module
 * ======================================
 * Manages the unit conversion registry and scientific modules
 * with researcher-centric sharing and ownership controls.
 */

(function() {
    const $ = id => document.getElementById(id);
    
    // Tab switching
    const setTabs = document.querySelectorAll("[data-set-tab]");
    const setTabContents = document.querySelectorAll(".set-tab-content");

    setTabs.forEach(tab => {
        tab.addEventListener("click", () => {
            setTabs.forEach(t => t.classList.remove("active"));
            setTabContents.forEach(c => c.classList.add("hidden"));
            tab.classList.add("active");
            $( "setTab" + tab.dataset.setTab.charAt(0).toUpperCase() + tab.dataset.setTab.slice(1) ).classList.remove("hidden");
        });
    });

    // ── Unit Management ──────────────────────────────────────────────────────
    const inUnitLabel   = $("inUnitLabel");
    const inUnitFormula = $("inUnitFormula");
    const inUnitSource  = $("inUnitSource");
    const inUnitTarget  = $("inUnitTarget");
    const inUnitShared  = $("inUnitShared");
    const btnAddUnit    = $("btnAddUnit");
    const listUnits     = $("listUnits");

    // Get current user UID for ownership comparison
    function getCurrentUid() {
        try {
            return firebase?.auth?.()?.currentUser?.uid || null;
        } catch { return null; }
    }

    async function fetchSettings() {
        try {
            const res = await window.apiFetch("/api/settings");
            const data = await res.json();
            renderUnits(data.settings?.units || []);
            
            // Broadcast to unit-converter if it's listening
            window.dispatchEvent(new CustomEvent("settingsUpdated", { detail: data.settings }));
        } catch (err) { console.error("Fetch settings failed:", err); }

        // Fetch modules separately from Firebase-backed endpoint
        try {
            const mRes = await window.apiFetch("/api/settings/modules");
            const mData = await mRes.json();
            renderModules(mData.modules || []);
        } catch (err) { console.warn("Fetch modules failed:", err); }
    }

    function renderUnits(units) {
        const myUid = getCurrentUid();
        listUnits.innerHTML = units.map(u => {
            const isOwner = !u.ownerUid || u.ownerUid === myUid;
            const scopeBadge = u.isShared 
                ? '<span class="badge badge-blue" style="font-size:0.6rem;">🌐 SHARED</span>'
                : '<span class="badge" style="font-size:0.6rem; background:rgba(255,255,255,0.05); color:var(--fg-dark);">🔒 PRIVATE</span>';
            const ownerTag = u.isShared && isOwner 
                ? ' <span style="font-size:0.55rem; color:var(--cyan);">YOURS</span>' : '';
            
            return `
            <tr>
                <td>${u.label}</td>
                <td><span class="badge badge-blue">${u.source}</span></td>
                <td><span class="badge badge-green">${u.target}</span></td>
                <td><code>${u.formula}</code></td>
                <td>${scopeBadge}${ownerTag}</td>
                <td>
                    ${isOwner 
                        ? `<button class="btn btn-ghost btn-sm" onclick="deleteUnit('${u.id}')" style="color:var(--red);">✕</button>`
                        : `<span style="font-size:0.55rem; color:var(--fg-dark);">READ-ONLY</span>`
                    }
                </td>
            </tr>`;
        }).join("");
    }

    btnAddUnit.addEventListener("click", async () => {
        const body = {
            label: inUnitLabel.value.trim(),
            formula: inUnitFormula.value.trim(),
            source: inUnitSource.value.trim(),
            target: inUnitTarget.value.trim(),
            isShared: inUnitShared?.checked || false
        };
        if (!body.label || !body.formula || !body.source || !body.target) return alert("Fill all fields.");

        try {
            const res = await window.apiFetch("/api/settings/units", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body)
            });
            if (res.ok) {
                inUnitLabel.value = ""; inUnitFormula.value = ""; inUnitSource.value = ""; inUnitTarget.value = "";
                if (inUnitShared) inUnitShared.checked = false;
                fetchSettings();
                window.toast?.(`Unit added${body.isShared ? " (shared with community)" : ""}!`, "success");
            }
        } catch (err) { alert(err.message); }
    });

    window.deleteUnit = async (id) => {
        if (!confirm("Remove this unit conversion?")) return;
        try {
            const res = await window.apiFetch(`/api/settings/units/${id}`, { method: "DELETE" });
            if (res.ok) {
                fetchSettings();
                window.toast?.("Unit removed.", "success");
            } else if (res.status === 403) {
                window.toast?.("⛔ Only the original contributor can delete shared units.", "error");
            }
        } catch (err) { alert(err.message); }
    };

    // ── Correction Modules ───────────────────────────────────────────────────
    const inCorrLabel     = $("inCorrLabel");
    const inCorrScript    = $("inCorrScript");
    const inCorrTheory    = $("inCorrTheory");
    const inCorrShared    = $("inCorrShared");
    const btnUploadModule = $("btnUploadModule");
    const listCorrections = $("listCorrections");

  // Documentation link
  const docsLink = document.createElement("a");
  docsLink.href = "/docs.html";
  docsLink.target = "_blank";
  docsLink.rel = "noopener";
  docsLink.className = "btn btn-ghost";
  docsLink.style.cssText = "margin-bottom:16px; display:inline-flex; align-items:center; gap:6px; font-size:0.8rem;";
  docsLink.innerHTML = '<i class="fa-solid fa-book"></i> VIEW_DOCUMENTATION';
  const modulesTab = $("setTabModules");
  if (modulesTab) modulesTab.prepend(docsLink);

    function renderModules(modules) {
        const myUid = getCurrentUid();
        listCorrections.innerHTML = modules.map(m => {
            const isOwner = !m.ownerUid || m.ownerUid === myUid;
            const scopeBadge = m.isShared
                ? '<span class="badge badge-blue" style="font-size:0.6rem;">🌐 SHARED</span>'
                : '<span class="badge" style="font-size:0.6rem; background:rgba(255,255,255,0.05); color:var(--fg-dark);">🔒 PRIVATE</span>';
            const ownerTag = isOwner 
                ? '<span style="font-size:0.55rem; color:var(--cyan); margin-left:4px;">YOURS</span>' : '';

            return `
            <div class="card" style="padding: 16px; border: 1px solid var(--border); display:flex; flex-direction:column; gap:12px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <b style="font-size:0.8rem; color:var(--yellow);">${m.label}</b>
                    ${isOwner 
                        ? `<button class="btn btn-ghost btn-sm" onclick="deleteModule('${m.id}')" style="color:var(--red);">✕</button>`
                        : `<span style="font-size:0.55rem; color:var(--fg-dark);">READ-ONLY</span>`
                    }
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    ${m.script ? '<span class="badge badge-blue">PYTHON</span>' : ''}
                    ${m.theory ? '<span class="badge badge-orange">THEORY</span>' : ''}
                    ${scopeBadge}${ownerTag}
                </div>
                ${m.script?.originalName ? `<div style="font-size:0.6rem; color:var(--fg-dark);">📄 ${m.script.originalName}</div>` : ''}
                <div style="font-size:0.6rem; color:var(--fg-dark);">ID: ${m.id?.slice(0,8) || '?'}...</div>
            </div>`;
        }).join("");
    }

    btnUploadModule.addEventListener("click", async () => {
        const label = inCorrLabel.value.trim();
        const script = inCorrScript.files[0];
        const theory = inCorrTheory.files[0];
        const isShared = inCorrShared?.checked || false;

        if (!label) return alert("Label is required.");
        if (!script && !theory) return alert("Upload at least one file (Python or MD).");

        const formData = new FormData();
        // IMPORTANT: isShared MUST be appended BEFORE file fields for multer to read it
        formData.append("label", label);
        formData.append("isShared", isShared.toString());
        if (script) formData.append("script", script);
        if (theory) formData.append("theory", theory);

        btnUploadModule.disabled = true;
        btnUploadModule.textContent = "⌛ UPLOADING...";

        try {
            const res = await window.apiFetch("/api/settings/modules", {
                method: "POST",
                body: formData
            });

            if (res.ok) {
                inCorrLabel.value = ""; inCorrScript.value = ""; inCorrTheory.value = "";
                if (inCorrShared) inCorrShared.checked = false;
                fetchSettings();
                window.toast?.(`Module uploaded${isShared ? " to global library" : ""}!`, "success");
            } else {
                const err = await res.json();
                alert(err.error || "Upload failed.");
                if (res.status === 401) {
                    window.toast?.("Your session expired. Please sign in again.", "error");
                }
            }
        } catch (err) { 
            alert("Upload Error: " + err.message); 
        } finally {
            btnUploadModule.disabled = false;
            btnUploadModule.textContent = "🚀 UPLOAD_SCIENTIFIC_MODULE";
        }
    });

    window.deleteModule = async (id) => {
        if (!confirm("Delete this module and associated files?")) return;
        try {
            const res = await window.apiFetch(`/api/settings/modules/${id}`, { method: "DELETE" });
            if (res.ok) {
                fetchSettings();
                window.toast?.("Module deleted.", "success");
            } else if (res.status === 403) {
                window.toast?.("⛔ Only the original contributor can delete shared modules.", "error");
            } else {
                const err = await res.json().catch(() => ({}));
                alert(err.error || "Delete failed.");
            }
        } catch (err) { alert(err.message); }
    };

    // Initialize
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fetchSettings);
    else fetchSettings();

    // ── User Management Tab ──────────────────────────────────────────────────
    const userSearchInput = document.getElementById("userSearchInput");
    const userFilterStatus = document.getElementById("userFilterStatus");
    const userTableBody = document.getElementById("userTableBody");
    const userSelectAll = document.getElementById("userSelectAll");

    let usersData = [];

    async function fetchUsers() {
        try {
            const res = await window.apiFetch("/api/admin/users");
            if (res.ok) {
                const data = await res.json();
                usersData = data.users || [];
                renderUsers(usersData);
                updateUserStats(usersData);
            }
        } catch (err) { console.warn("Fetch users failed:", err); }
    }

    function updateUserStats(users) {
        const total = users.length;
        const active = users.filter(u => u.status === "active").length;
        const pending = users.filter(u => u.status === "pending").length;
        const admins = users.filter(u => u.role === "admin").length;

        const totalEl = document.getElementById("userTotalCount");
        const activeEl = document.getElementById("userActiveCount");
        const pendingEl = document.getElementById("userPendingCount");
        const adminEl = document.getElementById("userAdminCount");

        if (totalEl) totalEl.textContent = total;
        if (activeEl) activeEl.textContent = active;
        if (pendingEl) pendingEl.textContent = pending;
        if (adminEl) adminEl.textContent = admins;
    }

    function renderUsers(users) {
        if (!userTableBody) return;

        if (users.length === 0) {
            userTableBody.innerHTML = "";
            document.getElementById("userEmptyState")?.classList.remove("hidden");
            return;
        }

        document.getElementById("userEmptyState")?.classList.add("hidden");

        userTableBody.innerHTML = users.map(u => {
            const initials = (u.email || "?").substring(0, 2).toUpperCase();
            const statusClass = u.status || "pending";
            const storagePercent = Math.min((u.storageUsed / u.storageLimit) * 100, 100);
            const storageClass = storagePercent > 90 ? "danger" : storagePercent > 70 ? "warning" : "";

            return `
            <tr>
                <td><input type="checkbox" data-user-id="${u.id}"></td>
                <td>
                    <div class="admin-user-cell">
                        <div class="admin-user-avatar">${initials}</div>
                        <div class="admin-user-info">
                            <span class="admin-user-email">${u.email || "Unknown"}</span>
                            <span class="admin-user-name">${u.displayName || "No name"}</span>
                        </div>
                    </div>
                </td>
                <td><span class="admin-status-badge ${statusClass}">${u.status || "pending"}</span></td>
                <td><span class="admin-plan-badge">${u.plan || "FREE"}</span></td>
                <td>
                    <div style="font-size:0.7rem;">${formatBytes(u.storageUsed || 0)} / ${formatBytes(u.storageLimit || 0)}</div>
                    <div class="admin-storage-bar">
                        <div class="admin-storage-fill ${storageClass}" style="width:${storagePercent}%"></div>
                    </div>
                </td>
                <td style="color:var(--fg-dim); font-size:0.7rem;">${u.lastActive ? new Date(u.lastActive).toLocaleString() : "Never"}</td>
                <td>
                    <div class="admin-action-btns">
                        <button class="admin-action-btn" onclick="viewUserDetails('${u.id}')">VIEW</button>
                        <button class="admin-action-btn danger" onclick="suspendUser('${u.id}')">SUSPEND</button>
                    </div>
                </td>
            </tr>`;
        }).join("");
    }

    function formatBytes(bytes) {
        if (!bytes) return "0 B";
        const k = 1024;
        const sizes = ["B", "KB", "MB", "GB"];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
    }

    function filterUsers() {
        const search = (userSearchInput?.value || "").toLowerCase();
        const status = userFilterStatus?.value || "all";

        const filtered = usersData.filter(u => {
            const matchSearch = !search || (u.email || "").toLowerCase().includes(search) || (u.displayName || "").toLowerCase().includes(search);
            const matchStatus = status === "all" || u.status === status;
            return matchSearch && matchStatus;
        });

        renderUsers(filtered);
    }

    if (userSearchInput) userSearchInput.addEventListener("input", filterUsers);
    if (userFilterStatus) userFilterStatus.addEventListener("change", filterUsers);

    // Load users when tab is clicked
    document.querySelector('[data-set-tab="users"]')?.addEventListener("click", () => {
        setTimeout(fetchUsers, 100);
    });

    window.viewUserDetails = (id) => {
        console.log("View user:", id);
    };

    window.suspendUser = async (id) => {
        if (!confirm("Suspend this user's access?")) return;
        try {
            const res = await window.apiFetch(`/api/admin/users/${id}/suspend`, { method: "POST" });
            if (res.ok) {
                window.toast?.("User suspended", "success");
                fetchUsers();
            }
        } catch (err) { alert(err.message); }
    };

    // ── Activity Log Tab ──────────────────────────────────────────────────────
    const activityFeed = document.getElementById("activityFeed");
    const activityTimeRange = document.getElementById("activityTimeRange");
    const activityChips = document.querySelectorAll(".activity-chip");
    let activityData = [];
    let currentActivityFilter = "all";

    async function fetchActivity() {
        try {
            const timeRange = activityTimeRange?.value || "24h";
            const res = await window.apiFetch(`/api/admin/activity?range=${timeRange}`);
            if (res.ok) {
                const data = await res.json();
                activityData = data.activities || [];
                renderActivity(activityData);
                updateActivityStats();
            }
        } catch (err) { console.warn("Fetch activity failed:", err); }
    }

    function updateActivityStats() {
        const today = new Date().toDateString();
        const todayCount = activityData.filter(a => new Date(a.timestamp).toDateString() === today).length;
        const totalCount = activityData.length;
        const apiCount = activityData.filter(a => a.type === "api").length;

        const todayEl = document.getElementById("activityTodayCount");
        const totalEl = document.getElementById("activityTotalLog");
        const apiEl = document.getElementById("activityApiCalls");

        if (todayEl) todayEl.textContent = todayCount;
        if (totalEl) totalEl.textContent = totalCount;
        if (apiEl) apiEl.textContent = apiCount;
    }

    function renderActivity(activities) {
        if (!activityFeed) return;

        if (activities.length === 0) {
            activityFeed.innerHTML = '<div style="color:#6e7681; text-align:center; padding:20px;">No activity recorded</div>';
            return;
        }

        activityFeed.innerHTML = activities.map(a => {
            const time = new Date(a.timestamp).toLocaleTimeString();
            const typeClass = a.type || "info";

            return `
            <div class="activity-entry">
                <span class="activity-timestamp">${time}</span>
                <span class="activity-type ${typeClass}">${a.type?.toUpperCase() || "INFO"}</span>
                <span class="activity-message">
                    ${a.message}
                    ${a.user ? `<span class="activity-user">${a.user}</span>` : ""}
                    ${a.meta ? `<span class="activity-meta">${a.meta}</span>` : ""}
                </span>
            </div>`;
        }).join("");
    }

    function filterActivity() {
        const filtered = currentActivityFilter === "all"
            ? activityData
            : activityData.filter(a => (a.type || "").toLowerCase().includes(currentActivityFilter));
        renderActivity(filtered);
    }

    activityChips.forEach(chip => {
        chip.addEventListener("click", () => {
            activityChips.forEach(c => c.classList.remove("active"));
            chip.classList.add("active");
            currentActivityFilter = chip.dataset.filter || "all";
            filterActivity();
        });
    });

    if (activityTimeRange) activityTimeRange.addEventListener("change", fetchActivity);

    // Load activity when tab is clicked
    document.querySelector('[data-set-tab="activity"]')?.addEventListener("click", () => {
        setTimeout(fetchActivity, 100);
    });

})();
