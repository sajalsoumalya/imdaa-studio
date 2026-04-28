/**
 * IMDAA Data Corrections Module
 * =============================
 * Handles scientific post-processing, unit transformation,
 * temporal aggregation, and bias correction for IMDAA datasets.
 */

(function () {
    const $ = id => document.getElementById(id);
    let unitWizard;

    const correctionGrid = $("correctionGrid");
    const cardUnitConfig = $("cardUnitConfig");
    const unitFileInput = $("unitFileInput");
    const unitDropZone = $("unitDropZone");
    const unitFileChosen = $("unitFileChosen");
    const ufcName = $("ufcName");
    const ufcClear = $("ufcClear");
    const unitStep1Action = $("unitStep1Action");
    const btnGoToConfig = $("btnGoToConfig");
    const btnLoadMyFiles = $("btnLoadMyFiles");
    const unitMyFilesList = $("unitMyFilesList");
    const selectFrequency = $("selectFrequency");
    const theoryCollapsible = $("theoryCollapsible");
    const theoryContent = $("theoryContent");
    const btnToggleTheory = $("btnToggleTheory");
    const btnNoCorrections = $("btnNoCorrections");
    const outputPrefixInput = $("outputPrefix");
    const resultsGrid = $("resultsGrid");
    const resultsSpinner = $("resultsSpinner");
    const resultsSummary = $("resultsSummary");
    const resultsActions = $("resultsActions");
    const btnNewPipeline = $("btnNewPipeline");

    let originalCSVData = [];
    let headers = [];
    let variableConfigs = {}; // colIndex -> { currentUnit, targetUnit, correctionType }

    const CORRECTION_METHODS = {
        "none": {
            label: "No Correction",
            theory: "Data remains unchanged from its source IMDAA output."
        }
    };

    const UNIT_REGISTRY = {
        "K": ["Celsius", "Fahrenheit"],
        "fraction": ["%"]
    };

    const UNIT_CONVERTERS = {
        "K_to_Celsius": x => x - 273.15,
        "K_to_Fahrenheit": x => (x - 273.15) * 1.8 + 32,
        "fraction_to_%": x => x * 100
    };

    const UNIT_CONVERTERS_RAW = {
        "K_to_Celsius": "x - 273.15",
        "K_to_Fahrenheit": "(x - 273.15) * 1.8 + 32",
        "fraction_to_%": "x * 100"
    };

    const VARIABLE_UNIT_FALLBACK = {
        "temp": "K",
        "temperature": "K",
        "t2m": "K",
        "rh": "fraction",
        "relative_humidity": "fraction",
        "u_wind": "m/s",
        "v_wind": "m/s",
        "10u": "m/s",
        "10v": "m/s",
        "precip": "m",
        "precipitation": "m",
        "tp": "m",
        "mslp": "Pa",
        "sp": "Pa",
        "pressure": "Pa"
    };

    function ensureCsvName(name) {
        if (!name) return "data.csv";
        if (name.toLowerCase().endsWith(".csv")) return name;
        if (name.toLowerCase().endsWith(".nc")) return name.replace(/\.nc$/i, ".csv");
        if (name.toLowerCase().endsWith(".zip")) return name.replace(/\.zip$/i, ".csv");
        return name + ".csv";
    }

    // ── Settings Sync ────────────────────────────────────────────────────────
    async function loadDynamicSettings() {
        try {
            const res = await window.apiFetch("/api/settings");
            const data = await res.json();
            const settings = data.settings || {};

            // Merge Units
            (settings.units || []).forEach(u => {
                if (!UNIT_REGISTRY[u.source]) UNIT_REGISTRY[u.source] = [];
                if (!UNIT_REGISTRY[u.source].includes(u.target)) UNIT_REGISTRY[u.source].push(u.target);

                const key = `${u.source}_to_${u.target}`;
                UNIT_CONVERTERS_RAW[key] = u.formula;
                try {
                    UNIT_CONVERTERS[key] = new Function('x', `return ${u.formula}`);
                } catch (e) { console.error("Invalid dynamic unit formula:", u.formula); }
            });

            // Merge Corrections
            (settings.corrections || []).forEach(c => {
                CORRECTION_METHODS[c.id] = {
                    label: c.label,
                    theory: "Loading module theory...",
                    isDynamic: true,
                    hasTheory: c.hasTheory,
                    hasScript: c.hasScript
                };
            });
        } catch (e) { console.warn("Failed to sync dynamic settings:", e); }
    }

    window.addEventListener("settingsUpdated", (e) => {
        loadDynamicSettings();
    });

    function ensureCsvName(name) {
        const raw = String(name || "data").trim();
        if (raw.toLowerCase().endsWith(".csv")) return raw;
        return raw.replace(/\.zip$/i, "") + ".csv";
    }

    // ── Aggregation Config Builder ─────────────────────────────────────────
    function buildAggregations() {
        const temporals = document.querySelectorAll(".agg-temporal:checked");
        const aggregations = [];

        temporals.forEach(tEl => {
            const temporal = tEl.dataset.temporal;
            const types = [];
            document.querySelectorAll(`.agg-type[data-temporal="${temporal}"]:checked`).forEach(tpEl => {
                types.push(tpEl.dataset.type);
            });
            if (types.length > 0) {
                aggregations.push({ temporal, types });
            }
        });

        return aggregations;
    }

    // ── Enable/disable type checkboxes based on temporal checkbox ──────────
    document.querySelectorAll(".agg-temporal").forEach(tEl => {
        tEl.addEventListener("change", () => {
            const temporal = tEl.dataset.temporal;
            document.querySelectorAll(`.agg-type[data-temporal="${temporal}"]`).forEach(cb => {
                cb.disabled = !tEl.checked;
                if (!tEl.checked) cb.checked = false;
            });
        });
    });

    // ── Load from My Requests ───────────────────────────────────────────────
    if (btnLoadMyFiles) {
        btnLoadMyFiles.addEventListener("click", async () => {
            if (!window.currentUser) return window.toast?.("Sign in to access files.", "warn");
            try {
                const res = await window.apiFetch("/api/files");
                const data = await res.json();
                const doneJobs = (data.files || []).filter(j => j.status === "done" && j.hasCsv);
                if (!doneJobs.length) return window.toast?.("No processed files found.", "info");

                if (unitMyFilesList) {
                    unitMyFilesList.innerHTML = doneJobs.map(job => `
                        <div class="my-file-item" data-id="${job.id}" data-name="${job.outputFilename || job.filename || 'Data.csv'}" 
                             style="padding: 14px 20px; border-bottom: 1px solid var(--glass-border); cursor: pointer; display: flex; align-items: center; gap: 14px;">
                            <div style="width: 40px; height: 40px; background: rgba(255,255,255,0.05); border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 1.2rem;">📊</div>
                            <div style="flex: 1;">
                                <div style="font-size: 0.9rem; font-weight: 700; color: #fff;">${job.outputFilename || job.filename || 'Data.csv'}</div>
                                <div style="font-size: 0.72rem; color: var(--text-3); font-weight: 500;">${new Date(job.updatedAt || job.timestamp).toLocaleDateString()}</div>
                            </div>
                        </div>
                    `).join("");

                    unitMyFilesList.classList.remove("hidden");
                    unitMyFilesList.querySelectorAll(".my-file-item").forEach(item => {
                        item.addEventListener("click", async () => {
                            const jobId = item.dataset.id;
                            const fileName = ensureCsvName(item.dataset.name);
                            unitMyFilesList.classList.add("hidden");
                            window.toast?.(`Loading ${fileName}...`, "info");
                            try {
                                const dres = await window.apiFetch(`/api/download/${jobId}/${encodeURIComponent(fileName)}`);
                                if (!dres.ok) throw new Error("Could not download file.");
                                const text = await dres.text();
                                
                                if (ufcName) ufcName.textContent = fileName;
                                if (unitFileChosen) unitFileChosen.classList.remove("hidden");
                                if (unitDropZone) unitDropZone.classList.add("hidden");
                                if (btnLoadMyFiles) btnLoadMyFiles.classList.add("hidden");
                                if (unitStep1Action) unitStep1Action.classList.remove("hidden");

                                if (outputPrefixInput) {
                                    outputPrefixInput.value = fileName.replace(/\.csv$/i, "");
                                }

                                parseCSV(text);
                            } catch (e) { window.toast?.("Failed to download file", "error"); }
                        });
                    });
                }
            } catch (e) { console.warn("Failed to load files:", e); }
        });
    }

    // ── Input Handlers ───────────────────────────────────────────────────────
    if (unitDropZone) {
        unitDropZone.addEventListener("click", () => unitFileInput.click());
    }
    if (unitFileInput) {
        unitFileInput.addEventListener("change", () => {
            if (unitFileInput.files[0]) handleUnitFile(unitFileInput.files[0]);
        });
    }
    if (ufcClear) {
        ufcClear.addEventListener("click", () => resetUnitConverter());
    }

    if (btnGoToConfig) {
        btnGoToConfig.addEventListener("click", () => {
            if (unitWizard) unitWizard.next();
        });
    }

    function handleUnitFile(file) {
        if (!file.name.endsWith(".csv")) return alert("Upload a .csv file.");
        ufcName.textContent = file.name;
        unitFileChosen.classList.remove("hidden");
        unitDropZone.classList.add("hidden");

        if (outputPrefixInput) {
            outputPrefixInput.value = file.name.replace(/\.csv$/i, "");
        }

        const reader = new FileReader();
        reader.onload = (e) => {
            parseCSV(e.target.result);
            if (unitWizard) {
                unitWizard.updateUI();
                unitStep1Action.classList.remove("hidden");
            }
        };
        reader.readAsText(file);
    }

    function parseCSV(text) {
        const rows = text.split(/\r?\n/).filter(r => r.trim());
        if (!rows.length) return;
        headers = rows[0].split(",").map(h => h.trim());
        originalCSVData = rows;
        renderCorrectionGrid();
    }

    function detectUnitFromHeader(h) {
        const m = h.match(/\((.*?)\)/);
        let detected = m ? m[1] : null;
        
        if (!detected) {
            // Fallback search
            const lowerH = h.toLowerCase();
            for (const [key, unit] of Object.entries(VARIABLE_UNIT_FALLBACK)) {
                if (lowerH.includes(key)) {
                    detected = unit;
                    break;
                }
            }
        }

        if (detected) {
            // Normalize scientific notation
            detected = detected.replace(/\s+/g, "").replace(/\*\*-1/g, "").replace(/\*\*-2/g, "/m2").replace(/ms-1/g, "m/s");
            // Standardize common ones
            if (detected === "m s**-1" || detected === "ms-1" || detected === "m s-1") detected = "m/s";
            if (detected === "W m**-2" || detected === "Wm-2" || detected === "W m-2") detected = "W/m²";
            if (detected === "K") detected = "K";
            if (detected === "Pa") detected = "Pa";
        }
        
        return detected;
    }

    // ── Theory Toggle ────────────────────────────────────────────────────────
    function toggleTheory(colIdx) {
        const theoryEl = $(`theoryContent_${colIdx}`);
        const btn = $(`btnTheory_${colIdx}`);
        if (!theoryEl || !btn) return;

        const isHidden = theoryEl.classList.toggle("hidden");
        btn.querySelector("span:last-child").textContent = isHidden ? "▼" : "▲";
    }

    async function loadTheory(colIdx, type) {
        const theoryEl = $(`theoryContent_${colIdx}`);
        const theoryWrap = $(`theoryWrap_${colIdx}`);
        if (!theoryEl || !type || type === "none") {
            if (theoryWrap) theoryWrap.classList.add("hidden");
            return;
        }

        theoryWrap.classList.remove("hidden");
        theoryEl.innerHTML = "<div style='font-size:0.6rem; color:var(--fg-dark);'>⌛ LOADING_SCIENTIFIC_THEORY...</div>";

        try {
            const res = await window.apiFetch(`/api/settings/theory/${type}`);
            if (!res.ok) throw new Error("Theory not found.");
            const text = await res.text();
            
            // Render as Markdown using marked.js
            if (typeof marked !== "undefined") {
                theoryEl.innerHTML = `<div class="markdown-body" style="font-size:0.7rem; color:var(--fg-dim); line-height:1.4;">${marked.parse(text)}</div>`;
            } else {
                theoryEl.innerHTML = `<pre style="white-space:pre-wrap; font-size:0.65rem; color:var(--fg-dim);">${text}</pre>`;
            }
        } catch (e) { 
            theoryEl.innerHTML = `<div style="font-size:0.65rem; color:var(--red);">⚠️ Theory could not be loaded: ${e.message}</div>`;
        }
    }

    function renderCorrectionGrid() {
        correctionGrid.innerHTML = "";
        variableConfigs = {};

        headers.forEach((h, idx) => {
            const lowH = h.toLowerCase();
            if (["time", "lat", "lon", "station", "date", "height", "grid", "loc_id"].some(skip => lowH.includes(skip))) return;

            const currentUnit = detectUnitFromHeader(h);
            variableConfigs[idx] = { currentUnit, targetUnit: "", correctionType: "none" };

            const card = document.createElement("div");
            card.className = "card";
            card.style = "padding: 0; overflow: hidden; border: 1px solid var(--border); background: rgba(255,255,255,0.01);";

            const targetUnits = UNIT_REGISTRY[currentUnit] || [];
            const allSources = Object.keys(UNIT_REGISTRY);

            card.innerHTML = `
                <!-- Card Header -->
                <div style="padding: 16px; background: rgba(255,255,255,0.03); border-bottom: 1px solid var(--border); display:flex; justify-content:space-between; align-items:center;">
                    <div style="display:flex; align-items:center; gap:10px;">
                        <span style="font-size:1rem;">📊</span>
                        <b style="color:var(--yellow); font-size:0.85rem; letter-spacing:0.5px;">${h}</b>
                    </div>
                    <div style="display:flex; align-items:center; gap:8px;">
                        <span style="font-size:0.55rem; color:var(--text-3); font-weight:800;">SOURCE_UNIT:</span>
                        <select class="tui-input source-unit-select" data-col="${idx}" style="padding:2px 8px; font-size:0.6rem; border-radius:4px; background:hsla(0,0%,100%,0.03);">
                            <option value="">${currentUnit || "Unknown (N/A)"}</option>
                            ${allSources.filter(s => s !== currentUnit).map(s => `<option value="${s}">${s}</option>`).join("")}
                        </select>
                    </div>
                </div>
                
                <div style="padding: 20px;">
                    <!-- Config Row -->
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:20px; margin-bottom:20px;">
                        <div>
                            <label class="input-label" style="font-size:0.55rem; margin-bottom:8px;">TARGET UNIT</label>
                            <select class="tui-input target-unit-select" data-col="${idx}" style="padding:8px; font-size:0.75rem; width:100%;">
                                <option value="">No Change</option>
                                ${targetUnits.map(u => `<option value="${u}">${u}</option>`).join("")}
                            </select>
                        </div>
                        <div>
                            <label class="input-label" style="font-size:0.55rem; margin-bottom:8px;">CORRECTION MODULE</label>
                            <select class="tui-input correction-select" data-col="${idx}" style="padding:8px; font-size:0.75rem; width:100%;">
                                ${Object.entries(CORRECTION_METHODS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("")}
                            </select>
                        </div>
                    </div>

                    <!-- Theory Section (Markdown) -->
                    <div id="theoryWrap_${idx}" class="hidden" style="margin-bottom: 20px; border: 1px solid var(--border); border-radius: 6px; background: rgba(0,0,0,0.2);">
                        <div id="btnTheory_${idx}" style="display:flex; justify-content:space-between; align-items:center; padding:8px 12px; cursor:pointer; background:rgba(255,255,255,0.02);">
                            <div style="font-weight: 800; font-size: 0.55rem; color: var(--cyan); letter-spacing: 1px;">📚 SCIENTIFIC_THEORY</div>
                            <span style="font-size:0.6rem; color:var(--fg-dark)">▼</span>
                        </div>
                        <div id="theoryContent_${idx}" class="hidden" style="padding:12px; border-top:1px solid var(--border);"></div>
                    </div>

                    <!-- Per-Variable Aggregation -->
                    <div style="background: rgba(80,200,200,0.02); border: 1px dashed var(--cyan); border-radius: 6px; padding: 16px; margin-bottom: 20px;">
                        <div style="font-weight: 800; font-size: 0.55rem; color: var(--cyan); letter-spacing: 1px; margin-bottom: 12px;">⚙️ AGGREGATION_CONFIG</div>
                        
                        <div style="display:flex; flex-direction:column; gap:8px;">
                            <!-- Transpose Option -->
                            <div style="display:flex; align-items:center; gap:12px; margin-bottom:8px; border-bottom:1px solid rgba(255,255,255,0.05); padding-bottom:8px;">
                                <input type="checkbox" class="agg-transpose" data-col="${idx}" checked style="width:14px; height:14px; accent-color:var(--yellow);">
                                <label style="font-size:0.65rem; font-weight:800; color:var(--yellow); cursor:pointer;">🔄 TRANSPOSE_FORMAT (Time-Series Matrix)</label>
                            </div>

                            <!-- Original / No Aggregation -->
                            <div style="display:flex; align-items:center; gap:12px; margin-bottom:4px;">
                                <label class="tui-checkbox-container" style="font-size:0.65rem;">
                                    <input type="checkbox" class="agg-temporal" data-temporal="none" checked>
                                    <span class="tui-checkbox"></span>
                                    ORIGINAL
                                </label>
                                <div style="display:flex; gap:8px;">
                                    <label class="tui-checkbox-container" style="font-size:0.55rem; opacity:0.8;">
                                        <input type="checkbox" class="agg-type" data-temporal="none" data-type="raw" checked disabled>
                                        <span class="tui-checkbox"></span>
                                        Raw
                                    </label>
                                </div>
                            </div>

                            <!-- Daily -->
                            <div style="display:flex; align-items:center; gap:12px;">
                                <input type="checkbox" class="agg-temporal" data-col="${idx}" data-temporal="daily" checked style="width:14px; height:14px; accent-color:var(--cyan);">
                                <label style="font-size:0.65rem; font-weight:700; color:var(--fg); width:60px;">DAILY</label>
                                <div style="display:flex; gap:10px;">
                                    <label style="display:flex; align-items:center; gap:4px; font-size:0.6rem; color:var(--fg-dim); cursor:pointer;">
                                        <input type="checkbox" class="agg-type" data-col="${idx}" data-temporal="daily" data-type="max" checked style="accent-color:var(--red);"> Max
                                    </label>
                                    <label style="display:flex; align-items:center; gap:4px; font-size:0.6rem; color:var(--fg-dim); cursor:pointer;">
                                        <input type="checkbox" class="agg-type" data-col="${idx}" data-temporal="daily" data-type="min" checked style="accent-color:var(--blue);"> Min
                                    </label>
                                    <label style="display:flex; align-items:center; gap:4px; font-size:0.6rem; color:var(--fg-dim); cursor:pointer;">
                                        <input type="checkbox" class="agg-type" data-col="${idx}" data-temporal="daily" data-type="avg" checked style="accent-color:var(--green);"> Avg
                                    </label>
                                </div>
                            </div>
                            <!-- Monthly -->
                            <div style="display:flex; align-items:center; gap:12px;">
                                <input type="checkbox" class="agg-temporal" data-col="${idx}" data-temporal="monthly" style="width:14px; height:14px; accent-color:var(--cyan);">
                                <label style="font-size:0.65rem; font-weight:700; color:var(--fg); width:60px;">MONTHLY</label>
                                <div style="display:flex; gap:10px;">
                                    <label style="display:flex; align-items:center; gap:4px; font-size:0.6rem; color:var(--fg-dim); cursor:pointer;">
                                        <input type="checkbox" class="agg-type" data-col="${idx}" data-temporal="monthly" data-type="max" style="accent-color:var(--red);"> Max
                                    </label>
                                    <label style="display:flex; align-items:center; gap:4px; font-size:0.6rem; color:var(--fg-dim); cursor:pointer;">
                                        <input type="checkbox" class="agg-type" data-col="${idx}" data-temporal="monthly" data-type="avg" style="accent-color:var(--green);"> Avg
                                    </label>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Footer Action -->
                    <div style="display:flex; justify-content:space-between; align-items:center; border-top:1px solid var(--border); padding-top:16px;">
                        <div style="display:flex; flex-direction:column; gap:4px;">
                            <span class="processing-status" data-col="${idx}" style="font-size:0.55rem; font-weight:800; color:var(--text-3); letter-spacing:1px;">READY_FOR_PIPELINE</span>
                            <div class="result-links hidden" data-col="${idx}" style="display:flex; flex-direction:column; gap:6px; margin-top:8px;">
                                <!-- Links populated here -->
                            </div>
                        </div>
                        <button class="btn btn-primary btn-sm btn-apply-single" data-col="${idx}" style="padding: 6px 16px; font-size:0.65rem; border-radius:4px;">
                            <span>🚀 RUN_PIPELINE</span>
                        </button>
                    </div>
                </div>
            `;
            correctionGrid.appendChild(card);

            // Listeners for this card
            card.querySelector(".target-unit-select").addEventListener("change", e => {
                variableConfigs[idx].targetUnit = e.target.value;
            });
            card.querySelector(".correction-select").addEventListener("change", e => {
                const type = e.target.value;
                variableConfigs[idx].correctionType = type;
                loadTheory(idx, type);
            });
            card.querySelector(`[id^="btnTheory_"]`).addEventListener("click", () => toggleTheory(idx));
            
            // Sync aggregation checkboxes (disable types if temporal is off)
            card.querySelectorAll(".agg-temporal").forEach(tEl => {
                const temp = tEl.dataset.temporal;
                tEl.addEventListener("change", () => {
                    card.querySelectorAll(`.agg-type[data-temporal="${temp}"]`).forEach(cb => {
                        cb.disabled = !tEl.checked;
                        if (!tEl.checked) cb.checked = false;
                    });
                });
            });

            card.querySelector(".btn-apply-single").addEventListener("click", () => applyCorrectionToSingle(idx));
            
            card.querySelector(".source-unit-select").addEventListener("change", e => {
                const newSource = e.target.value;
                if (!newSource) return;
                variableConfigs[idx].currentUnit = newSource;
                
                // Re-render target units for this card
                const targetSelect = card.querySelector(".target-unit-select");
                const newTargets = UNIT_REGISTRY[newSource] || [];
                targetSelect.innerHTML = `<option value="">No Change</option>` + 
                    newTargets.map(t => `<option value="${t}">${t}</option>`).join("");
            });
        });
    }

    async function applyCorrectionToSingle(colIdx) {
        const idx = parseInt(colIdx);
        const cfg = variableConfigs[colIdx];
        
        const statusEl = correctionGrid.querySelector(`.processing-status[data-col="${colIdx}"]`);
        const resultLinks = correctionGrid.querySelector(`.result-links[data-col="${colIdx}"]`);
        const btn = correctionGrid.querySelector(`.btn-apply-single[data-col="${colIdx}"]`);
        const freq = selectFrequency.value;

        // Build per-variable aggregations
        const card = btn.closest(".card");
        const transpose = card.querySelector(".agg-transpose")?.checked || false;
        const aggregations = [];
        card.querySelectorAll(".agg-temporal:checked").forEach(tEl => {
            const temporal = tEl.dataset.temporal;
            const types = Array.from(card.querySelectorAll(`.agg-type[data-temporal="${temporal}"]:checked`)).map(tpEl => tpEl.dataset.type);
            if (types.length > 0) aggregations.push({ temporal, types });
        });

        if (cfg.correctionType === 'none' && !cfg.targetUnit) {
            return window.toast?.("Select a correction or unit first.", "warn");
        }

        statusEl.textContent = "⌛ EXECUTING...";
        statusEl.style.color = "var(--yellow)";
        if (resultLinks) resultLinks.classList.add("hidden");
        btn.disabled = true;

        try {
            const isDynamic = CORRECTION_METHODS[cfg.correctionType]?.isDynamic;

            if (isDynamic) {
                const prefix = outputPrefixInput?.value?.trim() || headers[idx] || "Output";
                const payload = {
                    moduleId: cfg.correctionType,
                    frequency: freq,
                    csvData: originalCSVData.join("\n"),
                    aggregations: aggregations.length > 0 ? aggregations : null,
                    outputPrefix: prefix,
                    transpose: transpose
                };

                if (cfg.targetUnit) {
                    const convKey = `${cfg.currentUnit}_to_${cfg.targetUnit}`;
                    if (UNIT_CONVERTERS_RAW[convKey]) {
                        payload.unitFormula = UNIT_CONVERTERS_RAW[convKey];
                        payload.colIdx = idx;
                    }
                }

                const res = await window.apiFetch("/api/corrections/apply", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                });

                if (!res.ok) {
                    const errData = await res.json();
                    throw new Error(errData.error || "Server error.");
                }

                const result = await res.json();
                
                // Show in local Card Footer
                const resultLinks = correctionGrid.querySelector(`.result-links[data-col="${colIdx}"]`);
                if (resultLinks) {
                    resultLinks.innerHTML = (result.files || []).map(f => `
                        <a href="${f.downloadUrl}" download="${f.name}" onclick="window.atmoDownloadFallback(event, '${f.downloadUrl}', '${f.name}')" 
                           class="download-link" style="color:var(--green); text-decoration:none; display:flex; align-items:center; gap:8px; font-size:0.65rem; background:hsla(145,100%,50%,0.08); padding:8px 12px; border-radius:6px; border:1px solid hsla(145,100%,50%,0.15); transition:all 0.2s ease;">
                            <span style="font-size:1.1rem;">📄</span>
                            <div style="display:flex; flex-direction:column; gap:2px;">
                                <span style="font-weight:700; letter-spacing:0.3px;">${f.name}</span>
                                <span style="font-size:0.55rem; opacity:0.6; font-weight:600;">${f.rows} rows · ${f.columns} cols</span>
                            </div>
                        </a>
                    `).join("");
                    resultLinks.classList.remove("hidden");
                }

                statusEl.innerHTML = `✅ <span style="letter-spacing:1px;">PIPELINE_SUCCESS</span>`;
                statusEl.style.color = "var(--green)";

            } else {
                // Local Logic
                const resultText = processLocalCorrection(idx, cfg, freq);
                const blob = new Blob([resultText], { type: "text/csv" });
                const url = URL.createObjectURL(blob);
                if (resultLinks) {
                    resultLinks.innerHTML = `
                        <a href="${url}" download="${headers[idx]}_Corrected.csv" class="download-link" style="color:var(--green); text-decoration:none; display:flex; align-items:center; gap:6px; font-size:0.65rem; background:hsla(145,100%,50%,0.05); padding:4px 8px; border-radius:4px; border:1px solid hsla(145,100%,50%,0.1);">
                            <span style="font-size:0.8rem;">📄</span>
                            <span>${headers[idx]}_Corrected.csv</span>
                        </a>
                    `;
                    resultLinks.classList.remove("hidden");
                }
                
                statusEl.textContent = "✅ LOCAL_SUCCESS";
                statusEl.style.color = "var(--green)";
                window.toast?.(`${headers[idx]} processed.`, "success");
            }
        } catch (err) {
            statusEl.textContent = "❌ ERROR";
            statusEl.style.color = "var(--red)";
            window.toast?.(err.message, "error");
        } finally {
            btn.disabled = false;
        }
    }

    // ── Results Dashboard ─────────────────────────────────────────────────
    window.atmoDownload = async (url, filename) => {
    try {
        window.toast?.(`Preparing ${filename}...`, "info");
        const res = await window.apiFetch(url);
        if (!res.ok) throw new Error("Download failed.");
        const contentDisposition = res.headers.get("content-disposition") || "";
        const headerMatch = contentDisposition.match(/filename\*?=(?:UTF-8''|")?([^\";]+)/i);
        const resolvedName = headerMatch ? decodeURIComponent(headerMatch[1].replace(/"/g, "").trim()) : filename;
        const blob = await res.blob();
        const localUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = localUrl;
        a.download = resolvedName || filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(localUrl);
        window.toast?.(`Download started: ${resolvedName || filename}`, "success");
    } catch (err) {
        console.error("AtmoDownload failed:", err);
        window.toast?.("Download failed. Opening in tab...", "warning");
        window.open(url, "_blank");
    }
};

    window.atmoDownloadFallback = (event, url, filename) => {
        // Prefer the browser's native download handling so Content-Disposition
        // controls the saved filename inside restrictive PWA/webview containers.
        if (event) {
            event.stopPropagation();
        }
        // Do not prevent default; the direct link is the primary path now.
    };

function showResultsDashboard(result) {
        // Navigate wizard to step 3
        if (unitWizard) unitWizard.goTo(2);

        // Hide spinner, show results
        if (resultsSpinner) resultsSpinner.classList.add("hidden");
        if (resultsGrid) resultsGrid.classList.remove("hidden");
        if (resultsActions) resultsActions.classList.remove("hidden");

        // Update summary
        if (resultsSummary) {
            resultsSummary.textContent = `✅ ${result.files.length} file(s) generated successfully`;
        }

        // Render individual CSV result cards
        if (resultsGrid) {
            resultsGrid.innerHTML = result.files.map((f, i) => {
                const colorAccent = i % 3 === 0 ? "var(--red)" : i % 3 === 1 ? "var(--blue)" : "var(--green)";
                return `
                <div class="card" style="padding:16px; border:1px solid var(--border); border-left:3px solid ${colorAccent}; display:flex; align-items:center; gap:16px;">
                    <div style="font-size:1.5rem;">📊</div>
                    <div style="flex:1;">
                        <div style="font-size:0.8rem; font-weight:700; color:var(--fg);">${f.name}</div>
                        <div style="font-size:0.6rem; color:var(--fg-dark); margin-top:4px;">
                            ${f.rows} rows · ${f.columns} columns
                        </div>
                    </div>
                    <a href="${f.downloadUrl}" download="${f.name}" onclick="window.atmoDownloadFallback(event, '${f.downloadUrl}', '${f.name}')" 
                       class="btn btn-primary btn-sm" style="padding:6px 14px; font-size:0.65rem; text-decoration:none; display:flex; align-items:center; gap:4px;">
                        💾 Download
                    </a>
                </div>`;
            }).join("");
        }
        
        window.toast?.(`AtmoStream Synthesis complete: ${result.files.length} file(s) ready`, "success");
    }

    window.downloadScientificResult = async (url, filename) => {
        try {
            window.toast?.(`Downloading ${filename}...`, "info");
            const res = await window.apiFetch(url);
            if (!res.ok) throw new Error("Download failed.");
            const blob = await res.blob();
            const localUrl = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = localUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(localUrl);
        } catch (err) {
            console.error("Download failed:", err);
            window.toast?.("Download failed. Opening in new tab as fallback...", "warning");
            window.open(url, "_blank");
        }
    };

    function processLocalCorrection(colIdx, cfg, freq) {
        return originalCSVData.map((row, rIdx) => {
            const cols = row.split(",");
            if (rIdx === 0) {
                let name = cols[colIdx];
                if (cfg.targetUnit) name = name.replace(/\(.*\)/, `(${cfg.targetUnit})`);
                if (cfg.correctionType !== 'none') name += `_${cfg.correctionType.toUpperCase().slice(0, 6)}`;
                cols[colIdx] = name;
                return cols.join(",");
            }

            let val = parseFloat(cols[colIdx]);
            if (!isNaN(val)) {
                // 1. UNIT CONVERSION FIRST
                if (cfg.targetUnit) {
                    const convKey = `${cfg.currentUnit}_to_${cfg.targetUnit}`;
                    if (UNIT_CONVERTERS[convKey]) val = UNIT_CONVERTERS[convKey](val);
                }

                // 2. CORRECTION SECOND
                if (cfg.correctionType !== 'none' && CORRECTION_METHODS[cfg.correctionType]?.fn) {
                    val = CORRECTION_METHODS[cfg.correctionType].fn(val, freq);
                }

                cols[colIdx] = val.toFixed(4);
            }
            return cols.join(",");
        }).join("\n");
    }

    async function updateTheory(type) {
        if (!type || type === "none") {
            theoryCollapsible.classList.add("hidden");
            return;
        }
        theoryCollapsible.classList.remove("hidden");
        theoryContent.classList.remove("hidden");

        const cfg = CORRECTION_METHODS[type];
        if (cfg.isDynamic && cfg.hasTheory) {
            theoryContent.innerHTML = "Fetching scientific theory...";
            try {
                const res = await fetch(`/api/settings/theory/${type}`);
                const text = await res.text();
                theoryContent.innerHTML = `<div style="white-space: pre-wrap;">${text}</div>`;
            } catch (e) { theoryContent.innerHTML = "Failed to load theory."; }
        } else {
            theoryContent.innerHTML = cfg.theory;
        }
    }


    btnNoCorrections.addEventListener("click", () => {
        downloadCSV(originalCSVData.join("\n"), ufcName.textContent.replace(".csv", "_RAW.csv"));
    });

    function downloadCSV(content, filename) {
        const blob = new Blob([content], { type: "text/csv" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        window.toast?.("Data generated successfully!", "success");
    }

    function resetUnitConverter() {
        originalCSVData = [];
        headers = [];
        variableConfigs = {};
        correctionGrid.innerHTML = "";
        unitFileChosen.classList.add("hidden");
        unitDropZone.classList.remove("hidden");
        btnLoadMyFiles.classList.remove("hidden");
        unitFileInput.value = "";
        theoryCollapsible.classList.add("hidden");
        if (unitWizard) unitWizard.goTo(0);
        unitStep1Action.classList.add("hidden");
        if (outputPrefixInput) outputPrefixInput.value = "";
        
        // Reset results dashboard
        if (resultsGrid) { resultsGrid.innerHTML = ""; resultsGrid.classList.add("hidden"); }
        if (resultsSpinner) resultsSpinner.classList.remove("hidden");
        if (resultsActions) resultsActions.classList.add("hidden");
        if (resultsSummary) resultsSummary.textContent = "Processing...";
    }

    // ── New Pipeline button ───────────────────────────────────────────────
    if (btnNewPipeline) {
        btnNewPipeline.addEventListener("click", () => {
            resetUnitConverter();
            window.toast?.("Ready for a new pipeline.", "info");
        });
    }

    window.loadRemoteCsvForUnits = async function (jobId, filename) {
        try {
            const cleanName = ensureCsvName(filename);
            const res = await window.apiFetch(`/api/download/${jobId}/${encodeURIComponent(cleanName)}`);
            const text = await res.text();
            ufcName.textContent = cleanName;
            unitFileChosen.classList.remove("hidden");
            unitDropZone.classList.add("hidden");
            btnLoadMyFiles.classList.add("hidden");
            unitStep1Action.classList.remove("hidden");

            // Auto-fill prefix
            if (outputPrefixInput) {
                outputPrefixInput.value = cleanName.replace(/\.csv$/i, "");
            }

            parseCSV(text);
            if (unitWizard) unitWizard.updateUI();
        } catch (err) { window.toast?.(err.message, "error"); }
    };

    function initUnitWizard() {
        if (typeof Wizard === "undefined") return;
        unitWizard = new Wizard({
            id: "unitWizard",
            titleId: "unitStepTitle",
            btnPrev: "btnPrevUnit",
            btnNext: "btnNextUnit",
            titles: ["SOURCE_SELECTION", "CORRECTION_CONFIG", "PIPELINE_RESULTS"],
            validate: (idx) => idx === 0 ? !!(originalCSVData.length > 0) : true
        });
        loadDynamicSettings();
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUnitWizard);
    else initUnitWizard();
})();
