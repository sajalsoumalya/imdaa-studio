/**
 * Tooltip / Help System — Shared Utility
 * Provides reusable tooltip, help icons, and contextual help panels
 */

// Glossary data for common terms
const GLOSSARY = {
  // Dashboard terms
  "variant": "A data variable from your IMDAA archive (e.g., temperature, rainfall). Each variant represents one type of measurement.",
  "variant chip": "Click to include/exclude this variable from your CSV output. Selected chips are highlighted.",
  "spatial filter": "Limit data to a geographic area. Add lat/lon points and set a distance radius.",
  "lat/lon": "Latitude/Longitude in decimal degrees (e.g., 45.33, -76.88). Uses WGS84 coordinate system.",
  "distance threshold": "Maximum distance from your filter points to include data. Grid cells within this radius are included.",
  "thread": "Parallel processing unit. More threads = faster processing but uses more CPU/memory. Default: 4.",
  "processing threads": "Number of parallel workers. Higher = faster but more memory. Limited by your plan.",
  
  // Corrections terms
  "correction module": "A scientific pipeline that transforms raw IMDAA data (e.g., Temperature converts Kelvin to daily °C).",
  "module dropdown": "Choose which scientific correction to apply. Each module produces different outputs.",
  "source frequency": "How often your source data was recorded. Hourly/Sub-daily = 3-hourly IMDAA data. Daily = already daily.",
  "frequency": "Temporal resolution of your source data. Must match your CSV's timestep.",
  "variable mapping": "Match each required variable to a column in your CSV. Drag column headers to slots.",
  "required variable": "This variable MUST be mapped for the module to work. Optional variables can be left blank.",
  "aggregation": "How to summarize data over time. Daily = daily stats. Monthly = monthly averages.",
  "temporal": "Time grouping for outputs. Sub-daily = same resolution. Daily = daily stats. Monthly = monthly.",
  "types": "Specific output products within a temporal group (e.g., Daily → Tmax, Tmin, Tmean).",
  "output prefix": "Filename prefix for generated CSVs. Helps organize multiple runs.",
  "transpose": "ON = wide format (time rows, location columns). OFF = long format (one row per observation).",
  "baseline": "Include original or unit-converted data alongside correction outputs.",
  "original": "Your data before any unit conversion.",
  "converted": "Your data after unit conversion (e.g., Kelvin → Celsius).",
  "output format": "ON = wide (time × location). OFF = long (one row per observation).",
  
  // Units terms
  "unit formula": "JavaScript expression using 'x' as the value. Example: 'x - 273.15' for K→°C.",
  "source unit": "Unit of your source data (e.g., 'K' for Kelvin, 'W/m2' for flux).",
  "target unit": "Unit you want in output (e.g., 'Celsius', 'MJ/m2/day').",
  "shared unit": "If checked, this unit conversion is available to all users. Otherwise private to you.",
  
  // Plans/Membership
  "discussion required": "Enterprise plans require admin discussion before activation. Contact sales.",
  "storage limit": "Maximum server storage for your files. Includes uploads + outputs + corrections.",
  "processing thread": "Parallel workers. Free=1, Pro=1, Max=2, Enterprise=custom.",
  "plan": "Membership tier determines storage, threads, and features. Free tier for evaluation.",
  
  // File management
  "download": "Save file to your computer.",
  "preview": "View first 12 rows of CSV in browser before downloading.",
  "delete": "Permanently remove file from server. Cannot be undone.",
  "re-process": "Re-run conversion on same archive with different settings.",
  "storage quota": "Total server space used. Includes uploads + processed CSVs + corrections.",
  
  // Requests/Jobs
  "queued": "Waiting for available processing slot.",
  "processing": "Actively converting your archive.",
  "completed": "All CSV files ready for download.",
  "failed": "Error occurred. Check error details and retry.",
  "peeked": "Archive analyzed — variables detected, ready for selection.",
  "analyzed": "Archive analyzed — variables detected, ready for selection.",
  "interrupted": "Job stopped by server restart. Safe to restart.",
  "cancelled": "Manually stopped by user.",
  
  // General
  "online mode": "Process on cloud servers. 3GB upload limit. Access from any device.",
  "offline mode": "Process locally on your machine. No upload limits. Data never leaves device.",
  "pwa": "Progressive Web App. Install for offline mode and native-like experience.",
  "imdaa": "Indian Monsoon Data Assimilation and Analysis — high-resolution climate reanalysis dataset.",
  "netcdf": "Network Common Data Form — scientific binary format for gridded data.",
  "csv": "Comma-Separated Values — plain text tabular format readable by Excel, Python, R, GIS.",
  "pwa": "Progressive Web App — installable web app with offline capabilities.",
};

// Create help icon element
function createHelpIcon(term, options = {}) {
  const { glossary = GLOSSARY, className = '', ariaLabel } = options;
  const text = glossary[term.toLowerCase()] || glossary[term];
  
  if (!text) {
    console.warn("No glossary entry for: " + term);
    return '';
  }
  
  const safeTerm = term.toLowerCase().replace(/\s+/g, '-');
  const id = "help-" + safeTerm + "-" + Math.random().toString(36).slice(2, 7);
  
  return '\n    <span class="help-icon" \n          id="' + id + '"\n          data-tooltip="' + text.replace(/"/g, '"').replace(/'/g, '&apos;') + '"\n          aria-label="' + (ariaLabel || "Help: " + term) + '"\n          tabindex="0"\n          role="tooltip"\n          ' + (className ? 'class="help-icon ' + className + '"' : 'class="help-icon"') + '>\n    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">\n      <circle cx="12" cy="12" r="10"/>\n      <path d="M12 16v-4M12 8h.01"/>\n    </svg>\n  </span>';
}

// Create inline help text
function createInlineHelp(text) {
  return '<span class="inline-help">' + text + '</span>';
}

// Create field help text (below input)
function createFieldHelp(text) {
  return '<div class="field-help">' + text + '</div>';
}

// Create glossary term
function createGlossaryTerm(term, definition) {
  return '<span class="glossary-term" data-tooltip="' + definition.replace(/"/g, '"') + '">' + term + '</span>';
}

// Initialize tooltips for dynamically added content
function initTooltips(container = document) {
  container.querySelectorAll('.tooltip, .help-icon').forEach(el => {
    if (!el.hasAttribute('data-tooltip-initialized')) {
      el.setAttribute('data-tooltip-initialized', 'true');
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          el.setAttribute('aria-expanded', el.getAttribute('aria-expanded') === 'true' ? 'false' : 'true');
        }
        if (e.key === 'Escape') {
          el.setAttribute('aria-expanded', 'false');
          el.blur();
        }
      });
    }
  });
}

// Auto-initialize on DOM ready
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    initTooltips();
  });
}

// Export for module usage
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { GLOSSARY, createHelpIcon, createInlineHelp, createFieldHelp, createGlossaryTerm, initTooltips };
}

// Also expose globally for non-module scripts
if (typeof window !== 'undefined') {
  window.TooltipSystem = { GLOSSARY, createHelpIcon, createInlineHelp, createFieldHelp, createGlossaryTerm, initTooltips };
}
