/**
 * IMDAA System Control (Settings) Module
 * ======================================
 * Manages the unit conversion registry and scientific modules.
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
    const btnAddUnit    = $("btnAddUnit");
    const listUnits     = $("listUnits");

    async function fetchSettings() {
        try {
            const res = await window.apiFetch("/api/settings");
            const data = await res.json();
            renderUnits(data.settings.units || []);
            renderCorrections(data.settings.corrections || []);
            
            // Broadcast to unit-converter if it's listening
            window.dispatchEvent(new CustomEvent("settingsUpdated", { detail: data.settings }));
        } catch (err) { console.error("Fetch settings failed:", err); }
    }

    function renderUnits(units) {
        listUnits.innerHTML = units.map(u => `
            <tr>
                <td>${u.label}</td>
                <td><span class="badge badge-blue">${u.source}</span></td>
                <td><span class="badge badge-green">${u.target}</span></td>
                <td><code>${u.formula}</code></td>
                <td>
                    <button class="btn btn-ghost btn-sm" onclick="deleteUnit('${u.id}')" style="color:var(--red);">✕</button>
                </td>
            </tr>
        `).join("");
    }

    btnAddUnit.addEventListener("click", async () => {
        const body = {
            label: inUnitLabel.value.trim(),
            formula: inUnitFormula.value.trim(),
            source: inUnitSource.value.trim(),
            target: inUnitTarget.value.trim()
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
                fetchSettings();
                window.toast?.("Unit added successfully!", "success");
            }
        } catch (err) { alert(err.message); }
    });

    window.deleteUnit = async (id) => {
        if (!confirm("Remove this unit conversion?")) return;
        try {
            const res = await window.apiFetch(`/api/settings/units/${id}`, { method: "DELETE" });
            if (res.ok) fetchSettings();
        } catch (err) { alert(err.message); }
    };

    // ── Correction Modules ───────────────────────────────────────────────────
    const inCorrLabel    = $("inCorrLabel");
    const inCorrScript   = $("inCorrScript");
    const inCorrTheory   = $("inCorrTheory");
    const btnUploadModule = $("btnUploadModule");
    const listCorrections = $("listCorrections");

    function renderCorrections(modules) {
        listCorrections.innerHTML = modules.map(m => `
            <div class="card" style="padding: 16px; border: 1px solid var(--border); display:flex; flex-direction:column; gap:12px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <b style="font-size:0.8rem; color:var(--yellow);">${m.label}</b>
                    <button class="btn btn-ghost btn-sm" onclick="deleteModule('${m.id}')" style="color:var(--red);">✕</button>
                </div>
                <div style="display:flex; gap:8px;">
                    ${m.hasScript ? '<span class="badge badge-blue">PYTHON</span>' : ''}
                    ${m.hasTheory ? '<span class="badge badge-orange">THEORY</span>' : ''}
                </div>
                <div style="font-size:0.65rem; color:var(--fg-dark);">ID: ${m.id.slice(0,8)}...</div>
            </div>
        `).join("");
    }

    btnUploadModule.addEventListener("click", async () => {
        const label = inCorrLabel.value.trim();
        const script = inCorrScript.files[0];
        const theory = inCorrTheory.files[0];

        if (!label) return alert("Label is required.");
        if (!script && !theory) return alert("Upload at least one file (Python or MD).");

        const formData = new FormData();
        formData.append("label", label);
        if (script) formData.append("script", script);
        if (theory) formData.append("theory", theory);

        btnUploadModule.disabled = true;
        btnUploadModule.textContent = "⌛ UPLOADING...";

        try {
            // Using window.apiFetch which handles the Auth Bearer token automatically
            const res = await window.apiFetch("/api/settings/modules", {
                method: "POST",
                body: formData
            });

            if (res.ok) {
                inCorrLabel.value = ""; inCorrScript.value = ""; inCorrTheory.value = "";
                fetchSettings();
                window.toast?.("Scientific module uploaded!", "success");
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
            if (res.ok) fetchSettings();
        } catch (err) { alert(err.message); }
    };

    // Initialize
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fetchSettings);
    else fetchSettings();

})();
