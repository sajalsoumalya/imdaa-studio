/**
 * IMDAA Unit Converter Module
 * ===========================
 * Handles client-side CSV parsing, unit detection, 
 * formula transformation, and generation of converted CSVs.
 */

(function() {
    const $ = id => document.getElementById(id);

    const unitTableBody   = $("unitTableBody");
    const cardUnitConfig  = $("cardUnitConfig");
    const unitFileInput   = $("unitFileInput");
    const unitDropZone    = $("unitDropZone");
    const unitFileChosen  = $("unitFileChosen");
    const ufcName         = $("ufcName");
    const ufcClear        = $("ufcClear");
    const btnConvertUnits = $("btnConvertUnits");

    let originalCSVData = [];
    let headers = [];
    let selectedConversions = {}; // colIndex -> conversionKey

    // Conversion Registry
    const CONVERSIONS = {
        // Temperature
        "K_to_C": { label: "Kelvin to Celsius", formula: "x - 273.15", fn: x => x - 273.15 },
        "K_to_F": { label: "Kelvin to Fahrenheit", formula: "(x - 273.15) * 9/5 + 32", fn: x => (x - 273.15) * 1.8 + 32 },
        "C_to_K": { label: "Celsius to Kelvin", formula: "x + 273.15", fn: x => x + 273.15 },
        
        // Pressure
        "Pa_to_HPa": { label: "Pa to hPa (mb)", formula: "x / 100", fn: x => x / 100 },
        "HPa_to_Pa": { label: "hPa to Pa", formula: "x * 100", fn: x => x * 100 },

        // Wind
        "MS_to_KMH": { label: "m/s to km/h", formula: "x * 3.6", fn: x => x * 3.6 },
        "MS_to_KTS": { label: "m/s to Knots", formula: "x * 1.94384", fn: x => x * 1.94384 },

        // Humidity / Fraction
        "FR_to_PCT": { label: "Fraction to %", formula: "x * 100", fn: x => x * 100 },
        "PCT_to_FR": { label: "% to Fraction", formula: "x / 100", fn: x => x / 100 },

        // Precipitation
        "MM_to_IN":  { label: "mm (kg/m²) to inches", formula: "x / 25.4", fn: x => x / 25.4 }
    };

    // ── Input Handlers ───────────────────────────────────────────────────────
    unitDropZone.addEventListener("click", () => unitFileInput.click());
    unitDropZone.addEventListener("dragover", e => { e.preventDefault(); unitDropZone.classList.add("drag-over"); });
    unitDropZone.addEventListener("dragleave", () => unitDropZone.classList.remove("drag-over"));
    unitDropZone.addEventListener("drop", e => {
        e.preventDefault();
        unitDropZone.classList.remove("drag-over");
        const file = e.dataTransfer.files[0];
        if (file) handleUnitFile(file);
    });

    unitFileInput.addEventListener("change", () => {
        if (unitFileInput.files[0]) handleUnitFile(unitFileInput.files[0]);
    });

    ufcClear.addEventListener("click", () => {
        resetUnitConverter();
    });

    function handleUnitFile(file) {
        if (!file.name.endsWith(".csv")) {
            return alert("Please upload a .csv file.");
        }
        ufcName.textContent = file.name;
        unitFileChosen.classList.remove("hidden");
        unitDropZone.classList.add("hidden");

        const reader = new FileReader();
        reader.onload = (e) => {
            parseCSV(e.target.result);
        };
        reader.readAsText(file);
    }

    function parseCSV(text) {
        const rows = text.split(/\r?\n/).filter(r => r.trim());
        if (rows.length < 1) {
            if (window.toast) window.toast("File is empty.", "error");
            return;
        }

        headers = rows[0].split(",").map(h => h.trim());
        originalCSVData = rows;

        const convertibleCount = renderUnitTable();
        if (convertibleCount === 0) {
            if (window.toast) window.toast("No convertible data columns found in this CSV.", "warn");
        }

        cardUnitConfig.classList.remove("hidden");
        cardUnitConfig.scrollIntoView({ behavior: "smooth" });
    }

    function renderUnitTable() {
        unitTableBody.innerHTML = "";
        selectedConversions = {};
        let count = 0;

        headers.forEach((h, idx) => {
            const lowH = h.toLowerCase();
            if (["time", "lat", "lon", "station", "date"].some(skip => lowH.includes(skip))) return;

            const tr = document.createElement("tr");
            
            // Try to detect current unit from header (e.g. TMP (K))
            let currentUnit = "—";
            if (h.includes("(K)")) currentUnit = "Kelvin";
            else if (h.includes("(Pa)")) currentUnit = "Pascal";
            else if (h.includes("(m/s)")) currentUnit = "m/s";
            else if (h.includes("(%)")) currentUnit = "Percentage";

            tr.innerHTML = `
                <td><b>${h}</b></td>
                <td><span class="badge badge-blue">${currentUnit}</span></td>
                <td>
                    <select class="unit-select" data-col="${idx}">
                        <option value="">-- No Conversion --</option>
                        ${Object.entries(CONVERSIONS).map(([key, cfg]) => `
                            <option value="${key}">${cfg.label}</option>
                        `).join("")}
                    </select>
                </td>
                <td><code class="formula-display" id="formula-${idx}">—</code></td>
            `;

            unitTableBody.appendChild(tr);
            count++;
        });

        // Event listeners for selects
        document.querySelectorAll(".unit-select").forEach(sel => {
            sel.addEventListener("change", (e) => {
                const colIdx = e.target.dataset.col;
                const convKey = e.target.value;
                const formulaId = `formula-${colIdx}`;
                
                if (convKey) {
                    selectedConversions[colIdx] = convKey;
                    const formulaEl = document.getElementById(formulaId);
                    if (formulaEl) formulaEl.textContent = CONVERSIONS[convKey].formula;
                } else {
                    delete selectedConversions[colIdx];
                    const formulaEl = document.getElementById(formulaId);
                    if (formulaEl) formulaEl.textContent = "—";
                }
            });
        });
        
        return count;
    }

    btnConvertUnits.addEventListener("click", () => {
        if (originalCSVData.length < 2) return;
        
        const loader = btnConvertUnits.querySelector(".spinner"); // if any
        btnConvertUnits.disabled = true;
        btnConvertUnits.textContent = "⌛ Processing...";

        setTimeout(() => {
            const convertedRows = originalCSVData.map((row, rIdx) => {
                if (rIdx === 0) return row; // Headers (will update manually below)
                
                const cols = row.split(",");
                Object.entries(selectedConversions).forEach(([colIdx, convKey]) => {
                    const idx = parseInt(colIdx);
                    const val = parseFloat(cols[idx]);
                    if (!isNaN(val)) {
                        cols[idx] = CONVERSIONS[convKey].fn(val).toFixed(4);
                    }
                });
                return cols.join(",");
            });

            // Update headers to reflect new units
            const headerCols = convertedRows[0].split(",");
            Object.entries(selectedConversions).forEach(([colIdx, convKey]) => {
                const idx = parseInt(colIdx);
                const targetUnit = convKey.split("_to_")[1];
                headerCols[idx] = headerCols[idx].replace(/\(.*\)/, `(${targetUnit})`);
            });
            convertedRows[0] = headerCols.join(",");

            downloadConvertedCSV(convertedRows.join("\n"));
            
            btnConvertUnits.disabled = false;
            btnConvertUnits.textContent = "🚀 Apply & Download CSV";
        }, 500);
    });

    function downloadConvertedCSV(content) {
        const blob = new Blob([content], { type: "text/csv" });
        const url  = URL.createObjectURL(blob);
        const a    = document.createElement("a");
        a.href     = url;
        a.download = ufcName.textContent.replace(".csv", "_converted.csv");
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
        if (window.toast) window.toast("Conversion complete! 📂", "success");
    }

    function resetUnitConverter() {
        originalCSVData = [];
        headers = [];
        selectedConversions = {};
        unitTableBody.innerHTML = "";
        cardUnitConfig.classList.add("hidden");
        unitFileChosen.classList.add("hidden");
        unitDropZone.classList.remove("hidden");
        unitFileInput.value = "";
    }

})();
