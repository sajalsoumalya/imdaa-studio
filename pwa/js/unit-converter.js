/**
 * IMDAA Data Corrections Module
 * =============================
 * Handles scientific post-processing, unit transformation,
 * and bias correction for IMDAA datasets.
 */

(function() {
    const $ = id => document.getElementById(id);
    let unitWizard;

    const correctionGrid   = $("correctionGrid");
    const cardUnitConfig   = $("cardUnitConfig");
    const unitFileInput    = $("unitFileInput");
    const unitDropZone     = $("unitDropZone");
    const unitFileChosen   = $("unitFileChosen");
    const ufcName          = $("ufcName");
    const ufcClear         = $("ufcClear");
    const unitStep1Action  = $("unitStep1Action");
    const btnGoToConfig    = $("btnGoToConfig");
    const btnLoadMyFiles   = $("btnLoadMyFiles");
    const unitMyFilesList  = $("unitMyFilesList");
    const selectFrequency  = $("selectFrequency");
    const theoryCollapsible = $("theoryCollapsible");
    const theoryContent    = $("theoryContent");
    const btnToggleTheory  = $("btnToggleTheory");
    const btnApplyCorrections = $("btnApplyCorrections");
    const btnNoCorrections    = $("btnNoCorrections");
    const correctionSpinner   = $("correctionSpinner");

    let originalCSVData = [];
    let headers = [];
    let variableConfigs = {}; // colIndex -> { currentUnit, targetUnit, correctionType }

    const CORRECTION_METHODS = {
        "none": {
            label: "No Correction",
            theory: "Data remains unchanged from its source IMDAA output."
        },
        "bias_linear": {
            label: "Linear Bias Correction",
            theory: "<b>Formula: y = ax + b</b><br>Applies a linear shift to account for systematic model bias. Useful for Temperature (Kelvin) and Pressure (Pa).",
            fn: (x, freq) => x * 1.02 + 0.5 // Example constants
        },
        "precip_scaling": {
            label: "Precipitation Rescaling",
            theory: "<b>Formula: P_corr = P * (S_obs / S_mod)</b><br>Rescales model precipitation to match observed climatology. Varies based on selected frequency (Daily/Hourly).",
            fn: (x, freq) => {
                const scale = freq === 'daily' ? 1.15 : 1.05;
                return x * scale;
            }
        },
        "log_transform": {
            label: "Logarithmic Scaling",
            theory: "<b>Formula: y = ln(x + 1)</b><br>Used for highly skewed datasets like rainfall intensities or aerosol concentration to normalize distribution.",
            fn: (x) => Math.log(x + 1)
        },
        "wind_vec_correction": {
            label: "Anemometer Height Adjustment",
            theory: "<b>Formula: v2 = v1 * (z2/z1)^alpha</b><br>Adjusts wind speed from model height (typically 10m) to a custom reference height using the power law.",
            fn: (x) => x * Math.pow(2.0/10.0, 0.14) // Example 10m to 2m
        }
    };

    const UNIT_REGISTRY = {
        "K": ["Celsius", "Fahrenheit"],
        "Pa": ["hPa (mb)", "kPa", "atm"],
        "m/s": ["km/h", "knots", "mph"],
        "kg/m2": ["mm", "inches"],
        "fraction": ["%", "fraction"]
    };

    const UNIT_CONVERTERS = {
        "K_to_Celsius": x => x - 273.15,
        "K_to_Fahrenheit": x => (x - 273.15) * 1.8 + 32,
        "Pa_to_hPa (mb)": x => x / 100,
        "m/s_to_km/h": x => x * 3.6,
        "m/s_to_knots": x => x * 1.94384,
        "kg/m2_to_mm": x => x, // 1 kg/m2 = 1 mm
        "fraction_to_%": x => x * 100
    };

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
                try {
                    UNIT_CONVERTERS[key] = new Function('x', `return ${u.formula}`);
                } catch(e) { console.error("Invalid dynamic unit formula:", u.formula); }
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
        // Re-load if settings changed in Admin
        loadDynamicSettings();
    });

    function ensureCsvName(name) {
        const raw = String(name || "data").trim();
        if (raw.toLowerCase().endsWith(".csv")) return raw;
        return raw.replace(/\.zip$/i, "") + ".csv";
    }

    // ── Theory Toggle ────────────────────────────────────────────────────────
    btnToggleTheory.addEventListener("click", () => {
        theoryContent.classList.toggle("hidden");
        btnToggleTheory.querySelector("div:last-child").textContent = theoryContent.classList.contains("hidden") ? "▼" : "▲";
    });

    // ── Load from My Requests ───────────────────────────────────────────────
    btnLoadMyFiles.addEventListener("click", async () => {
        if (!window.currentUser) return window.toast?.("Sign in to access files.", "warn");

        try {
            const res = await window.apiFetch("/api/files");
            const data = await res.json();
            const doneJobs = (data.files || []).filter(j => j.status === "done" && j.hasCsv);
            
            if (!doneJobs.length) return window.toast?.("No processed files found.", "info");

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
                        const res = await window.apiFetch(`/api/download/${jobId}/${encodeURIComponent(fileName)}`);
                        const text = await res.text();
                        ufcName.textContent = fileName;
                        unitFileChosen.classList.remove("hidden");
                        unitDropZone.classList.add("hidden");
                        btnLoadMyFiles.classList.add("hidden");
                        unitStep1Action.classList.remove("hidden");
                        parseCSV(text);
                    } catch (err) { window.toast?.(err.message, "error"); }
                });
            });
        } catch (err) { window.toast?.(err.message, "error"); }
    });

    // ── Input Handlers ───────────────────────────────────────────────────────
    unitDropZone.addEventListener("click", () => unitFileInput.click());
    unitFileInput.addEventListener("change", () => {
        if (unitFileInput.files[0]) handleUnitFile(unitFileInput.files[0]);
    });
    ufcClear.addEventListener("click", () => resetUnitConverter());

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
        return m ? m[1] : null;
    }

    function renderCorrectionGrid() {
        correctionGrid.innerHTML = "";
        variableConfigs = {};

        headers.forEach((h, idx) => {
            const lowH = h.toLowerCase();
            if (["time", "lat", "lon", "station", "date"].some(skip => lowH.includes(skip))) return;

            const currentUnit = detectUnitFromHeader(h) || "N/A";
            variableConfigs[idx] = { currentUnit, targetUnit: "", correctionType: "none" };

            const card = document.createElement("div");
            card.className = "card";
            card.style = "padding: 16px; border: 1px solid var(--border); background: rgba(255,255,255,0.02);";
            
            const targetUnits = UNIT_REGISTRY[currentUnit] || [];

            card.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
                    <b style="color:var(--yellow); font-size:0.85rem;">${h}</b>
                    <span class="badge badge-blue" style="font-size:0.6rem;">UNIT: ${currentUnit}</span>
                </div>
                
                <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px;">
                    <div>
                        <label class="input-label" style="font-size:0.6rem;">TARGET UNIT</label>
                        <select class="tui-input target-unit-select" data-col="${idx}" style="padding:6px; font-size:0.7rem; width:100%;">
                            <option value="">No Change</option>
                            ${targetUnits.map(u => `<option value="${u}">${u}</option>`).join("")}
                        </select>
                    </div>
                    <div>
                        <label class="input-label" style="font-size:0.6rem;">CORRECTION</label>
                        <select class="tui-input correction-select" data-col="${idx}" style="padding:6px; font-size:0.7rem; width:100%;">
                            ${Object.entries(CORRECTION_METHODS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("")}
                        </select>
                    </div>
                </div>

                <div style="margin-top:16px; border-top:1px dashed rgba(255,255,255,0.1); padding-top:12px; display:flex; justify-content:space-between; align-items:center;">
                    <div style="display:flex; flex-direction:column; gap:4px;">
                        <span class="processing-status" data-col="${idx}" style="font-size:0.6rem; font-weight:800; color:var(--text-3);">READY_FOR_CALC</span>
                        <div class="result-link hidden" data-col="${idx}" style="font-size:0.65rem;">
                            <a href="#" class="download-link" style="color:var(--green); text-decoration:none; display:flex; align-items:center; gap:4px;">
                                📥 DOWNLOAD_RESULT
                            </a>
                        </div>
                    </div>
                    <button class="btn btn-primary btn-sm btn-apply-single" data-col="${idx}" style="padding: 4px 10px; font-size:0.65rem;">
                        <span>🚀 APPLY</span>
                    </button>
                </div>
            `;
            correctionGrid.appendChild(card);
        });

        // Grid listeners
        correctionGrid.querySelectorAll(".target-unit-select").forEach(el => {
            el.addEventListener("change", e => {
                variableConfigs[e.target.dataset.col].targetUnit = e.target.value;
            });
        });
        correctionGrid.querySelectorAll(".correction-select").forEach(el => {
            el.addEventListener("change", e => {
                const col = e.target.dataset.col;
                const type = e.target.value;
                variableConfigs[col].correctionType = type;
                updateTheory(type);
            });
        });

        correctionGrid.querySelectorAll(".btn-apply-single").forEach(btn => {
            btn.addEventListener("click", () => {
                const colIdx = btn.dataset.col;
                applyCorrectionToSingle(colIdx);
            });
        });
    }

    async function applyCorrectionToSingle(colIdx) {
        const idx = parseInt(colIdx);
        const cfg = variableConfigs[colIdx];
        const statusEl = correctionGrid.querySelector(`.processing-status[data-col="${colIdx}"]`);
        const resultLink = correctionGrid.querySelector(`.result-link[data-col="${colIdx}"]`);
        const btn = correctionGrid.querySelector(`.btn-apply-single[data-col="${colIdx}"]`);
        const freq = selectFrequency.value;

        if (cfg.correctionType === 'none' && !cfg.targetUnit) {
            return window.toast?.("Select a correction or unit first.", "warn");
        }

        statusEl.textContent = "⌛ UPLINKING...";
        statusEl.style.color = "var(--yellow)";
        resultLink.classList.add("hidden");
        btn.disabled = true;

        try {
            const isDynamic = CORRECTION_METHODS[cfg.correctionType]?.isDynamic;

            let finalBlob = null;
            let fileName = "";

            if (isDynamic) {
                // Server-side Python
                window.toast?.(`Uplinking ${headers[idx]}...`, "info");
                const res = await window.apiFetch("/api/corrections/apply", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        moduleId: cfg.correctionType,
                        frequency: freq,
                        csvData: originalCSVData.join("\n")
                    })
                });

                if (!res.ok) {
                    const errData = await res.json();
                    throw new Error(errData.error || "Server error.");
                }

                finalBlob = await res.blob();
                fileName = `${headers[idx]}_Processed_${new Date().getTime()}.zip`;
            } else {
                // Client-side JS
                const result = processLocalCorrection(idx, cfg, freq);
                finalBlob = new Blob([result], { type: "text/csv" });
                fileName = `${headers[idx]}_Corrected.csv`;
            }

            // Update UI with Download link
            const url = URL.createObjectURL(finalBlob);
            const a = resultLink.querySelector("a");
            a.href = url;
            a.download = fileName;
            resultLink.classList.remove("hidden");

            // Auto-trigger download too
            const tempA = document.createElement("a");
            tempA.href = url;
            tempA.download = fileName;
            document.body.appendChild(tempA);
            tempA.click();
            document.body.removeChild(tempA);

            window.toast?.(`${headers[idx]} complete!`, "success");
            statusEl.textContent = "✅ SUCCESS";
            statusEl.style.color = "var(--green)";
        } catch (err) {
            statusEl.textContent = "❌ FAILED";
            statusEl.style.color = "var(--red)";
            console.error("Aggregation Error:", err);
            window.toast?.("Error: " + err.message, "error");
        } finally {
            btn.disabled = false;
        }
    }

    function processLocalCorrection(colIdx, cfg, freq) {
        return originalCSVData.map((row, rIdx) => {
            const cols = row.split(",");
            if (rIdx === 0) {
                let name = cols[colIdx];
                if (cfg.targetUnit) name = name.replace(/\(.*\)/, `(${cfg.targetUnit})`);
                if (cfg.correctionType !== 'none') name += `_${cfg.correctionType.toUpperCase().slice(0,6)}`;
                cols[colIdx] = name;
                return cols.join(",");
            }

            let val = parseFloat(cols[colIdx]);
            if (!isNaN(val)) {
                if (cfg.correctionType !== 'none' && CORRECTION_METHODS[cfg.correctionType].fn) {
                    val = CORRECTION_METHODS[cfg.correctionType].fn(val, freq);
                }
                if (cfg.targetUnit) {
                    const convKey = `${cfg.currentUnit}_to_${cfg.targetUnit}`;
                    if (UNIT_CONVERTERS[convKey]) val = UNIT_CONVERTERS[convKey](val);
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
            } catch(e) { theoryContent.innerHTML = "Failed to load theory."; }
        } else {
            theoryContent.innerHTML = cfg.theory;
        }
    }


    btnNoCorrections.addEventListener("click", () => {
        downloadCSV(originalCSVData.join("\n"), ufcName.textContent.replace(".csv", "_RAW.csv"));
    });

    function downloadCSV(content, filename) {
        const blob = new Blob([content], { type: "text/csv" });
        const url  = URL.createObjectURL(blob);
        const a    = document.createElement("a");
        a.href     = url;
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
    }

    window.loadRemoteCsvForUnits = async function(jobId, filename) {
        try {
            const cleanName = ensureCsvName(filename);
            const res = await window.apiFetch(`/api/download/${jobId}/${encodeURIComponent(cleanName)}`);
            const text = await res.text();
            ufcName.textContent = cleanName;
            unitFileChosen.classList.remove("hidden");
            unitDropZone.classList.add("hidden");
            btnLoadMyFiles.classList.add("hidden");
            unitStep1Action.classList.remove("hidden");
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
            titles: ["SOURCE_SELECTION", "CORRECTION_CONFIG"],
            validate: (idx) => idx === 0 ? !!(originalCSVData.length > 0) : true
        });
        loadDynamicSettings();
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUnitWizard);
    else initUnitWizard();
})();
