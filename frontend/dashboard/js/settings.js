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
                <td>${escapeHtml(u.label)}</td>
                <td><span class="badge badge-blue">${escapeHtml(u.source)}</span></td>
                <td><span class="badge badge-green">${escapeHtml(u.target)}</span></td>
                <td><code>${escapeHtml(u.formula)}</code></td>
                <td>${scopeBadge}${ownerTag}</td>
                <td>
                    ${isOwner
                        ? `<button class="btn btn-ghost btn-sm" data-delete-unit="${escapeHtml(u.id)}" style="color:var(--red);">✕</button>`
                        : `<span style="font-size:0.55rem; color:var(--fg-dark);">READ-ONLY</span>`
                    }
                </td>
            </tr>`;
        }).join("");
    }

    listUnits?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-delete-unit]");
        if (btn) window.deleteUnit(btn.dataset.deleteUnit);
    });

    btnAddUnit?.addEventListener("click", async () => {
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
  docsLink.href = "https://netcdfstudio.soumalya.in/docs";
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
                    <b style="font-size:0.8rem; color:var(--yellow);">${escapeHtml(m.label)}</b>
                    ${isOwner
                        ? `<button class="btn btn-ghost btn-sm" data-delete-module="${escapeHtml(m.id)}" style="color:var(--red);">✕</button>`
                        : `<span style="font-size:0.55rem; color:var(--fg-dark);">READ-ONLY</span>`
                    }
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    ${m.script ? '<span class="badge badge-blue">PYTHON</span>' : ''}
                    ${m.theory ? '<span class="badge badge-orange">THEORY</span>' : ''}
                    ${scopeBadge}${ownerTag}
                </div>
                ${m.script?.originalName ? `<div style="font-size:0.6rem; color:var(--fg-dark);">${escapeHtml(m.script.originalName)}</div>` : ''}
                <div style="font-size:0.6rem; color:var(--fg-dark);">ID: ${escapeHtml(m.id?.slice(0,8) || '?')}...</div>
            </div>`;
        }).join("");
    }

    listCorrections?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-delete-module]");
        if (btn) window.deleteModule(btn.dataset.deleteModule);
    });

    btnUploadModule?.addEventListener("click", async () => {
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
            const initials = escapeHtml((u.email || "?").substring(0, 2).toUpperCase());
            const statusClass = escapeHtml(u.status || "pending");
            const storagePercent = Math.min((u.storageUsed / u.storageLimit) * 100, 100);
            const storageClass = storagePercent > 90 ? "danger" : storagePercent > 70 ? "warning" : "";

            return `
            <tr>
                <td><input type="checkbox" data-user-id="${escapeHtml(u.id)}"></td>
                <td>
                    <div class="admin-user-cell">
                        <div class="admin-user-avatar">${initials}</div>
                        <div class="admin-user-info">
                            <span class="admin-user-email">${escapeHtml(u.email || "Unknown")}</span>
                            <span class="admin-user-name">${escapeHtml(u.displayName || "No name")}</span>
                        </div>
                    </div>
                </td>
                <td><span class="admin-status-badge ${statusClass}">${escapeHtml(u.status || "pending")}</span></td>
                <td><span class="admin-plan-badge">${escapeHtml(u.plan || "FREE")}</span></td>
                <td>
                    <div style="font-size:0.7rem;">${formatBytes(u.storageUsed || 0)} / ${formatBytes(u.storageLimit || 0)}</div>
                    <div class="admin-storage-bar">
                        <div class="admin-storage-fill ${storageClass}" style="width:${storagePercent}%"></div>
                    </div>
                </td>
                <td style="color:var(--fg-dim); font-size:0.7rem;">${u.lastActive ? new Date(u.lastActive).toLocaleString() : "Never"}</td>
                <td>
                    <div class="admin-action-btns">
                        <button class="admin-action-btn" data-view-user="${escapeHtml(u.id)}">VIEW</button>
                        <button class="admin-action-btn danger" data-suspend-user="${escapeHtml(u.id)}">SUSPEND</button>
                    </div>
                </td>
            </tr>`;
        }).join("");
    }

    userTableBody?.addEventListener("click", (e) => {
        const viewBtn = e.target.closest("[data-view-user]");
        if (viewBtn) { window.viewUserDetails?.(viewBtn.dataset.viewUser); return; }
        const susBtn = e.target.closest("[data-suspend-user]");
        if (susBtn) window.suspendUser?.(susBtn.dataset.suspendUser);
    });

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

    // ── Copernicus (CDS) credentials ─────────────────────────────────────────
    // The token is write-only from the client's side: it can be set and cleared,
    // but no route ever returns it. Only the last four characters come back, so
    // the user can confirm which token is on file.
    const cdsStatusBox = $("cdsTokenStatus");
    const cdsInput     = $("inputCdsToken");
    const btnSaveCds   = $("btnSaveCdsToken");
    const btnRemoveCds = $("btnRemoveCdsToken");

    async function refreshCdsStatus() {
        if (!cdsStatusBox) return;
        try {
            const res = await window.apiFetch("/api/credentials/cds");
            const data = await res.json();
            // A failed request is NOT "no token on file" — say what actually
            // happened rather than sending the user to re-enter a working token.
            if (!res.ok) {
                cdsStatusBox.innerHTML = `<span style="color: var(--red)">✗</span> Could not check your Copernicus credentials: ${escapeHtml(data?.error || res.status)}`;
                return;
            }
            if (data?.hasToken) {
                cdsStatusBox.innerHTML = `<span style="color: var(--green)">✓</span> Token on file, ending <strong>${escapeHtml(data.last4 || "????")}</strong>. ERA5 downloads will use your Copernicus account.`;
            } else if (data?.stale) {
                // The blob is on disk but no longer decryptable — almost always a
                // SERVER_SECRET rotation. Tell the user to re-enter, not just that
                // it failed.
                cdsStatusBox.innerHTML = `<span style="color: var(--red)">✗</span> Your stored token can no longer be read (the server key changed) and must be re-entered.`;
            } else {
                cdsStatusBox.innerHTML = `<span style="color: var(--fg-dark)">○</span> No token on file. Add one below to enable ERA5 downloads.`;
            }
        } catch (err) {
            cdsStatusBox.textContent = `Could not check your Copernicus credentials: ${err.message}`;
        }
    }

    btnSaveCds?.addEventListener("click", async () => {
        const token = cdsInput?.value?.trim();
        if (!token) { window.toast?.("Paste your CDS token first.", "warn"); return; }
        btnSaveCds.disabled = true;
        try {
            const res = await window.apiFetch("/api/credentials/cds", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data?.error || "Could not save token.");
            cdsInput.value = "";  // never keep the plaintext around in the DOM
            window.toast?.("Copernicus token saved.", "success");
            await refreshCdsStatus();
        } catch (err) {
            window.toast?.(err.message, "error");
        } finally {
            btnSaveCds.disabled = false;
        }
    });

    btnRemoveCds?.addEventListener("click", async () => {
        if (!confirm("Remove your stored Copernicus token? ERA5 downloads will stop working until you add it again.")) return;
        try {
            const res = await window.apiFetch("/api/credentials/cds", { method: "DELETE" });
            if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d?.error || "Could not remove token."); }
            window.toast?.("Copernicus token removed.", "success");
            await refreshCdsStatus();
        } catch (err) {
            window.toast?.(err.message, "error");
        }
    });

    // ── GEE Project ID ─────────────────────────────────────────────────────
    const geeStatusBox    = $("geeProjectStatus");
    const geeProjectInput = $("inputGeeProjectCred");
    const btnSaveGee      = $("btnSaveGeeProject");
    const btnRemoveGee    = $("btnRemoveGeeProject");
    const geeCredDropdownWrap = $("geeCredProjectDropdownWrap");
    const selectGeeProjectCred = $("selectGeeProjectCred");
    const btnRefreshGeeProjects = $("btnRefreshGeeProjects");

    async function refreshGeeProjectStatus() {
        if (!geeStatusBox) return;
        try {
            const res = await window.apiFetch("/api/credentials/gee");
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                geeStatusBox.innerHTML = `<span style="color: var(--red)">&#x2717;</span> Could not check GEE status: ${escapeHtml(data?.error || res.status)}`;
                return;
            }
            if (data.project) {
                geeStatusBox.innerHTML = `<span style="color: var(--green)">&#x2713;</span> Project set to <strong>${escapeHtml(data.project)}</strong>`;
            } else {
                geeStatusBox.innerHTML = `<span style="color: var(--fg-dark)">&#x25CB;</span> No project set. Add your Google Cloud Project ID below to enable CMIP6 downloads.`;
            }
            if (data.connected && data.tokenType === "oauth" && geeCredDropdownWrap) {
                geeCredDropdownWrap.style.display = "block";
                loadCredProjectDropdown();
            } else if (geeCredDropdownWrap) {
                geeCredDropdownWrap.style.display = "none";
            }
        } catch (err) {
            geeStatusBox.textContent = `Could not check GEE status: ${err.message}`;
        }
    }

    async function loadCredProjectDropdown() {
        if (!selectGeeProjectCred) return;
        selectGeeProjectCred.innerHTML = '<option value="">Loading projects...</option>';
        try {
            const res = await window.apiFetch("/api/credentials/gee/projects");
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                selectGeeProjectCred.innerHTML = '<option value="">Could not load</option>';
                const hint = $("geeCredProjectListHint");
                if (hint) hint.textContent = data?.hint || data?.error || "Use manual entry below.";
                return;
            }
            const projects = (data.projects || []).filter(p => p.eeEnabled);
            if (projects.length === 0) {
                selectGeeProjectCred.innerHTML = '<option value="">No EE-enabled projects</option>';
                const hint = $("geeCredProjectListHint");
                if (hint) hint.textContent = "Enter your project ID manually below.";
                return;
            }
            selectGeeProjectCred.innerHTML = '<option value="">-- Select a project --</option>';
            for (const p of projects) {
                const opt = document.createElement("option");
                opt.value = p.projectId;
                opt.textContent = p.name ? `${p.name} (${p.projectId})` : p.projectId;
                selectGeeProjectCred.appendChild(opt);
            }
        } catch {
            selectGeeProjectCred.innerHTML = '<option value="">Could not load</option>';
        }
    }

    selectGeeProjectCred?.addEventListener("change", () => {
        if (selectGeeProjectCred.value && geeProjectInput) {
            geeProjectInput.value = selectGeeProjectCred.value;
        }
    });

    btnRefreshGeeProjects?.addEventListener("click", () => loadCredProjectDropdown());

    btnSaveGee?.addEventListener("click", async () => {
        const project = geeProjectInput?.value?.trim();
        if (!project) { window.toast?.("Enter a project ID first.", "warn"); return; }
        const origLabel = btnSaveGee.textContent;
        btnSaveGee.disabled = true;
        btnSaveGee.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Validating...';
        try {
            const res = await window.apiFetch("/api/credentials/gee/project", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ project }),
            });
            if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d?.error || "Could not save project."); }
            geeProjectInput.value = "";
            window.toast?.("GEE project validated and saved.", "success");
            await refreshGeeProjectStatus();
            if (typeof window.refreshGeeStatus === "function") window.refreshGeeStatus();
        } catch (err) {
            window.toast?.(err.message, "error");
        } finally {
            btnSaveGee.disabled = false;
            btnSaveGee.textContent = origLabel;
        }
    });

    btnRemoveGee?.addEventListener("click", async () => {
        if (!confirm("Remove your saved GEE project? CMIP6 downloads may stop working.")) return;
        try {
            const res = await window.apiFetch("/api/credentials/gee/project", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ project: "" }),
            });
            if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d?.error || "Could not remove project."); }
            window.toast?.("GEE project removed.", "success");
            await refreshGeeProjectStatus();
            if (typeof window.refreshGeeStatus === "function") window.refreshGeeStatus();
        } catch (err) {
            window.toast?.(err.message, "error");
        }
    });

    // Load status the first time the Credentials tab is opened, not on every
    // Settings visit — it is a network call most users never need.
    let cdsLoaded = false;
    document.querySelector('[data-set-tab="credentials"]')?.addEventListener("click", () => {
        if (cdsLoaded) return;
        cdsLoaded = true;
        void refreshCdsStatus();
        void refreshGeeProjectStatus();
    });

})();
