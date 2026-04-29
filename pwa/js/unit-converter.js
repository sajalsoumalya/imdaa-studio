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
    const DEFAULT_SOURCE_FREQUENCY = "hourly";

    let originalCSVData = [];
    let headers = [];
    let variableConfigs = {}; // colIndex -> { currentUnit, targetUnit, correctionType }
    let currentSourceContext = null;

    const CORRECTION_METHODS = {
        "none": {
            label: "No Correction",
            theory: "Data remains unchanged from its source IMDAA output."
        }
    };
    const DEFAULT_AGGREGATION_SCHEMA = {
        baseline: {
            options: [
                { id: "original", label: "ORIGINAL", default: true },
                { id: "converted", label: "UNIT CONVERTED", default: false }
            ]
        },
        correctionOutputs: {
            note: "Module-defined correction outputs will appear here.",
            aggregations: [
                {
                    temporal: "daily",
                    label: "DAILY",
                    defaultEnabled: true,
                    types: [
                        { id: "max", label: "Max", default: true },
                        { id: "min", label: "Min", default: true },
                        { id: "avg", label: "Avg", default: true }
                    ]
                },
                {
                    temporal: "monthly",
                    label: "MONTHLY",
                    defaultEnabled: false,
                    types: [
                        { id: "max", label: "Max", default: true },
                        { id: "avg", label: "Avg", default: true }
                    ]
                }
            ]
        }
    };
    const CORRECTION_NONE_SCHEMA = {
        baseline: DEFAULT_AGGREGATION_SCHEMA.baseline,
        correctionOutputs: {
            note: "Choose a correction module to enable module-driven output groups.",
            aggregations: []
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

    function cloneJson(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function normalizeAggregationSchema(schema) {
        const source = schema && typeof schema === "object" ? schema : DEFAULT_AGGREGATION_SCHEMA;
        const baselineOptions = Array.isArray(source?.baseline?.options) && source.baseline.options.length
            ? source.baseline.options
            : DEFAULT_AGGREGATION_SCHEMA.baseline.options;

        const correctionAggregations = Array.isArray(source?.correctionOutputs?.aggregations)
            ? source.correctionOutputs.aggregations
            : DEFAULT_AGGREGATION_SCHEMA.correctionOutputs.aggregations;

        return {
            baseline: {
                options: baselineOptions.map(option => ({
                    id: option.id,
                    label: option.label || String(option.id || "").toUpperCase(),
                    default: option.default !== false
                }))
            },
            correctionOutputs: {
                note: source?.correctionOutputs?.note || DEFAULT_AGGREGATION_SCHEMA.correctionOutputs.note,
                aggregations: correctionAggregations.map(group => ({
                    temporal: group.temporal,
                    label: group.label || String(group.temporal || "").toUpperCase(),
                    defaultEnabled: !!group.defaultEnabled,
                    types: (group.types || []).map(type => ({
                        id: type.id,
                        label: type.label || String(type.id || "").toUpperCase(),
                        default: !!type.default
                    }))
                })).filter(group => group.temporal && group.types.length)
            }
        };
    }

    function getModuleAggregationSchema(moduleId) {
        if (!moduleId || moduleId === "none") return cloneJson(CORRECTION_NONE_SCHEMA);
        const rawSchema = CORRECTION_METHODS[moduleId]?.aggregationSchema;
        return normalizeAggregationSchema(rawSchema || DEFAULT_AGGREGATION_SCHEMA);
    }

    function getAggregationAccent(typeId, idx = 0) {
        const palette = {
            max: "var(--red)",
            min: "var(--blue)",
            avg: "var(--green)",
            mean: "var(--green)",
            sum: "var(--yellow)",
            standardized: "var(--cyan)",
            corrected: "var(--accent)",
            source: "var(--cyan)"
        };
        const fallbackColors = ["var(--red)", "var(--blue)", "var(--green)", "var(--yellow)", "var(--cyan)"];
        return palette[typeId] || fallbackColors[idx % fallbackColors.length];
    }

    function ensureCsvName(name) {
        if (!name) return "data.csv";
        if (name.toLowerCase().endsWith(".csv")) return name;
        if (name.toLowerCase().endsWith(".nc")) return name.replace(/\.nc$/i, ".csv");
        if (name.toLowerCase().endsWith(".zip")) return name.replace(/\.zip$/i, ".csv");
        return name + ".csv";
    }

    function cleanSourceText(value, maxLength = 220) {
        return String(value || "")
            .replace(/[\x00-\x1f\x7f]+/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, maxLength);
    }

    function buildSourceContext(rawContext = null, fallbackName = "data.csv") {
        const source = rawContext && typeof rawContext === "object" ? rawContext : {};
        const bucket = ["processed", "corrected", "external"].includes(source.sourceBucket)
            ? source.sourceBucket
            : "external";

        return {
            sourceBucket: bucket,
            sourceStorageName: cleanSourceText(source.sourceStorageName, 220),
            sourceDisplayName: cleanSourceText(source.sourceDisplayName || ensureCsvName(fallbackName), 220),
            sourceJobId: cleanSourceText(source.sourceJobId, 120),
            sourceArchiveName: cleanSourceText(source.sourceArchiveName, 220),
            sourceArchiveStorageName: cleanSourceText(source.sourceArchiveStorageName, 220),
            parentProcessedStorageName: cleanSourceText(source.parentProcessedStorageName, 220)
        };
    }

    function getSourceContextFromJob(job) {
        if (!job) return buildSourceContext(null, "data.csv");

        if (job.runId) {
            const meta = job.correctionMeta || {};
            return buildSourceContext({
                sourceBucket: "corrected",
                sourceStorageName: job.outputFilename || "",
                sourceDisplayName: job.outputFilename || job.filename || "Data.csv",
                sourceJobId: job.id,
                sourceArchiveName: meta.sourceArchiveName || "",
                sourceArchiveStorageName: meta.sourceArchiveStorageName || "",
                parentProcessedStorageName: meta.parentProcessedStorageName || meta.sourceStorageName || ""
            }, job.outputFilename || job.filename || "Data.csv");
        }

        return buildSourceContext({
            sourceBucket: "processed",
            sourceStorageName: job.outputFilename || "",
            sourceDisplayName: job.outputFilename || job.filename || "Data.csv",
            sourceJobId: job.id,
            sourceArchiveName: job.filename || "",
            sourceArchiveStorageName: job.uploadName || ""
        }, job.outputFilename || job.filename || "Data.csv");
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
                    hasScript: c.hasScript,
                    aggregationSchema: normalizeAggregationSchema(c.aggregationSchema)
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

    function applyLoadedUnitCsv(text, filename, sourceContext = null) {
        const cleanName = ensureCsvName(filename);
        currentSourceContext = buildSourceContext(sourceContext, cleanName);
        if (ufcName) ufcName.textContent = cleanName;
        if (unitFileChosen) unitFileChosen.classList.remove("hidden");
        if (unitDropZone) unitDropZone.classList.add("hidden");
        if (btnLoadMyFiles) btnLoadMyFiles.classList.add("hidden");
        if (unitStep1Action) unitStep1Action.classList.remove("hidden");

        if (outputPrefixInput) {
            outputPrefixInput.value = cleanName.replace(/\.csv$/i, "");
        }

        parseCSV(text);
        if (unitWizard) unitWizard.updateUI();
    }

    async function loadCsvFromSource(downloadUrl, filename, sourceContext = null) {
        const cleanName = ensureCsvName(filename);
        const response = await window.apiFetch(downloadUrl);
        if (!response.ok) {
            throw new Error("Could not download file.");
        }
        const text = await response.text();
        applyLoadedUnitCsv(text, cleanName, sourceContext);
    }

    // ── Load from My Requests ───────────────────────────────────────────────
    if (btnLoadMyFiles) {
        btnLoadMyFiles.addEventListener("click", async () => {
            if (!window.currentUser) return window.toast?.("Sign in to access files.", "warn");
            try {
                const res = await window.apiFetch("/api/files");
                const data = await res.json();
                const doneJobs = (data.jobs || data.files || []).filter(j => j.status === "done" && j.hasCsv);
                if (!doneJobs.length) return window.toast?.("No processed files found.", "info");

                if (unitMyFilesList) {
                    unitMyFilesList.innerHTML = doneJobs.map(job => `
                        <div class="my-file-item" data-id="${job.id}" data-name="${job.outputFilename || job.filename || 'Data.csv'}" 
                             style="padding: 14px 20px; border-bottom: 1px solid var(--glass-border); cursor: pointer; display: flex; align-items: center; gap: 14px; transition: background 0.2s ease;">
                            <div style="width: 40px; height: 40px; background: var(--panel-soft-bg); border: 1px solid var(--glass-border); border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 1.2rem;">📊</div>
                            <div style="flex: 1;">
                                <div style="font-size: 0.9rem; font-weight: 700; color: var(--fg);">${job.outputFilename || job.filename || 'Data.csv'}</div>
                                <div style="font-size: 0.72rem; color: var(--text-3); font-weight: 500;">${new Date(job.updatedAt || job.timestamp).toLocaleDateString()}</div>
                            </div>
                        </div>
                    `).join("");

                    unitMyFilesList.classList.remove("hidden");
                    unitMyFilesList.querySelectorAll(".my-file-item").forEach(item => {
                        item.addEventListener("click", async () => {
                            const jobId = item.dataset.id;
                            const fileName = ensureCsvName(item.dataset.name);
                            const selectedJob = doneJobs.find((job) => job.id === jobId);
                            unitMyFilesList.classList.add("hidden");
                            window.toast?.(`Loading ${fileName}...`, "info");
                            try {
                                await loadCsvFromSource(
                                    `/api/download/${jobId}/${encodeURIComponent(fileName)}`,
                                    fileName,
                                    getSourceContextFromJob(selectedJob)
                                );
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
        currentSourceContext = buildSourceContext({
            sourceBucket: "external",
            sourceDisplayName: file.name
        }, file.name);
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

    function resolveOutputPrefix(fallbackName) {
        const raw = outputPrefixInput?.value?.trim() || fallbackName || "Output";
        return raw
            .replace(/[\\/]+/g, "_")
            .replace(/["'`<>]+/g, "_")
            .replace(/\s+/g, " ")
            .trim() || "Output";
    }

    function syncTemporalTypeState(card, temporal, enabled) {
        card.querySelectorAll(`.agg-type[data-temporal="${temporal}"]`).forEach(input => {
            input.disabled = !enabled;
            if (!enabled) input.checked = false;
            const wrap = input.closest(".agg-type-wrap");
            if (wrap) wrap.style.opacity = enabled ? "1" : "0.45";
        });
    }

    function collectCardAggregations(card) {
        const aggregations = [];
        const baselineTypes = Array.from(
            card.querySelectorAll(`.agg-type[data-temporal="none"]:checked`)
        ).map(input => input.dataset.type);

        if (baselineTypes.length) {
            aggregations.push({ temporal: "none", types: baselineTypes });
        }

        card.querySelectorAll(".agg-temporal").forEach(toggle => {
            if (!toggle.checked) return;
            const temporal = toggle.dataset.temporal;
            const types = Array.from(
                card.querySelectorAll(`.agg-type[data-temporal="${temporal}"]:checked`)
            ).map(input => input.dataset.type);
            if (types.length) aggregations.push({ temporal, types });
        });

        return aggregations;
    }

    function renderCorrectionAggregationOptions(card, idx) {
        const cfg = variableConfigs[idx] || {};
        const schema = getModuleAggregationSchema(cfg.correctionType);
        const container = card.querySelector(".agg-correction-options");
        const note = card.querySelector(".agg-correction-note");
        if (!container) return;

        const groups = schema.correctionOutputs?.aggregations || [];
        if (note) {
            note.textContent = schema.correctionOutputs?.note || CORRECTION_NONE_SCHEMA.correctionOutputs.note;
        }

        if (!groups.length) {
            container.innerHTML = `
                <div class="agg-correction-empty" style="font-size:0.58rem; color:var(--fg-dark); border:1px dashed rgba(255,255,255,0.08); border-radius:6px; padding:10px 12px;">
                    ${cfg.correctionType === "none"
                        ? "Choose a correction module to configure module-specific output groups."
                        : "This module defines no extra grouped outputs."}
                </div>
            `;
            return;
        }

        container.innerHTML = groups.map(group => `
            <div class="agg-correction-row" data-temporal-row="${group.temporal}" style="display:flex; align-items:center; gap:12px; margin-bottom:10px; opacity:0.45;">
                <input
                    type="checkbox"
                    class="agg-temporal"
                    data-col="${idx}"
                    data-temporal="${group.temporal}"
                    data-default-enabled="${group.defaultEnabled ? "true" : "false"}"
                    style="width:14px; height:14px; accent-color:var(--cyan);"
                    disabled
                >
                <label style="font-size:0.65rem; font-weight:700; color:var(--fg); min-width:72px;">${group.label}</label>
                <div style="display:flex; gap:10px; flex-wrap:wrap;">
                    ${group.types.map((type, typeIdx) => `
                        <label class="agg-type-wrap" style="display:flex; align-items:center; gap:4px; font-size:0.6rem; color:var(--fg-dim); cursor:pointer; opacity:0.45;">
                            <input
                                type="checkbox"
                                class="agg-type"
                                data-col="${idx}"
                                data-temporal="${group.temporal}"
                                data-type="${type.id}"
                                data-default-checked="${type.default ? "true" : "false"}"
                                style="accent-color:${getAggregationAccent(type.id, typeIdx)};"
                                disabled
                            > ${type.label}
                        </label>
                    `).join("")}
                </div>
            </div>
        `).join("");

        container.querySelectorAll(".agg-temporal").forEach(toggle => {
            toggle.addEventListener("change", () => {
                card.dataset.correctionDefaultsApplied = "true";
                syncTemporalTypeState(card, toggle.dataset.temporal, toggle.checked && variableConfigs[idx].correctionType !== "none");
            });
        });
    }

    function syncCardAggregationState(card, idx) {
        const cfg = variableConfigs[idx] || {};
        const hasUnitChange = Boolean(cfg.targetUnit);
        const hasCorrection = cfg.correctionType && cfg.correctionType !== "none";
        const schema = getModuleAggregationSchema(cfg.correctionType);

        const convertedInput = card.querySelector(".agg-unit-converted");
        const convertedWrap = card.querySelector(".agg-unit-converted-wrap");
        const baselineNote = card.querySelector(".agg-baseline-note");

        if (convertedInput) {
            convertedInput.disabled = !hasUnitChange;
            if (!hasUnitChange) {
                convertedInput.checked = false;
                delete convertedInput.dataset.autoEnabled;
            } else if (convertedInput.dataset.autoEnabled !== "true") {
                convertedInput.checked = true;
                convertedInput.dataset.autoEnabled = "true";
            }
        }

        if (convertedWrap) convertedWrap.style.opacity = hasUnitChange ? "1" : "0.45";
        if (baselineNote) {
            baselineNote.textContent = hasUnitChange
                ? "Unit Converted keeps the source timestep and applies your selected target unit."
                : "Select a target unit to enable Unit Converted output.";
        }

        const correctionNote = card.querySelector(".agg-correction-note");
        const toggles = Array.from(card.querySelectorAll(".agg-temporal"));

        card.querySelectorAll(".agg-correction-row").forEach(row => {
            row.style.opacity = hasCorrection ? "1" : "0.45";
        });

        toggles.forEach(toggle => {
            toggle.disabled = !hasCorrection;
        });

        if (!hasCorrection) {
            card.dataset.correctionDefaultsApplied = "";
            toggles.forEach(toggle => {
                toggle.checked = false;
                syncTemporalTypeState(card, toggle.dataset.temporal, false);
            });
            if (correctionNote) {
                correctionNote.textContent = CORRECTION_NONE_SCHEMA.correctionOutputs.note;
            }
            return;
        }

        if (card.dataset.correctionDefaultsApplied !== "true") {
            toggles.forEach(toggle => {
                const enabled = toggle.dataset.defaultEnabled === "true";
                toggle.checked = enabled;
                card.querySelectorAll(`.agg-type[data-temporal="${toggle.dataset.temporal}"]`).forEach(input => {
                    input.checked = enabled && input.dataset.defaultChecked === "true";
                });
            });
            card.dataset.correctionDefaultsApplied = "true";
        }

        toggles.forEach(toggle => {
            syncTemporalTypeState(card, toggle.dataset.temporal, Boolean(toggle.checked));
        });

        if (correctionNote) {
            correctionNote.textContent = schema.correctionOutputs?.note || "Correction outputs are generated from corrected data using the selected source frequency.";
        }
    }

    function bindLocalResultPreviewButtons(container, files) {
        container.querySelectorAll(".js-local-preview").forEach(button => {
            button.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                const file = files[Number(button.dataset.fileIndex)];
                if (!file) return;
                window.showCsvPreviewFromText?.(file.content || "", file.name, "CORRECTION_PREVIEW");
            });
        });
    }

    function bindRemoteResultActions(container, files) {
        container.querySelectorAll(".js-remote-preview").forEach(button => {
            button.addEventListener("click", async event => {
                event.preventDefault();
                event.stopPropagation();
                const file = files[Number(button.dataset.fileIndex)];
                if (!file?.previewUrl) return;
                try {
                    await window.previewCsvFromApi?.(file.previewUrl, file.name, "CORRECTION_PREVIEW");
                } catch (err) {
                    window.toast?.(err.message || "Preview failed.", "error");
                }
            });
        });

        container.querySelectorAll(".js-remote-download").forEach(button => {
            button.addEventListener("click", async event => {
                event.preventDefault();
                event.stopPropagation();
                const file = files[Number(button.dataset.fileIndex)];
                if (!file?.downloadUrl) return;
                await window.atmoDownload(file.downloadUrl, file.name);
            });
        });
    }

    function renderLocalResultLinks(resultLinks, files) {
        if (!resultLinks) return;
        resultLinks.innerHTML = files.map((file, index) => `
            <div class="download-link" style="color:var(--green); text-decoration:none; display:flex; align-items:center; gap:12px; font-size:0.65rem; background:hsla(145,100%,50%,0.08); padding:8px 12px; border-radius:6px; border:1px solid hsla(145,100%,50%,0.15); transition:all 0.2s ease;">
                <span style="font-size:1.1rem;">📄</span>
                <div style="display:flex; flex-direction:column; gap:2px; flex:1;">
                    <span style="font-weight:700; letter-spacing:0.3px;">${file.name}</span>
                    <span style="font-size:0.55rem; opacity:0.6; font-weight:600;">Ready for preview and download</span>
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                    <button type="button" class="btn-icon js-local-preview" data-file-index="${index}" title="Preview CSV" style="color: var(--cyan);">👁️</button>
                    <a href="${file.url}" download="${file.name}" class="btn-icon" title="Download CSV" style="color: var(--green); text-decoration:none;">💾</a>
                </div>
            </div>
        `).join("");
        bindLocalResultPreviewButtons(resultLinks, files);
        resultLinks.classList.remove("hidden");
    }

    function renderRemoteResultLinks(resultLinks, files) {
        if (!resultLinks) return;
        resultLinks.innerHTML = files.map((file, index) => `
            <div class="download-link" style="width:100%; color:var(--green); text-decoration:none; display:flex; align-items:center; gap:12px; font-size:0.65rem; background:hsla(145,100%,50%,0.08); padding:8px 12px; border-radius:6px; border:1px solid hsla(145,100%,50%,0.15); transition:all 0.2s ease;">
                <span style="font-size:1.1rem;">📄</span>
                <div style="display:flex; flex-direction:column; gap:2px; flex:1;">
                    <span style="font-weight:700; letter-spacing:0.3px;">${file.name}</span>
                    <span style="font-size:0.55rem; opacity:0.6; font-weight:600;">${file.rows} rows · ${file.columns} cols</span>
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                    <button type="button" class="btn-icon js-remote-preview" data-file-index="${index}" title="Preview CSV" style="color: var(--cyan);">👁️</button>
                    <button type="button" class="btn-icon js-remote-download" data-file-index="${index}" title="Download CSV" style="color: var(--green);">💾</button>
                </div>
            </div>
        `).join("");
        bindRemoteResultActions(resultLinks, files);
        resultLinks.classList.remove("hidden");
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
                    <div style="display:flex; align-items:center; gap:14px;">
                        <div style="text-align:right; margin-right:8px;">
                            <div style="font-size:0.5rem; color:var(--fg-dark); letter-spacing:1px; margin-bottom:2px;">STATUS</div>
                            <div class="processing-status-badge" data-col="${idx}" style="font-size:0.58rem; font-weight:800; color:var(--yellow); letter-spacing:1px;">READY</div>
                        </div>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <span style="font-size:0.55rem; color:var(--text-3); font-weight:800;">SOURCE_UNIT:</span>
                            <select class="tui-input source-unit-select" data-col="${idx}" style="padding:2px 8px; font-size:0.6rem; border-radius:4px; background:hsla(0,0%,100%,0.03);">
                                <option value="">${currentUnit || "Unknown (N/A)"}</option>
                                ${allSources.filter(s => s !== currentUnit).map(s => `<option value="${s}">${s}</option>`).join("")}
                            </select>
                        </div>
                        <button class="btn btn-primary btn-sm btn-apply-single" data-col="${idx}" style="padding: 6px 16px; font-size:0.65rem; border-radius:0;">
                            <span>🚀 RUN_PIPELINE</span>
                        </button>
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

                    <!-- Per-Variable Output Plan -->
                    <div style="background: rgba(80,200,200,0.02); border: 1px dashed var(--cyan); border-radius: 6px; padding: 16px; margin-bottom: 20px;">
                        <div style="font-weight: 800; font-size: 0.55rem; color: var(--cyan); letter-spacing: 1px; margin-bottom: 12px;">⚙️ OUTPUT_PLAN</div>
                        
                        <div style="display:flex; flex-direction:column; gap:12px;">
                            <!-- Transpose Option -->
                            <div style="display:flex; align-items:center; gap:12px; margin-bottom:8px; border-bottom:1px solid rgba(255,255,255,0.05); padding-bottom:8px;">
                                <input type="checkbox" class="agg-transpose" data-col="${idx}" checked style="width:14px; height:14px; accent-color:var(--yellow);">
                                <label style="font-size:0.65rem; font-weight:800; color:var(--yellow); cursor:pointer;">🔄 TRANSPOSE_FORMAT (Time-Series Matrix)</label>
                            </div>

                            <div style="padding:12px; border:1px solid rgba(255,255,255,0.06); border-radius:6px; background:rgba(255,255,255,0.02);">
                                <div style="font-size:0.58rem; font-weight:800; color:var(--yellow); letter-spacing:0.8px; margin-bottom:10px;">BASELINE_OUTPUTS</div>
                                <div style="display:flex; flex-wrap:wrap; gap:10px;">
                                    <label class="tui-checkbox-container" style="font-size:0.62rem;">
                                        <input type="checkbox" class="agg-type agg-original" data-col="${idx}" data-temporal="none" data-type="original" checked>
                                        <span class="tui-checkbox"></span>
                                        ORIGINAL
                                    </label>
                                    <label class="tui-checkbox-container agg-unit-converted-wrap" style="font-size:0.62rem; opacity:0.45;">
                                        <input type="checkbox" class="agg-type agg-unit-converted" data-col="${idx}" data-temporal="none" data-type="converted" disabled>
                                        <span class="tui-checkbox"></span>
                                        UNIT CONVERTED
                                    </label>
                                </div>
                                <div class="agg-baseline-note" style="font-size:0.55rem; color:var(--fg-dark); margin-top:8px;">
                                    Select a target unit to enable Unit Converted output.
                                </div>
                            </div>

                            <div style="padding:12px; border:1px solid rgba(255,255,255,0.06); border-radius:6px; background:rgba(255,255,255,0.02);">
                                <div style="font-size:0.58rem; font-weight:800; color:var(--cyan); letter-spacing:0.8px; margin-bottom:10px;">CORRECTION_OUTPUTS</div>
                                <div class="agg-correction-note" style="font-size:0.55rem; color:var(--fg-dark); margin-bottom:10px;">
                                    Choose a correction module to enable module-specific output groups.
                                </div>
                                <div class="agg-correction-options"></div>
                            </div>
                        </div>
                    </div>

                    <!-- Results area (if any) -->
                    <div class="result-links hidden" data-col="${idx}" style="padding:16px; border-top:1px solid var(--border); display:flex; flex-direction:column; gap:8px;">
                    </div>
                </div>
            `;
            correctionGrid.appendChild(card);

            // Listeners for this card
            card.querySelector(".target-unit-select").addEventListener("change", e => {
                variableConfigs[idx].targetUnit = e.target.value;
                syncCardAggregationState(card, idx);
            });
            card.querySelector(".correction-select").addEventListener("change", e => {
                const type = e.target.value;
                variableConfigs[idx].correctionType = type;
                card.dataset.correctionDefaultsApplied = "";
                renderCorrectionAggregationOptions(card, idx);
                loadTheory(idx, type);
                syncCardAggregationState(card, idx);
            });
            card.querySelector(`[id^="btnTheory_"]`).addEventListener("click", () => toggleTheory(idx));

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
                variableConfigs[idx].targetUnit = "";
                syncCardAggregationState(card, idx);
            });

            renderCorrectionAggregationOptions(card, idx);
            syncCardAggregationState(card, idx);
        });
    }

    async function applyCorrectionToSingle(colIdx) {
        const idx = parseInt(colIdx);
        const cfg = variableConfigs[colIdx];
        
        const statusEl = correctionGrid.querySelector(`.processing-status-badge[data-col="${colIdx}"]`);
        const resultLinks = correctionGrid.querySelector(`.result-links[data-col="${colIdx}"]`);
        const btn = correctionGrid.querySelector(`.btn-apply-single[data-col="${colIdx}"]`);
        const freq = selectFrequency.value;

        // Build per-variable aggregations
        const card = btn.closest(".card");
        const transpose = card.querySelector(".agg-transpose")?.checked || false;
        const aggregations = collectCardAggregations(card);

        if (cfg.correctionType === 'none' && !cfg.targetUnit) {
            return window.toast?.("Select a correction or unit first.", "warn");
        }

        if (!aggregations.length) {
            return window.toast?.("Select at least one output to generate.", "warn");
        }

        statusEl.textContent = "⌛ EXECUTING...";
        statusEl.style.color = "var(--yellow)";
        if (resultLinks) resultLinks.classList.add("hidden");
        btn.disabled = true;

        try {
            const isDynamic = CORRECTION_METHODS[cfg.correctionType]?.isDynamic;
            const prefix = resolveOutputPrefix(headers[idx] || "Output");

            if (isDynamic) {
                const payload = {
                    moduleId: cfg.correctionType,
                    frequency: freq,
                    colIdx: idx,
                    csvData: originalCSVData.join("\n"),
                    aggregations: aggregations.length > 0 ? aggregations : null,
                    outputPrefix: prefix,
                    transpose: transpose,
                    variableHeader: headers[idx] || "",
                    sourceContext: currentSourceContext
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
                    renderRemoteResultLinks(resultLinks, result.files || []);
                }

                statusEl.innerHTML = `✅ <span style="letter-spacing:1px;">PIPELINE_SUCCESS</span>`;
                statusEl.style.color = "var(--green)";

            } else {
                // Local Logic
                const baselineTypes = aggregations.find(agg => agg.temporal === "none")?.types || [];
                const localFiles = [];

                if (baselineTypes.includes("original")) {
                    let originalContent = originalCSVData.join("\n");
                    if (transpose) {
                        originalContent = transposeLocalCSV(originalContent, headers[idx]);
                    }
                    const originalBlob = new Blob([originalContent], { type: "text/csv" });
                    localFiles.push({
                        name: `${prefix}_Original.csv`,
                        url: URL.createObjectURL(originalBlob),
                        content: originalContent
                    });
                }

                if (baselineTypes.includes("converted") && cfg.targetUnit) {
                    let resultText = processLocalCorrection(idx, { ...cfg, correctionType: "none" }, freq);
                    if (transpose) {
                        // The header in resultText has been updated by processLocalCorrection
                        const newHeader = resultText.split("\n")[0].split(",")[idx];
                        resultText = transposeLocalCSV(resultText, newHeader);
                    }
                    const convertedBlob = new Blob([resultText], { type: "text/csv" });
                    localFiles.push({
                        name: `${prefix}_UnitConverted.csv`,
                        url: URL.createObjectURL(convertedBlob),
                        content: resultText
                    });
                }

                renderLocalResultLinks(resultLinks, localFiles);
                
                statusEl.textContent = "✅ LOCAL_SUCCESS";
                statusEl.style.color = "var(--green)";
                window.toast?.(`${headers[idx]} outputs are ready.`, "success");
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
            const savedName = await window.fetchAndSaveFile(url, filename);
            window.toast?.(`Download started: ${savedName}`, "success");
        } catch (err) {
            if (err?.name === "AbortError") return;
            console.error("AtmoDownload failed:", err);
            window.toast?.(err.message || "Download failed.", "error");
        }
    };

    window.atmoDownloadFallback = async (event, url, filename) => {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        await window.atmoDownload(url, filename);
        return false;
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
                    <div style="display:flex; align-items:center; gap:8px;">
                        <button type="button" class="btn-icon js-remote-preview" data-file-index="${i}" title="Preview CSV" style="color: var(--cyan);">👁️</button>
                        <button type="button" class="btn btn-primary btn-sm js-remote-download" data-file-index="${i}" style="padding:6px 14px; font-size:0.65rem; text-decoration:none; display:flex; align-items:center; gap:4px;">
                            💾 Download
                        </button>
                    </div>
                </div>`;
            }).join("");
            bindRemoteResultActions(resultsGrid, result.files || []);
        }
        
        window.toast?.(`AtmoStream Synthesis complete: ${result.files.length} file(s) ready`, "success");
    }

    window.downloadScientificResult = async (url, filename) => {
        try {
            window.toast?.(`Downloading ${filename}...`, "info");
            const savedName = await window.fetchAndSaveFile(url, filename);
            window.toast?.(`Download started: ${savedName}`, "success");
        } catch (err) {
            if (err?.name === "AbortError") return;
            console.error("Download failed:", err);
            window.toast?.(err.message || "Download failed.", "error");
        }
    };

    function processLocalCorrection(colIdx, cfg, freq) {
        const rows = originalCSVData.map((row, rIdx) => {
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
        });

        return rows.join("\n");
    }

    function transposeLocalCSV(text, targetVar) {
        const lines = text.split(/\r?\n/).filter(line => line.trim());
        if (lines.length < 2) return text;

        const rawHeaders = lines[0].split(",");
        const colMap = {};
        rawHeaders.forEach((h, i) => colMap[h.trim().toLowerCase()] = i);

        const timeIdx = colMap["time"];
        const latIdx = colMap["lat"];
        const lonIdx = colMap["lon"];
        
        // Find target variable index (might have changed due to unit conversion)
        const varIdx = rawHeaders.findIndex(h => h.trim() === targetVar);

        if (timeIdx === undefined || latIdx === undefined || lonIdx === undefined || varIdx === -1) {
            console.warn("Local transpose failed: Missing required columns.", { timeIdx, latIdx, lonIdx, varIdx });
            return text;
        }

        const pivot = {}; // time -> { loc_id -> value }
        const locIds = new Set();

        for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(",");
            const time = cols[timeIdx];
            const lat = parseFloat(cols[latIdx]).toFixed(4);
            const lon = parseFloat(cols[lonIdx]).toFixed(4);
            const locId = `${lat}_${lon}`;
            const val = cols[varIdx];

            if (!pivot[time]) pivot[time] = {};
            pivot[time][locId] = val;
            locIds.add(locId);
        }

        const sortedLocIds = Array.from(locIds).sort();
        const header = ["time", ...sortedLocIds].join(",");
        const outputRows = [header];

        const sortedTimes = Object.keys(pivot).sort();
        sortedTimes.forEach(time => {
            const row = [time];
            sortedLocIds.forEach(locId => {
                row.push(pivot[time][locId] || "");
            });
            outputRows.push(row.join(","));
        });

        return outputRows.join("\n");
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
        currentSourceContext = null;
        correctionGrid.innerHTML = "";
        unitFileChosen.classList.add("hidden");
        unitDropZone.classList.remove("hidden");
        btnLoadMyFiles.classList.remove("hidden");
        unitFileInput.value = "";
        if (theoryCollapsible) theoryCollapsible.classList.add("hidden");
        if (unitWizard) unitWizard.goTo(0);
        unitStep1Action.classList.add("hidden");
        if (outputPrefixInput) outputPrefixInput.value = "";
        if (selectFrequency) selectFrequency.value = DEFAULT_SOURCE_FREQUENCY;
        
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

    window.loadRemoteCsvForUnits = async function (jobId, filename, sourceContext = null) {
        try {
            const cleanName = ensureCsvName(filename);
            await loadCsvFromSource(`/api/download/${jobId}/${encodeURIComponent(cleanName)}`, cleanName, sourceContext);
        } catch (err) { window.toast?.(err.message, "error"); }
    };

    window.loadCsvFromUrlForUnits = async function (downloadUrl, filename, sourceContext = null) {
        try {
            await loadCsvFromSource(downloadUrl, filename, sourceContext);
        } catch (err) { window.toast?.(err.message, "error"); }
    };

    function initUnitWizard() {
        if (typeof Wizard === "undefined") return;
        if (selectFrequency) selectFrequency.value = DEFAULT_SOURCE_FREQUENCY;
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
