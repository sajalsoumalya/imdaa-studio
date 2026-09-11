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

    const selectCorrectionModule = $("selectCorrectionModule");
    const mappingSection = $("mappingSection");
    const moduleTheoryWrap = $("moduleTheoryWrap");
    const moduleTheoryContent = $("moduleTheoryContent");
    const btnModuleTheory = $("btnModuleTheory");
    const theoryArrow = $("theoryArrow");
    const pipelineControl = $("pipelineControl");
    const globalTranspose = $("globalTranspose");
    const btnRunPipeline = $("btnRunPipeline");

    const btnNoCorrections = $("btnNoCorrections");
    const outputPrefixInput = $("outputPrefix");
    const resultsGrid = $("resultsGrid");
    const resultsSpinner = $("resultsSpinner");
    const resultsSummary = $("resultsSummary");
    const resultsActions = $("resultsActions");
    const btnNewPipeline = $("btnNewPipeline");
    const selectFrequency = $("selectFrequency");
    const aggregationContainer = $("aggregationContainer");

    const DEFAULT_SOURCE_FREQUENCY = "hourly";
    const DEFAULT_AGGREGATIONS = [
        { temporal: "none", types: ["original", "converted"] }
    ];

    let originalCSVData = [];
    let headers = [];
    let moduleMapping = {}; // slotIndex -> { colIndex, sourceUnit, targetUnit }
    let currentSourceContext = null;

    const CORRECTION_METHODS = {
        "none": {
            label: "No Correction (Unit Convert Only)",
            theory: "Apply unit transformations without scientific correction.",
            requiredVariables: ["Primary Variable"]
        }
    };

    const UNIT_REGISTRY = {
        "K": ["Celsius", "Fahrenheit"],
        "Celsius": ["K", "Fahrenheit"],
        "m": ["mm", "cm", "km"],
        "mm": ["m", "cm"],
        "m/s": ["km/h", "mph", "knots"],
        "Pa": ["hPa", "kPa", "mb", "bar"],
        "hPa": ["Pa", "mb"],
        "%": ["fraction"]
    };

    // ── CSV Loading ────────────────────────────────────────────────────────
    if (unitFileInput) {
        unitFileInput.onchange = (e) => {
            const file = e.target.files[0];
            if (file) loadCsvFile(file);
        };
    }

    if (unitDropZone) {
        unitDropZone.onclick = () => unitFileInput.click();
        unitDropZone.ondragover = (e) => { e.preventDefault(); unitDropZone.classList.add("dragover"); };
        unitDropZone.ondragleave = () => unitDropZone.classList.remove("dragover");
        unitDropZone.ondrop = (e) => {
            e.preventDefault();
            unitDropZone.classList.remove("dragover");
            if (e.dataTransfer.files.length) loadCsvFile(e.dataTransfer.files[0]);
        };
    }

    async function loadCsvFile(file) {
        const text = await file.text();
        processCSV(text, file.name);
    }

    async function loadCsvFromSource(url, name, sourceContext = null) {
        try {
            const res = await window.apiFetch(url);
            if (!res.ok) throw new Error("Failed to fetch file.");
            const text = await res.text();
            currentSourceContext = sourceContext;
            processCSV(text, name);
        } catch (err) { window.toast?.(err.message, "error"); }
    }

    function processCSV(text, filename) {
        originalCSVData = text.split(/\r?\n/).filter(l => l.trim());
        if (originalCSVData.length < 2) {
            window.toast?.("Invalid CSV format.", "error");
            return;
        }
        headers = originalCSVData[0].split(",").map(h => h.trim());
        
        ufcName.textContent = filename;
        if (outputPrefixInput) outputPrefixInput.value = filename.replace(".csv", "");
        
        unitFileChosen.classList.remove("hidden");
        unitDropZone.classList.add("hidden");
        unitStep1Action.classList.remove("hidden");
        if (btnLoadMyFiles) btnLoadMyFiles.classList.add("hidden");
        if (unitMyFilesList) unitMyFilesList.classList.add("hidden");
        
        window.toast?.("CSV Loaded. Configure mapping in next step.", "success");
    }

    if (ufcClear) {
        ufcClear.onclick = () => resetUnitConverter();
    }

    if (btnLoadMyFiles) {
        btnLoadMyFiles.onclick = async () => {
            if (!unitMyFilesList) return;

            unitMyFilesList.innerHTML = `<div style="text-align:center; padding:20px; color:var(--cyan); font-size:0.6rem;">⌛ LOADING_PROCESSED_FILES...</div>`;
            unitMyFilesList.classList.remove("hidden");

            try {
                const res = await window.apiFetch("/api/storage/inventory");
                if (!res.ok) throw new Error(`Server error ${res.status}`);
                const inventory = await res.json();

                // Accept any processed bucket item (old flat folder OR dataset subfolder)
                const files = (Array.isArray(inventory) ? inventory : []).filter(f =>
                    (f.bucket === "processed" || f.kind === "processed") &&
                    f.hasCsv !== false &&
                    f.downloadUrl
                );

                if (files.length === 0) {
                    unitMyFilesList.innerHTML = `<div style="text-align:center; padding:20px; color:var(--fg-dark); font-size:0.6rem;">No processed files found.<br><span style="color:var(--text-3);">Complete a conversion job first, then come back here.</span></div>`;
                    return;
                }

                unitMyFilesList.innerHTML = files.map((f, i) => {
                    const displayName = f.storageName || f.outputFilename || f.filename || "output.csv";
                    const sourceName = f.archiveFilename || f.sourceFilename || f.filename || "";
                    const dateStr = new Date(f.updatedAt || f.timestamp || 0).toLocaleDateString();
                    const sizeStr = f.size ? ` · ${(f.size / 1024 / 1024).toFixed(1)} MB` : "";
                    return `
                    <div class="card js-load-file"
                         data-idx="${i}"
                         style="padding:10px 14px; margin-bottom:6px; display:flex; justify-content:space-between; align-items:center; cursor:pointer; background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.05); border-radius:6px; transition: background 0.15s;">
                        <div style="display:flex; align-items:center; gap:10px;">
                            <span style="font-size:1rem;">📄</span>
                            <div>
                                <b style="font-size:0.68rem; color:var(--fg);">${escapeHtml(displayName)}</b>
                                <div style="font-size:0.58rem; color:var(--fg-dark); margin-top:2px;">
                                    ${sourceName ? escapeHtml(sourceName) + " · " : ""}${escapeHtml(dateStr)}${escapeHtml(sizeStr)}
                                </div>
                            </div>
                        </div>
                        <span style="color:var(--cyan); font-size:0.8rem;">📥</span>
                    </div>`;
                }).join("");

                unitMyFilesList.querySelectorAll(".js-load-file").forEach(el => {
                    el.onmouseenter = () => el.style.background = "rgba(255,255,255,0.05)";
                    el.onmouseleave = () => el.style.background = "rgba(255,255,255,0.02)";
                    el.onclick = () => {
                        const f = files[parseInt(el.dataset.idx)];
                        const name = f.storageName || f.outputFilename || "output.csv";
                        loadCsvFromSource(f.downloadUrl, name, {
                            sourceBucket: f.bucket,
                            sourceName: name,
                            previewUrl: f.previewUrl || null,
                        });
                    };
                });
            } catch (e) {
                unitMyFilesList.innerHTML = `<div style="text-align:center; padding:20px; color:var(--magenta); font-size:0.6rem;">⚠ FAILED_TO_LOAD: ${escapeHtml(e.message)}</div>`;
            }
        };
    }

    if (btnGoToConfig) {
        btnGoToConfig.onclick = () => {
            if (unitWizard) unitWizard.next();
            updateModuleInputs();
        };
    }

    // ── Module Selection & Mapping ─────────────────────────────────────────
    function renderModuleOptions() {
        if (!selectCorrectionModule) return;
        selectCorrectionModule.innerHTML = Object.entries(CORRECTION_METHODS).map(([id, m]) => `
            <option value="${id}">${m.label}</option>
        `).join("");
    }

    function renderAggregations(schema) {
        if (!aggregationContainer) return;
        
        let baselineOptions = [];
        let correctionAggs = [];
        let note = "";

        if (Array.isArray(schema)) {
            correctionAggs = schema;
        } else if (schema && typeof schema === "object") {
            baselineOptions = schema.baseline?.options || [];
            correctionAggs = schema.correctionOutputs?.aggregations || [];
            note = schema.correctionOutputs?.note || "Select your scientific output plan.";
        } else {
            correctionAggs = DEFAULT_AGGREGATIONS;
        }
        
        aggregationContainer.innerHTML = `
            <div style="font-weight: 800; font-size: 0.5rem; color: var(--fg-dark); letter-spacing: 1px; margin-bottom: 12px; text-transform: uppercase;">Output Selection Plan</div>
            ${note ? `<div style="font-size: 0.55rem; color: var(--text-2); margin-bottom: 12px; font-style: italic;">${note}</div>` : ""}
            
            <div style="display: flex; flex-direction: column; gap: 16px;">
                ${baselineOptions.length > 0 ? `
                    <div style="display: flex; gap: 10px; flex-wrap: wrap; border-bottom: 1px solid rgba(255,255,255,0.05); padding-bottom: 10px;">
                        ${baselineOptions.map(opt => `
                            <label class="tui-checkbox-label" style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                                <input type="checkbox" class="js-agg-check" 
                                       data-temporal="none" 
                                       data-type="${opt.id}" 
                                       ${opt.default ? "checked" : ""}>
                                <span style="font-size: 0.65rem; color: var(--yellow);">${opt.label}</span>
                            </label>
                        `).join("")}
                    </div>
                ` : ""}

                <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px;">
                    ${correctionAggs.map(agg => (agg.types || []).map(type => {
                        const typeId = typeof type === "object" ? type.id : type;
                        const typeLabel = typeof type === "object" ? type.label : type;
                        const isDefault = typeof type === "object" ? type.default : true;
                        
                        return `
                            <label class="tui-checkbox-label" style="display: flex; align-items: flex-start; gap: 10px; cursor: pointer; background: rgba(255,255,255,0.03); padding: 10px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.05); min-height: 48px;">
                                <input type="checkbox" class="js-agg-check" 
                                       style="margin-top: 2px;"
                                       data-temporal="${agg.temporal}" 
                                       data-type="${typeId}" 
                                       ${isDefault ? "checked" : ""}>
                                <span style="font-size: 0.65rem; color: var(--fg); line-height: 1.4;">
                                    <span style="color: var(--cyan); font-weight: 800; font-size: 0.55rem; display: block; margin-bottom: 2px;">${(agg.label || agg.temporal || "").toUpperCase()}</span>
                                    ${typeLabel.toUpperCase()}
                                </span>
                            </label>
                        `;
                    }).join("")).join("")}
                </div>
            </div>
        `;
    }

    function updateModuleInputs() {
        const moduleId = selectCorrectionModule.value;
        const module = CORRECTION_METHODS[moduleId];
        if (!module) return;

        moduleMapping = {};
        const reqVars = module.requiredVariables || ["Variable"];
        correctionGrid.innerHTML = reqVars.map((vLabel, idx) => renderMappingSlot(vLabel, idx)).join("");
        
        if (mappingSection) mappingSection.classList.remove("hidden");
        if (pipelineControl) pipelineControl.classList.remove("hidden");

        if (moduleTheoryWrap) {
            if (moduleId === "none") moduleTheoryWrap.classList.add("hidden");
            else {
                moduleTheoryWrap.classList.remove("hidden");
                loadModuleTheory(moduleId);
            }
        }

        renderAggregations(module.aggregationSchema);
        reqVars.forEach((_, idx) => updateSlotUnits(idx, true));
        bindMappingEvents();
    }

    function renderMappingSlot(label, slotIdx) {
        const availableHeaders = headers.map((h, i) => {
            const lowH = h.toLowerCase();
            const isMeta = ["time", "lat", "lon", "station", "date", "height", "grid", "loc_id"].some(skip => lowH.includes(skip));
            return { name: h, index: i, isMeta };
        }).filter(h => !h.isMeta);

        const allUnitSources = Object.keys(UNIT_REGISTRY);

        return `
            <div class="card" style="padding: 16px; border: 1px solid var(--border); background: hsla(0,0%,100%,0.01);">
                <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px; border-bottom: 1px solid rgba(255,255,255,0.05); padding-bottom: 8px;">
                    <span style="font-size: 0.8rem; color: var(--cyan);">📍</span>
                    <b style="font-size: 0.65rem; color: var(--fg); letter-spacing: 1px; text-transform: uppercase;">${label}</b>
                </div>
                <div style="display: grid; grid-template-columns: 1.5fr 1fr 1fr; gap: 12px;">
                    <div>
                        <label class="input-label" style="font-size: 0.5rem; margin-bottom: 4px;">CSV COLUMN</label>
                        <select id="colSelect_${slotIdx}" class="tui-input js-col-select" data-slot="${slotIdx}" style="width: 100%; font-size: 0.7rem; padding: 6px;">
                            <option value="">-- Choose Column --</option>
                            ${availableHeaders.map(h => `<option value="${h.index}">${h.name}</option>`).join("")}
                        </select>
                    </div>
                    <div>
                        <label class="input-label" style="font-size: 0.5rem; margin-bottom: 4px;">SOURCE UNIT</label>
                        <select id="srcUnit_${slotIdx}" class="tui-input js-src-unit" data-slot="${slotIdx}" style="width: 100%; font-size: 0.7rem; padding: 6px;">
                            ${allUnitSources.map(s => `<option value="${s}">${s}</option>`).join("")}
                        </select>
                    </div>
                    <div>
                        <label class="input-label" style="font-size: 0.5rem; margin-bottom: 4px;">TARGET UNIT</label>
                        <select id="tgtUnit_${slotIdx}" class="tui-input js-tgt-unit" data-slot="${slotIdx}" style="width: 100%; font-size: 0.7rem; padding: 6px;">
                            <option value="">No Change</option>
                        </select>
                    </div>
                </div>
            </div>
        `;
    }

    function updateSlotUnits(slotIdx, autoDetect = false) {
        const srcSelect = $(`srcUnit_${slotIdx}`);
        const tgtSelect = $(`tgtUnit_${slotIdx}`);
        const colSelect = $(`colSelect_${slotIdx}`);
        if (!srcSelect || !tgtSelect || !colSelect) return;

        const colIdx = parseInt(colSelect.value);
        if (autoDetect && !isNaN(colIdx)) {
            const detected = detectUnitFromHeader(headers[colIdx]);
            if (detected) srcSelect.value = detected;
        }

        const currentSource = srcSelect.value;
        const targets = UNIT_REGISTRY[currentSource] || [];
        tgtSelect.innerHTML = `<option value="">No Change</option>` + targets.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join("");

        moduleMapping[slotIdx] = { colIndex: colIdx, sourceUnit: currentSource, targetUnit: tgtSelect.value };
    }

    function bindMappingEvents() {
        document.querySelectorAll(".js-col-select").forEach(el => el.onchange = () => updateSlotUnits(el.dataset.slot, true));
        document.querySelectorAll(".js-src-unit").forEach(el => el.onchange = () => updateSlotUnits(el.dataset.slot, false));
        document.querySelectorAll(".js-tgt-unit").forEach(el => {
            el.onchange = (e) => { if (moduleMapping[el.dataset.slot]) moduleMapping[el.dataset.slot].targetUnit = e.target.value; };
        });
    }

    async function loadModuleTheory(moduleId) {
        if (!moduleTheoryContent) return;
        moduleTheoryContent.innerHTML = `<div style="text-align:center; padding:20px; color:var(--cyan); font-size:0.6rem;">⌛ SYNCING_THEORY...</div>`;
        try {
            const res = await window.apiFetch(`/api/corrections/theory/${moduleId}`);
            if (!res.ok) throw new Error("Theory not found.");
  const content = await res.text();
            if (window.marked && typeof window.marked.parse === "function") {
                const rawHtml = window.marked.parse(content);
                const sanitized = rawHtml.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
                                         .replace(/\bon\w+\s*=/gi, "data-removed=");
                moduleTheoryContent.innerHTML = sanitized;
                // Render KaTeX Formulas
                if (window.renderMathInElement) {
                    window.renderMathInElement(moduleTheoryContent, {
                        delimiters: [
                            {left: '$$', right: '$$', display: true},
                            {left: '$', right: '$', display: false},
                            {left: '\\(', right: '\\)', display: false},
                            {left: '\\[', right: '\\]', display: true}
                        ],
                        throwOnError: false
                    });
                }
            } else {
                moduleTheoryContent.textContent = content;
            }
        } catch (err) {
            moduleTheoryContent.innerHTML = `<div style="color:var(--magenta); font-size:0.6rem;">FAILED_TO_LOAD_THEORY: ${escapeHtml(err.message)}</div>`;
        }
    }

    if (btnModuleTheory) {
        btnModuleTheory.onclick = () => {
            moduleTheoryContent.classList.toggle("hidden");
            theoryArrow.textContent = moduleTheoryContent.classList.contains("hidden") ? "▼" : "▲";
        };
    }

    if (selectCorrectionModule) selectCorrectionModule.onchange = () => updateModuleInputs();

    // ── Execution ──────────────────────────────────────────────────────────
    if (btnRunPipeline) btnRunPipeline.onclick = () => applyGlobalPipeline();

    async function applyGlobalPipeline() {
        const moduleId = selectCorrectionModule.value;
        const prefix = outputPrefixInput.value || "Archive";
        const freq = selectFrequency.value;

        const mappings = Object.values(moduleMapping);
        if (mappings.some(m => isNaN(m.colIndex))) return window.toast?.("Map all variables first.", "warn");

        if (resultsSpinner) resultsSpinner.classList.remove("hidden");
        if (resultsGrid) resultsGrid.classList.add("hidden");
        if (resultsActions) resultsActions.classList.add("hidden");
        if (unitWizard) unitWizard.next();

        const aggs = {};
        document.querySelectorAll(".js-agg-check:checked").forEach(el => {
            const { temporal, type } = el.dataset;
            if (!aggs[temporal]) aggs[temporal] = [];
            aggs[temporal].push(type);
        });
        const aggregationPayload = Object.entries(aggs).map(([temporal, types]) => ({ temporal, types }));

        try {
            const res = await window.apiFetch("/api/corrections/apply", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    moduleId, frequency: freq, mappings,
                    csvData: originalCSVData.join("\n"),
                    outputPrefix: prefix,
                    transpose: globalTranspose?.checked || false,
                    sourceContext: currentSourceContext,
                    aggregations: aggregationPayload
                })
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                const msg = errData.error || "Server error.";
                const details = errData.details ? `\n\nDetails: ${errData.details}` : "";
                throw new Error(msg + details);
            }
            const result = await res.json();
            if (resultsGrid) {
                renderResultsGrid(result.files || []);
                resultsGrid.classList.remove("hidden");
            }
            if (resultsSummary) resultsSummary.textContent = `Generated ${result.files?.length || 0} files.`;
            if (resultsActions) resultsActions.classList.remove("hidden");
        } catch (e) {
            window.toast?.(e.message, "error");
            if (unitWizard) unitWizard.prev();
        } finally { if (resultsSpinner) resultsSpinner.classList.add("hidden"); }
    }

    function renderResultsGrid(files) {
        if (!resultsGrid) return;
        resultsGrid.innerHTML = files.map((file, index) => `
            <div class="card" style="padding: 16px; border: 1px solid var(--border); display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                <div style="display:flex; align-items:center; gap:12px;">
                    <span style="font-size:1.2rem;">📄</span>
                    <div>
                        <b style="font-size:0.75rem; color:var(--fg);">${escapeHtml(file.name)}</b>
                        <div style="font-size:0.55rem; color:var(--fg-dark);">${escapeHtml(file.rows)} rows · ${escapeHtml(file.columns)} cols</div>
                    </div>
                </div>
                <div style="display:flex; align-items:center; gap:10px;">
                    <button class="btn btn-icon js-remote-preview" data-file-index="${index}" title="Preview" style="color:var(--cyan);">👁️</button>
                    <button class="btn btn-icon js-remote-download" data-file-index="${index}" title="Download" style="color:var(--green);">💾</button>
                </div>
            </div>
        `).join("");

        resultsGrid.querySelectorAll(".js-remote-preview").forEach(btn => {
            btn.onclick = async () => {
                const file = files[btn.dataset.fileIndex];
                if (!file.previewUrl) return;
                try {
                    if (typeof window.previewCsvFromApi !== "function") {
                        throw new Error("Preview is unavailable right now.");
                    }
                    await window.previewCsvFromApi(file.previewUrl, file.name, "DATA_PREVIEW");
                } catch (e) {
                    const msg = (e.message === "Output not found." || e.message === "Job not found.")
                        ? "This file is no longer available on the server. It may have been deleted from the Files tab or automatically purged due to the 30-day data retention policy."
                        : e.message;
                    window.toast?.("Preview failed: " + msg, "error");
                }
            };
        });

        resultsGrid.querySelectorAll(".js-remote-download").forEach(btn => {
            btn.onclick = async () => {
                const file = files[btn.dataset.fileIndex];
                if (!file.downloadUrl) return;
                try {
                    if (typeof window.fetchAndSaveFile !== "function") {
                        throw new Error("Download is unavailable right now.");
                    }
                    const savedName = await window.fetchAndSaveFile(file.downloadUrl, file.name || "download.csv");
                    window.toast?.(`Download started: ${savedName}`, "success");
                } catch (e) {
                    if (e?.name !== "AbortError") {
                        const msg = (e.message === "Output not found." || e.message === "Job not found.")
                            ? "This file is no longer available on the server. It may have been deleted from the Files tab or automatically purged due to the 30-day data retention policy."
                            : e.message;
                        window.toast?.("Download failed: " + msg, "error");
                    }
                }
            };
        });
    }

    // ── Helpers ────────────────────────────────────────────────────────────
    function detectUnitFromHeader(header) {
        if (!header) return "";
        const match = header.match(/\((.*?)\)/);
        if (match) return match[1];
        const low = header.toLowerCase();
        if (low.includes("temp") || low.includes(" t")) return "K";
        if (low.includes("precip") || low === "tp" || low === "apcp") return "m";
        if (low.includes("wind") || low === "u10" || low === "v10") return "m/s";
        if (low.includes("humid") || low === "rh" || low === "r") return "%";
        if (low.includes("pres") || low === "sp" || low === "mslp") return "Pa";
        return "";
    }

    function resetUnitConverter() {
        originalCSVData = []; headers = []; moduleMapping = {};
        if (unitFileChosen) unitFileChosen.classList.add("hidden");
        if (unitDropZone) unitDropZone.classList.remove("hidden");
        if (unitStep1Action) unitStep1Action.classList.add("hidden");
        if (mappingSection) mappingSection.classList.add("hidden");
        if (pipelineControl) pipelineControl.classList.add("hidden");
        if (resultsGrid) resultsGrid.innerHTML = "";
        if (unitWizard) unitWizard.goTo(0);
        if (btnLoadMyFiles) btnLoadMyFiles.classList.remove("hidden");
    }

    if (btnNewPipeline) btnNewPipeline.onclick = () => resetUnitConverter();

    if (btnNoCorrections) {
        btnNoCorrections.onclick = () => {
            if (originalCSVData.length) {
                const blob = new Blob([originalCSVData.join("\n")], { type: "text/csv" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url; a.download = (ufcName.textContent || "Archive").replace(".csv", "_RAW.csv");
                a.click();
            }
        };
    }

    // ── Dynamic Settings ───────────────────────────────────────────────────
    async function loadDynamicSettings() {
        try {
            const res = await fetch("/api/settings/public");
            const settings = await res.json();
            (settings.corrections || []).forEach(c => {
                CORRECTION_METHODS[c.id] = {
                    label: c.label,
                    theory: "Scientific theory available in theory panel.",
                    isDynamic: true,
                    hasTheory: c.hasTheory,
                    hasScript: c.hasScript,
                    requiredVariables: c.requiredVariables || ["Target Variable"],
                    aggregationSchema: c.aggregationSchema
                };
            });
            renderModuleOptions();
        } catch (e) { console.warn("Settings sync failed:", e); }
    }

    window.addEventListener("settingsUpdated", () => loadDynamicSettings());

    function initUnitWizard() {
        if (typeof Wizard === "undefined") return;
        unitWizard = new Wizard({
            id: "unitWizard", titleId: "unitStepTitle", btnPrev: "btnPrevUnit", btnNext: "btnNextUnit",
            titles: ["SOURCE_SELECTION", "CORRECTION_CONFIG", "PIPELINE_RESULTS"],
            validate: (idx) => idx === 0 ? !!(originalCSVData.length > 0) : true
        });
        loadDynamicSettings();
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUnitWizard);
    else initUnitWizard();

    // Export remote loading
    window.loadRemoteCsvForUnits = (jobId, filename, ctx) => loadCsvFromSource(`/api/download/${jobId}/${encodeURIComponent(filename)}`, filename, ctx);
})();
