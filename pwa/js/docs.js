/**
 * IMDAA Studio Documentation Page Controller
 * Fetches and renders correction engine + unit conversion docs.
 */

function escHtml(str) {
  const el = document.createElement("span");
  el.textContent = String(str || "");
  return el.innerHTML;
}

function showSection(name) {
  document.getElementById("sectionCorrection").style.display = name === "correction" ? "" : "none";
  document.getElementById("sectionUnits").style.display = name === "units" ? "" : "none";

  document.querySelectorAll(".docs-nav button").forEach(btn => {
    btn.classList.toggle("active", btn.textContent.toLowerCase().includes(name));
  });
}

async function loadCorrectionDocs() {
  const container = document.getElementById("correctionDocsContent");
  try {
    const res = await fetch("/api/docs/correction-engine");
    if (!res.ok) throw new Error("Failed to load docs");
    const md = await res.text();

    if (window.marked && typeof window.marked.parse === "function") {
      const rawHtml = window.marked.parse(md);
      const safeDiv = document.createElement("div");
      safeDiv.innerHTML = rawHtml;
      container.innerHTML = "";
      while (safeDiv.firstChild) container.appendChild(safeDiv.firstChild);
      container.querySelectorAll("script,iframe,object,embed,form").forEach(el => el.remove());

      // Render KaTeX math if available
      if (window.renderMathInElement) {
        window.renderMathInElement(container, {
          delimiters: [
            { left: "$$", right: "$$", display: true },
            { left: "$", right: "$", display: false },
            { left: "\\(", right: "\\)", display: false },
            { left: "\\[", right: "\\]", display: true },
          ],
          throwOnError: false,
        });
      }
    } else {
      container.innerHTML = "<pre>" + escHtml(md) + "</pre>";
    }
  } catch (e) {
    container.innerHTML = '<p style="color:var(--error);">Failed to load documentation. Please try again later.</p>';
  }
}

async function loadUnitsTable() {
  const container = document.getElementById("unitsTableContainer");
  try {
    const res = await fetch("/api/docs/units");
    if (!res.ok) throw new Error("Failed to load units");
    const units = await res.json();

    if (!units.length) {
      container.innerHTML = '<p style="color:var(--fg-dim);">No unit conversions available.</p>';
      return;
    }

    let html = '<table class="unit-table"><thead><tr>';
    html += "<th>Label</th><th>Source</th><th>Target</th><th>Formula</th><th>Scope</th>";
    html += "</tr></thead><tbody>";

    units.forEach(u => {
      const scope = u.isShared
        ? '<span style="color:var(--cyan);">SHARED</span>'
        : '<span style="color:var(--fg-dim);">PRIVATE</span>';
      html += "<tr>";
      html += `<td>${escHtml(u.label)}</td>`;
      html += `<td><code>${escHtml(u.source)}</code></td>`;
      html += `<td><code>${escHtml(u.target)}</code></td>`;
      html += `<td class="formula"><code>${escHtml(u.formula)}</code></td>`;
      html += `<td>${scope}</td>`;
      html += "</tr>";
    });

    html += "</tbody></table>";
    container.innerHTML = html;
  } catch (e) {
    container.innerHTML = '<p style="color:var(--error);">Failed to load unit conversion data.</p>';
  }
}

// Initialize
loadCorrectionDocs();
loadUnitsTable();
