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

    // ── Theory Toggle ────────────────────────────────────────────────────────
    if (btnToggleTheory) {
        btnToggleTheory.addEventListener("click", () => {
            if (theoryContent) theoryContent.classList.toggle("hidden");
            const lastChild = btnToggleTheory.querySelector("div:last-child");
            if (lastChild && theoryContent) {
                lastChild.textContent = theoryContent.classList.contains("hidden") ? "▼" : "▲";
            }
        });
    }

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
                                const text = await dres.text();
                                if (ufcName) ufcName.textContent = fileName;
                                if (unitFileChosen) unitFileChosen.classList.remove("hidden");
                                if (unitDropZone) unitDropZone.classList.add("hidden");
                                if (btnLoadMyFiles) btnLoadMyFiles.classList.add("hidden");
                                if (unitStep1Action) unitStep1Action.classList.remove("hidden");

                                // Auto-fill output prefix from filename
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

        // Auto-fill output prefix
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
                        <label class="input-label" style="font-size:0.6rem;">CORRECTION MODULE</label>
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

            if (isDynamic) {
                // Server-side Python with aggregation
                const aggregations = buildAggregations();
                const prefix = outputPrefixInput?.value?.trim() || headers[idx] || "Output";

                window.toast?.(`Uplinking ${headers[idx]}...`, "info");

                const payload = {
                    moduleId: cfg.correctionType,
                    frequency: freq,
                    csvData: originalCSVData.join("\n"),
                    aggregations: aggregations.length > 0 ? aggregations : null,
                    outputPrefix: prefix
                };

                // Add unit conversion if selected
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

                // Navigate to Results Dashboard (Step 3)
                showResultsDashboard(result);

                statusEl.textContent = "✅ PIPELINE_COMPLETE";
                statusEl.style.color = "var(--green)";

            } else {
                // Client-side JS correction
                const result = processLocalCorrection(idx, cfg, freq);
                const blob = new Blob([result], { type: "text/csv" });
                const fileName = `${headers[idx]}_Corrected.csv`;

                const url = URL.createObjectURL(blob);
                const a = resultLink.querySelector("a");
                a.href = url;
                a.download = fileName;
                resultLink.classList.remove("hidden");

                // Auto-trigger download
                const tempA = document.createElement("a");
                tempA.href = url;
                tempA.download = fileName;
                document.body.appendChild(tempA);
                tempA.click();
                document.body.removeChild(tempA);

                window.toast?.(`${headers[idx]} complete!`, "success");
                statusEl.textContent = "✅ SUCCESS";
                statusEl.style.color = "var(--green)";
            }
        } catch (err) {
            statusEl.textContent = "❌ FAILED";
            statusEl.style.color = "var(--red)";
            console.error("Aggregation Error:", err);
            window.toast?.("Error: " + err.message, "error");
        } finally {
            btn.disabled = false;
        }
    }

    // ── Results Dashboard ─────────────────────────────────────────────────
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
                    <a href="${f.downloadUrl}" download="${f.name}" 
                       class="btn btn-primary btn-sm" style="padding:6px 14px; font-size:0.65rem; text-decoration:none; display:flex; align-items:center; gap:4px;">
                        💾 Download
                    </a>
                </div>`;
            }).join("");
        }

        window.toast?.(`Pipeline complete: ${result.files.length} file(s) ready`, "success");
    }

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
