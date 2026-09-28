/**
 * NetCDF Studio — Main Application Controller (Production v3)
 * ================================================================
 * Clean auto-background architecture:
 *   Home: Upload → Analyze → Select → Submit (auto-redirect)
 *   Requests: Live progress, Cancel, Download
 *   Files: Manage uploaded/processed files
 */

/**
 * @typedef {Object} UserPolicy
 * @property {string} status - ACTIVE | SUSPENDED | REVIEW | PENDING
 * @property {string} role - user | admin
 * @property {string} subscription - NONE | PRO | MAX | ENTERPRISE
 * @property {number} storageLimit - bytes
 * @property {number} threadLimit - max threads
 * @property {MembershipSnapshot} membership
 */

/**
 * @typedef {Object} MembershipSnapshot
 * @property {string} state - NONE | PENDING | ACTIVE | EXPIRED | DECLINED | CANCELLED | DISCUSSION
 * @property {boolean} isActive
 * @property {boolean} canProcess
 * @property {boolean} needsSelection
 * @property {boolean} isPending
 * @property {string} planId
 * @property {string} label
 * @property {string} requestId
 * @property {number} requestedAt
 * @property {number} approvedAt
 * @property {number} expiresAt
 * @property {string} priceLabel
 * @property {string} requestedPlanId
 * @property {string} requestedPlanLabel
 * @property {boolean} discussionRequired
 * @property {Object|null} plan
 */

/**
 * @typedef {Object} Job
 * @property {string} id
 * @property {string} uid
 * @property {string} authType
 * @property {string} filename
 * @property {string} outputFilename
 * @property {string} status - uploaded | queued | peeking | peeked | converting | done | error | cancelled | interrupted
 * @property {string} mode - online
 * @property {number} timestamp
 * @property {number} updatedAt
 * @property {number} percent
 * @property {number} done
 * @property {number} total
 * @property {number} csvSize
 * @property {number} zipSize
 * @property {number} uploadSize
 * @property {number} totalSize
 * @property {number} threads
 * @property {boolean} hasCsv
 * @property {boolean} hasZip
 * @property {string[]} errors
 * @property {string[]} columns
 * @property {string[]} variants
 * @property {string[]} allZips
 * @property {string|null} sourceJobId
 * @property {string|null} runId
 * @property {string[]} files
 * @property {CorrectionMeta|null} correctionMeta
 * @property {Object[]} spatialFilters
 * @property {number} distanceThreshold
 * @property {string} uploadName
 * @property {string} jobType - conversion | correction
 */

/**
 * @typedef {Object} CorrectionMeta
 * @property {string|null} sourceBucket
 * @property {string} sourceStorageName
 * @property {string} sourceDisplayName
 * @property {string} sourceJobId
 * @property {string} sourceArchiveName
 * @property {string} sourceArchiveStorageName
 * @property {string} parentProcessedStorageName
 * @property {string} variableHeader
 * @property {string} moduleId
 * @property {string} moduleLabel
 * @property {string} frequency
 * @property {string} outputPrefix
 * @property {Object[]} aggregations
 */

/**
 * @typedef {Object} FileInventoryItem
 * @property {string} id
 * @property {string} bucket - uploads | processed | corrected | datasets
 * @property {string} kind
 * @property {string} storageName
 * @property {string} filename
 * @property {string} outputFilename
 * @property {string} sourceFilename
 * @property {string} archiveStorageName
 * @property {string} archiveFilename
 * @property {string} status
 * @property {number} percent
 * @property {number} timestamp
 * @property {number} updatedAt
 * @property {number} size
 * @property {number} zipSize
 * @property {number} csvSize
 * @property {number} totalSize
 * @property {boolean} hasZip
 * @property {boolean} hasCsv
 * @property {string|null} runId
 * @property {Object[]} allZips
 * @property {string|null} relatedJobId
 * @property {string[]} files
 * @property {CorrectionMeta|null} correctionMeta
 * @property {string} downloadUrl
 * @property {string|null} previewUrl
 * @property {string} deleteUrl
 */

// ── API Base URL ─────────────────────────────────────────────────────────
const CLOUD_API = "";           // empty = same origin
const APP_VERSION = "20260521-01";
const APP_PROFILE_STORAGE_KEY = "atmonexus_pending_profile";
const THEME_STORAGE_KEY = "atmonexus_theme";
const QUOTA_LIMIT = 10 * 1024 * 1024 * 1024; // 10 GB

let API_BASE = CLOUD_API;
let jobId = null;
let selectedFiles = []; // Changed from selectedFile to support multiple archives
let selectedRemoteArchive = null;  // kept for compat — single selection
let selectedRemoteArchives = [];   // multi-selection array

let currentUser = null;
let localSocket = null;
let jobsPollTimer = null;
let joinedJobRooms = new Set();
let dashboardJobs = {};
let fileInventory = [];
let userProfile = null;
let profileApiAvailable = null;
let setupWizardIndex = 0;
let currentTheme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
let storageQuotaUsed = 0;
let userPolicy = {
  status: "ACTIVE",
  role: "user",
  subscription: "NONE",
  storageLimit: 0,
  threadLimit: 0,
  allowedSources: ["upload"],
  sourceLimits: {},
  membership: {
    state: "NONE",
    isActive: false,
    canProcess: false,
    needsSelection: true,
    isPending: false,
    planId: "",
    label: "No active membership",
    requestId: "",
    requestedAt: 0,
    approvedAt: 0,
    expiresAt: 0,
    priceLabel: "",
    requestedPlanId: "",
    requestedPlanLabel: "",
    discussionRequired: false,
  },
};

let spatialFilters = [];
let distanceThreshold = 50;

// Region selection for the next conversion. `spatialFilters`/`distanceThreshold`
// above are kept as the POINTS-mode source of truth so nothing that already
// reads them has to change; buildRegionPayload() folds them in at submit time.
let regionMode = "all";
let regionBbox = { north: null, south: null, east: null, west: null };
let regionGridStepDeg = null;
let uploadedRegion = null; // { regionId, info } from POST /api/region/upload
let datasetGrid = null;    // grid summary from the last peek, or null

// ── DOM refs ──────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const cardPerf = $("cardPerf");
const threadRange = $("threadRange");
const threadVal = $("threadVal");
const btnCleanup = $("btnCleanup");
const cardUpload = $("cardUpload");

const localStatus = $("localStatus");

const dropZone = $("dropZone");
const fileInput = $("fileInput");
const fileChosen = $("fileChosen");
const fcName = $("fcName");
const fcSize = $("fcSize");
const fcClear = $("fcClear");
const dzLimit = $("dzLimit");
const btnPeek = $("btnPeek");
const uploadProgress = $("uploadProgress");
const uploadBar = $("uploadBar");
const uploadPctText = $("uploadPctText");
const btnLoadArchives = $("btnLoadArchives");
const homeArchiveList = $("homeArchiveList");

const cardPeek = $("cardPeek");
const cardVariants = $("cardVariants");

const peekBody = $("peekBody");
const variantGrid = $("variantGrid");
const selCount = $("selCount");
const btnSelAll = $("btnSelAll");
const btnSelNone = $("btnSelNone");
const btnConvert = $("btnConvert");
const convertSpinner = $("convertSpinner");
const outputNameInput = $("outputNameInput");

const toastWrap = $("toastWrap");
const navLinks = document.querySelectorAll(".nav-link");
const pages = document.querySelectorAll(".page-content");

// New elements
const trackBanner = $("trackBanner");
const trackBannerSub = $("trackBannerSub");
const cardConvStarted = $("cardConvStarted");
const btnGoToRequests = $("btnGoToRequests");

// Requests page
const globalJobFeed = $("globalJobFeed");
const reqEmpty = $("reqEmpty");
const quotaText = $("quotaText");
const quotaBar = $("quotaBar");

// Files page
const fmFileGrid = $("fmFileGrid");
const fmEmpty = $("fmEmpty");
const fmQuotaText = $("fmQuotaText");
const fmQuotaBar = $("fmQuotaBar");
const csvPreviewOverlay = $("csvPreviewOverlay");
const csvPreviewFile = $("csvPreviewFile");
const csvPreviewMeta = $("csvPreviewMeta");
const csvPreviewNote = $("csvPreviewNote");
const csvPreviewTableWrap = $("csvPreviewTableWrap");
const csvPreviewClose = $("csvPreviewClose");
const accName = $("accName");
const accEmail = $("accEmail");
const accSummary = $("accSummary");
const accBackgroundBadge = $("accBackgroundBadge");
const accModeBadge = $("accModeBadge");
const accSubscriptionBadge = $("accSubscriptionBadge");
const accStorageBadge = $("accStorageBadge");
const accThreadLimitBadge = $("accThreadLimitBadge");
const accMembershipStateBadge = $("accMembershipStateBadge");
const accMembershipPlanCopy = $("accMembershipPlanCopy");
const accMembershipExpiryValue = $("accMembershipExpiryValue");
const accMembershipExpiryRow = $("accMembershipExpiryRow");
const accMembershipNote = $("accMembershipNote");
const btnOpenMembershipGateway = $("btnOpenMembershipGateway");
const accProfileForm = $("accProfileForm");
const accFirstName = $("accFirstName");
const accLastName = $("accLastName");
const accProfileEmail = $("accProfileEmail");
const accPhone = $("accPhone");
const accOrganization = $("accOrganization");
const accBackground = $("accBackground");
const accPurpose = $("accPurpose");
const accSaveStatus = $("accSaveStatus");
const btnSaveProfile = $("btnSaveProfile");
const profileViewMode = $("profileViewMode");
const btnEditProfile = $("btnEditProfile");
const btnResetPassView = $("btnResetPassView");
const pvName = $("pvName");
const pvEmail = $("pvEmail");
const pvPhone = $("pvPhone");
const pvOrganization = $("pvOrganization");
const pvBackground = $("pvBackground");
const pvPurpose = $("pvPurpose");
const threadPolicyMeta = $("threadPolicyMeta");
const workspaceModeSummary = $("workspaceModeSummary");
const workspaceModeDetail = $("workspaceModeDetail");
const themeLight = $("themeLight");
const themeDark = $("themeDark");
const workspaceThemeDetail = $("workspaceThemeDetail");
const setupWizardOverlay = $("setupWizardOverlay");
const setupWizardHeading = $("setupWizardHeading");
const setupWizardSub = $("setupWizardSub");
const setupWizardNotice = $("setupWizardNotice");
const setupWizardPrev = $("setupWizardPrev");
const setupWizardNext = $("setupWizardNext");
const setupWizardSubmit = $("setupWizardSubmit");
const setupWizardSignOut = $("setupWizardSignOut");
const setupWizardProgress = $("setupWizardProgress");
const setupFirstName = $("setupFirstName");
const setupLastName = $("setupLastName");
const setupPhone = $("setupPhone");
const setupBackground = $("setupBackground");
const setupPurpose = $("setupPurpose");

// ── Wizard Logic ─────────────────────────────────────────────────────────
/**
 * Named step ids for the home wizard, in DOM order.
 *
 * Numeric indices were used directly in goTo()/validate()/onStepChange, which
 * works right up until a step is inserted — at which point every literal is off
 * by one, silently, in three different files. The ERA5 source step inserts one
 * ahead of "upload", so names go in now.
 */
// The two data sources share this wizard and diverge after "source":
//   upload → upload, variables, outputs, region, review
//   era5   → era5, region, review
// "variables" and "outputs" describe an uploaded archive's contents, which an
// ERA5 request does not have — its variables are chosen from the CDS catalog on
// the era5 step instead. Both paths rejoin at "region" and "review".
const HOME_STEP_IDS = ["source", "upload", "era5", "cmip6", "esgf", "aws", "variables", "outputs", "region", "review"];

// Which source the user picked on the first step. Drives step skipping and
// which endpoint the Convert button posts to. Starts null — nothing is
// pre-selected, so the user makes a deliberate choice before the wizard will
// advance past the source step.
let selectedSource = null;

/**
 * Whether a home-wizard step applies to the currently selected source.
 *
 * A named top-level function rather than an inline config closure so the
 * navigation rules can be tested directly — an off-by-one here strands the
 * user on a blank step with a dead Next arrow.
 */
function homeStepEnabled(step) {
  if (step === "upload" || step === "variables" || step === "outputs") {
    return selectedSource === "upload";
  }
  if (step === "era5") return selectedSource === "era5";
  if (step === "cmip6") return selectedSource === "cmip6";
  if (step === "esgf") return selectedSource === "esgf";
  if (step === "aws") return selectedSource === "aws";
  return true;
}

/**
 * A curated slice of the ERA5 catalog, not the whole thing.
 *
 * CDS publishes hundreds of variables; listing them all would make this step
 * unusable and most are irrelevant to the researchers this tool serves. Names
 * are the exact CDS API identifiers — they are sent verbatim, so a typo here
 * surfaces as a CDS rejection after a queue wait, not as a local error.
 */
const ERA5_SINGLE_LEVEL_VARS = [
  { id: "2m_temperature", label: "2m Temperature" },
  { id: "2m_dewpoint_temperature", label: "2m Dewpoint" },
  { id: "total_precipitation", label: "Total Precipitation" },
  { id: "mean_sea_level_pressure", label: "Mean Sea Level Pressure" },
  { id: "surface_pressure", label: "Surface Pressure" },
  { id: "10m_u_component_of_wind", label: "10m U Wind" },
  { id: "10m_v_component_of_wind", label: "10m V Wind" },
  { id: "total_cloud_cover", label: "Total Cloud Cover" },
  { id: "surface_solar_radiation_downwards", label: "Surface Solar Radiation" },
  { id: "snowfall", label: "Snowfall" },
  { id: "evaporation", label: "Evaporation" },
  { id: "sea_surface_temperature", label: "Sea Surface Temperature" },
  { id: "skin_temperature", label: "Skin Temperature" },
  { id: "soil_temperature_level_1", label: "Soil Temperature L1" },
  { id: "volumetric_soil_water_layer_1", label: "Soil Moisture L1" },
];

const ERA5_PRESSURE_LEVEL_VARS = [
  { id: "temperature", label: "Temperature" },
  { id: "geopotential", label: "Geopotential" },
  { id: "u_component_of_wind", label: "U Wind" },
  { id: "v_component_of_wind", label: "V Wind" },
  { id: "relative_humidity", label: "Relative Humidity" },
  { id: "specific_humidity", label: "Specific Humidity" },
  { id: "vertical_velocity", label: "Vertical Velocity" },
];

// The standard ERA5 pressure levels, in hPa.
const ERA5_PRESSURE_LEVELS = [
  1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100, 70, 50, 30, 20, 10,
];

class Wizard {
  constructor(config) {
    this.id = config.id;
    this.container = document.getElementById(config.id);
    this.steps = this.container.querySelectorAll(".wizard-step");
    this.titleEl = document.getElementById(config.titleId);
    this.btnPrev = document.getElementById(config.btnPrev);
    this.btnNext = document.getElementById(config.btnNext);
    // Optional explicit "Next" button (a real <button>, not just an arrow). It
    // shares next()'s behaviour and updateUI()'s enable/disable logic, so the
    // two controls can never disagree about whether advancing is allowed.
    this.btnNextCta = config.btnNextCta ? document.getElementById(config.btnNextCta) : null;
    this.titles = config.titles || [];
    this.stepIds = config.stepIds || [];
    this.currentIndex = 0;
    this.onStepChange = config.onStepChange || (() => { });
    this.validate = config.validate || (() => true);
    // Steps that do not apply to the current selection are stepped OVER rather
    // than removed, so indices, titles and the step markup all stay stable.
    // The upload and ERA5 flows diverge after the source step and rejoin at
    // the region step; this is what lets them share one wizard.
    this.isEnabled = config.isEnabled || (() => true);

    this.init();
  }

  /**
   * First enabled step at or after `from`, walking in `direction`.
   * Returns -1 when there is none, which is how next()/prev() and updateUI()
   * decide whether an arrow is live.
   */
  seek(from, direction) {
    for (let i = from; i >= 0 && i < this.steps.length; i += direction) {
      if (this.isEnabled(this.idAt(i), i)) return i;
    }
    return -1;
  }

  init() {
    if (this.btnPrev) this.btnPrev.addEventListener("click", () => this.prev());
    if (this.btnNext) this.btnNext.addEventListener("click", () => this.next());
    if (this.btnNextCta) this.btnNextCta.addEventListener("click", () => this.next());
    this.updateUI();
    this.onStepChange(this.idAt(this.currentIndex), this.currentIndex);
  }

  /** Resolve a step name or index to an index. Returns -1 for an unknown name. */
  indexOf(step) {
    if (typeof step === "number") return step;
    return this.stepIds.indexOf(step);
  }

  /** Name of the step at `index`, or the index itself when unnamed. */
  idAt(index) {
    return this.stepIds[index] ?? index;
  }

  get currentId() {
    return this.idAt(this.currentIndex);
  }

  goTo(step) {
    const index = this.indexOf(step);
    if (index < 0 || index >= this.steps.length) return;

    // Deactivate current
    this.steps[this.currentIndex].classList.remove("active");
    const numEls = this.container.querySelectorAll(".step-num");
    if (numEls[this.currentIndex]) numEls[this.currentIndex].classList.remove("current");

    this.currentIndex = index;

    // Activate new
    this.steps[this.currentIndex].classList.add("active");
    if (numEls[this.currentIndex]) numEls[this.currentIndex].classList.add("current");

    this.updateUI();
    // Handlers receive the NAME, so they keep working when steps are inserted.
    this.onStepChange(this.idAt(this.currentIndex), this.currentIndex);
  }

  next() {
    const target = this.seek(this.currentIndex + 1, 1);
    if (target !== -1 && this.validate(this.currentId, this.currentIndex)) {
      this.goTo(target);
    }
  }

  prev() {
    const target = this.seek(this.currentIndex - 1, -1);
    if (target !== -1) this.goTo(target);
  }

  updateUI() {
    if (!this.container) return;

    // Update Title
    if (this.titleEl && this.titles[this.currentIndex]) {
      this.titleEl.textContent = this.titles[this.currentIndex];
    }

    // Update Arrows. "Is there a step either side" is asked of seek(), not of
    // the raw index, so a skipped trailing step does not leave Next live with
    // nowhere to go.
    const hasPrev = this.seek(this.currentIndex - 1, -1) !== -1;
    const hasNext = this.seek(this.currentIndex + 1, 1) !== -1;

    if (this.btnPrev) {
      this.btnPrev.classList.toggle("disabled", !hasPrev);
    }

    const isValid = this.validate(this.currentId, this.currentIndex);

    if (this.btnNext) {
      this.btnNext.classList.toggle("disabled", !hasNext || !isValid);
      this.btnNext.classList.toggle("active", isValid && hasNext);
    }

    // The explicit Next button: disabled until the step is valid, hidden on the
    // final step where there is nowhere left to advance (the step has its own
    // submit action). It advances the same path as the arrow.
    if (this.btnNextCta) {
      this.btnNextCta.style.display = hasNext ? "" : "none";
      this.btnNextCta.disabled = !hasNext || !isValid;
    }

    // Update numbers (mark previous as valid)
    this.container.querySelectorAll(".step-num").forEach((num, idx) => {
      if (idx < this.currentIndex) num.classList.add("valid");
      else num.classList.remove("valid");
    });
  }
}

let homeWizard;

// ── Routing Module ───────────────────────────────────────────────────────
const ROUTE_MAP = {
  "/dashboard": "pageHome",
  "/dashboard.html": "pageHome",
  "/home": "pageHome",
  "/requests": "pageRequests",
  "/files": "pageFiles",
  "/corrections": "pageCorrections",
  "/settings": "pageCredentials",
  "/credentials": "pageCredentials",
  "/unit-registry": "pageUnitRegistry",
  "/correction-engine": "pageCorrectionEngine",
  "/account": "pageAccount",
  "/profile": "pageAccount",
  "/about": "pageAbout"
};

function handleRouting(path) {
  const normalizedPath = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  const pageId = ROUTE_MAP[normalizedPath] || ROUTE_MAP["/dashboard"];
  
  // Toggle Page Visibility
  pages.forEach(p => {
      p.classList.toggle("active", p.id === pageId);
  });

  // Highlight Nav Links
  navLinks.forEach(l => {
      const linkPage = l.dataset.page;
      if (linkPage === pageId) l.classList.add("active");
      else l.classList.remove("active");
  });



  if (pageId === "pageFiles" && currentUser) {
    loadFileManager();
  }
  if (pageId === "pageRequests" && currentUser) {
    refreshJobs({ quiet: true });
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}



function navigateTo(pageId, path) {
  if (window.location.pathname === path) return;
  window.history.pushState({ pageId }, "", path);
  handleRouting(path);
}

/** Open Settings and select the Credentials tab — used by the ERA5 token prompt. */
function openCredentialsSettings() {
  navigateTo("pageCredentials", "/credentials");
}
window.openCredentialsSettings = openCredentialsSettings;

window.addEventListener("popstate", () => handleRouting(window.location.pathname));

navLinks.forEach(link => {
  link.addEventListener("click", e => {
    const pageId = link.dataset.page;
    if (!pageId) return; // avatar btn and other non-page nav-links
    e.preventDefault();
    const path = "/" + pageId.replace("page", "").toLowerCase();
    const finalPath = path === "/home" ? "/dashboard" : path;
    navigateTo(pageId, finalPath);
  });
});

// Track Banner click → go to Requests
if (trackBanner) {
  trackBanner.addEventListener("click", () => navigateTo("pageRequests", "/requests"));
}

// "Track Your Progress" button on confirmation card
if (btnGoToRequests) {
  btnGoToRequests.addEventListener("click", () => {
    cardConvStarted.classList.add("hidden");
    navigateTo("pageRequests", "/requests");
  });
}

// ── Utilities ─────────────────────────────────────────────────────────────

const FOCUSABLE_SELECTORS = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Trap keyboard focus inside `container`. Returns a cleanup function. */
function trapFocus(container) {
  if (!container) return () => {};
  const getFocusable = () => [...container.querySelectorAll(FOCUSABLE_SELECTORS)].filter(el => !el.closest("[hidden]"));
  const first = getFocusable()[0];
  if (first) first.focus();
  function onKeydown(e) {
    if (e.key !== "Tab") return;
    const els = getFocusable();
    if (!els.length) { e.preventDefault(); return; }
    const firstEl = els[0], lastEl = els[els.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
    } else {
      if (document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
    }
  }
  container.addEventListener("keydown", onKeydown);
  return () => container.removeEventListener("keydown", onKeydown);
}
window.trapFocus = trapFocus;

function fmtSize(bytes) {
  if (!bytes || bytes === 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function defaultOutputName(sourceName = "output.zip") {
  const base = String(sourceName || "output").replace(/\.[^/.]+$/, "").trim();
  return `${base || "output"}.csv`;
}

function normalizeOutputName(value, fallbackSourceName = "output.zip") {
  const candidate = String(value || "").trim();
  const base = (candidate || defaultOutputName(fallbackSourceName))
    .replace(/[\\/]+/g, "_")
    .replace(/["'`<>]+/g, "_")
    .replace(/\.[^/.]+$/, "")
    .trim();
  return `${base || "output"}.csv`;
}

function setSuggestedOutputName(sourceName) {
  if (!outputNameInput) return;
  outputNameInput.value = defaultOutputName(sourceName);
}

function getJobDisplayName(job, view = "requests") {
  if (!job) return "Untitled Job";
  if (job.jobType === "correction") {
    return job.correctionMeta?.moduleLabel || "Correction Pipeline";
  }
  if (view === "processed") {
    return job.outputFilename || defaultOutputName(job.filename);
  }
  if (view === "requests" && job.status !== "uploaded") {
    return job.outputFilename || defaultOutputName(job.filename);
  }
  return job.filename || "Untitled Job";
}

function ts() {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

// ── Toast ─────────────────────────────────────────────────────────────────
function toast(msg, type = "info", dur = 4000) {
  const el = document.createElement("div");
  el.className = "toast";
  el.style.borderLeft = `4px solid var(--${type === "error" ? "error" : type === "warn" ? "warn" : type === "success" ? "success" : "accent"})`;
  el.textContent = msg;
  toastWrap.appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 400); }, dur);
}

window.toast = toast;

function getJobList() {
  return Object.values(dashboardJobs).sort((a, b) => (b.updatedAt || b.timestamp || 0) - (a.updatedAt || a.timestamp || 0));
}

function getFileInventoryList() {
  return [...fileInventory].sort((a, b) => (b.updatedAt || b.timestamp || 0) - (a.updatedAt || a.timestamp || 0));
}

function getFileInventoryItem(id) {
  return fileInventory.find((file) => file.id === id) || null;
}

function setJobStore(jobs, { refresh = true } = {}) {
  dashboardJobs = {};
  jobs.forEach(job => {
    if (job && job.id) dashboardJobs[job.id] = job;
  });
  if (refresh) refreshJobViews();
}

function setFileInventory(files, { refresh = true } = {}) {
  fileInventory = Array.isArray(files) ? files.filter((file) => file && file.id) : [];
  if (refresh) refreshJobViews();
}

function setStorageQuota(quota = {}) {
  storageQuotaUsed = Number.isFinite(quota.used) ? quota.used : calculateQuotaBytesFromInventory(fileInventory);
  storageQuotaLimit = Number.isFinite(quota.limit) && quota.limit >= 0 ? quota.limit : QUOTA_LIMIT;
}

function buildMembershipGatewayUrl() {
  const nextPath = encodeURIComponent("/dashboard");
  return `/membership?next=${nextPath}`;
}

function normalizeMembershipPolicy(membership = {}) {
  return {
    state: String(membership.state || userPolicy.membership?.state || "NONE").toUpperCase(),
    isActive: Boolean(membership.isActive),
    canProcess: Boolean(membership.canProcess),
    needsSelection: Boolean(membership.needsSelection),
    isPending: Boolean(membership.isPending),
    planId: String(membership.planId || userPolicy.membership?.planId || "").toUpperCase(),
    label: String(membership.label || userPolicy.membership?.label || "No active membership").trim() || "No active membership",
    requestId: String(membership.requestId || userPolicy.membership?.requestId || "").trim(),
    requestedAt: Number(membership.requestedAt || userPolicy.membership?.requestedAt || 0),
    approvedAt: Number(membership.approvedAt || userPolicy.membership?.approvedAt || 0),
    expiresAt: Number(membership.expiresAt || userPolicy.membership?.expiresAt || 0),
    priceLabel: String(membership.priceLabel || userPolicy.membership?.priceLabel || "").trim(),
    requestedPlanId: String(membership.requestedPlanId || userPolicy.membership?.requestedPlanId || "").toUpperCase(),
    requestedPlanLabel: String(membership.requestedPlanLabel || userPolicy.membership?.requestedPlanLabel || "").trim(),
    discussionRequired: Boolean(membership.discussionRequired),
    plan: membership.plan || userPolicy.membership?.plan || null,
  };
}

function normalizeUserPolicy(policy = {}) {
  const parsedStorageLimit = Number(policy.storageLimit);
  const parsedUploadLimit = Number(policy.uploadLimit);
  const parsedThreadLimit = Number(policy.threadLimit);
  const normalizedMembership = normalizeMembershipPolicy(policy.membership || {});

  return {
    status: String(policy.status || userPolicy.status || "ACTIVE").toUpperCase(),
    role: String(policy.role || userPolicy.role || "user").toLowerCase(),
    subscription: String(policy.subscription || normalizedMembership.planId || userPolicy.subscription || "NONE").toUpperCase(),
    storageLimit: Number.isFinite(parsedStorageLimit) && parsedStorageLimit >= 0
      ? Math.round(parsedStorageLimit)
      : userPolicy.storageLimit || QUOTA_LIMIT,
    // Per-upload cap, distinct from the account total. Server-enforced; carried
    // here only so the drop zone can state the real number instead of a
    // hardcoded one that was wrong on every tier.
    uploadLimit: Number.isFinite(parsedUploadLimit) && parsedUploadLimit >= 0
      ? Math.round(parsedUploadLimit)
      : userPolicy.uploadLimit || 0,
    threadLimit: Number.isFinite(parsedThreadLimit) && parsedThreadLimit >= 0
      ? Math.max(0, Math.min(32, Math.round(parsedThreadLimit)))
      : userPolicy.threadLimit || 0,
    allowedSources: Array.isArray(policy.allowedSources) && policy.allowedSources.length
      ? policy.allowedSources
      : userPolicy.allowedSources || ["upload"],
    sourceLimits: policy.sourceLimits && typeof policy.sourceLimits === "object"
      ? policy.sourceLimits
      : userPolicy.sourceLimits || {},
    membership: normalizedMembership,
  };
}

/**
 * State the real per-upload cap on the drop zone.
 *
 * This used to read a hardcoded "3GB_UPLOAD_LIMIT", which matched no plan the
 * server actually enforced — a user on the free tier was told 3 GB and rejected
 * at 500 MB. The number now comes from the same policy the server enforces.
 */
function renderUploadLimitHint() {
  if (!dzLimit) return;
  const bytes = Number(userPolicy.uploadLimit);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    // No membership: uploads are refused entirely, so promising a size would
    // be misleading.
    dzLimit.textContent = "[ MEMBERSHIP_REQUIRED ]";
    return;
  }
  const gb = bytes / (1024 ** 3);
  const label = gb >= 1
    ? `${Number.isInteger(gb) ? gb : gb.toFixed(1)}GB`
    : `${Math.round(bytes / (1024 ** 2))}MB`;
  dzLimit.textContent = `[ ${label}_UPLOAD_LIMIT ]`;
}

function updateMembershipAccessUi() {
  const canProcess = Boolean(userPolicy.membership?.canProcess);
  const hasSelection = !userPolicy.membership?.needsSelection;

  // The cap moves with the plan, so refresh it whenever membership state does.
  renderUploadLimitHint();

  if (threadRange) threadRange.disabled = !canProcess;
  if (btnLoadArchives) btnLoadArchives.disabled = !canProcess;
  if (btnCleanup) btnCleanup.disabled = !canProcess;

  if (!canProcess) {
    if (btnPeek) btnPeek.disabled = true;
    if (btnConvert) btnConvert.disabled = true;
  }

  if (btnOpenMembershipGateway) {
    btnOpenMembershipGateway.setAttribute("href", buildMembershipGatewayUrl());
    btnOpenMembershipGateway.textContent = canProcess
      ? "VIEW_PUBLIC_MEMBERSHIPS"
      : hasSelection
        ? "OPEN_APPROVAL_GATEWAY"
        : "CHOOSE_MEMBERSHIP";
  }

  if (localStatus && !canProcess) {
    if (userPolicy.membership?.isPending) {
      localStatus.textContent = "Your membership request is pending admin approval. Processing stays locked until activation.";
    } else if (String(userPolicy.membership?.state || "").toUpperCase() === "EXPIRED") {
      localStatus.textContent = "Your membership expired. Renew from the membership gateway to unlock processing again.";
    } else {
      localStatus.textContent = "Choose a membership from the public gateway to unlock secure archive processing.";
    }
  }
}

function hasWorkspaceMembershipAccess() {
  return Boolean(userPolicy.membership?.canProcess);
}

function renderThreadPolicyState() {
  if (!threadRange || !threadVal) return;

  if (!userPolicy.membership?.canProcess) {
    threadRange.max = "1";
    threadRange.value = "1";
    threadVal.textContent = "[ LOCKED ]";
    threadVal.style.color = "var(--warn)";
    if (threadPolicyMeta) {
      const membershipState = String(userPolicy.membership?.state || "NONE").toUpperCase();
      threadPolicyMeta.textContent = membershipState === "PENDING"
        ? "Processing threads will unlock after admin approves your membership request."
        : membershipState === "EXPIRED"
          ? "Your last membership expired. Renew access to unlock processing threads again."
          : "Choose an active membership to unlock server processing threads.";
    }
    return;
  }

  const maxThreads = Math.max(1, Number(userPolicy.threadLimit) || 1);
  threadRange.max = String(maxThreads);

  const nextValue = Math.min(maxThreads, Math.max(1, parseInt(threadRange.value, 10) || maxThreads));
  threadRange.value = String(nextValue);
  threadVal.textContent = `[ ${nextValue} ]`;
  threadVal.style.color = nextValue > Math.max(8, Math.ceil(maxThreads * 0.75)) ? "var(--warn)" : "var(--success)";

  if (threadPolicyMeta) {
    threadPolicyMeta.textContent = `Server policy allows up to ${maxThreads} processing thread${maxThreads === 1 ? "" : "s"} for this account.`;
  }
}

function renderUserPolicy() {
  const membership = userPolicy.membership || {};
  if (accSubscriptionBadge) {
    accSubscriptionBadge.textContent = membership.label || userPolicy.subscription || "None";
  }
  if (accStorageBadge) {
    accStorageBadge.textContent = userPolicy.storageLimit > 0
      ? `${fmtSize(getEffectiveQuotaBytes())} / ${fmtSize(userPolicy.storageLimit)}`
      : "Locked";
  }
  if (accThreadLimitBadge) {
    accThreadLimitBadge.textContent = userPolicy.threadLimit > 0
      ? String(userPolicy.threadLimit)
      : "Locked";
  }
  if (accMembershipStateBadge) {
    const stateLabel = membership.isActive ? "Active" : membership.isPending ? "Pending" : String(membership.state || "").toUpperCase() === "EXPIRED" ? "Expired" : "Inactive";
    accMembershipStateBadge.className = `badge ${membership.isActive ? "badge-green" : membership.isPending ? "badge-orange" : stateLabel === "Expired" ? "badge-red" : "badge-ghost"}`;
    accMembershipStateBadge.textContent = stateLabel;
  }
  if (accMembershipPlanCopy) {
    const planName = membership.label || "No plan";
    const allowanceParts = [];
    if (userPolicy.storageLimit > 0) allowanceParts.push(`${fmtSize(userPolicy.storageLimit)} storage`);
    if (userPolicy.threadLimit > 0) allowanceParts.push(`${userPolicy.threadLimit} thread${userPolicy.threadLimit === 1 ? "" : "s"}`);
    accMembershipPlanCopy.textContent = allowanceParts.length
      ? `${planName} · ${allowanceParts.join(", ")}`
      : planName;
  }
  if (accMembershipExpiryValue) {
    const hasExpiry = !!membership.expiresAt;
    accMembershipExpiryValue.textContent = hasExpiry ? formatProfileDate(membership.expiresAt) : "—";
    if (accMembershipExpiryRow) accMembershipExpiryRow.style.display = hasExpiry ? "" : "none";
  }
  if (accMembershipNote) {
    if (membership.isPending) {
      accMembershipNote.textContent = "Pending admin approval.";
      accMembershipNote.style.display = "";
    } else if (String(membership.state || "").toUpperCase() === "EXPIRED") {
      accMembershipNote.textContent = "Expired. Renew to restore processing.";
      accMembershipNote.style.display = "";
    } else {
      accMembershipNote.style.display = "none";
    }
  }
  updateMembershipAccessUi();
  renderThreadPolicyState();
  renderSourceSelection();
}

function applyUserPolicy(policy = {}) {
  userPolicy = normalizeUserPolicy(policy);
  storageQuotaLimit = Number.isFinite(userPolicy.storageLimit) ? userPolicy.storageLimit : QUOTA_LIMIT;
  renderUserPolicy();
}

function upsertJob(job) {
  if (!job || !job.id) return;
  dashboardJobs[job.id] = { ...(dashboardJobs[job.id] || {}), ...job };
  refreshJobViews();
}

function removeJobFromStore(id) {
  if (!id || !dashboardJobs[id]) return;
  delete dashboardJobs[id];
  refreshJobViews();
}

function refreshJobViews() {
  // Skip re-render if a confirmation modal is open (prevents dismiss)
  const confirmModal = document.getElementById("modalOverlay");
  const systemConfirmModal = document.getElementById("confirmOverlay");
  const previewModal = document.getElementById("csvPreviewOverlay");
  if (
    (confirmModal && !confirmModal.classList.contains("hidden")) ||
    (systemConfirmModal && !systemConfirmModal.classList.contains("hidden")) ||
    (previewModal && !previewModal.classList.contains("hidden"))
  ) return;

  renderDashboard(dashboardJobs);
  updateTrackBanner(dashboardJobs);
  // M-24: Only renderFileManager if Files tab is visible
  const filesTab = document.querySelector("[data-tab='files']");
  if (filesTab && filesTab.classList.contains("active")) {
    renderFileManager();
  }
}

function getReusableArchives() {
  const result = [];
  for (const job of getJobList()) {
    if (job.sourceJobId) continue;
    if (["queued", "peeking", "converting"].includes(job.status)) continue;
    const hasUpload = job.hasZip || (job.uploadSize > 0) || (Array.isArray(job.allZips) && job.allZips.length > 0);
    if (!hasUpload) continue;

    // Multi-file uploads: show each individual ZIP as its own selectable entry
    const zips = Array.isArray(job.allZips) && job.allZips.length > 1 ? job.allZips : null;
    if (zips) {
      zips.forEach((z, i) => {
        // Try to get individual file size from zipFiles[] stored sizes
        const fileSize = (Array.isArray(job.zipFiles) && job.zipFiles[i]?.size)
          ? job.zipFiles[i].size
          : Math.round((job.uploadSize || job.zipSize || 0) / zips.length);
        result.push({
          ...job,
          id: `${job.id}:${i}`,        // synthetic id — parsed by /api/reuse-batch
          filename: z.name || `Archive ${i + 1}`,
          uploadSize: fileSize,
          zipSize: fileSize,
        });
      });
    } else {
      result.push(job);
    }
  }
  return result;
}


function applySelectedRemoteArchives(archives) {
  if (!archives || !archives.length) return;
  if (!hasWorkspaceMembershipAccess()) {
    toast("Activate a membership before reusing server archives.", "warn");
    return;
  }
  selectedRemoteArchives = archives;
  selectedRemoteArchive = archives[0]; // keep compat
  selectedFiles = [];
  jobId = archives[0].id;

  const label = archives.length === 1
    ? archives[0].filename || "Server Archive.zip"
    : `Batch: ${archives[0].filename} (+${archives.length - 1} more)`;
  const totalSize = archives.reduce((s, a) => s + (a.zipSize || a.uploadSize || 0), 0);

  fcName.textContent = label;
  fcSize.textContent = `${fmtSize(totalSize)} · server archive${archives.length > 1 ? ` · ${archives.length} files` : ""}`;
  fileChosen.classList.remove("hidden");
  dropZone.classList.add("hidden");
  if (homeArchiveList) homeArchiveList.classList.add("hidden");
  setSuggestedOutputName(archives[0].filename || "output.zip");
  btnPeek.disabled = false;
  addLog(`SELECTED ${archives.length} SAVED ARCHIVE(S)`, "info");
}

function selectRemoteArchive(archive) {
  applySelectedRemoteArchives(archive ? [archive] : []);
}

function renderHomeArchiveList() {
  if (!homeArchiveList) return;

  const archives = getReusableArchives();
  if (!archives.length) {
    homeArchiveList.innerHTML = `
      <div style="padding: 16px 18px; color: var(--text-3); font-size: 0.82rem;">
        No reusable IMDAA archives found yet.
      </div>
    `;
    homeArchiveList.classList.remove("hidden");
    return;
  }

  homeArchiveList.innerHTML = `
    <div style="font-size: 0.7rem; font-weight: 800; color: var(--fg-dark); letter-spacing: 1px; padding: 10px 16px 6px; border-bottom: 1px solid var(--glass-border); flex-shrink: 0;">
      SELECT ARCHIVES (multiple allowed)
    </div>
    <div style="flex: 1; overflow-y: auto;">
      ${archives.map(archive => `
      <label class="my-file-item" data-id="${archive.id}" style="padding: 10px 16px; border-bottom: 1px solid var(--glass-border); display: flex; align-items: center; gap: 12px; cursor: pointer; transition: background 0.2s ease;">
        <input type="checkbox" class="archive-checkbox" data-id="${archive.id}"
          style="width:18px; height:18px; accent-color:var(--accent); cursor:pointer; flex-shrink:0;">
        <div style="width: 32px; height: 32px; background: hsla(32, 100%, 60%, 0.1); border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 1rem; flex-shrink:0;">📦</div>
        <div style="flex: 1; min-width:0;">
          <div style="font-size: 0.82rem; font-weight: 700; color: var(--fg); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(archive.filename || "Uploaded Archive.zip")}</div>
          <div style="font-size: 0.68rem; color: var(--text-3); font-weight: 500;">
            ${fmtSize(archive.zipSize || archive.uploadSize || 0)} · ${new Date(archive.updatedAt || archive.timestamp).toLocaleDateString()} · ${(archive.status || "unknown").toUpperCase()}
          </div>
        </div>
      </label>
      `).join("")}
    </div>
    <div style="padding: 10px 16px; border-top: 1px solid var(--glass-border); flex-shrink: 0; background: var(--glass);">
      <button id="btnUseSelectedArchives" class="btn btn-primary" style="width:100%; justify-content:center; font-size:0.8rem; padding:10px 16px;" disabled>
        ✅ USE SELECTED (0)
      </button>
    </div>
  `;


  homeArchiveList.classList.remove("hidden");

  const confirmBtn = homeArchiveList.querySelector("#btnUseSelectedArchives");
  const checkboxes = homeArchiveList.querySelectorAll(".archive-checkbox");

  const updateConfirmBtn = () => {
    const checked = [...checkboxes].filter(cb => cb.checked);
    confirmBtn.disabled = checked.length === 0;
    confirmBtn.textContent = checked.length === 0
      ? "✅ USE SELECTED (0)"
      : `✅ USE SELECTED (${checked.length})`;
  };

  checkboxes.forEach(cb => cb.addEventListener("change", updateConfirmBtn));

  confirmBtn.addEventListener("click", () => {
    const checked = [...checkboxes].filter(cb => cb.checked);
    if (!checked.length) return;
    const selected = checked.map(cb => archives.find(a => a.id === cb.dataset.id)).filter(Boolean);
    applySelectedRemoteArchives(selected);
  });
}

async function buildAuthHeaders(extra = {}) {
  const headers = new Headers(extra);

  const firebaseUser = firebase?.auth?.().currentUser;
  if (firebaseUser) {
    const token = await firebaseUser.getIdToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }

  return headers;
}

async function apiFetch(url, options = {}) {
  const target = url.startsWith("http") ? url : `${API_BASE}${url}`;
  const headers = await buildAuthHeaders(options.headers || {});
  return fetch(target, { ...options, headers });
}

window.apiFetch = apiFetch;

function sanitizeClientDownloadName(name, fallback = "download.csv") {
  const baseValue = String(name || fallback || "download.csv").trim() || "download.csv";
  const cleaned = baseValue
    .replace(/[\\/]+/g, "_")
    .replace(/["'`<>]+/g, "_")
    .replace(/[\x00-\x1f\x7f]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "download.csv";
}

function resolveDownloadName(response, fallbackName) {
  const fallback = sanitizeClientDownloadName(fallbackName);
  const explicitName = response.headers.get("x-download-filename");
  if (explicitName) {
    return sanitizeClientDownloadName(explicitName, fallback);
  }

  const contentDisposition = response.headers.get("content-disposition") || "";
  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return sanitizeClientDownloadName(decodeURIComponent(utf8Match[1]), fallback);
    } catch {
      return sanitizeClientDownloadName(utf8Match[1], fallback);
    }
  }

  const plainMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
  if (plainMatch?.[1]) {
    return sanitizeClientDownloadName(plainMatch[1], fallback);
  }

  return fallback;
}

async function prepareSaveTarget(requestedName) {
  const safeName = sanitizeClientDownloadName(requestedName);
  const mimeType = safeName.toLowerCase().endsWith(".csv") ? "text/csv" : "application/octet-stream";

  if (window.showSaveFilePicker && window.isSecureContext) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: safeName,
        types: [{
          description: "Download",
          accept: {
            [mimeType]: [safeName.toLowerCase().endsWith(".csv") ? ".csv" : `.${safeName.split(".").pop() || "bin"}`],
          },
        }],
      });
      return { mode: "picker", handle, safeName };
    } catch (err) {
      if (err?.name === "AbortError") {
        throw err;
      }
      console.warn("File picker unavailable, using browser download fallback:", err);
    }
  }

  return { mode: "browser", handle: null, safeName };
}

async function persistBlobWithExactName(blob, requestedName, saveTarget = null) {
  const safeName = sanitizeClientDownloadName(requestedName);
  const mimeType = blob?.type || (safeName.toLowerCase().endsWith(".csv") ? "text/csv" : "application/octet-stream");

  if (saveTarget?.mode === "picker" && saveTarget.handle) {
    try {
      const writable = await saveTarget.handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return safeName;
    } catch (err) {
      console.warn("File picker save failed, using browser download fallback:", err);
    }
  }

  const fileBlob = blob instanceof File ? blob : new File([blob], safeName, { type: mimeType });
  const objectUrl = URL.createObjectURL(fileBlob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = safeName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  return safeName;
}

async function fetchAndSaveFile(url, fallbackName) {
  const saveTarget = await prepareSaveTarget(fallbackName);
  const response = await apiFetch(url);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "Download failed.");
  }

  const blob = await response.blob();
  const resolvedName = resolveDownloadName(response, fallbackName);
  await persistBlobWithExactName(blob, resolvedName, saveTarget);
  return resolvedName;
}

window.resolveDownloadName = resolveDownloadName;
window.prepareSaveTarget = prepareSaveTarget;
window.persistBlobWithExactName = persistBlobWithExactName;
window.fetchAndSaveFile = fetchAndSaveFile;

function formatProfileDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
}

function truncateCopy(value, maxLength = 140) {
  const clean = String(value || "").trim();
  if (!clean) return "";
  return clean.length > maxLength ? `${clean.slice(0, maxLength - 1).trimEnd()}…` : clean;
}

function deriveProfileName(profile = {}, user = currentUser) {
  if (profile?.fullName) return profile.fullName;
  if (user?.displayName) return user.displayName;
  if (user?.email) return user.email.split("@")[0];
  return "Research Profile";
}

function getLocalProfileStorageKey(user = currentUser) {
  if (!user?.uid) return null;
  return `atmonexus_profile_cache_${user.uid}`;
}

function normalizeLocalProfile(profile = {}, user = currentUser) {
  const firstName = String(profile?.firstName || "").trim();
  const lastName = String(profile?.lastName || "").trim();
  const fallbackFullName = [firstName, lastName].filter(Boolean).join(" ").trim();
  return {
    firstName,
    lastName,
    fullName: String(
      profile?.fullName ||
      fallbackFullName ||
      user?.displayName ||
      ""
    ).trim(),
    email: String(profile?.email || user?.email || "").trim(),
    phone: String(profile?.phone || "").trim(),
    organization: String(profile?.organization || "").trim(),
    background: String(profile?.background || "").trim(),
    purpose: String(profile?.purpose || "").trim(),
    createdAt: profile?.createdAt || Date.now(),
    updatedAt: profile?.updatedAt || Date.now(),
  };
}

function shouldUseLocalProfileOnly() {
  // Online-only web app: profiles always sync through the cloud backend.
  return false;
}

function isProfileComplete(profile = {}) {
  return ["firstName", "lastName", "phone", "background", "purpose"].every((key) => {
    const value = profile?.[key];
    return typeof value === "string" ? value.trim().length > 0 : Boolean(value);
  });
}

function syncSetupWizardWithProfile(profile = userProfile) {
  if (setupFirstName) setupFirstName.value = profile?.firstName || "";
  if (setupLastName) setupLastName.value = profile?.lastName || "";
  if (setupPhone) setupPhone.value = profile?.phone || "";
  if (setupBackground) setupBackground.value = profile?.background || "";
  if (setupPurpose) setupPurpose.value = profile?.purpose || "";
}

function getFirstIncompleteSetupStep(profile = userProfile) {
  const payload = {
    firstName: String(profile?.firstName || "").trim(),
    lastName: String(profile?.lastName || "").trim(),
    phone: String(profile?.phone || "").trim(),
    background: String(profile?.background || "").trim(),
    purpose: String(profile?.purpose || "").trim(),
  };

  if (!payload.firstName || !payload.lastName || !payload.phone) return 0;
  if (!payload.background) return 1;
  if (!payload.purpose) return 2;
  return 0;
}

function collectSetupWizardPayload() {
  return {
    firstName: setupFirstName?.value || "",
    lastName: setupLastName?.value || "",
    phone: setupPhone?.value || "",
    background: setupBackground?.value || "",
    purpose: setupPurpose?.value || "",
  };
}

function setSetupWizardNotice(message, type = "info") {
  if (!setupWizardNotice) return;
  setupWizardNotice.textContent = message;
  setupWizardNotice.classList.remove("success", "error");
  if (type === "success" || type === "error") {
    setupWizardNotice.classList.add(type);
  }
}

function getSetupWizardSteps() {
  return Array.from(document.querySelectorAll(".setup-step"));
}

function validateSetupWizardStep(index, { showFeedback = true } = {}) {
  const payload = collectSetupWizardPayload();
  let message = "";

  if (index === 0) {
    if (!payload.firstName.trim()) message = "First name is required.";
    else if (!payload.lastName.trim()) message = "Last name is required.";
    else if (!payload.phone.trim()) message = "Phone number is required.";
  } else if (index === 1) {
    if (!payload.background.trim()) message = "Please select your background.";
  } else if (index === 2) {
    if (!payload.purpose.trim()) message = "Please describe the purpose of your data processing.";
  }

  if (message && showFeedback) {
    setSetupWizardNotice(message, "error");
    toast(message, "warn");
  }

  if (!message && showFeedback) {
    setSetupWizardNotice("These details are required to unlock NetCDF Studio.");
  }

  return !message;
}

function renderSetupWizard() {
  const steps = getSetupWizardSteps();
  const progressDots = setupWizardProgress ? Array.from(setupWizardProgress.querySelectorAll(".setup-progress-dot")) : [];
  const titles = [
    {
      heading: "Complete your research profile",
      sub: "Step 1 of 3. Tell us who is using NetCDF Studio."
    },
    {
      heading: "Choose your background",
      sub: "Step 2 of 3. This helps frame your IMDAA archive-processing and mapping context."
    },
    {
      heading: "Describe your purpose",
      sub: "Step 3 of 3. This is required before you can use NetCDF Studio."
    }
  ];
  const currentCopy = titles[setupWizardIndex] || titles[0];

  steps.forEach((step, index) => {
    step.classList.toggle("hidden", index !== setupWizardIndex);
    step.classList.toggle("active", index === setupWizardIndex);
  });

  progressDots.forEach((dot, index) => {
    dot.classList.toggle("active", index === setupWizardIndex);
    dot.classList.toggle("complete", index < setupWizardIndex);
  });

  if (setupWizardHeading) setupWizardHeading.textContent = currentCopy.heading;
  if (setupWizardSub) setupWizardSub.textContent = currentCopy.sub;
  if (setupWizardPrev) setupWizardPrev.classList.toggle("hidden", setupWizardIndex === 0);
  if (setupWizardNext) setupWizardNext.classList.toggle("hidden", setupWizardIndex === steps.length - 1);
  if (setupWizardSubmit) setupWizardSubmit.classList.toggle("hidden", setupWizardIndex !== steps.length - 1);

  const focusTargets = [
    setupFirstName,
    setupBackground,
    setupPurpose,
  ];
  const focusTarget = focusTargets[setupWizardIndex];
  if (focusTarget) {
    requestAnimationFrame(() => focusTarget.focus());
  }
}

function openSetupWizard() {
  if (!setupWizardOverlay || !currentUser) return;
  const profile = userProfile || readLocalProfileFallback();
  syncSetupWizardWithProfile(profile);
  setupWizardIndex = getFirstIncompleteSetupStep(profile);
  renderSetupWizard();
  setSetupWizardNotice("These details are required to unlock NetCDF Studio.");
  setupWizardOverlay.classList.remove("hidden");
  setupWizardOverlay._releaseTrap = trapFocus(setupWizardOverlay);
}

function closeSetupWizard() {
  if (setupWizardOverlay) {
    setupWizardOverlay.classList.add("hidden");
    if (typeof setupWizardOverlay._releaseTrap === "function") { setupWizardOverlay._releaseTrap(); setupWizardOverlay._releaseTrap = null; }
  }
}

function ensureResearchProfileSetup() {
  const profile = userProfile || readLocalProfileFallback();
  if (isProfileComplete(profile)) {
    closeSetupWizard();
    return true;
  }

  openSetupWizard();
  setProfileSaveStatus("Finish the required setup wizard to unlock NetCDF Studio.", "error");
  return false;
}

function readLocalProfileFallback(user = currentUser) {
  const storageKey = getLocalProfileStorageKey(user);
  if (!storageKey) return null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    return normalizeLocalProfile(JSON.parse(raw), user);
  } catch (err) {
    console.warn("Local profile cache read failed:", err);
    return null;
  }
}

function writeLocalProfileFallback(profileInput = {}, user = currentUser) {
  const storageKey = getLocalProfileStorageKey(user);
  if (!storageKey) return null;
  const merged = normalizeLocalProfile({
    ...(readLocalProfileFallback(user) || {}),
    ...(userProfile || {}),
    ...profileInput,
  }, user);
  localStorage.setItem(storageKey, JSON.stringify(merged));
  return merged;
}

function isProfileApiMissingResponse(response) {
  // 404/501 = profile API not exposed; 503 = cloud server temporarily
  // unreachable — treat both as a graceful "profile unavailable" signal.
  return response?.status === 404 || response?.status === 501 ||
    response?.status === 503;
}

function getModePresentation() {
  return {
    badge: "Online",
    heroStatus: "NetCDF Studio is ready for secure archive upload, live progress, processed CSV generation, and shared access.",
    workspaceSummary: "Your signed-in studio keeps request history, processed CSV files, previews, correction outputs, and research-ready data flow available.",
    workspaceDetail: "Upload IMDAA archives, run extractions and corrections, and download research-ready output from your account.",
  };
}

function setThemeMetaColor(theme = currentTheme) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  meta.setAttribute("content", theme === "dark" ? "#0a0a0a" : "#f6f3ec");
}

function renderThemeState() {
  if (themeLight) themeLight.classList.toggle("active", currentTheme === "light");
  if (themeDark) themeDark.classList.toggle("active", currentTheme === "dark");
  
  const headerThemeIcon = $("headerThemeIcon");
  if (headerThemeIcon) {
    headerThemeIcon.className = currentTheme === "light" ? "fa-solid fa-sun" : "fa-solid fa-moon";
  }

  if (workspaceThemeDetail) {
    workspaceThemeDetail.textContent = currentTheme === "dark"
      ? "Dark mode restores the higher-contrast NetCDF Studio console view for late-night review or console-heavy sessions."
      : "Light mode uses the off-white NetCDF Studio canvas by default. Switch to dark mode for the higher-contrast terminal view.";
  }
}

function applyTheme(theme, { persist = true } = {}) {
  currentTheme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = currentTheme;
  window.currentTheme = currentTheme;
  if (persist) {
    localStorage.setItem(THEME_STORAGE_KEY, currentTheme);
  }
  setThemeMetaColor(currentTheme);
  renderThemeState();
}

function setProfileSaveStatus(message, type = "info") {
  if (!accSaveStatus) return;
  accSaveStatus.textContent = message;
  accSaveStatus.classList.remove("success", "error");
  if (type === "success" || type === "error") {
    accSaveStatus.classList.add(type);
  }
}

function renderWorkspaceState() {
  const modeCopy = getModePresentation();
  if (accModeBadge) accModeBadge.textContent = modeCopy.badge;
  if (workspaceModeSummary) workspaceModeSummary.textContent = modeCopy.workspaceSummary;
  if (workspaceModeDetail) workspaceModeDetail.textContent = modeCopy.workspaceDetail;
  if (localStatus) localStatus.textContent = modeCopy.heroStatus;
  renderThemeState();
  updateMembershipAccessUi();
}

function applyLoadedUserProfile(profile = null) {
  userProfile = profile;
  const displayName = deriveProfileName(profile, currentUser);
  const backgroundLabel = profile?.background || "Needs setup";
  const purposePreview = truncateCopy(profile?.purpose, 150);
  const joinedLabel = formatProfileDate(currentUser?.creationTime || profile?.createdAt);
  const membershipLabel = userPolicy.membership?.label || "No active membership";
  const policySummary = userPolicy.membership?.canProcess
    ? `${membershipLabel} · ${fmtSize(userPolicy.storageLimit || 0)} storage · ${userPolicy.threadLimit || 0} thread${(userPolicy.threadLimit || 0) === 1 ? "" : "s"}`
    : `${membershipLabel} · processing locked until membership approval`;

  if (currentUser) {
    currentUser.displayName = profile?.fullName || currentUser.displayName || displayName;
  }

  if (accName) accName.textContent = displayName;
  if (accEmail) accEmail.textContent = currentUser?.email || profile?.email || "No email";
  if (accProfileEmail) accProfileEmail.value = currentUser?.email || profile?.email || "";
  if (accBackgroundBadge) accBackgroundBadge.textContent = backgroundLabel;

  if (accFirstName) accFirstName.value = profile?.firstName || "";
  if (accLastName) accLastName.value = profile?.lastName || "";
  if (accPhone) accPhone.value = profile?.phone || "";
  if (accOrganization) accOrganization.value = profile?.organization || "";
  if (accBackground) accBackground.value = profile?.background || "";
  if (accPurpose) accPurpose.value = profile?.purpose || "";
  syncSetupWizardWithProfile(profile);

  if (accSummary) {
    if (purposePreview) {
      accSummary.textContent = `${backgroundLabel} · ${purposePreview} · ${policySummary}`;
    } else if (joinedLabel) {
      accSummary.textContent = `Studio profile ready. Joined ${joinedLabel}. Server allowance: ${policySummary}. Add your processing purpose so future IMDAA archive runs retain clear research context.`;
    } else {
      accSummary.textContent = `Set up your researcher identity, manage studio mode, and keep your IMDAA archive-processing context in one place. Current allowance: ${policySummary}.`;
    }
  }

  renderWorkspaceState();
  renderUserPolicy();

  if (currentUser && isProfileComplete(profile)) {
    closeSetupWizard();
  } else if (currentUser && setupWizardOverlay && !setupWizardOverlay.classList.contains("hidden")) {
    renderSetupWizard();
  }

  renderProfileMode(profile);
}

let profileIncompleteToastShown = false;
// Only show the "complete your profile" toast after the server fetch has settled.
// Without this guard, the initial applyLoadedUserProfile(null) call (before the
// API responds) would fire the toast on every page refresh even for complete profiles.
let profileFetchSettled = false;

function renderProfileMode(profile) {
  if (!profileViewMode || !accProfileForm) return;
  const complete = isProfileComplete(profile);

  if (pvName) pvName.textContent = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ") || "—";
  if (pvEmail) pvEmail.textContent = currentUser?.email || profile?.email || "—";
  if (pvPhone) pvPhone.textContent = profile?.phone || "—";
  if (pvOrganization) pvOrganization.textContent = profile?.organization || "—";
  if (pvBackground) pvBackground.textContent = profile?.background || "—";
  if (pvPurpose) pvPurpose.textContent = profile?.purpose || "—";

  if (complete) {
    profileViewMode.classList.remove("hidden");
    accProfileForm.classList.add("hidden");
    profileIncompleteToastShown = false;
  } else {
    profileViewMode.classList.add("hidden");
    accProfileForm.classList.remove("hidden");
    if (currentUser && profileFetchSettled && !profileIncompleteToastShown) {
      toast("Complete your profile to get started.", "warn");
      profileIncompleteToastShown = true;
    }
  }
}

async function loadUserProfile({ quiet = true } = {}) {
  if (!currentUser) return null;

  if (shouldUseLocalProfileOnly()) {
    profileApiAvailable = false;
    const localProfile = readLocalProfileFallback();
    applyLoadedUserProfile(localProfile || userProfile);
    setProfileSaveStatus("Profile storage is running locally in this browser for this engine build.");
    return localProfile;
  }

  if (profileApiAvailable === false) {
    const localProfile = readLocalProfileFallback();
    applyLoadedUserProfile(localProfile || userProfile);
    setProfileSaveStatus("Profile storage is running locally in this browser for this engine build.");
    return localProfile;
  }

  try {
    const res = await apiFetch("/api/profile");
    if (!res.ok) {
      if (isProfileApiMissingResponse(res)) {
        profileApiAvailable = false;
        const localProfile = readLocalProfileFallback();
        applyLoadedUserProfile(localProfile || userProfile);
        setProfileSaveStatus("Profile storage is running locally in this browser for this engine build.");
        return localProfile;
      }
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload.error || "Failed to load profile.");
    }
    const data = await res.json();
    profileApiAvailable = true;
    if (data.policy) {
      applyUserPolicy(data.policy);
    }
    if (data.profile) {
      writeLocalProfileFallback(data.profile);
    }
    applyLoadedUserProfile(data.profile || readLocalProfileFallback());
    return data.profile || null;
  } catch (err) {
    console.error("Profile refresh failed:", err);
    applyLoadedUserProfile(readLocalProfileFallback() || userProfile);
    if (!quiet) toast(err.message, "error");
    return null;
  }
}

function collectProfileFormPayload() {
  return {
    firstName: accFirstName?.value || "",
    lastName: accLastName?.value || "",
    phone: accPhone?.value || "",
    organization: accOrganization?.value || "",
    background: accBackground?.value || "",
    purpose: accPurpose?.value || "",
  };
}

async function saveUserProfileToServer(payload, { quiet = false, showToast = true, persistPendingOnFailure = true } = {}) {
  if (!currentUser) {
    throw new Error("Sign in to save your profile.");
  }

  if (shouldUseLocalProfileOnly()) {
    profileApiAvailable = false;
    const localProfile = writeLocalProfileFallback(payload);
    applyLoadedUserProfile(localProfile);
    setProfileSaveStatus("Profile saved locally in this browser. Restart the local engine to enable server sync.", "success");
    if (showToast) {
      toast("Profile saved locally.", "success");
    }
    if (persistPendingOnFailure) {
      localStorage.setItem(APP_PROFILE_STORAGE_KEY, JSON.stringify(payload));
    }
    return localProfile;
  }

  if (profileApiAvailable === false) {
    const localProfile = writeLocalProfileFallback(payload);
    applyLoadedUserProfile(localProfile);
    setProfileSaveStatus("Profile saved locally in this browser. Restart the local engine to enable server sync.", "success");
    if (showToast) {
      toast("Profile saved locally.", "success");
    }
    if (persistPendingOnFailure) {
      localStorage.setItem(APP_PROFILE_STORAGE_KEY, JSON.stringify(payload));
    }
    return localProfile;
  }

  try {
    if (btnSaveProfile) btnSaveProfile.disabled = true;
    const res = await apiFetch("/api/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      if (isProfileApiMissingResponse(res)) {
        profileApiAvailable = false;
        const localProfile = writeLocalProfileFallback(payload);
        applyLoadedUserProfile(localProfile);
        setProfileSaveStatus("Profile saved locally in this browser. Restart the local engine to enable server sync.", "success");
        if (showToast) {
          toast("Profile saved locally.", "success");
        }
        if (persistPendingOnFailure) {
          localStorage.setItem(APP_PROFILE_STORAGE_KEY, JSON.stringify(payload));
        }
        return localProfile;
      }
      const responsePayload = await res.json().catch(() => ({}));
      throw new Error(responsePayload.error || "Failed to save profile.");
    }

    const data = await res.json();
    profileApiAvailable = true;
    localStorage.removeItem(APP_PROFILE_STORAGE_KEY);
    if (data.policy) {
      applyUserPolicy(data.policy);
    }
    if (data.profile) {
      writeLocalProfileFallback(data.profile);
    }
    applyLoadedUserProfile(data.profile || null);
    setProfileSaveStatus("Profile saved. Your NetCDF Studio context is up to date.", "success");
    if (showToast) {
      toast("Profile updated.", "success");
    }
    return data.profile || null;
  } catch (err) {
    setProfileSaveStatus(err.message, "error");
    if (persistPendingOnFailure) {
      localStorage.setItem(APP_PROFILE_STORAGE_KEY, JSON.stringify(payload));
    }
    if (!quiet && showToast) {
      toast(err.message, "error");
    }
    throw err;
  } finally {
    if (btnSaveProfile) btnSaveProfile.disabled = false;
  }
}

async function flushPendingProfile() {
  if (!currentUser) return;
  const raw = localStorage.getItem(APP_PROFILE_STORAGE_KEY);
  if (!raw) return;

  try {
    const payload = JSON.parse(raw);
    await saveUserProfileToServer(payload, { quiet: true, showToast: false, persistPendingOnFailure: true });
  } catch (err) {
    console.warn("Pending profile sync failed:", err.message);
  }
}

window.saveUserProfileToServer = saveUserProfileToServer;

function parseCsvPreviewText(csvText) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const char = csvText[i];

    if (char === "\"") {
      if (inQuotes && csvText[i + 1] === "\"") {
        field += "\"";
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(field);
      field = "";
      continue;
    }

    if (char === "\n" && !inQuotes) {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }

    if (char !== "\r") {
      field += char;
    }
  }

  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") {
    rows.pop();
  }

  return rows;
}

function clipCsvPreviewText(csvText, maxRows = 12) {
  const safeText = String(csvText || "");
  if (!safeText) return "";
  const lines = safeText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  return lines.slice(0, Math.max(1, maxRows + 1)).join("\n");
}

function renderCsvPreviewTable(previewText) {
  if (!csvPreviewTableWrap) return;

  const rows = parseCsvPreviewText(previewText || "");
  if (!rows.length) {
    csvPreviewTableWrap.innerHTML = `
      <div class="csv-preview-empty">
        No preview rows are available for this CSV yet.
      </div>
    `;
    return;
  }

  const columnCount = Math.max(...rows.map(row => row.length), 0);
  const headerRow = rows[0] || [];
  const normalizedHeaders = Array.from({ length: columnCount }, (_, idx) => headerRow[idx] || `Column ${idx + 1}`);
  const dataRows = rows.slice(1);

  const bodyHtml = dataRows.length
    ? dataRows.map((dataRow, rowIndex) => `
        <tr>
          <td class="csv-preview-rownum">${rowIndex + 1}</td>
          ${normalizedHeaders.map((_, colIndex) => `<td>${escapeHtml(dataRow[colIndex] ?? "")}</td>`).join("")}
        </tr>
      `).join("")
    : `
      <tr>
        <td class="csv-preview-rownum">1</td>
        ${normalizedHeaders.map((_, colIndex) => `<td>${escapeHtml(headerRow[colIndex] ?? "")}</td>`).join("")}
      </tr>
    `;

  csvPreviewTableWrap.innerHTML = `
    <table class="csv-preview-table">
      <thead>
        <tr>
          <th class="csv-preview-rownum">#</th>
          ${normalizedHeaders.map(label => `<th>${escapeHtml(label)}</th>`).join("")}
        </tr>
      </thead>
      <tbody>
        ${bodyHtml}
      </tbody>
    </table>
  `;
}

function closeCsvPreview() {
  if (csvPreviewOverlay) {
    csvPreviewOverlay.classList.add("hidden");
    if (typeof csvPreviewOverlay._releaseTrap === "function") { csvPreviewOverlay._releaseTrap(); csvPreviewOverlay._releaseTrap = null; }
  }
  if (csvPreviewFile) csvPreviewFile.textContent = "Preview.csv";
  if (csvPreviewMeta) csvPreviewMeta.innerHTML = "";
  if (csvPreviewNote) csvPreviewNote.textContent = "";
  if (csvPreviewTableWrap) csvPreviewTableWrap.innerHTML = "";
  refreshJobViews();
}

function openCsvPreviewModal(payload, sourceLabel = "CSV_PREVIEW") {
  if (!csvPreviewOverlay || !csvPreviewFile || !csvPreviewMeta || !csvPreviewNote || !csvPreviewTableWrap) {
    return;
  }

  const previewText = String(payload?.previewText || "");
  const parsedRows = parseCsvPreviewText(previewText);
  const displayedRows = Number.isFinite(payload?.displayedRows)
    ? payload.displayedRows
    : Math.max(0, parsedRows.length - 1);
  const displayedColumns = parsedRows[0]?.length || 0;
  const fileSize = Number.isFinite(payload?.size) ? fmtSize(payload.size) : null;
  const filename = payload?.filename || "Preview.csv";

  const totalRows = Number.isFinite(payload?.totalRows) ? payload.totalRows : null;
  const rowLabel = totalRows !== null
    ? `${totalRows.toLocaleString()} rows`
    : `${displayedRows} rows (preview)`;

  csvPreviewFile.textContent = filename;
  csvPreviewMeta.innerHTML = [
    sourceLabel,
    rowLabel,
    `${displayedColumns} columns`,
    fileSize,
  ].filter(Boolean).map(item => `<span class="csv-preview-chip">${escapeHtml(item)}</span>`).join("");

  csvPreviewNote.textContent = payload?.truncated
    ? `Showing first ${displayedRows} of ${totalRows !== null ? totalRows.toLocaleString() : "many"} data rows from ${filename}.`
    : `Showing all ${displayedRows} data rows from ${filename}.`;

  renderCsvPreviewTable(previewText);
  csvPreviewOverlay.classList.remove("hidden");
  csvPreviewOverlay._releaseTrap = trapFocus(csvPreviewOverlay.querySelector(".modal-card") || csvPreviewOverlay);
}

async function previewCsvFromApi(previewUrl, fallbackName, sourceLabel = "CSV_PREVIEW") {
  const response = await apiFetch(previewUrl);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "Preview failed.");
  }

  const payload = await response.json();
  openCsvPreviewModal({
    ...payload,
    filename: payload.filename || fallbackName || "Preview.csv",
  }, sourceLabel);
}

function showCsvPreviewFromText(csvText, fallbackName, sourceLabel = "CSV_PREVIEW") {
  const previewText = clipCsvPreviewText(csvText, 12);
  const parsedRows = parseCsvPreviewText(previewText);
  openCsvPreviewModal({
    filename: fallbackName || "Preview.csv",
    previewText,
    displayedRows: Math.max(0, parsedRows.length - 1),
    size: new Blob([String(csvText || "")]).size,
    truncated: String(csvText || "").length > previewText.length,
  }, sourceLabel);
}

window.previewCsvFromApi = previewCsvFromApi;
window.showCsvPreviewFromText = showCsvPreviewFromText;
window.closeCsvPreview = closeCsvPreview;

window.previewJobCsv = async (id) => {
  const job = dashboardJobs[id];
  if (!job) return;

  const cleanName = job.outputFilename || defaultOutputName(job.filename || `Job_${id}.zip`);

  try {
    await previewCsvFromApi(`/api/preview/${id}/${encodeURIComponent(cleanName)}`, cleanName, "CSV_PREVIEW");
  } catch (err) {
    toast(err.message, "error");
  }
};

if (csvPreviewClose) {
  csvPreviewClose.addEventListener("click", closeCsvPreview);
}

if (csvPreviewOverlay) {
  csvPreviewOverlay.addEventListener("click", (event) => {
    if (event.target === csvPreviewOverlay) {
      closeCsvPreview();
    }
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && csvPreviewOverlay && !csvPreviewOverlay.classList.contains("hidden")) {
    closeCsvPreview();
  }
});

async function refreshJobs({ quiet = true } = {}) {
  if (!currentUser) return;

  try {
    const res = await apiFetch("/api/files");
    if (!res.ok) {
      // 503 = cloud server temporarily down; don't throw to the user
      if (res.status === 503) return;
      const payload = await res.json().catch(() => ({}));
      if (String(payload.code || "").startsWith("membership_")) {
        setJobStore([], { refresh: false });
        setFileInventory([], { refresh: false });
        setStorageQuota({ used: 0, limit: 0 });
        applyUserPolicy({
          status: userPolicy.status,
          role: userPolicy.role,
          subscription: payload.membership?.planId || "NONE",
          storageLimit: 0,
          threadLimit: 0,
          membership: payload.membership || {},
        });
        if (localSocket) {
          localSocket.disconnect();
          localSocket = null;
          joinedJobRooms = new Set();
        }
        refreshJobViews();
        const activePageId = document.querySelector(".page-content.active")?.id;
        if (activePageId && activePageId !== "pageAccount") {
          navigateTo("pageAccount", "/profile");
        }
      }
      throw new Error(payload.error || "Failed to load jobs.");
    }
    const data = await res.json();
    setJobStore(data.jobs || data.files || [], { refresh: false });
    setFileInventory(data.files || [], { refresh: false });
    setStorageQuota(data.quota || {});
    applyUserPolicy(data.policy || {});
    refreshJobViews();
  } catch (err) {
    console.error("Job refresh failed:", err);
    if (!quiet) toast(err.message, "error");
  }
}

function startJobsPolling() {
  if (jobsPollTimer) clearInterval(jobsPollTimer);
  jobsPollTimer = setInterval(() => {
    const hasActiveJobs = getJobList().some(job =>
      ["queued", "uploaded", "peeking", "peeked", "converting"].includes(job.status)
    );
    if (hasActiveJobs) {
      refreshJobs({ quiet: true });
    }
  }, 5000);
}

// ── User State ────────────────────────────────────────────────────────────
async function activateUserSession(user) {
  if (!user) return;
  currentUser = user;
  window.currentUser = currentUser;
  applyLoadedUserProfile(userProfile);

  await loadUserProfile({ quiet: true });
  profileFetchSettled = true;
  if (hasWorkspaceMembershipAccess()) {
    await connectSocket();
  }
  await refreshJobs({ quiet: false });
  await flushPendingProfile();
  ensureResearchProfileSetup();
  startJobsPolling();


  // Set avatar initial from display name or email
  const avatarInitialEl = document.getElementById("userAvatarInitial");
  const avatarNameEl = document.getElementById("userAvatarName");
  const avatarEmailEl = document.getElementById("avatarDropdownEmail");
  const fullName = currentUser.displayName || currentUser.email || "?";
  const firstName = fullName.split(" ")[0];
  if (avatarInitialEl) avatarInitialEl.textContent = firstName.charAt(0).toUpperCase();
  if (avatarNameEl) avatarNameEl.textContent = firstName;
  if (avatarEmailEl) avatarEmailEl.textContent = fullName;
}

window.addEventListener("user-ready", async (e) => {
  await activateUserSession(e.detail);
});

window.addEventListener("user-logout", () => {
  currentUser = null;
  window.currentUser = null;
  userProfile = null;
  profileApiAvailable = null;
  userPolicy = normalizeUserPolicy({
    status: "ACTIVE",
    role: "user",
    subscription: "NONE",
    storageLimit: 0,
    threadLimit: 0,
    membership: {
      state: "NONE",
      isActive: false,
      canProcess: false,
      needsSelection: true,
      isPending: false,
      planId: "",
      label: "No active membership",
      requestId: "",
      requestedAt: 0,
      approvedAt: 0,
      expiresAt: 0,
      priceLabel: "",
      requestedPlanId: "",
      requestedPlanLabel: "",
      discussionRequired: false,
    },
  });
  setupWizardIndex = 0;
  dashboardJobs = {};
  fileInventory = [];
  storageQuotaUsed = 0;
  storageQuotaLimit = 0;
  if (jobsPollTimer) {
    clearInterval(jobsPollTimer);
    jobsPollTimer = null;
  }
  if (localSocket) {
    localSocket.disconnect();
    localSocket = null;
    joinedJobRooms = new Set();
  }
  closeSetupWizard();
  applyLoadedUserProfile(null);
  setProfileSaveStatus("Complete this profile so NetCDF Studio keeps the right research context.");
  refreshJobViews();
});

// ── Avatar dropdown ───────────────────────────────────────────────────────
(function wireAvatarDropdown() {
  const wrap = document.getElementById("userAvatarWrap");
  const btn = document.getElementById("btnUserAvatar");
  const dropdown = document.getElementById("userAvatarDropdown");
  if (!btn || !dropdown) return;

  function closeDropdown() {
    dropdown.classList.add("hidden");
    btn.setAttribute("aria-expanded", "false");
  }

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = !dropdown.classList.contains("hidden");
    if (isOpen) {
      closeDropdown();
    } else {
      dropdown.classList.remove("hidden");
      btn.setAttribute("aria-expanded", "true");
    }
  });

  document.addEventListener("click", (e) => {
    if (wrap && !wrap.contains(e.target)) closeDropdown();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDropdown();
  });

  dropdown.addEventListener("click", (e) => {
    const item = e.target.closest("[data-avatar-nav]");
    if (item) {
      const path = item.dataset.avatarNav;
      const pageMap = {
        "/account": "pageAccount",
        "/credentials": "pageCredentials",
        "/unit-registry": "pageUnitRegistry",
        "/correction-engine": "pageCorrectionEngine",
      };
      const pageId = pageMap[path];
      if (pageId) navigateTo(pageId, path);
      closeDropdown();
      return;
    }
    if (e.target.id === "btnAvatarLogout" || e.target.closest("#btnAvatarLogout")) {
      closeDropdown();
      if (typeof firebase !== "undefined" && firebase.auth) firebase.auth().signOut();
    }
  });
})();

async function syncCurrentAuthSession() {
  const firebaseUser = firebase?.auth?.().currentUser;
  if (firebaseUser) {
    await activateUserSession({
      uid: firebaseUser.uid,
      email: firebaseUser.email,
      displayName: firebaseUser.displayName || "",
      creationTime: firebaseUser.metadata?.creationTime || null,
      lastSignInTime: firebaseUser.metadata?.lastSignInTime || null,
    });
  }
}

// ── Log Panel (TUI Console) ──────────────────────────────────────────────
const tuiLog = $("tuiLog");
const logStatus = $("logStatus");

function addLog(msg, type = "info") {
  if (!tuiLog) return;
  const time = (performance.now() / 1000).toFixed(3);
  const el = document.createElement("div");

  let color = "var(--fg-dim)";
  let prefix = ">>";

  if (type === "error") { color = "var(--red)"; prefix = "!!"; }
  if (type === "success") { color = "var(--green)"; prefix = "OK"; }
  if (type === "warn") { color = "var(--yellow)"; prefix = "??"; }

  el.style.color = color;
  el.innerHTML = `<span style="color:var(--fg-dark)">[${time}s]</span> ${prefix} ${escapeHtml(msg.toUpperCase())}`;

  tuiLog.appendChild(el);
  // M-26: Limit TUI log to 500 entries to prevent unbounded DOM growth
  while (tuiLog.children.length > 500) {
    tuiLog.removeChild(tuiLog.firstChild);
  }
  tuiLog.scrollTop = tuiLog.scrollHeight;
  if (logStatus) logStatus.textContent = type.toUpperCase();
}

function clearLog() {
  if (tuiLog) tuiLog.innerHTML = "";
}

// ── Thread Range ──────────────────────────────────────────────────────────
threadRange?.addEventListener("input", () => {
  renderThreadPolicyState();
});

// M-27: showCard function is dead - never called. Removed.

// Online-only web studio: connect to the cloud backend and show the workspace.
async function enterStudio() {
  API_BASE = CLOUD_API;
  cardPerf.classList.add("hidden");
  cardUpload.classList.remove("hidden");
  renderUploadLimitHint();
  addLog("CONNECTED TO CLOUD STATION", "info");
  renderWorkspaceState();

  if (currentUser) {
    await connectSocket(jobId);
    await refreshJobs({ quiet: true });
  }
}

if (themeLight) themeLight.addEventListener("click", () => applyTheme("light"));
if (themeDark) themeDark.addEventListener("click", () => applyTheme("dark"));

const btnHeaderTheme = $("btnHeaderTheme");
if (btnHeaderTheme) {
    btnHeaderTheme.onclick = () => {
        applyTheme(currentTheme === "light" ? "dark" : "light");
    };
}

// H-15: avatar dropdown theme toggle — visible on mobile where btnHeaderTheme is hidden.
const btnAvatarThemeToggle = $("btnAvatarThemeToggle");
if (btnAvatarThemeToggle) {
    btnAvatarThemeToggle.onclick = () => {
        applyTheme(currentTheme === "light" ? "dark" : "light");
        // Close the dropdown after toggling.
        document.getElementById("userAvatarDropdown")?.classList.add("hidden");
    };
}

function confirmAndLogout() {
    window.showConfirm({
        title: "[ LOGOUT_CONFIRMATION ]",
        body: "Are you sure you want to sign out of your NetCDF Studio session?",
        okText: "SIGN_OUT",
        isDestructive: true,
        onOk: () => {
            firebase?.auth?.().signOut().then(() => {
                window.dispatchEvent(new CustomEvent("user-logout"));
                window.location.href = "/login";
            });
        }
    });
}

// Two entry points, one behaviour: the header circle (hidden on mobile) and the
// Sign Out button in Settings (the primary path on a phone).
const btnHeaderLogout = $("btnHeaderLogout");
if (btnHeaderLogout) btnHeaderLogout.onclick = confirmAndLogout;
const btnSettingsLogout = $("btnSettingsLogout");
if (btnSettingsLogout) btnSettingsLogout.onclick = confirmAndLogout;

const btnCopyCitation = $("btnCopyCitation");
if (btnCopyCitation) {
    btnCopyCitation.onclick = () => {
        const text = "Chowdhury, S. (2026). NetCDF Studio: A scientific correction and conversion pipeline for NCMRWF archives. https://doi.org/10.5281/netcdf-studio.v2.0";
        navigator.clipboard.writeText(text).then(() => {
            window.toast?.("Citation copied to clipboard", "success");
        });
    };
}

if (btnCleanup) {
  btnCleanup.onclick = () => {
    window.showConfirm({
      title: "Purge Studio Files",
      body: "This will permanently clear all IMDAA archives, processed CSVs, and correction outputs from your cloud studio. This action is irreversible.",
      okText: "Confirm Purge",
      isDestructive: true,
      onOk: async () => {
        try {
          const res = await apiFetch("/api/cleanup", { method: "POST" });
          if (!res.ok) throw new Error("Purge failed.");
          dashboardJobs = {};
          fileInventory = [];
          storageQuotaUsed = 0;
          storageQuotaLimit = QUOTA_LIMIT;
          refreshJobViews();
          window.toast?.("Studio storage cleared successfully", "success");
        } catch (e) {
          window.toast?.(e.message, "error");
        }
      }
    });
  };
}

if (btnEditProfile) {
  btnEditProfile.addEventListener("click", () => {
    if (profileViewMode) profileViewMode.classList.add("hidden");
    if (accProfileForm) accProfileForm.classList.remove("hidden");
  });
}

if (accProfileForm) {
  accProfileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await saveUserProfileToServer(collectProfileFormPayload(), { quiet: false, showToast: true });
      ensureResearchProfileSetup();
    } catch {
      // Error feedback already handled in saveUserProfileToServer.
    }
  });
}

if (setupWizardPrev) {
  setupWizardPrev.addEventListener("click", () => {
    if (setupWizardIndex === 0) return;
    setupWizardIndex -= 1;
    setSetupWizardNotice("These details are required to unlock NetCDF Studio.");
    renderSetupWizard();
  });
}

if (setupWizardNext) {
  setupWizardNext.addEventListener("click", () => {
    if (!validateSetupWizardStep(setupWizardIndex)) return;
    const maxStep = Math.max(0, getSetupWizardSteps().length - 1);
    setupWizardIndex = Math.min(maxStep, setupWizardIndex + 1);
    setSetupWizardNotice("These details are required to unlock NetCDF Studio.");
    renderSetupWizard();
  });
}

if (setupWizardSubmit) {
  setupWizardSubmit.addEventListener("click", async () => {
    if (!validateSetupWizardStep(setupWizardIndex)) return;

    const originalText = setupWizardSubmit.textContent;
    setupWizardSubmit.disabled = true;
    setupWizardSubmit.innerHTML = '<span class="spinner"></span>';

    try {
      const savedProfile = await saveUserProfileToServer(collectSetupWizardPayload(), {
        quiet: false,
        showToast: true,
      });
      if (isProfileComplete(savedProfile || userProfile)) {
        setSetupWizardNotice("Setup complete. NetCDF Studio is unlocked.", "success");
        closeSetupWizard();
      } else {
        ensureResearchProfileSetup();
      }
    } catch {
      // Error feedback already handled in saveUserProfileToServer.
    } finally {
      setupWizardSubmit.disabled = false;
      setupWizardSubmit.textContent = originalText;
    }
  });
}

if (setupWizardSignOut) {
  setupWizardSignOut.addEventListener("click", async () => {
    try {
      await firebase?.auth?.().signOut();
    } catch (err) {
      toast(err?.message || "Failed to sign out.", "error");
    }
  });
}

applyTheme(currentTheme, { persist: false });
renderWorkspaceState();
applyLoadedUserProfile(null);

// ── Socket.IO ─────────────────────────────────────────────────────────────
function joinJobRoom(id) {
  if (!localSocket || !localSocket.connected || !id || joinedJobRooms.has(id)) return;
  localSocket.emit("join_job", id);
  joinedJobRooms.add(id);
}

async function connectSocket(id) {
  const socketUrl = window.location.origin;
  const auth = {};

  const firebaseUser = firebase?.auth?.().currentUser;
  if (firebaseUser) {
    auth.token = await firebaseUser.getIdToken();
  }

  if (localSocket && localSocket.connected && localSocket.io.uri === socketUrl) {
    if (id) joinJobRoom(id);
    return;
  }

  if (localSocket) {
    localSocket.disconnect();
    joinedJobRooms = new Set();
  }

  localSocket = io(socketUrl, {
    auth,
    transports: ["websocket", "polling"],
  });

  let _socketConnectCount = 0;
  localSocket.on("connect", () => {
    const roomsToRejoin = [...joinedJobRooms];
    joinedJobRooms = new Set();
    addLog("REALTIME_LINK_ACTIVE", "success");
    roomsToRejoin.forEach(joinJobRoom);
    if (id) joinJobRoom(id);

    // On reconnect (not the very first connection) re-fetch the policy in case
    // the admin changed it while the socket was down.
    _socketConnectCount++;
    if (_socketConnectCount > 1) {
      apiFetch("/api/profile")
        .then(r => r.json())
        .then(d => { if (d?.policy) applyUserPolicy(d.policy); })
        .catch(() => {});
    }
  });

  localSocket.on("connect_error", err => {
    addLog(err.message || "Realtime connection failed", "error");
  });

  localSocket.on("info", evt => {
    if (evt?.message) addLog(evt.message, "info");
  });

  localSocket.on("error", evt => {
    if (!evt?.message) return;
    addLog(evt.message, "error");
    toast(evt.message, "error");
  });

  localSocket.on("job_update", job => {
    upsertJob(job);
  });

  localSocket.on("job_removed", evt => {
    if (evt?.id) {
      removeJobFromStore(evt.id);
      refreshJobs({ quiet: true });
    }
  });

  localSocket.on("peek_result", evt => {
    // Grid before rows: renderPeekTable advances the wizard, and the region step
    // reads datasetGrid when it opens.
    if (evt?.grid !== undefined) setDatasetGrid(evt.grid);
    if (evt?.rows) renderPeekTable(evt.rows);
  });

  localSocket.on("done", () => {
    addLog("CONVERSION_COMPLETE", "success");
    toast("Conversion complete. Check My Requests or Files for your CSV.", "success", 6000);
    refreshJobs({ quiet: true });
  });

  localSocket.on("admin_notification", evt => {
    if (evt?.message) toast(evt.message, evt.level || "info", 8000);
  });

  localSocket.on("policy_updated", evt => {
    if (evt?.policy) {
      const prevSources = (userPolicy.allowedSources || ["upload"]).slice().sort().join(",");
      const prevPlan = userPolicy.plan;
      applyUserPolicy(evt.policy);
      const nextSources = (userPolicy.allowedSources || ["upload"]).slice().sort().join(",");
      if (prevSources !== nextSources) {
        toast("Your data source access has been updated by an admin.", "info", 5000);
      }
      // If the user was in a pending/disconnected state and their plan just
      // became active, reconnect so real-time job updates resume without a
      // page reload.
      if (prevPlan === "none" && evt.policy.plan && evt.policy.plan !== "none") {
        connectSocket().catch(() => {});
      }
      refreshJobs({ quiet: true });
    }
  });
}

// ── File Upload (XHR with progress) ───────────────────────────────────────
if (dropZone) {
  dropZone.addEventListener("click", () => {
    if (!hasWorkspaceMembershipAccess()) {
      toast("Activate a membership before uploading archives.", "warn");
      navigateTo("pageAccount", "/profile");
      return;
    }
    fileInput.click();
  });
  dropZone.addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    if (!hasWorkspaceMembershipAccess()) {
      toast("Activate a membership before uploading archives.", "warn");
      navigateTo("pageAccount", "/profile");
      return;
    }
    fileInput.click();
  });
  dropZone.addEventListener("dragover", e => { e.preventDefault(); dropZone.classList.add("drag-over"); });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
  dropZone.addEventListener("drop", e => {
    e.preventDefault();
    dropZone.classList.remove("drag-over");
    if (!hasWorkspaceMembershipAccess()) {
      toast("Activate a membership before uploading archives.", "warn");
      navigateTo("pageAccount", "/profile");
      return;
    }
    if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
  });
}
fileInput?.addEventListener("change", () => {
  if (!hasWorkspaceMembershipAccess()) {
    fileInput.value = "";
    toast("Activate a membership before uploading archives.", "warn");
    navigateTo("pageAccount", "/profile");
    return;
  }
  if (fileInput.files.length) handleFiles(fileInput.files);
});
fcClear?.addEventListener("click", () => {
  selectedFiles = [];
  selectedRemoteArchive = null;
  selectedRemoteArchives = [];
  fileChosen.classList.add("hidden");
  dropZone.classList.remove("hidden");
  if (homeArchiveList) homeArchiveList.classList.add("hidden");
  fileInput.value = "";
  if (outputNameInput) outputNameInput.value = "";
  btnPeek.disabled = true;
});
if (btnLoadArchives) {
  btnLoadArchives.addEventListener("click", async () => {
    if (!currentUser) {
      toast("Sign in to access your uploaded ZIP files.", "warn");
      return;
    }
    if (!hasWorkspaceMembershipAccess()) {
      toast("Activate a membership before loading saved archives.", "warn");
      navigateTo("pageAccount", "/profile");
      return;
    }
    await refreshJobs({ quiet: false });
    renderHomeArchiveList();
  });
}

function handleFiles(files) {
  if (!hasWorkspaceMembershipAccess()) {
    toast("Activate a membership before uploading archives.", "warn");
    navigateTo("pageAccount", "/profile");
    return;
  }
  const fileArray = Array.from(files);
  const invalid = fileArray.filter(f => !f.name.toLowerCase().endsWith(".zip"));
  if (invalid.length) {
    toast(`Skipping ${invalid.length} non-zip files.`, "warn");
  }
  const validFiles = fileArray.filter(f => f.name.toLowerCase().endsWith(".zip"));
  if (!validFiles.length) {
    toast("No valid .zip files selected.", "error");
    return;
  }

  // M-22: Use plan-specific upload limit instead of hardcoded 3 GB
  const uploadLimit = Number(userPolicy.uploadLimit) || 0;
  const totalSize = validFiles.reduce((s, f) => s + f.size, 0);
  if (uploadLimit > 0 && totalSize > uploadLimit) {
    const limitGb = (uploadLimit / (1024 ** 3)).toFixed(1);
    toast(`Combined size exceeds your ${limitGb} GB upload limit. Split the archive into smaller batches.`, "warn", 6000);
    return;
  }

  selectedRemoteArchive = null;
  selectedRemoteArchives = [];
  selectedFiles = validFiles;
  
  if (validFiles.length > 1) {
    fcName.textContent = `${validFiles.length} archives selected`;
    fcSize.textContent = fmtSize(totalSize);
    setSuggestedOutputName("combined_dataset.zip");
  } else {
    const file = validFiles[0];
    fcName.textContent = file.name;
    fcSize.textContent = fmtSize(file.size);
    setSuggestedOutputName(file.name);
  }

  fileChosen.classList.remove("hidden");
  dropZone.classList.add("hidden");
  if (homeArchiveList) homeArchiveList.classList.add("hidden");
  btnPeek.disabled = false;

  if (homeWizard) {
    homeWizard.updateUI();
    const btnNextHome = document.getElementById("btnNextHome");
    if (btnNextHome) btnNextHome.classList.add("pulse-highlight");
    const step1Action = document.getElementById("homeStep1Action");
    if (step1Action) step1Action.classList.remove("hidden");
  }
}

const _CHUNK_SIZE = 50 * 1024 * 1024;        // 50 MB per chunk
const _CHUNK_THRESHOLD = 20 * 1024 * 1024;  // use chunked upload above 20 MB

async function uploadFiles(files) {
  // Use chunked upload for single large files to avoid proxy timeouts
  if (files.length === 1 && files[0].size > _CHUNK_THRESHOLD) {
    return uploadFileChunked(files[0]);
  }
  return new Promise((resolve, reject) => {
    (async () => {
      const formData = new FormData();
      files.forEach(f => formData.append("files", f));

      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_BASE}/api/upload`);
      xhr.timeout = 0;

      const headers = await buildAuthHeaders({
        "x-filename": files.length > 1 ? "multiple_archives" : files[0].name
      });
      headers.forEach((value, key) => xhr.setRequestHeader(key, value));

      if (uploadProgress) uploadProgress.classList.remove("hidden");
      if (btnPeek) btnPeek.disabled = true;

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const pct = Math.round((e.loaded / e.total) * 100);
          if (uploadBar) uploadBar.style.width = `${pct}%`;
          if (uploadPctText) uploadPctText.textContent = `${pct}%`;
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try { resolve(JSON.parse(xhr.responseText)); }
          catch (_e) { reject(new Error("Invalid server response")); }
        } else {
          try { reject(new Error(JSON.parse(xhr.responseText || "{}").error || "Upload failed")); }
          catch (_e) { reject(new Error(`Server error: ${xhr.status}`)); }
        }
      };

      xhr.onerror = () => reject(new Error("Network connection lost"));
      xhr.send(formData);
    })().catch(err => reject(err));
  });
}

async function uploadFileChunked(file) {
  const uploadId = crypto.randomUUID();
  const totalChunks = Math.ceil(file.size / _CHUNK_SIZE);
  const authHeaders = await buildAuthHeaders({});

  if (uploadProgress) uploadProgress.classList.remove("hidden");
  if (btnPeek) btnPeek.disabled = true;

  let lastResult = null;

  for (let i = 0; i < totalChunks; i++) {
    const start = i * _CHUNK_SIZE;
    const end = Math.min(start + _CHUNK_SIZE, file.size);
    const chunkBlob = file.slice(start, end);

    const formData = new FormData();
    formData.append("chunkIndex", String(i));
    formData.append("totalChunks", String(totalChunks));
    formData.append("filename", file.name);
    formData.append("fileSize", String(file.size));
    formData.append("chunk", chunkBlob, file.name);

    lastResult = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_BASE}/api/upload/chunk/${encodeURIComponent(uploadId)}`);
      xhr.timeout = 0;
      authHeaders.forEach((value, key) => xhr.setRequestHeader(key, value));

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const overall = Math.round(((i + e.loaded / e.total) / totalChunks) * 100);
          if (uploadBar) uploadBar.style.width = `${overall}%`;
          if (uploadPctText) uploadPctText.textContent = `${overall}%`;
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try { resolve(JSON.parse(xhr.responseText)); }
          catch (_e) { reject(new Error("Invalid server response")); }
        } else {
          try { reject(new Error(JSON.parse(xhr.responseText || "{}").error || "Chunk upload failed")); }
          catch (_e) { reject(new Error(`Server error: ${xhr.status}`)); }
        }
      };

      xhr.onerror = () => reject(new Error("Network connection lost"));
      xhr.send(formData);
    });

    if (lastResult && lastResult.jobId) break;
  }

  return lastResult;
}

// ── Peek ─────────────────────────────────────────────────────────────────
btnPeek.addEventListener("click", async () => {
  if (!selectedFiles.length && !selectedRemoteArchives.length) return;
  if (!currentUser) return toast("Sign in to continue", "warn");
  if (!hasWorkspaceMembershipAccess()) {
    toast("Activate a membership before starting archive analysis.", "warn");
    navigateTo("pageAccount", "/profile");
    return;
  }

  btnPeek.disabled = true;

  if (!selectedRemoteArchives.length) {
    jobId = null;
  }
  peekBody.innerHTML = "";
  variantGrid.innerHTML = "";

  try {
    if (selectedRemoteArchives.length > 0) {
      const ids = selectedRemoteArchives.map(a => a.id);
      const label = selectedRemoteArchives.length === 1
        ? selectedRemoteArchives[0].filename
        : `${selectedRemoteArchives.length} archives`;
      addLog(`Reusing saved archive(s): ${label}...`, "info");

      // Use batch endpoint for all selections (works for 1 or many)
      const reuseRes = await apiFetch(`/api/reuse-batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobIds: ids }),
      });
      if (!reuseRes.ok) {
        const payload = await reuseRes.json().catch(() => ({}));
        throw new Error(payload.error || "Failed to reuse source archive(s).");
      }
      const reuseData = await reuseRes.json();
      if (!reuseData.jobId) throw new Error("Failed to create a new processing job.");
      jobId = reuseData.jobId;
      if (reuseData.job) upsertJob(reuseData.job);
    } else {
      const logName = selectedFiles.length > 1 ? `${selectedFiles.length} archives` : selectedFiles[0].name;
      addLog(`Uploading ${logName}...`, "info");
      const upData = await uploadFiles(selectedFiles);
      if (!upData.jobId) throw new Error(upData.error || "Upload failed.");

      jobId = upData.jobId;
      if (upData.job) upsertJob(upData.job);

      if (uploadProgress) uploadProgress.classList.add("hidden");
      if (fileChosen) fileChosen.classList.add("hidden");
      if (dropZone) dropZone.classList.add("hidden");
    }

    await connectSocket(jobId);

    const pkRes = await apiFetch(`/api/peek/${jobId}`, { method: "POST" });
    if (!pkRes.ok) {
      const payload = await pkRes.json().catch(() => ({}));
      throw new Error(payload.error || "Peek request failed.");
    }
    addLog("Analyzing archive components…", "info");
    refreshJobs({ quiet: true });

  } catch (err) {
    toast(err.message, "error");
    addLog(err.message, "error");
  } finally {
    if (uploadProgress) uploadProgress.classList.add("hidden");
    if (uploadBar) uploadBar.style.width = "0%";
    if (uploadPctText) uploadPctText.textContent = "0%";
    btnPeek.disabled = !hasWorkspaceMembershipAccess();
  }
});

// ── Render Peek Table ─────────────────────────────────────────────────────
function renderPeekTable(rows) {
  if (!rows || rows.length === 0) { toast("No data vars found.", "warn"); return; }

  peekBody.innerHTML = "";
  const variants = new Set();

  rows.forEach(row => {
    if (row.fname_var && row.internal_var && row.internal_var !== "error") {
      variants.add(row.fname_var);
    }

    const hasHeight = row.height_labels && row.height_labels.length > 0;
    const heightCell = hasHeight
      ? `<span class="badge badge-orange">${escapeHtml(row.height_dim)} · ${row.height_labels.length} level${row.height_labels.length > 1 ? "s" : ""}</span><br>
         <span style="color:var(--text-3);font-size:.72em">${escapeHtml(row.height_labels.join(", "))}</span>`
      : `<span style="color:var(--text-3)">— no height dim</span>`;

    const colBadges = (row.csv_columns || []).map(c => `<span class="col-badge">${escapeHtml(c)}</span>`).join("");

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><b>${escapeHtml(row.fname_var)}</b></td>
      <td><span class="badge badge-blue">${escapeHtml(row.internal_var || "—")}</span></td>
      <td>
        <span style="color:var(--text-2)">${escapeHtml(row.long_name || "—")}</span><br>
        <span style="color:var(--accent-2);font-size:.72em">${escapeHtml(row.units || "—")}</span>
      </td>
      <td>${heightCell}</td>
      <td>${colBadges || "—"}</td>
    `;
    peekBody.appendChild(tr);
  });

  cardPeek.classList.remove("hidden");
  const step2Action = document.getElementById("homeStep2Action");
  if (step2Action) step2Action.classList.remove("hidden");

  // homeWizard transition
  if (homeWizard) {
    homeWizard.updateUI();
    homeWizard.goTo("variables");
    document.getElementById("btnSkipPeek").classList.remove("hidden");
  }
  buildVariantChips([...variants]);
}

// ── Variant Chips ─────────────────────────────────────────────────────────
function buildVariantChips(variants) {
  variantGrid.innerHTML = "";
  variants.forEach(fv => {
    const chip = document.createElement("div");
    chip.className = "variant-chip selected tooltip";
    chip.dataset.fv = fv;
    chip.setAttribute("tabindex", "0");
    chip.setAttribute("role", "button");
    chip.setAttribute("data-tooltip", `Variable: ${escapeHtml(fv)}. Click to include/exclude from CSV output.`);
    chip.setAttribute("aria-label", `Variable ${escapeHtml(fv)}, click to toggle`);
    chip.innerHTML = `
      <span class="vc-icon">📄</span>
      <span>${escapeHtml(fv)}</span>
      <span class="vc-check">✓</span>
    `;
    const toggle = () => { chip.classList.toggle("selected"); updateSelCount(); };
    chip.addEventListener("click", toggle);
    chip.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    variantGrid.appendChild(chip);
  });
  updateSelCount();
  cardVariants.classList.remove("hidden");
  const step3Action = document.getElementById("homeStep3Action");
  if (step3Action) step3Action.classList.remove("hidden");
}

function renderFilterTable() {
  const body = document.getElementById("filterBody");
  if (body) {
    if (spatialFilters.length === 0) {
      body.innerHTML = '<tr><td colspan="3" style="text-align:center; color:var(--fg-dark);">No points added. All data will be included.</td></tr>';
    } else {
      body.innerHTML = spatialFilters.map((p, i) => `
        <tr>
            <td style="padding: 8px;">${p.lat.toFixed(2)}</td>
            <td style="padding: 8px;">${p.lon.toFixed(2)}</td>
            <td style="padding: 8px; text-align: right;"><button class="btn-icon" onclick="removeFilter(${i})" style="color:var(--error); background:none; border:none; cursor:pointer;">✕</button></td>
        </tr>
    `).join("");
    }
  }
  // The point count decides ERA5 region validity (points → enclosing box), so
  // keep the Convert button, the required marker and the wizard's Next in sync
  // on every add/remove/preset edit.
  refreshConvertButton();
  if (homeWizard) homeWizard.updateUI();
}

window.removeFilter = function (index) {
  spatialFilters.splice(index, 1);
  renderFilterTable();
};

window.applyCoordPreset = (presetName = "KANGSABATI") => {
  const presets = {
    "KANGSABATI": [
      [85.99845, 23.46651], [86.03873, 23.39966], [86.13116, 23.38171],
      [86.24336, 23.37821], [86.37229, 23.36955], [86.47324, 23.37478],
      [86.5495, 23.35413], [86.05315, 23.30525], [86.13334, 23.29552],
      [86.25068, 23.29613], [86.36803, 23.29665], [86.48537, 23.29708],
      [86.58501, 23.28721], [86.07477, 23.24063], [86.14779, 23.22329],
      [86.28034, 23.23585], [86.36338, 23.22292], [86.51498, 23.22158],
      [86.60115, 23.1874], [86.67491, 23.16197], [86.62906, 23.10543],
      [86.69553, 23.08439]
    ]
  };

  const coords = presets[presetName.toUpperCase()];
  if (!coords) return window.toast && window.toast("Preset not found.", "error");

  spatialFilters = coords.map(c => ({ lon: c[0], lat: c[1] }));
  renderFilterTable();
  if (window.toast) window.toast(`Loaded ${coords.length} points from ${presetName} preset.`, "success");
  if (typeof addLog === "function") addLog(`>> SPATIAL_PRESET_LOADED: ${presetName} [${coords.length} POINTS]`, "info");
};

// ── Region picker (wizard step 4) ─────────────────────────────────────────
// One region object goes to the server; points are just one of its modes. The
// legacy `spatialFilters`/`distanceThreshold` globals stay the source of truth
// for POINTS so the existing table code is untouched — buildRegionPayload()
// reads them back out at submit time.

const REGION_BBOX_EDGES = ["north", "south", "east", "west"];

/**
 * Record the peeked archive's horizontal grid.
 *
 * Re-validated client-side even though the server already sanitized it, because
 * this feeds a size estimate the user makes decisions on — and an old persisted
 * job may carry a grid from before the server-side check existed.
 */
function setDatasetGrid(grid) {
  const nLat = Number(grid?.nLat);
  const nLon = Number(grid?.nLon);
  datasetGrid = (Number.isFinite(nLat) && Number.isFinite(nLon) && nLat > 0 && nLon > 0)
    ? grid
    : null;
  renderRegionGridSummary();
  if (regionMode === "bbox") updateBboxEstimate();
}

function resetRegionSelection() {
  regionMode = "all";
  regionBbox = { north: null, south: null, east: null, west: null };
  regionGridStepDeg = null;
  uploadedRegion = null;
  // datasetGrid is intentionally NOT cleared here — it belongs to the peeked
  // archive, and a new job re-peeks and overwrites it. Clearing it would only
  // blank the estimate between peek and the region step.

  const north = $("inputBboxNorth"), south = $("inputBboxSouth");
  const east = $("inputBboxEast"), west = $("inputBboxWest");
  const step = $("inputGridStep"), file = $("inputRegionFile");
  [north, south, east, west, step].forEach((el) => { if (el) el.value = ""; });
  if (file) file.value = "";

  const status = $("regionUploadStatus");
  if (status) { status.textContent = "No boundary uploaded."; status.style.color = "var(--fg-dim)"; }

  setRegionTab("all", { silent: true });
}

function setRegionTab(mode, { silent = false } = {}) {
  regionMode = mode;
  document.querySelectorAll("[data-region-tab]").forEach((btn) => {
    const active = btn.dataset.regionTab === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  const panes = {
    all: "regionPaneAll",
    points: "regionPanePoints",
    bbox: "regionPaneBbox",
    geojson: "regionPaneUpload",
  };
  Object.entries(panes).forEach(([m, id]) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("hidden", m !== mode);
  });
  if (!silent && homeWizard) homeWizard.updateUI();
  if (mode === "bbox") updateBboxEstimate();
  // Region requirement + Convert enablement depend on the active sub-tab (esp.
  // for ERA5, where "all" is invalid and points become a box), so re-sync both.
  refreshConvertButton();
}

/** Read the four bbox inputs into regionBbox, coercing blanks to null. */
function readBboxInputs() {
  const num = (id) => {
    const raw = ($(id)?.value ?? "").trim();
    if (raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN; // NaN marks "present but not a number"
  };
  regionBbox = {
    north: num("inputBboxNorth"),
    south: num("inputBboxSouth"),
    east: num("inputBboxEast"),
    west: num("inputBboxWest"),
  };
  const stepRaw = ($("inputGridStep")?.value ?? "").trim();
  regionGridStepDeg = stepRaw === "" ? null : Number(stepRaw);
}

/**
 * Human-readable reasons the current region selection cannot be submitted.
 * Empty array = ready. Mirrors validateRegion() on the server so the user is
 * told at the step, not after a rejected convert.
 */
function regionSelectionErrors() {
  const era5 = selectedSource === "era5";

  if (regionMode === "all") {
    // ERA5 has no "whole grid" — CDS must be given a rectangle.
    return era5
      ? ["ERA5 needs a region: draw a bounding box, upload a boundary, or place points."]
      : [];
  }

  if (regionMode === "points") {
    if (era5) {
      // Points are honoured for ERA5 by downloading their enclosing box, so at
      // least one point is required; empty points is not "whole grid" here.
      return spatialFilters.length
        ? []
        : ["Place at least one point — ERA5 downloads the box that covers them."];
    }
    // Upload/CMIP6: points mode is optional-empty by long-standing behaviour —
    // no points just means the whole grid, exactly as before this picker existed.
    return [];
  }

  if (regionMode === "bbox") {
    readBboxInputs();
    const { north, south, east, west } = regionBbox;
    const vals = [north, south, east, west];
    if (vals.every((v) => v === null)) return ["Enter the bounding box edges."];
    if (vals.some((v) => v === null)) return ["All four bounding box edges are required."];
    if (vals.some((v) => Number.isNaN(v))) return ["Bounding box edges must be numbers."];
    const errs = [];
    if (south >= north) errs.push("South must be less than north.");
    if (east === west) errs.push("East and west must differ.");
    if (south < -90 || north > 90) errs.push("Latitudes must be between -90 and 90.");
    if ([east, west].some((v) => v < -180 || v > 180)) errs.push("Longitudes must be between -180 and 180.");
    if (regionGridStepDeg !== null && (!Number.isFinite(regionGridStepDeg) || regionGridStepDeg < 0)) {
      errs.push("Grid step must be a positive number of degrees.");
    }
    return errs;
  }

  if (regionMode === "geojson") {
    if (!uploadedRegion?.regionId) return ["Upload a boundary file first."];
    return [];
  }

  return [];
}

/**
 * Smallest bounding box covering the placed points, padded by one grid cell so
 * every point keeps its surrounding cells (and so a single point or a collinear
 * set never collapses into a degenerate box the server would reject). Returns
 * null when there are no points. Mirrors how the CMIP6/GEE path turns points
 * into an enclosing rectangle.
 */
function pointsToBbox(padDeg = 0.25) {
  if (!spatialFilters.length) return null;
  const lats = spatialFilters.map(p => p.lat).filter(Number.isFinite);
  const lons = spatialFilters.map(p => p.lon).filter(Number.isFinite);
  if (!lats.length || !lons.length) return null;
  const clampLat = v => Math.max(-90, Math.min(90, v));
  const clampLon = v => Math.max(-180, Math.min(180, v));
  return {
    south: clampLat(Math.min(...lats) - padDeg),
    north: clampLat(Math.max(...lats) + padDeg),
    west: clampLon(Math.min(...lons) - padDeg),
    east: clampLon(Math.max(...lons) + padDeg),
  };
}

/**
 * Build the region object for the convert payload, or null to send none
 * (whole grid / legacy points). Points mode returns null on purpose for the
 * upload/CMIP6 flows: the server still receives spatialFilters/distanceThreshold
 * and synthesizes the identical points region, keeping legacy CSVs byte-identical.
 *
 * ERA5 is the exception — CDS can only subset by rectangle, so points are turned
 * into their enclosing bounding box here (chosen behaviour) rather than rejected.
 */
function buildRegionPayload() {
  if (regionMode === "points") {
    if (selectedSource === "era5") {
      const bbox = pointsToBbox();
      if (!bbox) return null;
      const region = { mode: "bbox", bbox };
      if (regionGridStepDeg && regionGridStepDeg > 0) region.gridStepDeg = regionGridStepDeg;
      return region;
    }
    return null;
  }
  if (regionMode === "all") return null;

  if (regionMode === "bbox") {
    readBboxInputs();
    const region = { mode: "bbox", bbox: { ...regionBbox } };
    if (regionGridStepDeg && regionGridStepDeg > 0) region.gridStepDeg = regionGridStepDeg;
    return region;
  }

  if (regionMode === "geojson" && uploadedRegion?.regionId) {
    const region = { mode: "geojson", regionId: uploadedRegion.regionId };
    if (regionGridStepDeg && regionGridStepDeg > 0) region.gridStepDeg = regionGridStepDeg;
    return region;
  }

  return null;
}

/** Distinct latitudes/longitudes a bbox keeps against the peeked grid. */
function bboxCellCounts(bbox, grid) {
  if (!grid || !Number.isFinite(grid.resLatDeg) || !Number.isFinite(grid.resLonDeg)) return null;
  if (grid.resLatDeg <= 0 || grid.resLonDeg <= 0) return null;

  const latSpan = Math.max(0, bbox.north - bbox.south);
  // Width the way the box is actually walked west→east, so a dateline-crossing
  // box is charged for what it covers, not 360 minus it.
  const lonSpan = bbox.east >= bbox.west ? bbox.east - bbox.west : 360 - bbox.west + bbox.east;

  const step = (regionGridStepDeg && regionGridStepDeg > 0) ? regionGridStepDeg : null;
  const latRes = step ? Math.max(grid.resLatDeg, step) : grid.resLatDeg;
  const lonRes = step ? Math.max(grid.resLonDeg, step) : grid.resLonDeg;

  // +1 because both endpoints of the span carry a cell (fencepost).
  const nLat = Math.min(grid.nLat, Math.floor(latSpan / latRes) + 1);
  const nLon = Math.min(grid.nLon, Math.floor(lonSpan / lonRes) + 1);
  return { nLat: Math.max(0, nLat), nLon: Math.max(0, nLon) };
}

// ERA5's published grid. Fixed and known, so an ERA5 bounding box can be sized
// without peeking anything — there is no archive to peek in that flow.
const ERA5_TARGET_GRID = {
  nLat: 721,
  nLon: 1440,
  resLatDeg: 0.25,
  resLonDeg: 0.25,
  lonConvention: "-180-180",
  nTime: null,
  south: -90,
  north: 90,
  west: -180,
  east: 180,
};

/** The grid a region selection is being sized against, whichever source it is. */
function effectiveRegionGrid() {
  return selectedSource === "era5" ? ERA5_TARGET_GRID : datasetGrid;
}

function updateBboxEstimate() {
  const box = $("bboxEstimate");
  if (!box) return;

  const errs = regionSelectionErrors();
  if (regionMode === "bbox" && errs.length) {
    box.innerHTML = `<span style="color:var(--fg-dark)">${errs[0]}</span>`;
    return;
  }

  const grid = effectiveRegionGrid();
  if (!grid) {
    box.innerHTML = `Peek the archive first to estimate output size, or continue — the box still applies.`;
    return;
  }

  const counts = bboxCellCounts(regionBbox, grid);
  if (!counts) {
    box.innerHTML = `Grid resolution unavailable for this archive; the box still applies, size cannot be estimated.`;
    return;
  }

  const cells = counts.nLat * counts.nLon;
  const nTime = Number.isFinite(grid.nTime) && grid.nTime > 0 ? grid.nTime : null;
  const rows = nTime ? cells * nTime : null;
  // ~24 bytes per numeric CSV cell is a deliberately rough order-of-magnitude
  // figure, labelled as such — one variable column, comma, typical float width.
  const approxBytes = rows ? rows * 24 : null;

  const label = selectedSource === "era5" ? "ERA5 grid" : "archive grid";
  const bits = [
    `≈ ${counts.nLat.toLocaleString()} × ${counts.nLon.toLocaleString()} = <b>${cells.toLocaleString()}</b> grid cells`,
    rows ? `≈ <b>${rows.toLocaleString()}</b> rows across ${nTime.toLocaleString()} timestep${nTime === 1 ? "" : "s"}` : null,
    approxBytes ? `≈ <b>${formatBytesRough(approxBytes)}</b> per variable (rough)` : null,
    `${label}: ${grid.nLat}×${grid.nLon} @ ${grid.resLatDeg}°×${grid.resLonDeg}°, lon ${grid.lonConvention}`,
    // ERA5 sizing lives on the ERA5 step, where the timestep count is known.
    selectedSource === "era5"
      ? `<span style="color:var(--fg-dark)">Full output size is shown on the ERA5 request step.</span>`
      : null,
  ].filter(Boolean);

  box.innerHTML = bits.join("<br>");
}

function formatBytesRough(bytes) {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Refresh the whole step-4 UI from current state (called on entry). */
function refreshRegionUI() {
  // CMIP6 runs on GEE which queries a geographic region — a global query
  // times out, so disable the WHOLE_GRID tab and redirect to BBOX.
  const isCmip6 = selectedSource === "cmip6";
  const allTab = document.querySelector("[data-region-tab='all']");
  if (allTab) {
    allTab.disabled = isCmip6;
    allTab.classList.toggle("tab-disabled", isCmip6);
    allTab.title = isCmip6 ? "WHOLE_GRID is not supported for CMIP6 (GEE global queries time out)" : "";
  }
  if (isCmip6 && regionMode === "all") {
    setRegionTab("bbox");
  }
  renderRegionGridSummary();
  if (regionMode === "bbox") updateBboxEstimate();
  if (homeWizard) homeWizard.updateUI();
}

function renderRegionGridSummary() {
  const el = $("regionGridSummary");
  if (!el) return;
  const g = effectiveRegionGrid();
  if (!g) { el.textContent = ""; return; }
  const res = (Number.isFinite(g.resLatDeg) && Number.isFinite(g.resLonDeg))
    ? ` at ${g.resLatDeg}°×${g.resLonDeg}° resolution` : "";
  const lead = selectedSource === "era5" ? "ERA5 grid" : "Detected grid";
  el.textContent = `${lead}: ${g.nLat}×${g.nLon} cells${res}, covering `
    + `lat ${g.south}…${g.north}, lon ${g.west}…${g.east}.`;
}

async function uploadRegionBoundary() {
  const fileEl = $("inputRegionFile");
  const status = $("regionUploadStatus");
  const file = fileEl?.files?.[0];
  if (!file) {
    if (status) { status.textContent = "Choose a .geojson, .json, or .zip file first."; status.style.color = "var(--fg-dark)"; }
    return;
  }

  const btn = $("btnRegionUpload");
  if (btn) { btn.disabled = true; btn.textContent = "Uploading…"; }
  if (status) { status.textContent = "Uploading and inspecting boundary…"; status.style.color = "var(--fg-dim)"; }

  try {
    const form = new FormData();
    form.append("region", file);
    // Note: no Content-Type header — the browser sets the multipart boundary.
    const res = await apiFetch("/api/region/upload", { method: "POST", body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.message || "Upload failed.");

    uploadedRegion = { regionId: data.region?.regionId, info: data.info || null };
    const info = data.info || {};
    const bb = info.bbox || {};
    if (status) {
      status.style.color = "var(--green)";
      status.innerHTML = [
        `✓ ${escapeHtml(info.originalName || file.name)} accepted`,
        `${info.geometryType || "geometry"}, ${info.featureCount ?? "?"} feature(s)`,
        `extent: lat ${round4(bb.south)}…${round4(bb.north)}, lon ${round4(bb.west)}…${round4(bb.east)}`,
        `Only cells inside this boundary will be written.`,
      ].join("<br>");
    }
    if (homeWizard) homeWizard.updateUI();
    window.toast && window.toast("Boundary uploaded.", "success");
  } catch (err) {
    uploadedRegion = null;
    if (status) { status.style.color = "var(--error)"; status.textContent = `✗ ${err.message}`; }
    window.toast && window.toast(err.message, "error");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Upload Boundary"; }
  }
}

function round4(v) {
  return Number.isFinite(Number(v)) ? Number(v).toFixed(4) : "?";
}

// ── ERA5 request builder (wizard step "era5") ─────────────────────────────
// The size estimate comes from the SERVER, not from arithmetic repeated here.
// It has to agree exactly with the number the submit route rejects against,
// and two copies of that formula would eventually disagree — at which point a
// user sees "fits" and then "too large" for the same request.

let era5LevelType = "single";          // "single" | "pressure"
let era5SelectedVars = new Set();
let era5SelectedLevels = new Set();
let era5SelectedHours = new Set();
let era5TokenReady = false;
let era5EstimateTimer = null;
let era5LastEstimate = null;

const ERA5_HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);

/** Build a chip grid. Mirrors the variant-chip markup used by the outputs step. */
function renderChipGrid(container, items, selectedSet, onToggle, icon) {
  if (!container) return;
  container.innerHTML = "";
  items.forEach(({ id, label }) => {
    const chip = document.createElement("div");
    const isOn = selectedSet.has(id);
    chip.className = `variant-chip${isOn ? " selected" : ""}`;
    chip.dataset.value = id;
    chip.setAttribute("tabindex", "0");
    chip.setAttribute("role", "button");
    chip.setAttribute("aria-label", `${label}, click to toggle`);
    chip.innerHTML = `
      <span class="vc-icon">${icon}</span>
      <span>${label}</span>
      <span class="vc-check">✓</span>
    `;
    const toggle = () => {
      if (selectedSet.has(id)) selectedSet.delete(id);
      else selectedSet.add(id);
      chip.classList.toggle("selected");
      onToggle();
    };
    chip.addEventListener("click", toggle);
    chip.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    container.appendChild(chip);
  });
}

function era5VariableCatalog() {
  return era5LevelType === "pressure" ? ERA5_PRESSURE_LEVEL_VARS : ERA5_SINGLE_LEVEL_VARS;
}

function renderEra5Controls() {
  renderChipGrid(
    document.getElementById("era5VarGrid"),
    era5VariableCatalog(),
    era5SelectedVars,
    onEra5SelectionChanged,
    "🌡️"
  );
  renderChipGrid(
    document.getElementById("era5LevelGrid"),
    ERA5_PRESSURE_LEVELS.map((hPa) => ({ id: String(hPa), label: `${hPa}` })),
    era5SelectedLevels,
    onEra5SelectionChanged,
    "📏"
  );
  renderChipGrid(
    document.getElementById("era5HourGrid"),
    ERA5_HOURS.map((h) => ({ id: h, label: h })),
    era5SelectedHours,
    onEra5SelectionChanged,
    "🕐"
  );

  const levelsWrap = document.getElementById("era5LevelsWrap");
  if (levelsWrap) levelsWrap.classList.toggle("hidden", era5LevelType !== "pressure");
}

function setEra5LevelType(type) {
  if (type === era5LevelType) return;
  era5LevelType = type;
  // Variable ids do not overlap between the two catalogs (`temperature` is a
  // pressure-level name, `2m_temperature` a single-level one), so a stale
  // selection would silently submit a variable the chosen dataset rejects.
  era5SelectedVars.clear();
  if (type === "single") era5SelectedLevels.clear();

  document.querySelectorAll("[data-era5-level]").forEach((btn) => {
    const on = btn.dataset.era5Level === type;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  });

  renderEra5Controls();
  onEra5SelectionChanged();
}

/** The spec sent to the server; also what the estimate is computed from. */
function buildEra5Spec() {
  const spec = {
    variables: [...era5SelectedVars],
    dateStart: document.getElementById("inputEra5Start")?.value || "",
    dateEnd: document.getElementById("inputEra5End")?.value || "",
  };
  // Omitted rather than sent empty: the server reads `null` as "all 24 hours"
  // and an empty array as an error, and those must not be confused.
  const hours = [...era5SelectedHours].sort();
  if (hours.length) spec.hours = hours;
  if (era5LevelType === "pressure" && era5SelectedLevels.size) {
    spec.levels = [...era5SelectedLevels].map(Number).sort((a, b) => b - a);
  }
  const region = buildRegionPayload();
  if (region) spec.region = region;
  return spec;
}

/** Client-side gate. Deliberately loose — the server is the real authority. */
function era5SelectionErrors() {
  const errors = [];
  if (!era5TokenReady) {
    errors.push("Add your Copernicus CDS token in Settings before requesting ERA5 data.");
  }
  if (!era5SelectedVars.size) errors.push("Select at least one ERA5 variable.");
  if (era5LevelType === "pressure" && !era5SelectedLevels.size) {
    errors.push("Select at least one pressure level.");
  }
  const start = document.getElementById("inputEra5Start")?.value || "";
  const end = document.getElementById("inputEra5End")?.value || "";
  if (!start || !end) errors.push("Choose a start and end date.");
  else if (end < start) errors.push("The end date is before the start date.");
  return errors;
}

function onEra5SelectionChanged() {
  const errors = era5SelectionErrors();
  const box = document.getElementById("era5Estimate");
  if (box && errors.length) {
    box.textContent = errors[0];
    era5LastEstimate = null;
  }
  refreshConvertButton();
  if (homeWizard) homeWizard.updateUI();
  if (!errors.length) scheduleEra5Estimate();
}

/**
 * Debounced because it is a network call on every keystroke and chip click.
 * 350ms is long enough to coalesce a burst of chip clicks and short enough
 * that the number feels live.
 */
function scheduleEra5Estimate() {
  clearTimeout(era5EstimateTimer);
  era5EstimateTimer = setTimeout(fetchEra5Estimate, 350);
}

async function fetchEra5Estimate() {
  const box = document.getElementById("era5Estimate");
  if (!box) return;
  const spec = buildEra5Spec();

  try {
    const res = await apiFetch("/api/sources/era5/estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(spec),
    });
    const data = await res.json();
    if (!res.ok) {
      box.textContent = data?.error || "Could not estimate this request.";
      era5LastEstimate = null;
      return;
    }

    era5LastEstimate = data.estimate;
    const e = data.estimate;
    const overBudget = Number.isFinite(data.available) && e.csvBytes > data.available;
    // The absolute ceiling applies even when there is no storage limit to
    // compare against, so it is checked separately from `available`.
    const overCeiling = Number.isFinite(data.ceiling) && e.csvBytes > data.ceiling;

    box.innerHTML = `
      <div>≈ <strong>${e.rows.toLocaleString()}</strong> rows
        (${e.timesteps.toLocaleString()} timesteps × ${e.cells.toLocaleString()} grid cells)</div>
      <div>${e.columns} data column(s) · ≈ <strong>${formatBytesRough(e.gzBytes || Math.round(e.csvBytes / 4))}</strong> compressed</div>
      ${Number.isFinite(data.available)
        ? `<div style="color: var(--${overBudget ? "error" : "fg-dark"})">
             ${overBudget ? "Exceeds" : "Within"} your available storage
             (${formatBytesRough(data.available)})
           </div>`
        : ""}
      ${overCeiling
        ? `<div style="color: var(--error)">
             Above the ${formatBytesRough(data.ceiling)} per-request ceiling — this will be rejected.
           </div>`
        : ""}
      <div style="color: var(--fg-dark)">
        Copernicus queue time is outside our control and can be tens of minutes.
      </div>
    `;

    if (data.attribution) {
      const attr = document.getElementById("era5Attribution");
      if (attr) attr.textContent = data.attribution;
    }
  } catch (err) {
    box.textContent = `Could not reach the estimate service: ${err.message}`;
    era5LastEstimate = null;
  }
}

/** Report whether a CDS token is on file. Never receives the token itself. */
async function refreshEra5TokenStatus() {
  const box = document.getElementById("era5TokenStatus");
  if (!box) return;
  try {
    const res = await apiFetch("/api/credentials/cds");
    const data = await res.json();

    // A failed request is NOT the same as "no token on file". Reporting it as
    // one sends the user to Settings to re-enter a token that is already there
    // and was never the problem.
    if (!res.ok) {
      era5TokenReady = false;
      box.innerHTML = `<span style="color: var(--error)">✗</span> Could not check your Copernicus credentials: ${escapeHtml(data?.error || res.status)}`;
      if (homeWizard) homeWizard.updateUI();
      return;
    }

    era5TokenReady = Boolean(data?.hasToken);

    if (data?.hasToken) {
      box.innerHTML = `<span style="color: var(--success)">✓</span> Copernicus token on file (ending ${escapeHtml(data.last4 || "????")}).`;
    } else if (data?.stale) {
      // The blob is on disk but no longer decryptable — almost always a
      // SERVER_SECRET rotation. Say what to do, not just that it failed.
      era5TokenReady = false;
      box.innerHTML = `<span style="color: var(--error)">✗</span> Your stored Copernicus token can no longer be read and must be re-entered. <a href="#" data-open-cds style="color: var(--cyan)">Open Settings →</a>`;
    } else {
      box.innerHTML = `<span style="color: var(--error)">✗</span> No Copernicus token on file — ERA5 downloads use <em>your</em> CDS account. <a href="#" data-open-cds style="color: var(--cyan)">Add it in Settings →</a>`;
    }
    // Wire whichever link variant was rendered to jump straight to the tab.
    box.querySelector("[data-open-cds]")?.addEventListener("click", (e) => {
      e.preventDefault();
      openCredentialsSettings();
    });
  } catch (err) {
    era5TokenReady = false;
    box.textContent = `Could not check your Copernicus credentials: ${err.message}`;
  }
  if (homeWizard) homeWizard.updateUI();
}

// ── CMIP6 via Google Earth Engine (wizard step "cmip6") ───────────────────

const GEE_MODELS = [
  "ACCESS-CM2","ACCESS-ESM1-5","BCC-CSM2-MR","CESM2","CESM2-WACCM",
  "CMCC-CM2-SR5","CMCC-ESM2","CNRM-CM6-1","CNRM-ESM2-1","CanESM5",
  "EC-Earth3","EC-Earth3-Veg-LR","FGOALS-g3","GFDL-CM4","GFDL-ESM4",
  "GISS-E2-1-G","HadGEM3-GC31-LL","HadGEM3-GC31-MM","IITM-ESM","INM-CM4-8",
  "INM-CM5-0","IPSL-CM6A-LR","KACE-1-0-G","KIOST-ESM","MIROC-ES2L",
  "MIROC6","MPI-ESM1-2-HR","MPI-ESM1-2-LR","MRI-ESM2-0","NESM3",
  "NorESM2-LM","NorESM2-MM","TaiESM1","UKESM1-0-LL","BCC-ESM1",
];

const GEE_VARIABLES = [
  { id: "tas",      label: "tas",      title: "Mean temperature" },
  { id: "tasmax",   label: "tasmax",   title: "Max temperature" },
  { id: "tasmin",   label: "tasmin",   title: "Min temperature" },
  { id: "pr",       label: "pr",       title: "Precipitation" },
  { id: "hurs",     label: "hurs",     title: "Relative humidity" },
  { id: "huss",     label: "huss",     title: "Specific humidity" },
  { id: "psl",      label: "psl",      title: "Sea-level pressure" },
  { id: "rlds",     label: "rlds",     title: "LW downwelling radiation" },
  { id: "rsds",     label: "rsds",     title: "SW downwelling radiation" },
  { id: "sfcWind",  label: "sfcWind",  title: "Near-surface wind speed" },
];

let geeServerReady = false;

const CMIP6_SCENARIO_DATES = {
  historical: { min: "1950-01-01", max: "2014-12-31", defaultStart: "1980-01-01", defaultEnd: "2014-12-31" },
  ssp245:     { min: "2015-01-01", max: "2100-12-31", defaultStart: "2020-01-01", defaultEnd: "2020-12-31" },
  ssp585:     { min: "2015-01-01", max: "2100-12-31", defaultStart: "2020-01-01", defaultEnd: "2020-12-31" },
};

const cmip6SelectedVars = new Set();
const cmip6SelectedModels = new Set(["ACCESS-CM2"]);
let cmip6ModelWired = false;

// ── ESGF state ────────────────────────────────────────────────────────────────
let esgfResolvedFiles = [];
let esgfResolving = false;

// ── AWS state ─────────────────────────────────────────────────────────────────
const awsSelectedVars = new Set();
const AWS_CATALOG = [
  { id: "air_pressure_at_mean_sea_level", label: "Mean SL Pressure" },
  { id: "air_temperature_at_2_metres", label: "2m Temperature" },
  { id: "dew_point_temperature_at_2_metres", label: "2m Dewpoint" },
  { id: "eastward_wind_at_10_metres", label: "10m U Wind" },
  { id: "northward_wind_at_10_metres", label: "10m V Wind" },
  { id: "precipitation_amount_1hour_Accumulation", label: "Precipitation" },
  { id: "surface_air_pressure", label: "Surface Pressure" },
  { id: "sea_surface_temperature", label: "Sea Surface Temp" },
  { id: "skin_temperature", label: "Skin Temperature" },
  { id: "air_temperature_at_2_metres_1hour_Maximum", label: "2m Temp Max" },
  { id: "air_temperature_at_2_metres_1hour_Minimum", label: "2m Temp Min" },
  {
    id: "integral_wrt_time_of_surface_direct_downwelling_shortwave_flux_in_air_1hour_Accumulation",
    label: "Solar Radiation",
  },
  { id: "snow_density", label: "Snow Density" },
  { id: "snow_depth", label: "Snow Depth" },
];

function renderCmip6VarGrid() {
  const grid = document.getElementById("cmip6VarGrid");
  if (!grid) return;
  grid.innerHTML = GEE_VARIABLES.map(v => `
    <button class="variant-chip${cmip6SelectedVars.has(v.id) ? " selected" : ""}"
      data-var="${v.id}" title="${v.title}" style="font-size:0.7rem; padding:4px 10px;">
      ${v.label}
    </button>
  `).join("");
  grid.querySelectorAll("[data-var]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.var;
      if (cmip6SelectedVars.has(id)) cmip6SelectedVars.delete(id);
      else cmip6SelectedVars.add(id);
      btn.classList.toggle("selected", cmip6SelectedVars.has(id));
      onCmip6FormChanged();
    });
  });
}

// ── CMIP6 model multiselect (searchable tag dropdown) ─────────────────────────
function renderCmip6ModelChips() {
  const chips = document.getElementById("cmip6ModelChips");
  if (!chips) return;
  chips.innerHTML = [...cmip6SelectedModels].map(m => `
    <span class="variant-chip selected" data-model="${m}"
      style="font-size:0.7rem; padding:3px 8px; display:inline-flex; align-items:center; gap:6px; cursor:default;">
      ${m}
      <span data-remove="${m}" role="button" aria-label="Remove ${m}" title="Remove"
        style="cursor:pointer; font-weight:700; opacity:0.8; line-height:1;">×</span>
    </span>
  `).join("");
  chips.querySelectorAll("[data-remove]").forEach(x => {
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      cmip6SelectedModels.delete(x.dataset.remove);
      renderCmip6ModelChips();
      renderCmip6ModelMenu(document.getElementById("cmip6ModelSearch")?.value || "");
      onCmip6FormChanged();
    });
  });
}

function renderCmip6ModelMenu(filter = "") {
  const menu = document.getElementById("cmip6ModelMenu");
  if (!menu) return;
  const f = filter.trim().toLowerCase();
  const matches = GEE_MODELS.filter(m => m.toLowerCase().includes(f));
  if (!matches.length) {
    menu.innerHTML = `<div style=”padding:8px 10px; font-size:0.7rem; color:var(--fg-dark);”>No models match &#8220;${escapeHtml(filter)}&#8221;.</div>`;
    return;
  }
  menu.innerHTML = matches.map(m => {
    const on = cmip6SelectedModels.has(m);
    return `<div class="cmip6-model-option" data-model="${m}" role="option" aria-selected="${on}"
      style="padding:6px 10px; font-size:0.72rem; cursor:pointer; display:flex; align-items:center;
             justify-content:space-between; gap:8px; ${on ? "color:var(--cyan);" : "color:var(--fg);"}">
      <span>${m}</span>${on ? '<span style="font-weight:700;">✓</span>' : ""}
    </div>`;
  }).join("");
  menu.querySelectorAll(".cmip6-model-option").forEach(opt => {
    // mousedown (not click) so the toggle fires before the search input blurs.
    opt.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const m = opt.dataset.model;
      if (cmip6SelectedModels.has(m)) cmip6SelectedModels.delete(m);
      else cmip6SelectedModels.add(m);
      renderCmip6ModelChips();
      renderCmip6ModelMenu(document.getElementById("cmip6ModelSearch")?.value || "");
      onCmip6FormChanged();
      document.getElementById("cmip6ModelSearch")?.focus();
    });
    opt.addEventListener("mouseenter", () => { opt.style.background = "rgba(255,255,255,0.06)"; });
    opt.addEventListener("mouseleave", () => { opt.style.background = ""; });
  });
}

function openCmip6ModelMenu() {
  const menu = document.getElementById("cmip6ModelMenu");
  const search = document.getElementById("cmip6ModelSearch");
  if (!menu) return;
  renderCmip6ModelMenu(search?.value || "");
  menu.style.display = "block";
  search?.setAttribute("aria-expanded", "true");
}

function closeCmip6ModelMenu() {
  const menu = document.getElementById("cmip6ModelMenu");
  if (!menu) return;
  menu.style.display = "none";
  document.getElementById("cmip6ModelSearch")?.setAttribute("aria-expanded", "false");
}

function populateCmip6Models() {
  const control = document.getElementById("cmip6ModelControl");
  const search = document.getElementById("cmip6ModelSearch");
  if (!control || !search) return;
  renderCmip6ModelChips();
  if (cmip6ModelWired) return;
  cmip6ModelWired = true;

  control.addEventListener("click", () => { search.focus(); openCmip6ModelMenu(); });
  search.addEventListener("focus", openCmip6ModelMenu);
  search.addEventListener("input", () => openCmip6ModelMenu());
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const f = search.value.trim().toLowerCase();
      const top = GEE_MODELS.find(m => m.toLowerCase().includes(f));
      if (top) {
        cmip6SelectedModels.add(top);
        search.value = "";
        renderCmip6ModelChips();
        renderCmip6ModelMenu("");
        onCmip6FormChanged();
      }
    } else if (e.key === "Backspace" && !search.value) {
      const last = [...cmip6SelectedModels].pop();
      if (last) {
        cmip6SelectedModels.delete(last);
        renderCmip6ModelChips();
        renderCmip6ModelMenu(search.value);
        onCmip6FormChanged();
      }
    } else if (e.key === "Escape") {
      closeCmip6ModelMenu();
      search.blur();
    }
  });

  // Close on outside click (menu + control live inside the same relative wrapper).
  document.addEventListener("click", (e) => {
    const wrap = control.parentElement;
    if (wrap && !wrap.contains(e.target)) closeCmip6ModelMenu();
  });
}

function buildCmip6Spec() {
  const region = buildRegionPayload();
  const spec = {
    models: [...cmip6SelectedModels],
    scenario: document.getElementById("selectCmip6Scenario")?.value || "",
    variables: [...cmip6SelectedVars],
    dateStart: document.getElementById("inputCmip6GeeStart")?.value || "",
    dateEnd: document.getElementById("inputCmip6GeeEnd")?.value || "",
  };
  if (region) spec.region = region;
  return spec;
}

function cmip6SelectionErrors() {
  const errors = [];
  if (!geeServerReady) errors.push("CMIP6 downloads are not available — server Earth Engine is not configured.");
  if (cmip6SelectedModels.size === 0) errors.push("Select at least one model.");
  if (cmip6SelectedVars.size === 0) errors.push("Select at least one variable.");
  const start = document.getElementById("inputCmip6GeeStart")?.value;
  const end = document.getElementById("inputCmip6GeeEnd")?.value;
  if (!start) errors.push("Start date is required.");
  if (!end) errors.push("End date is required.");
  if (start && end && start > end) errors.push("Start date must be before end date.");
  const scenario = document.getElementById("selectCmip6Scenario")?.value;
  const range = CMIP6_SCENARIO_DATES[scenario];
  if (range && start && start < range.min) errors.push(`Start date must be ${range.min} or later for ${scenario}.`);
  if (range && end && end > range.max) errors.push(`End date must be ${range.max} or earlier for ${scenario}.`);
  return errors;
}

function onCmip6FormChanged() {
  refreshConvertButton();
  if (homeWizard) homeWizard.updateUI();
  const msg = document.getElementById("cmip6GeeValidationMsg");
  const errors = cmip6SelectionErrors();
  if (msg) msg.textContent = errors.length ? errors[0] : "";
}

function applyCmip6DateConstraints() {
  const scenario = document.getElementById("selectCmip6Scenario")?.value;
  const range = CMIP6_SCENARIO_DATES[scenario];
  if (!range) return;
  const startEl = document.getElementById("inputCmip6GeeStart");
  const endEl = document.getElementById("inputCmip6GeeEnd");
  if (startEl) {
    startEl.min = range.min;
    startEl.max = range.max;
    if (startEl.value < range.min || startEl.value > range.max) startEl.value = range.defaultStart;
  }
  if (endEl) {
    endEl.min = range.min;
    endEl.max = range.max;
    if (endEl.value < range.min || endEl.value > range.max) endEl.value = range.defaultEnd;
  }
  onCmip6FormChanged();
}

function updateGeeUI() {
  const formPanel = document.getElementById("cmip6GeeFormPanel");
  const unavail   = document.getElementById("cmip6GeeUnavailable");

  if (geeServerReady) {
    if (formPanel) formPanel.style.display = "block";
    if (unavail)   unavail.style.display = "none";
    populateCmip6Models();
    renderCmip6VarGrid();
    applyCmip6DateConstraints();
  } else {
    if (formPanel) formPanel.style.display = "none";
    if (unavail)   unavail.style.display = "block";
  }
  onCmip6FormChanged();
}

async function refreshGeeStatus() {
  try {
    const res = await apiFetch("/api/credentials/gee");
    const data = await res.json().catch(() => ({}));
    // GEE is ready if either:
    // 1. Server has service account configured (data.connected), OR
    // 2. User has provided OAuth credentials (data.userCredentials)
    geeServerReady = Boolean(data.connected || data.userCredentials);
  } catch {
    geeServerReady = false;
  }
  updateGeeUI();
}
window.refreshGeeStatus = refreshGeeStatus;


// Wire form inputs to refresh validation.
["selectCmip6Scenario", "inputCmip6GeeStart", "inputCmip6GeeEnd"]
  .forEach(id => {
    document.getElementById(id)?.addEventListener("change", onCmip6FormChanged);
    document.getElementById(id)?.addEventListener("input", onCmip6FormChanged);
  });
document.getElementById("selectCmip6Scenario")?.addEventListener("change", applyCmip6DateConstraints);

// ── ESGF helpers ──────────────────────────────────────────────────────────────

function esgfSelectionErrors() {
  const id = (document.getElementById("inputEsgfDatasetId")?.value || "").trim();
  const url = (document.getElementById("inputEsgfFileUrl")?.value || "").trim();
  const errors = [];
  if (!id && !url) {
    errors.push("Enter a CMIP6 dataset ID (starts with CMIP6.) or a direct HTTPS file URL.");
    return errors;
  }
  if (id && !id.startsWith("CMIP6.")) {
    errors.push("Dataset ID must start with 'CMIP6.' followed by dot-separated facets.");
  }
  if (url && !/^https?:\/\//i.test(url)) {
    errors.push("File URL must start with http:// or https://.");
  }
  if (url && !url.toLowerCase().endsWith(".nc")) {
    errors.push("File URL must point to a .nc (NetCDF) file.");
  }
  if (id && !url && esgfResolvedFiles.length === 0) {
    errors.push("Click Resolve to look up the dataset files before continuing.");
  }
  return errors;
}

function updateEsgfValidation() {
  const msgEl = document.getElementById("esgfValidationMsg");
  if (!msgEl) return;
  const errors = esgfSelectionErrors();
  msgEl.textContent = errors[0] || "";
  if (homeWizard) homeWizard.updateUI();
}

async function resolveEsgfDataset() {
  const id = (document.getElementById("inputEsgfDatasetId")?.value || "").trim();
  const statusEl = document.getElementById("esgfResolveStatus");
  const fileListEl = document.getElementById("esgfFileList");
  const fileTableEl = document.getElementById("esgfFileTable");
  const totalSizeEl = document.getElementById("esgfTotalSize");
  const btnResolve = document.getElementById("btnEsgfResolve");

  if (!id) { toast("Enter a dataset ID first.", "warn"); return; }
  if (!id.startsWith("CMIP6.")) { toast("Dataset ID must start with 'CMIP6.'", "warn"); return; }

  esgfResolvedFiles = [];
  esgfResolving = true;
  if (btnResolve) btnResolve.disabled = true;
  if (statusEl) { statusEl.style.display = ""; statusEl.textContent = "Querying ESGF search nodes…"; }
  if (fileListEl) fileListEl.style.display = "none";
  if (homeWizard) homeWizard.updateUI();

  try {
    const res = await apiFetch("/api/sources/esgf/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataset_id: id }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not resolve dataset.");

    esgfResolvedFiles = data.files || [];
    if (esgfResolvedFiles.length === 0) {
      if (statusEl) statusEl.textContent = "No HTTP-accessible files found for this dataset.";
      return;
    }

    if (statusEl) statusEl.textContent = `Found ${esgfResolvedFiles.length} file(s).`;
    if (fileTableEl) {
      fileTableEl.innerHTML = esgfResolvedFiles.map(f =>
        `<div style="display:flex;justify-content:space-between;gap:8px;">
           <span style="word-break:break-all;">${escapeHtml(f.filename)}</span>
           <span style="color:var(--fg-dim);white-space:nowrap;">${formatBytesRough(f.size || 0)}</span>
         </div>`
      ).join("");
    }
    const totalBytes = esgfResolvedFiles.reduce((s, f) => s + (f.size || 0), 0);
    if (totalSizeEl) totalSizeEl.textContent = `Total: ${formatBytesRough(totalBytes)}`;
    if (fileListEl) fileListEl.style.display = "";
  } catch (err) {
    if (statusEl) statusEl.textContent = `Error: ${err.message}`;
    esgfResolvedFiles = [];
  } finally {
    esgfResolving = false;
    if (btnResolve) btnResolve.disabled = false;
    updateEsgfValidation();
  }
}

// Wire ESGF inputs on load
document.getElementById("btnEsgfResolve")?.addEventListener("click", resolveEsgfDataset);
["inputEsgfDatasetId", "inputEsgfFileUrl"].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("input", () => {
    if (id === "inputEsgfDatasetId") esgfResolvedFiles = [];
    updateEsgfValidation();
  });
});

// ── AWS helpers ───────────────────────────────────────────────────────────────

function awsSelectionErrors() {
  const errors = [];
  const start = document.getElementById("inputAwsStart")?.value || "";
  const end = document.getElementById("inputAwsEnd")?.value || "";
  if (!start || !end) {
    errors.push("Select a start and end month.");
    return errors;
  }
  if (start > end) errors.push("Start month must be before or equal to end month.");
  if (awsSelectedVars.size === 0) errors.push("Select at least one variable.");
  return errors;
}

function updateAwsValidation() {
  const msgEl = document.getElementById("awsValidationMsg");
  if (msgEl) msgEl.textContent = awsSelectionErrors()[0] || "";
  if (homeWizard) homeWizard.updateUI();
}

function renderAwsVarGrid() {
  const grid = document.getElementById("awsVarGrid");
  if (!grid) return;
  grid.innerHTML = "";
  for (const v of AWS_CATALOG) {
    const chip = document.createElement("button");
    chip.className = "variant-chip" + (awsSelectedVars.has(v.id) ? " selected" : "");
    chip.dataset.varId = v.id;
    chip.textContent = v.label;
    chip.title = v.id;
    chip.addEventListener("click", () => {
      if (awsSelectedVars.has(v.id)) awsSelectedVars.delete(v.id);
      else awsSelectedVars.add(v.id);
      chip.classList.toggle("selected", awsSelectedVars.has(v.id));
      updateAwsValidation();
    });
    grid.appendChild(chip);
  }
}

// Wire AWS inputs on load
["inputAwsStart", "inputAwsEnd", "selectAwsDataset"].forEach(id => {
  document.getElementById(id)?.addEventListener("change", updateAwsValidation);
  document.getElementById(id)?.addEventListener("input", updateAwsValidation);
});

// ── ESGF submit ───────────────────────────────────────────────────────────────

async function submitEsgfRequest() {
  const errors = esgfSelectionErrors();
  if (errors.length) { toast(errors[0], "warn"); if (homeWizard) homeWizard.goTo("esgf"); return; }

  const id = (document.getElementById("inputEsgfDatasetId")?.value || "").trim();
  const fileUrl = (document.getElementById("inputEsgfFileUrl")?.value || "").trim();
  const region = buildRegionPayload();

  const shortId = id ? id.split(".").slice(2, 5).join("_") : "download";
  const outputName = normalizeOutputName(
    outputNameInput?.value,
    `esgf_${shortId}_${Date.now()}.zip`
  );
  if (outputNameInput) outputNameInput.value = outputName;

  btnConvert.disabled = true;
  if (convertSpinner) convertSpinner.style.display = "inline-block";

  try {
    const res = await apiFetch("/api/sources/esgf/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dataset_id: id,
        file_url: fileUrl,
        outputName,
        threads: parseInt(threadRange?.value || "2"),
        ...(region ? { region } : {}),
      }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 409 && payload.error === "FILE_EXISTS") {
        throw new Error(`⚠️ A file named "${outputName}" already exists. Choose a different output name.`);
      }
      throw new Error(payload.error || payload.message || "ESGF request failed.");
    }

    if (payload.job) upsertJob(payload.job);
    if (payload.jobId) await connectSocket(payload.jobId);

    addLog(`ESGF_REQUEST [ID:${String(payload.jobId || "").slice(0, 8)}]`, "info");
    if (id) addLog(`DATASET: ${id}`, "info");

    if (homeWizard) homeWizard.container.classList.add("hidden");
    if (cardConvStarted) {
      cardConvStarted.classList.remove("hidden");
      cardConvStarted.classList.add("conversion-started");
    }
    toast("🌍 ESGF download queued — fetching from ESGF nodes.", "success", 6000);
    setTimeout(() => {
      cardConvStarted.classList.add("hidden");
      resetHomeForNewJob();
      addLog("SYSTEM_IDLE", "info");
      navigateTo("pageRequests", "/requests");
    }, 2500);
    refreshJobs({ quiet: true });
  } catch (err) {
    toast(err.message, "error");
    btnConvert.disabled = false;
    if (convertSpinner) convertSpinner.style.display = "none";
  }
}

// ── AWS submit ────────────────────────────────────────────────────────────────

async function submitAwsRequest() {
  const errors = awsSelectionErrors();
  if (errors.length) { toast(errors[0], "warn"); if (homeWizard) homeWizard.goTo("aws"); return; }

  const dataset = document.getElementById("selectAwsDataset")?.value || "era5-pds";
  const start = document.getElementById("inputAwsStart")?.value || "";
  const end = document.getElementById("inputAwsEnd")?.value || "";
  const region = buildRegionPayload();

  const outputName = normalizeOutputName(
    outputNameInput?.value,
    `aws_${dataset.replace(/-pds$/, "")}_${start}_${end}.zip`
  );
  if (outputNameInput) outputNameInput.value = outputName;

  btnConvert.disabled = true;
  if (convertSpinner) convertSpinner.style.display = "inline-block";

  try {
    const res = await apiFetch("/api/sources/aws/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dataset,
        variables: [...awsSelectedVars],
        dateStart: start,
        dateEnd: end,
        outputName,
        threads: parseInt(threadRange?.value || "2"),
        ...(region ? { region } : {}),
      }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 409 && payload.error === "FILE_EXISTS") {
        throw new Error(`⚠️ A file named "${outputName}" already exists. Choose a different output name.`);
      }
      throw new Error(payload.error || payload.message || "AWS request failed.");
    }

    if (payload.job) upsertJob(payload.job);
    if (payload.jobId) await connectSocket(payload.jobId);

    addLog(`AWS_REQUEST [ID:${String(payload.jobId || "").slice(0, 8)}]`, "info");
    addLog(`DATASET: ${dataset} · ${start}–${end} · ${awsSelectedVars.size} var(s)`, "info");

    if (homeWizard) homeWizard.container.classList.add("hidden");
    if (cardConvStarted) {
      cardConvStarted.classList.remove("hidden");
      cardConvStarted.classList.add("conversion-started");
    }
    toast("☁️ AWS Open Data download queued.", "success", 6000);
    setTimeout(() => {
      cardConvStarted.classList.add("hidden");
      resetHomeForNewJob();
      addLog("SYSTEM_IDLE", "info");
      navigateTo("pageRequests", "/requests");
    }, 2500);
    refreshJobs({ quiet: true });
  } catch (err) {
    toast(err.message, "error");
    btnConvert.disabled = false;
    if (convertSpinner) convertSpinner.style.display = "none";
  }
}

async function submitCmip6Request() {
  const errors = cmip6SelectionErrors();
  if (errors.length) {
    toast(errors[0], "warn");
    if (homeWizard) homeWizard.goTo("cmip6");
    return;
  }

  const spec = buildCmip6Spec();
  const modelLabel = spec.models.length <= 3
    ? spec.models.join(", ")
    : `${spec.models.length} models`;
  const shortLabel = `${modelLabel} · ${spec.scenario} · ${spec.dateStart}–${spec.dateEnd}`;
  const outputName = normalizeOutputName(
    outputNameInput?.value,
    `cmip6_gee_${Date.now()}.zip`
  );
  if (outputNameInput) outputNameInput.value = outputName;

  btnConvert.disabled = true;
  if (convertSpinner) convertSpinner.style.display = "inline-block";

  try {
    const res = await apiFetch("/api/sources/cmip6/gee/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...spec, outputName, threads: parseInt(threadRange?.value || "2") }),
    });
    const payload = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (res.status === 409 && payload.error === "FILE_EXISTS") {
        throw new Error(`⚠️ A file named "${outputName}" already exists. Choose a different output name.`);
      }
      throw new Error(payload.error || payload.message || "CMIP6 GEE request failed.");
    }

    if (payload.job) upsertJob(payload.job);
    if (payload.jobId) await connectSocket(payload.jobId);

    addLog(`CMIP6_GEE_REQUEST [ID:${String(payload.jobId || "").slice(0, 8)}]`, "info");
    addLog(`DATASET: ${shortLabel}`, "info");

    if (homeWizard) homeWizard.container.classList.add("hidden");
    if (cardConvStarted) {
      cardConvStarted.classList.remove("hidden");
      cardConvStarted.classList.add("conversion-started");
    }

    toast("🌍 CMIP6 request submitted. GEE will fetch and convert the data.", "success", 6000);

    setTimeout(() => {
      cardConvStarted.classList.add("hidden");
      resetHomeForNewJob();
      addLog("SYSTEM_IDLE", "info");
      navigateTo("pageRequests", "/requests");
    }, 2500);
    refreshJobs({ quiet: true });
  } catch (err) {
    toast(err.message, "error");
    refreshConvertButton();
    if (convertSpinner) convertSpinner.style.display = "none";
  }
}

function setSelectedSource(source) {
  if (source !== "upload" && !(userPolicy.allowedSources || []).includes(source)) {
    window.toast?.("This data source is not available on your current plan. Upgrade to unlock it.", "warn");
    return;
  }
  const knownSources = ["era5", "cmip6", "aws", "esgf"];
  selectedSource = knownSources.includes(source) ? source : "upload";
  renderSourceSelection();
  updateRegionRequiredMark();

  if (selectedSource === "era5") {
    renderEra5Controls();
    void refreshEra5TokenStatus();
    onEra5SelectionChanged();
  } else if (selectedSource === "cmip6") {
    void refreshGeeStatus();
  } else if (selectedSource === "aws") {
    renderAwsVarGrid();
    updateAwsValidation();
  } else if (selectedSource === "esgf") {
    updateEsgfValidation();
  }

  if (homeWizard) homeWizard.updateUI();
}

/** Return the source step to the un-chosen state — no card active, Next dead. */
function clearSelectedSource() {
  selectedSource = null;
  renderSourceSelection();
  updateRegionRequiredMark();
  if (homeWizard) homeWizard.updateUI();
}

/** Reflect the current selection (or lack of one) into the source cards + note. */
function renderSourceSelection() {
  const allowed = userPolicy.allowedSources || ["upload"];
  document.querySelectorAll("[data-source]").forEach((btn) => {
    const src = btn.dataset.source;
    btn.classList.toggle("active", selectedSource !== null && src === selectedSource);
    const locked = src !== "upload" && !allowed.includes(src);
    btn.classList.toggle("source-locked", locked);
    btn.toggleAttribute("disabled", locked);
    let overlay = btn.querySelector(".source-lock-overlay");
    if (locked && !overlay) {
      overlay = document.createElement("div");
      overlay.className = "source-lock-overlay";
      overlay.innerHTML = '<i class="fa-solid fa-lock"></i> Upgrade to unlock';
      btn.appendChild(overlay);
    } else if (!locked && overlay) {
      overlay.remove();
    }
  });

  const note = document.getElementById("sourceNote");
  if (note) {
    const sourceNotes = {
      era5: "ERA5 is fetched from the Copernicus Climate Data Store using your own CDS token. Licensed under Copernicus Licence v1.2, which permits redistribution with attribution.",
      cmip6: "CMIP6 climate projections fetched from NASA NEX-GDDP-CMIP6 via Google Earth Engine.",
      aws: "Access climate and weather datasets hosted on the AWS Open Data Registry. No AWS account required for public datasets.",
      esgf: "Browse and fetch CMIP, CORDEX and other model output from the Earth System Grid Federation (ESGF) distributed archive.",
      upload: "Archive conversion runs entirely on data you supply.",
    };
    note.textContent = sourceNotes[selectedSource] || "Select a data source to continue.";
  }
}

function generateJobSummary() {
  const area = document.getElementById("jobSummaryArea");
  if (!area) return;

  const thresholdVal = document.getElementById("inputThreshold")?.value || 50;

  const isEra5 = selectedSource === "era5";
  const isCmip6 = selectedSource === "cmip6";
  const isEsgf = selectedSource === "esgf";
  const isAws = selectedSource === "aws";
  const vars = isEra5
    ? [...era5SelectedVars]
    : isCmip6
      ? [...cmip6SelectedVars]
      : isAws
        ? AWS_CATALOG.filter(v => awsSelectedVars.has(v.id)).map(v => v.label)
        : [...variantGrid.querySelectorAll(".variant-chip.selected")].map(c => c.dataset.fv);

  let sourceLine;
  if (isEra5) {
    const start = document.getElementById("inputEra5Start")?.value || "?";
    const end = document.getElementById("inputEra5End")?.value || "?";
    const hours = era5SelectedHours.size || 24;
    sourceLine = `ERA5 via Copernicus CDS · ${start} → ${end} · ${hours} hour(s)/day`;
  } else if (isEsgf) {
    const id = (document.getElementById("inputEsgfDatasetId")?.value || "").trim();
    const url = (document.getElementById("inputEsgfFileUrl")?.value || "").trim();
    sourceLine = id
      ? `ESGF · ${id.split(".").slice(2, 6).join(".")}`
      : `ESGF · ${url.split("/").pop() || "direct URL"}`;
  } else if (isAws) {
    const dataset = document.getElementById("selectAwsDataset")?.value || "era5-pds";
    const start = document.getElementById("inputAwsStart")?.value || "?";
    const end = document.getElementById("inputAwsEnd")?.value || "?";
    sourceLine = `AWS Open Data · ${dataset} · ${start} → ${end}`;
  } else if (isCmip6) {
    const nModels = cmip6SelectedModels.size;
    const model = nModels === 0 ? "?"
      : nModels <= 3 ? [...cmip6SelectedModels].join(", ")
      : `${nModels} models`;
    const scenario = document.getElementById("selectCmip6Scenario")?.value || "?";
    const start = document.getElementById("inputCmip6GeeStart")?.value || "?";
    const end = document.getElementById("inputCmip6GeeEnd")?.value || "?";
    sourceLine = `CMIP6 (GEE) · ${model} · ${scenario} · ${start}–${end}`;
  } else if (selectedFiles.length) {
    sourceLine = selectedFiles.length > 1 ? `${selectedFiles.length} Archives` : selectedFiles[0].name;
  } else {
    sourceLine = selectedRemoteArchives.length > 1
      ? `${selectedRemoteArchives.length} Archives`
      : (selectedRemoteArchives[0]?.filename || "None selected");
  }

  const levelsLine = (isEra5 && era5LevelType === "pressure")
    ? `<div style="margin-top:10px; color:var(--fg-dim);">PRESSURE LEVELS:</div>
       <div style="padding-left:12px; color:var(--fg-dark);">${[...era5SelectedLevels].map(Number).sort((a, b) => b - a).join(", ") || "None selected"} hPa</div>`
    : "";

  const estimateLine = (isEra5 && era5LastEstimate)
    ? `<div style="margin-top:10px; color:var(--fg-dim);">ESTIMATE:</div>
       <div style="padding-left:12px; color:var(--fg-dark);">≈ ${era5LastEstimate.rows.toLocaleString()} rows, ≈ ${formatBytesRough(era5LastEstimate.gzBytes || Math.round(era5LastEstimate.csvBytes / 4))} compressed</div>`
    : "";

  const attributionLine = isCmip6
    ? `<div style="margin-top:10px; color:var(--fg-dark); font-size:0.62rem; line-height:1.7;">
         NASA NEX-GDDP-CMIP6 via Google Earth Engine. Subject to the CMIP6 Terms of Use.
       </div>`
    : isEra5
    ? `<div style="margin-top:10px; color:var(--fg-dark); font-size:0.62rem; line-height:1.7;">
         Generated using Copernicus Climate Change Service information. Neither the European
         Commission nor ECMWF is responsible for any use of the Copernicus information or data it contains.
       </div>`
    : isEsgf
    ? `<div style="margin-top:10px; color:var(--fg-dark); font-size:0.62rem; line-height:1.7;">
         CMIP6 model output obtained from the Earth System Grid Federation (ESGF).
         Subject to the CMIP6 Terms of Use.
       </div>`
    : isAws
    ? `<div style="margin-top:10px; color:var(--fg-dark); font-size:0.62rem; line-height:1.7;">
         ERA5 data from AWS Open Data (ECMWF). Subject to the Copernicus Licence v1.2.
       </div>`
    : "";

  area.innerHTML = `
        <div style="color:var(--cyan); margin-bottom:10px;">[ JOB_MANIFEST ]</div>
        <div>SOURCE: ${escapeHtml(sourceLine)}</div>
        <div>OUTPUT: ${escapeHtml(outputNameInput.value || "auto_generated.csv")}</div>
        <div style="margin-top:10px; color:var(--fg-dim);">VARIABLES:</div>
        <div style="padding-left:12px; color:var(--fg-dark);">${escapeHtml(vars.join(", ")) || "None selected"}</div>
        ${levelsLine}
        <div style="margin-top:10px; color:var(--fg-dim);">REGION:</div>
        <div style="padding-left:12px; color:var(--fg-dark);">${describeRegionSelection(thresholdVal)}</div>
        ${estimateLine}
        <div style="margin-top:10px; color:var(--fg-dim);">SYSTEM:</div>
        <div style="padding-left:12px; color:var(--fg-dark);">THREADS=${threadRange.value}</div>
        ${attributionLine}
    `;
}

/** One-line description of the region selection for the job manifest. */
function describeRegionSelection(thresholdVal) {
  if (regionMode === "points" || regionMode === "all") {
    // ERA5 can't subset by points, so it ships the enclosing box — say so plainly
    // instead of implying a per-point extraction the CDS download doesn't do.
    if (selectedSource === "era5" && regionMode === "points" && spatialFilters.length > 0) {
      const b = pointsToBbox();
      return b
        ? `Bounding box covering ${spatialFilters.length} point${spatialFilters.length === 1 ? "" : "s"} (lat ${b.south.toFixed(2)}…${b.north.toFixed(2)}, lon ${b.west.toFixed(2)}…${b.east.toFixed(2)})`
        : `${spatialFilters.length} point(s)`;
    }
    // Points still describes itself even in "all" mode, because a user who added
    // points and then switched tabs is still sending them — the server keeps
    // honouring spatialFilters for backwards compatibility.
    return spatialFilters.length > 0
      ? `${spatialFilters.length} point${spatialFilters.length === 1 ? "" : "s"} within ${escapeHtml(thresholdVal)} km`
      : "Whole grid (no spatial restriction)";
  }

  if (regionMode === "bbox") {
    readBboxInputs();
    const { north, south, east, west } = regionBbox;
    if ([north, south, east, west].some((v) => v === null || Number.isNaN(v))) {
      return "Bounding box — incomplete";
    }
    const step = (regionGridStepDeg && regionGridStepDeg > 0)
      ? `, coarsened to ${regionGridStepDeg}°` : "";
    return `Bounding box lat ${south}…${north}, lon ${west}…${east}${step}`;
  }

  if (regionMode === "geojson") {
    if (!uploadedRegion?.regionId) return "Uploaded boundary — none uploaded";
    const info = uploadedRegion.info || {};
    const name = escapeHtml(info.originalName || "boundary");
    return `Inside ${name} (${escapeHtml(info.geometryType || "geometry")}, ${info.featureCount ?? "?"} feature(s))`;
  }

  return "Whole grid (no spatial restriction)";
}

/**
 * Enable Convert when the chosen source has everything it needs.
 *
 * The two sources gate on different things: an upload needs at least one
 * variant chip selected from the peeked archive, an ERA5 request needs a
 * token, variables and dates. Keying this off the variant chips alone left
 * Convert permanently disabled for ERA5, which has no chips.
 */
/**
 * ERA5 requires a region (CDS subsets by rectangle); every other source treats
 * region as optional. Reflect that in the step title: a red * + "(Required)" for
 * ERA5, plain "(Optional)" otherwise, and tailor the sub-line so a points user
 * knows their points become an enclosing box rather than being rejected.
 */
function updateRegionRequiredMark() {
  const star = document.getElementById("regionReqStar");
  const tag = document.getElementById("regionReqTag");
  const sub = document.getElementById("regionStepSub");
  const required = selectedSource === "era5";
  if (star) star.style.display = required ? "" : "none";
  if (tag) {
    tag.textContent = required ? "(Required)" : "(Optional)";
    tag.style.color = required ? "#ff5555" : "var(--fg-dark)";
  }
  if (sub) {
    sub.textContent = required
      ? "ERA5 needs a region: draw a bounding box, upload a boundary, or place points (downloaded as their enclosing box)."
      : "Restrict output to points, a bounding box, or an uploaded boundary";
  }
}

function refreshConvertButton() {
  if (!btnConvert) return;
  if (!hasWorkspaceMembershipAccess()) {
    btnConvert.disabled = true;
    return;
  }
  if (selectedSource === "era5") {
    // ERA5 always needs a rectangle: bbox, uploaded boundary, or points turned
    // into their enclosing box. "Whole grid" and empty points yield null here,
    // so the button stays disabled instead of enabling then failing at submit.
    const regionOk = buildRegionPayload() !== null;
    btnConvert.disabled = era5SelectionErrors().length > 0 || !regionOk;
    updateRegionRequiredMark();
  } else if (selectedSource === "cmip6") {
    btnConvert.disabled = cmip6SelectionErrors().length > 0;
  } else if (selectedSource === "esgf") {
    btnConvert.disabled = esgfSelectionErrors().length > 0;
  } else if (selectedSource === "aws") {
    btnConvert.disabled = awsSelectionErrors().length > 0;
  } else {
    btnConvert.disabled = [...variantGrid.querySelectorAll(".variant-chip.selected")].length === 0;
  }
}

function updateSelCount() {
  const n = [...variantGrid.querySelectorAll(".variant-chip.selected")].length;
  selCount.textContent = `${n} selected`;
  refreshConvertButton();
  if (homeWizard) homeWizard.updateUI();
}

btnSelAll.addEventListener("click", () => {
  variantGrid.querySelectorAll(".variant-chip").forEach(c => c.classList.add("selected"));
  updateSelCount();
});
btnSelNone.addEventListener("click", () => {
  variantGrid.querySelectorAll(".variant-chip").forEach(c => c.classList.remove("selected"));
  updateSelCount();
});

/**
 * Submit an ERA5 request.
 *
 * Unlike the upload flow this does NOT reuse the page's `jobId`: there is no
 * upload, so the server mints the job and returns its id. The socket is
 * therefore connected after the response, not before.
 */
async function submitEra5Request() {
  const errors = era5SelectionErrors();
  if (errors.length) {
    toast(errors[0], "warn");
    if (homeWizard) homeWizard.goTo("era5");
    return;
  }

  const region = buildRegionPayload();
  if (!region) {
    // CDS subsets by rectangle: "no region" would download the whole globe.
    const msg = regionMode === "points"
      ? "Place at least one point — ERA5 downloads the box that covers them."
      : "ERA5 needs a region: draw a bounding box, upload a boundary, or place points.";
    toast(msg, "warn");
    if (homeWizard) homeWizard.goTo("region");
    return;
  }

  const spec = buildEra5Spec();
  const outputName = normalizeOutputName(
    outputNameInput?.value,
    `era5_${spec.dateStart}_${spec.dateEnd}.zip`
  );
  if (outputNameInput) outputNameInput.value = outputName;

  btnConvert.disabled = true;
  if (convertSpinner) convertSpinner.style.display = "inline-block";

  try {
    const res = await apiFetch("/api/sources/era5/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...spec, outputName, threads: parseInt(threadRange.value) }),
    });
    const payload = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (res.status === 409 && payload.error === "FILE_EXISTS") {
        throw new Error(`⚠️ A file named "${outputName}" already exists in your processed directory. Please choose a different output name.`);
      }
      // 413 carries the computed size, which is the useful part of the message.
      throw new Error(payload.error || payload.message || "ERA5 request failed.");
    }

    if (payload.job) upsertJob(payload.job);
    if (payload.jobId) await connectSocket(payload.jobId);

    addLog(`ERA5_REQUEST [ID:${String(payload.jobId || "").slice(0, 8)}]`, "info");
    addLog(`VARIABLES: ${spec.variables.join(", ")}`, "info");
    if (payload.estimate) addLog(`EST_OUTPUT: ${payload.estimate.gzBytesHuman || payload.estimate.csvBytesHuman} compressed`, "info");

    if (homeWizard) homeWizard.container.classList.add("hidden");
    if (cardConvStarted) {
      cardConvStarted.classList.remove("hidden");
      cardConvStarted.classList.add("conversion-started");
    }

    toast("🛰️ ERA5 request submitted. Copernicus queue time varies.", "success", 6000);

    setTimeout(() => {
      cardConvStarted.classList.add("hidden");
      resetHomeForNewJob();
      addLog("SYSTEM_IDLE", "info");
      navigateTo("pageRequests", "/requests");
    }, 2500);
    refreshJobs({ quiet: true });
  } catch (err) {
    toast(err.message, "error");
    refreshConvertButton();
    if (convertSpinner) convertSpinner.style.display = "none";
  }
}

// ── Convert (Auto-Background) ─────────────────────────────────────────────
btnConvert.addEventListener("click", async () => {
  if (!hasWorkspaceMembershipAccess()) {
    toast("Activate a membership before starting conversion.", "warn");
    navigateTo("pageAccount", "/profile");
    return;
  }
  // Catch a half-filled bbox or an unuploaded boundary here too, not only in the
  // wizard: Convert is reachable without stepping through the region tab.
  const regionErrors = regionSelectionErrors();
  if (regionErrors.length) {
    toast(regionErrors[0], "warn");
    if (homeWizard) homeWizard.goTo("region");
    return;
  }

  if (selectedSource === "era5") {
    await submitEra5Request();
    return;
  }
  if (selectedSource === "cmip6") {
    await submitCmip6Request();
    return;
  }
  if (selectedSource === "esgf") {
    await submitEsgfRequest();
    return;
  }
  if (selectedSource === "aws") {
    await submitAwsRequest();
    return;
  }

  const selectedVariants = [...variantGrid.querySelectorAll(".variant-chip.selected")]
    .map(c => c.dataset.fv);
  if (!selectedVariants.length) { toast("Select at least one variant.", "warn"); return; }

  const sourceNameForOutput = (selectedRemoteArchives.length > 0 ? selectedRemoteArchives[0]?.filename : null) || (selectedFiles.length === 1 ? selectedFiles[0].name : (selectedFiles.length > 1 ? "combined_dataset.zip" : null)) || fcName.textContent || "output.zip";
  const outputName = normalizeOutputName(outputNameInput?.value, sourceNameForOutput);
  if (outputNameInput) outputNameInput.value = outputName;

  btnConvert.disabled = true;
  if (convertSpinner) convertSpinner.style.display = "inline-block";

  await connectSocket(jobId);

  try {
    const region = buildRegionPayload();
    const res = await apiFetch(`/api/convert/${jobId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        variants: selectedVariants,
        threads: parseInt(threadRange.value),
        outputName,
        // spatialFilters/distanceThreshold stay on the wire unconditionally. The
        // server synthesizes a points region from them when `region` is absent,
        // so legacy jobs and legacy clients produce byte-identical CSVs.
        spatialFilters,
        distanceThreshold: parseInt(document.getElementById("inputThreshold")?.value || 50),
        // Opt-out of automatic source reclaim. Unticked (the default) lets the
        // server free the uploaded ZIP 24 h after a successful conversion.
        retainSource: Boolean($("inputRetainSource")?.checked),
        ...(region ? { region } : {})
      })
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      if (res.status === 409 && errData.error === "FILE_EXISTS") {
        throw new Error(`⚠️ A file named "${outputName}" already exists in your processed directory. Please choose a different output name.`);
      }
      throw new Error(errData.error || errData.message || "Convert request failed.");
    }
    const payload = await res.json().catch(() => ({}));
    if (payload.job) upsertJob(payload.job);

    addLog(`INIT_TRANSFORM [ID:${jobId.slice(0, 8)}]`, "info");
    addLog(`THREADS_ALLOCATED: ${threadRange.value}`, "info");

    // Show confirmation and auto-redirect
    if (homeWizard) homeWizard.container.classList.add("hidden");
    if (cardConvStarted) {
      cardConvStarted.classList.remove("hidden");
      cardConvStarted.classList.add("conversion-started");
    }

    toast("🚀 Conversion started! Processing in background...", "success", 5000);

    // Auto-redirect to Requests after 2.5s
    setTimeout(() => {
      cardConvStarted.classList.add("hidden");
      resetHomeForNewJob();
      addLog("SYSTEM_IDLE", "info");
      navigateTo("pageRequests", "/requests");
    }, 2500);
    refreshJobs({ quiet: true });

  } catch (err) {
    toast(err.message, "error");
    btnConvert.disabled = false;
    if (convertSpinner) convertSpinner.style.display = "none";
  }
});

function resetHomeForNewJob() {
  // M-23: Clear CMIP6 selections from previous run
  cmip6SelectedVars.clear();
  cmip6SelectedModels.clear();
  cmip6SelectedModels.add("ACCESS-CM2"); // Default model
  selectedFiles = [];
  selectedRemoteArchive = null;
  selectedRemoteArchives = [];
  jobId = null;
  if (fileInput) fileInput.value = "";
  if (fileChosen) fileChosen.classList.add("hidden");
  if (dropZone) dropZone.classList.remove("hidden");
  if (homeArchiveList) homeArchiveList.classList.add("hidden");
  if (outputNameInput) outputNameInput.value = "";
  if (btnPeek) btnPeek.disabled = true;
  if (btnConvert) { btnConvert.disabled = !hasWorkspaceMembershipAccess(); }
  if (convertSpinner) convertSpinner.style.display = "none";
  spatialFilters = [];
  renderFilterTable();
  resetRegionSelection();

  // Back to the source choice with NOTHING pre-selected, so a fresh run starts
  // from a deliberate pick. goTo("upload") would be wrong: after an ERA5 job
  // that step is skipped, so the reset has to land on the step that decides
  // which path is live.
  era5SelectedVars = new Set();
  era5SelectedLevels = new Set();
  era5LastEstimate = null;
  esgfResolvedFiles = [];
  esgfResolving = false;
  awsSelectedVars.clear();
  const esgfIdEl = document.getElementById("inputEsgfDatasetId");
  if (esgfIdEl) esgfIdEl.value = "";
  const esgfUrlEl = document.getElementById("inputEsgfFileUrl");
  if (esgfUrlEl) esgfUrlEl.value = "";
  const esgfStatusEl = document.getElementById("esgfResolveStatus");
  if (esgfStatusEl) { esgfStatusEl.textContent = ""; esgfStatusEl.style.display = "none"; }
  const esgfFileListEl = document.getElementById("esgfFileList");
  if (esgfFileListEl) esgfFileListEl.style.display = "none";
  clearSelectedSource();

  if (homeWizard) {
    homeWizard.container.classList.remove("hidden");
    homeWizard.goTo("source");
    document.getElementById("btnSkipPeek").classList.add("hidden");
  }
}

// ── Track Banner (Home Page) ─────────────────────────────────────────────
function updateTrackBanner(jobsData) {
  if (!jobsData || !trackBanner) return;

  const entries = Object.entries(jobsData);
  const activeJobs = entries.filter(([, j]) => j.status === "converting").length;
  const queuedJobs = entries.filter(([, j]) => j.status === "queued").length;

  if (activeJobs > 0 || queuedJobs > 0) {
    trackBanner.classList.remove("hidden");
    const bits = [];
    if (activeJobs > 0) bits.push(`${activeJobs} active job${activeJobs > 1 ? "s" : ""} currently processing`);
    if (queuedJobs > 0) bits.push(`${queuedJobs} waiting in queue`);
    trackBannerSub.textContent = `${bits.join(", ")}.`;
  } else {
    trackBanner.classList.add("hidden");
  }
}

// ── System Confirmation Modal ─────────────────────────────────────────────
window.showConfirm = function(optionsOrMsg = {}, legacyOnYes) {
  if (typeof optionsOrMsg === "string") {
    const overlay = $("modalOverlay");
    const msgEl = $("modalMsg");
    const btnYes = $("modalBtnYes");
    const btnNo = $("modalBtnNo");
    const onYes = typeof legacyOnYes === "function" ? legacyOnYes : () => {};

    if (!overlay || !msgEl || !btnYes || !btnNo) return;

    msgEl.textContent = optionsOrMsg;
    overlay.classList.remove("hidden");
    const _releaseTrap = trapFocus(overlay.querySelector(".modal-card") || overlay);

    const cleanup = () => {
      overlay.classList.add("hidden");
      _releaseTrap();
      btnYes.onclick = null;
      btnNo.onclick = null;
    };

    btnYes.onclick = () => {
      cleanup();
      onYes();
    };
    btnNo.onclick = cleanup;
    return;
  }

  const options = (optionsOrMsg && typeof optionsOrMsg === "object") ? optionsOrMsg : {};
  const {
    title = "Confirm",
    body = "Are you sure you want to proceed?",
    okText = "Proceed",
    cancelText = "Cancel",
    onOk = () => {},
    onCancel = () => {},
    isDestructive = false
  } = options;

  const overlay = $("confirmOverlay");
  const titleEl = $("confirmTitle");
  const bodyEl = $("confirmBody");
  const okBtn = $("confirmOk");
  const cancelBtn = $("confirmCancel");
  const handleOk = typeof onOk === "function" ? onOk : () => {};
  const handleCancel = typeof onCancel === "function" ? onCancel : () => {};

  if (!overlay || !titleEl || !bodyEl || !okBtn || !cancelBtn) return;

  titleEl.textContent = title;
  bodyEl.textContent = body;
  okBtn.textContent = okText;
  cancelBtn.textContent = cancelText;

  if (isDestructive) {
    okBtn.style.background = "var(--red)";
    okBtn.style.borderColor = "var(--red)";
  } else {
    okBtn.style.background = "var(--magenta)";
    okBtn.style.borderColor = "var(--magenta)";
  }

  overlay.classList.remove("hidden");
  const _releaseTrap = trapFocus(overlay.querySelector(".modal-card") || overlay);

  const close = () => {
    overlay.classList.add("hidden");
    _releaseTrap();
    okBtn.onclick = null;
    cancelBtn.onclick = null;
  };

  okBtn.onclick = () => {
    close();
    handleOk();
  };
  cancelBtn.onclick = () => {
    close();
    handleCancel();
  };
};

// ── Quota Bar ─────────────────────────────────────────────────────────────
let storageQuotaLimit = 0;
renderUserPolicy();

function updateQuotaBar(totalBytes) {
  const limit = Number.isFinite(storageQuotaLimit) ? storageQuotaLimit : QUOTA_LIMIT;
  const pct = limit > 0 ? Math.min(100, (totalBytes / limit) * 100) : 0;
  const label = limit > 0
    ? `${fmtSize(totalBytes)} / ${fmtSize(limit)}`
    : `${fmtSize(totalBytes)} / Membership required`;

  // Home page quota bar
  if (quotaBar) { quotaBar.style.width = `${pct}%`; }
  if (quotaText) { quotaText.textContent = label; }
  const color = pct > 90 ? "var(--error)" : pct > 70 ? "var(--warn)" : "var(--accent)";
  if (quotaBar) quotaBar.style.background = color;

  // Files page — stacked breakdown by bucket
  const uploadsBytes   = fileInventory.filter(f => f.bucket === "uploads").reduce((s, f) => s + (f.size || 0), 0);
  const processedBytes = fileInventory.filter(f => f.bucket === "processed").reduce((s, f) => s + (f.size || 0), 0);
  const correctedBytes = fileInventory.filter(f => f.bucket === "corrected").reduce((s, f) => s + (f.size || 0), 0);

  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const setW   = (id, w) => { const el = document.getElementById(id); if (el) el.style.width = w; };

  setText("fmQuotaText", label);
  setText("fmPlanLabel", userPolicy?.membership?.label || "Free Tier");
  setText("fmSizeUploads",   fmtSize(uploadsBytes));
  setText("fmSizeProcessed", fmtSize(processedBytes));
  setText("fmSizeCorrected", fmtSize(correctedBytes));
  setText("fmQuotaRemain",   limit > 0 ? fmtSize(Math.max(0, limit - totalBytes)) : "—");

  if (limit > 0) {
    setW("fmBarUploads",   `${Math.min(100, (uploadsBytes   / limit) * 100).toFixed(2)}%`);
    setW("fmBarProcessed", `${Math.min(100, (processedBytes / limit) * 100).toFixed(2)}%`);
    setW("fmBarCorrected", `${Math.min(100, (correctedBytes / limit) * 100).toFixed(2)}%`);
  }
}

function calculateQuotaBytes(jobMap) {
  if (!jobMap) return 0;
  const countedUploads = new Set();
  let totalBytes = 0;

  Object.values(jobMap).forEach(job => {
    totalBytes += job.csvSize || 0;
    if (job.uploadName && job.hasZip && !countedUploads.has(job.uploadName)) {
      countedUploads.add(job.uploadName);
      totalBytes += job.zipSize || 0;
    }
  });

  return totalBytes;
}

function calculateQuotaBytesFromInventory(files) {
  if (!Array.isArray(files)) return 0;
  return files.reduce((total, file) => total + (file.size || 0), 0);
}

function getEffectiveQuotaBytes() {
  return storageQuotaUsed || calculateQuotaBytesFromInventory(fileInventory) || calculateQuotaBytes(dashboardJobs);
}

// ── Dashboard (Requests Page) ─────────────────────────────────────────────

// Compact human string for a remaining-time estimate: 45s / 4m 10s / 1h 12m.
// Mirrors formatEta() in app/eta.js — the server sends etaSeconds, we format it
// here so the wire stays numeric.
function formatEtaSeconds(etaSeconds) {
  // Guard null/""/undefined explicitly: Number(null) is 0, which would render a
  // confident "~0s remaining" for every job the server has not yet estimated.
  if (etaSeconds === null || etaSeconds === undefined || etaSeconds === "") return null;
  const secs = Number(etaSeconds);
  if (!Number.isFinite(secs) || secs < 0) return null;
  if (secs < 60) return `${Math.round(secs)}s`;

  const minutes = Math.floor(secs / 60);
  const seconds = Math.round(secs % 60);
  if (minutes < 60) return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes ? `${hours}h ${remMinutes}m` : `${hours}h`;
}

// One status line: queue position while waiting, phase + ETA while running.
// Returns "" when there is nothing trustworthy to say — an early-run ETA is
// deliberately withheld by the server rather than shown as a wild guess.
function formatJobPhaseLine(job) {
  if (!job) return "";

  if (job.status === "queued") {
    const pos = Number(job.queuePosition);
    return Number.isFinite(pos) && pos > 0
      ? `Queued · position ${pos}`
      : "Queued · waiting for a free slot";
  }

  const parts = [];
  if (job.phase && job.phase !== job.status) parts.push(`Phase: ${job.phase}`);

  const eta = formatEtaSeconds(job.etaSeconds);
  if (eta) parts.push(`~${eta} remaining`);

  return parts.join(" · ");
}

function renderDashboard(jobsData) {
  updateQuotaBar(getEffectiveQuotaBytes());
  if (!globalJobFeed) return;
  const jobs = Object.entries(jobsData || {})
    .filter(([, job]) => !isCorrectionJob(job))
    .sort((a, b) => (b[1].updatedAt || b[1].timestamp || 0) - (a[1].updatedAt || a[1].timestamp || 0));

  if (!jobs.length) {
    if (reqEmpty) reqEmpty.style.display = "block";
    globalJobFeed.innerHTML = "";
    return;
  }
  if (reqEmpty) reqEmpty.style.display = "none";

    globalJobFeed.innerHTML = jobs.map(([id, job]) => {
    const isComplete = job.status === "done";
    const isCancelled = job.status === "cancelled";
    const isError = job.status === "error";
    const isInterrupted = job.status === "interrupted";
    const isConverting = job.status === "converting";
    const isPeeking = job.status === "peeking";
    const isPeeked = job.status === "peeked";
    const isQueued = job.status === "queued";
    const isActive = isConverting || isPeeking;
    const isUploaded = job.status === "uploaded";
    const canDownload = true;
    const canRestart = isError || isInterrupted; // restart for failed or server-interrupted jobs

    const statusIcon = isComplete ? "✅" : isConverting ? "⚙️" : isPeeking ? "🔍" : isPeeked ? "🧪" : isCancelled ? "❌" : isError ? "⚠️" : isInterrupted ? "🕒" : isUploaded ? "📦" : "⏳";
    const statusBadge = isComplete ? "badge-green" : isActive ? "badge-blue" : (isCancelled || isError || isInterrupted) ? "badge-red" : "badge-orange";
    const progressLabel = isPeeking ? "ANALYZING" : isConverting ? "CONVERTING" : "UPLOADED";
    const phaseLine = formatJobPhaseLine(job);
    const detailItems = formatRequestDetails(job);
    const outputName = job.outputFilename || defaultOutputName(job.filename || `Job_${id}.zip`);

    const statusText = (job.status || "unknown").toUpperCase();
    const timeText = new Date(job.timestamp || 0).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    const typeLabel = getJobTypeLabel(job);

    return `
      <div class="job-item job-item--${statusBadge.replace("badge-", "")}">
        <div class="job-head">
          <div class="job-icon">${statusIcon}</div>
          <div class="job-head-text">
            <div class="job-title request-title">${escapeHtml(job.filename || "Uploaded Archive.zip")}</div>
            <div class="job-subline">Processed CSV: ${escapeHtml(outputName)}</div>
          </div>
          <span class="job-type-chip">${escapeHtml(typeLabel)}</span>
        </div>

        <div class="job-status-line">
          <span class="badge ${statusBadge}">${escapeHtml(statusText)}</span>
          <span class="job-time"><i class="fa-regular fa-clock"></i> ${timeText}</span>
        </div>

        ${isActive ? `
          <div class="job-progress">
            <div class="prog-bar-bg">
              <div class="prog-bar-fill active" style="width: ${job.percent || 0}%;"></div>
            </div>
            <div class="job-progress-labels">
              <span>${progressLabel}</span>
              <span class="job-progress-pct">${job.total ? `${job.percent || 0}%` : "INITIALIZING"}</span>
            </div>
          </div>
        ` : ""}

        ${phaseLine ? `
          <div class="job-phase-line">${escapeHtml(phaseLine)}</div>
        ` : ""}

        ${isInterrupted ? `
          <div class="job-notice job-notice--warn">
            <i class="fa-solid fa-triangle-exclamation"></i> INTERRUPTED_BY_SERVER_DEPLOY: The scientific engine was restarted. You can safely restart this job below.
          </div>
        ` : ""}

        ${isComplete ? `
          <div class="request-output-strip">
            <div class="request-output-copy">
              <div class="request-output-label">Output File</div>
              <div class="request-output-name">${escapeHtml(outputName)}</div>
            </div>
            <div class="request-output-action">
              ${job.hasCsv
                ? (canDownload
                  ? `<button class="btn btn-primary job-save-btn" onclick="downloadJob('${escapeHtml(id)}')"><i class="fa-solid fa-download"></i> Save CSV</button>`
                  : `<span class="job-remote-note">Remote Device</span>`)
                : `<div class="job-purged-note">
                     <i class="fa-solid fa-circle-exclamation"></i> File Purged/Deleted
                   </div>`
              }
            </div>
          </div>
        ` : ""}

        <div class="job-controls">
          <button class="btn-detail-toggle" onclick="toggleJobDetails('${escapeHtml(id)}')"><i class="fa-solid fa-list-ul"></i> Request Details</button>
          <div class="job-controls-actions">
            ${isActive || isQueued ? `<button class="btn-icon cancel" title="Cancel Job" onclick="controlJob('${escapeHtml(id)}', 'cancel')"><i class="fa-solid fa-xmark"></i></button>` : ""}
            ${canRestart ? `<button class="btn-icon job-icon-cyan" title="Restart Job" onclick="restartJob('${escapeHtml(id)}')"><i class="fa-solid fa-rotate-right"></i></button>` : ""}
            ${isPeeked ? `<button class="btn-icon cancel" title="Cancel Job" onclick="controlJob('${escapeHtml(id)}', 'cancel')"><i class="fa-solid fa-xmark"></i></button>` : ""}
            ${isPeeked ? `<button class="btn-icon job-icon-accent" title="Continue to Conversion Setup" onclick="resumePeekedJob('${escapeHtml(id)}')"><i class="fa-solid fa-arrow-right"></i></button>` : ""}
          </div>
        </div>

        <div id="details-${id}" class="job-details hidden request-details-panel">
          <div class="job-details-grid">
            ${detailItems.map((item) => `
              <div class="job-details-item${item.wide ? ' request-detail-wide' : ''}">
                <div class="job-details-label">${escapeHtml(item.label)}</div>
                <div class="job-details-val">${escapeHtml(item.value)}</div>
              </div>
            `).join("")}
          </div>
        </div>
      </div>
    `;
  }).join("");
}

// ── Details Toggle ───────────────────────────────────────────────────────
window.toggleJobDetails = (id) => {
  const el = document.getElementById(`details-${id}`);
  if (el) el.classList.toggle("hidden");
};

// ── Resume Peeked Job ─────────────────────────────────────────────────────
window.resumePeekedJob = async (id) => {
  const job = dashboardJobs[id];
  if (!job) { toast("Job not found.", "error"); return; }

  jobId = id;
  selectedRemoteArchives = [];
  selectedFiles = [];

  // M-37: Navigate to /dashboard instead of /
  navigateTo("pageHome", "/dashboard");

  // Show the file as chosen
  const label = job.filename || "Saved Archive";
  if (fcName) fcName.textContent = label;
  if (fcSize) fcSize.textContent = `server archive · ${(job.status || "").toUpperCase()}`;
  if (fileChosen) fileChosen.classList.remove("hidden");
  if (dropZone) dropZone.classList.add("hidden");
  if (btnPeek) btnPeek.disabled = true; // already peeked

  addLog(`RESUMING JOB: ${label}`, "info");

  // If job has saved peekRows, restore the variable table immediately
  if (Array.isArray(job.peekRows) && job.peekRows.length > 0) {
    setDatasetGrid(job.grid);
    renderPeekTable(job.peekRows);
    addLog("Peek data restored — choose variables and settings below.", "info");
  } else {
    // Fetch peek data from server if not cached locally
    try {
      const res = await apiFetch(`/api/peek-result/${id}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.rows) && data.rows.length > 0) {
          setDatasetGrid(data.grid);
          renderPeekTable(data.rows);
          addLog("Peek data restored from server.", "info");
        }
      }
    } catch (_) {}
  }

  // Connect socket for live updates when convert starts
  connectSocket(id).catch(() => {});
};

// ── Job Actions ───────────────────────────────────────────────────────────
window.controlJob = (id, cmd) => {
  // H-12: always confirm before cancelling — a misclick destroys an in-flight job.
  showConfirm("Cancel this job? Any progress so far will be lost.", async () => {
    try {
      const res = await apiFetch(`/api/job/${id}/cancel`, { method: "POST" });
      if (!res.ok) throw new Error((await res.json()).error || "Failed to cancel job.");
      toast("Cancellation requested.", "info");
      refreshJobs({ quiet: true });
    } catch (err) {
      toast(err.message, "error");
    }
  });
};

window.deleteJob = async (id) => {
  showConfirm("Delete this job and its files?", async () => {
    try {
      const res = await apiFetch(`/api/job/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error || "Delete failed.");
      removeJobFromStore(id);
      await refreshJobs({ quiet: true });
      toast("Job deleted.", "info");
    } catch (err) {
      toast(err.message, "error");
    }
  });
};

window.downloadJob = async (id) => {
  const job = dashboardJobs[id];
  if (!job) return;

  if (isCorrectionJob(job)) {
    const files = getRequestOutputFiles(job);
    if (!files.length) {
      toast("No corrected output files are available yet.", "warn");
      return;
    }

    try {
      for (const file of files) {
        await downloadFileFromJob(id, file.name, { silent: true });
      }
      toast(`Download started for ${files.length} corrected file(s).`, "success");
    } catch (err) {
      if (err?.name !== "AbortError") {
        toast(err.message, "error");
      }
    }
    return;
  }

  const cleanName = job.outputFilename || defaultOutputName(job.filename || `Job_${id}.zip`);

  try {
    const savedName = await fetchAndSaveFile(`/api/download/${id}/${encodeURIComponent(cleanName)}`, cleanName);
    toast(`Download started: ${savedName}`, "success");
  } catch (err) {
    if (err?.name !== "AbortError") {
      const msg = (err.message === "Output not found." || err.message === "Job not found.")
        ? "This file is no longer available on the server. It may have been deleted from the Files tab or automatically purged due to the 30-day data retention policy."
        : err.message;
      toast(msg, "error");
    }
  }
};

window.previewFileFromJob = async (id, filename) => {
  const job = dashboardJobs[id];
  if (!job || !filename) return;

  const rawName = String(filename).trim();
  const cleanName = rawName.includes("%") ? decodeURIComponent(rawName) : rawName;
  if (!cleanName) return;

  try {
    if (isCorrectionJob(job)) {
      if (!job.runId) throw new Error("Correction run information is missing.");
      await previewCsvFromApi(`/api/corrections/preview/${job.runId}/${encodeURIComponent(cleanName)}`, cleanName, "DATA_PREVIEW");
      return;
    }

    await previewCsvFromApi(`/api/preview/${id}/${encodeURIComponent(cleanName)}`, cleanName, "DATA_PREVIEW");
  } catch (err) {
    const msg = (err.message === "Output not found." || err.message === "Job not found.")
      ? "This file is no longer available on the server. It may have been deleted from the Files tab or automatically purged due to the 30-day data retention policy."
      : err.message;
    toast(msg, "error");
  }
};

window.downloadFileFromJob = async (id, filename, { silent = false } = {}) => {
  const job = dashboardJobs[id];
  if (!job || !filename) return null;

  const rawName = String(filename).trim();
  const cleanName = rawName.includes("%") ? decodeURIComponent(rawName) : rawName;
  if (!cleanName) return null;

  const url = isCorrectionJob(job)
    ? `/api/corrections/result/${job.runId}/${encodeURIComponent(cleanName)}`
    : `/api/download/${id}/${encodeURIComponent(cleanName)}`;

  try {
    const savedName = await fetchAndSaveFile(url, cleanName);
    if (!silent) {
      toast(`Download started: ${savedName}`, "success");
    }
    return savedName;
  } catch (err) {
    if (err?.name !== "AbortError" && !silent) {
      const msg = (err.message === "Output not found." || err.message === "Job not found.")
        ? "This file is no longer available on the server. It may have been deleted from the Files tab or automatically purged due to the 30-day data retention policy."
        : err.message;
      toast(msg, "error");
    }
    throw err;
  }
};

// ── File Manager (Files Page) ─────────────────────────────────────────────
function getRootDashboardJob(job) {
  let currentJob = job || null;
  const seen = new Set();

  while (currentJob?.sourceJobId && dashboardJobs[currentJob.sourceJobId] && !seen.has(currentJob.sourceJobId)) {
    seen.add(currentJob.sourceJobId);
    currentJob = dashboardJobs[currentJob.sourceJobId];
  }

  return currentJob || job || null;
}

function isCorrectionJob(job) {
  return Boolean(job?.jobType === "correction" || job?.runId || job?.correctionMeta || (Array.isArray(job?.files) && job.files.length));
}

function getJobTypeLabel(job) {
  return isCorrectionJob(job) ? "CORRECTION" : "CONVERSION";
}

function getRequestCardTitle(job) {
  if (!job) return "Untitled Request";
  if (isCorrectionJob(job)) {
    return job.correctionMeta?.moduleLabel || job.outputFilename || "Correction Request";
  }
  return job.filename || "Untitled.zip";
}

function getRequestCardReference(job) {
  if (!job) return "—";
  if (isCorrectionJob(job)) {
    return job.correctionMeta?.sourceDisplayName || job.filename || "Source CSV";
  }
  return job.outputFilename || defaultOutputName(job.filename || "output.zip");
}

function getRequestOutputFiles(job) {
  if (!job) return [];

  if (isCorrectionJob(job)) {
    return Array.isArray(job.files)
      ? job.files.map((name) => String(name || "").trim()).filter(Boolean).map((name) => ({ name }))
      : [];
  }

  const outputName = job.outputFilename || defaultOutputName(job.filename || `Job_${job.id || "request"}.zip`);
  return [{ name: outputName }];
}

function formatRequestDetails(job) {
  const isCorrection = isCorrectionJob(job);
  const correctionMeta = job?.correctionMeta || {};
  const details = [
    {
      label: isCorrection ? "Source File" : "Source ZIP",
      value: isCorrection
        ? (correctionMeta.sourceDisplayName || job?.filename || "—")
        : (job?.filename || "—"),
    },
    {
      label: "Output Folder",
      value: isCorrection ? "corrected/" : "outputs/",
    },
  ];

  if (isCorrection) {
    details.push(
      {
        label: "Correction Module",
        value: correctionMeta.moduleLabel || correctionMeta.moduleId || "—",
      },
      {
        label: "Frequency",
        value: correctionMeta.frequency || "—",
      },
      {
        label: "Output Prefix",
        value: correctionMeta.outputPrefix || "—",
      }
    );

    if (correctionMeta.sourceArchiveName) {
      details.push({
        label: "Source Archive",
        value: correctionMeta.sourceArchiveName,
      });
    }

    if (Array.isArray(correctionMeta.aggregations) && correctionMeta.aggregations.length) {
      details.push({
        label: "Aggregation Plan",
        value: correctionMeta.aggregations.map((agg) => {
          const temporal = agg?.temporal ? String(agg.temporal).toUpperCase() : "NONE";
          const types = Array.isArray(agg?.types) && agg.types.length ? agg.types.join(", ") : "default";
          return `${temporal}: ${types}`;
        }).join(" | "),
        wide: true,
      });
    }
  } else {
    details.push(
      {
        label: "Output File",
        value: job?.outputFilename || defaultOutputName(job?.filename || "output.zip"),
      },
      {
        label: "Selected Variables",
        value: Array.isArray(job?.variants) && job.variants.length ? job.variants.join(", ") : "Default",
        wide: true,
      }
    );

    if (Array.isArray(job?.spatialFilters) && job.spatialFilters.length) {
      details.push(
        {
          label: "Spatial Filters",
          value: `${job.spatialFilters.length} applied`,
        },
        {
          label: "Distance Threshold",
          value: `${job.distanceThreshold || 50} km`,
        }
      );
    }
  }

  if (Array.isArray(job?.errors) && job.errors.length) {
    details.push({
      label: "Errors",
      value: job.errors.join(" | "),
      wide: true,
    });
  }

  return details;
}

function buildUnitSourceContextFromInventory(file) {
  if (!file) return null;

  if (file.bucket === "corrected") {
    const meta = file.correctionMeta || {};
    return {
      sourceBucket: "corrected",
      sourceStorageName: file.storageName || "",
      sourceDisplayName: file.outputFilename || file.storageName || "Data.csv",
      sourceJobId: file.relatedJobId || "",
      sourceArchiveName: meta.sourceArchiveName || file.archiveFilename || "",
      sourceArchiveStorageName: meta.sourceArchiveStorageName || file.archiveStorageName || "",
      parentProcessedStorageName: meta.parentProcessedStorageName || meta.sourceStorageName || "",
    };
  }

  return {
    sourceBucket: "processed",
    sourceStorageName: file.storageName || "",
    sourceDisplayName: file.outputFilename || file.storageName || "Data.csv",
    sourceJobId: file.relatedJobId || "",
    sourceArchiveName: file.archiveFilename || file.sourceFilename || "",
    sourceArchiveStorageName: file.archiveStorageName || "",
    parentProcessedStorageName: "",
  };
}

function buildFileManagerHierarchy() {
  const files = getFileInventoryList();
  const groups = new Map();
  const processedNodes = new Map();
  const processedNodesByName = new Map();

  const ensureArchiveGroup = (key, seed = {}) => {
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        title: seed.title || "Standalone CSV Source",
        archiveFilename: seed.archiveFilename || seed.title || "Standalone CSV Source",
        archiveStorageName: seed.archiveStorageName || null,
        uploadItem: seed.uploadItem || null,
        allZips: Array.isArray(seed.allZips) ? seed.allZips : [],
        processed: [],
        orphanCorrections: [],
        processedMap: new Map(),
        orphanMap: new Map(),
        standaloneType: seed.standaloneType || null,
        updatedAt: seed.updatedAt || 0,
      });
    }
    return groups.get(key);
  };

  const ensureCorrectionGroup = (collection, map, file) => {
    const meta = file.correctionMeta || {};
    const key = file.relatedJobId || file.runId || file.id;
    const aggregationSummary = Array.isArray(meta.aggregations)
      ? meta.aggregations
        .map((agg) => `${agg.temporal}: ${Array.isArray(agg.types) ? agg.types.join(", ") : ""}`)
        .filter(Boolean)
        .join(" • ")
      : "";

    if (!map.has(key)) {
      map.set(key, {
        key,
        title: `${meta.variableHeader || "Corrected Output"} -> ${meta.moduleLabel || meta.moduleId || "Correction"}`,
        detail: [
          meta.frequency ? `Source: ${meta.frequency}` : "",
          aggregationSummary,
        ].filter(Boolean).join(" • "),
        files: [],
        updatedAt: 0,
      });
      collection.push(map.get(key));
    }

    const group = map.get(key);
    group.files.push(file);
    group.updatedAt = Math.max(group.updatedAt || 0, file.updatedAt || file.timestamp || 0);
  };

  const registerProcessedAliases = (node, fileLike = {}) => {
    const aliases = [
      node?.key,
      fileLike?.storageName,
      fileLike?.outputFilename,
      fileLike?.sourceFilename,
      fileLike?.correctionMeta?.sourceDisplayName,
      fileLike?.correctionMeta?.sourceStorageName,
      fileLike?.correctionMeta?.parentProcessedStorageName,
    ].map((value) => String(value || "").trim()).filter(Boolean);

    aliases.forEach((alias) => processedNodesByName.set(alias, node));
  };

  const ensureSyntheticProcessedNode = (group, file) => {
    if (!group || !file) return null;

    const meta = file.correctionMeta || {};
    const syntheticName = meta.sourceDisplayName || meta.sourceStorageName || file.sourceFilename || null;
    if (!syntheticName) return null;

    if (group.processedMap.has(syntheticName)) {
      return group.processedMap.get(syntheticName);
    }

    const syntheticFile = {
      ...file,
      id: `synthetic-processed:${group.key}:${syntheticName}`,
      bucket: "processed",
      storageName: meta.sourceStorageName || syntheticName,
      outputFilename: syntheticName,
      sourceFilename: meta.sourceArchiveName || group.archiveFilename || syntheticName,
      archiveStorageName: meta.sourceArchiveStorageName || group.archiveStorageName || file.archiveStorageName || null,
      archiveFilename: meta.sourceArchiveName || group.archiveFilename || file.archiveFilename || syntheticName,
      previewUrl: null,
      downloadUrl: null,
      deleteUrl: null,
      size: 0,
      csvSize: 0,
      status: "derived",
      timestamp: file.timestamp || 0,
      updatedAt: file.updatedAt || file.timestamp || 0,
    };

    const node = {
      key: syntheticName,
      file: syntheticFile,
      corrections: [],
      correctionMap: new Map(),
      updatedAt: syntheticFile.updatedAt || 0,
      synthetic: true,
    };

    group.processed.push(node);
    group.processedMap.set(syntheticName, node);
    processedNodes.set(syntheticFile.storageName, node);
    registerProcessedAliases(node, syntheticFile);
    group.updatedAt = Math.max(group.updatedAt || 0, node.updatedAt || 0);
    return node;
  };

  files.filter((file) => file.bucket === "uploads").forEach((upload) => {
    const group = ensureArchiveGroup(`archive:${upload.storageName}`, {
      title: upload.filename || upload.storageName || "Uploaded Archive.zip",
      archiveFilename: upload.filename || upload.storageName || "Uploaded Archive.zip",
      archiveStorageName: upload.storageName || null,
      uploadItem: upload,
      allZips: Array.isArray(upload.allZips) ? upload.allZips : [],
      updatedAt: upload.updatedAt || upload.timestamp || 0,
    });
    group.uploadItem = upload;
    group.allZips = Array.isArray(upload.allZips) ? upload.allZips : group.allZips;
    group.updatedAt = Math.max(group.updatedAt || 0, upload.updatedAt || upload.timestamp || 0);
  });

  files.filter((file) => file.bucket === "processed").forEach((file) => {
    const relatedJob = file.relatedJobId ? dashboardJobs[file.relatedJobId] : null;
    const rootJob = getRootDashboardJob(relatedJob);
    const archiveStorageName = file.archiveStorageName || rootJob?.uploadName || null;
    const archiveTitle = file.archiveFilename || rootJob?.filename || file.sourceFilename || file.outputFilename || "Standalone CSV Source";
    const isBatch = Array.isArray(rootJob?.allZips) && rootJob.allZips.length > 1;
    const groupKey = archiveStorageName 
      ? `archive:${archiveStorageName}` 
      : `standalone:${file.storageName}`;

    const group = ensureArchiveGroup(groupKey, {
      title: archiveTitle,
      archiveFilename: archiveTitle,
      archiveStorageName,
      isBatch,
      allZips: rootJob?.allZips || [],
      standaloneType: archiveStorageName ? null : "processed",
      updatedAt: file.updatedAt || file.timestamp || 0,
    });

    const node = {
      key: file.storageName,
      file,
      corrections: [],
      correctionMap: new Map(),
      updatedAt: file.updatedAt || file.timestamp || 0,
    };

    group.processed.push(node);
    group.processedMap.set(file.storageName, node);
    processedNodes.set(file.storageName, node);
    registerProcessedAliases(node, file);
    group.updatedAt = Math.max(group.updatedAt || 0, node.updatedAt || 0);
  });

  files.filter((file) => file.bucket === "corrected").forEach((file) => {
    const meta = file.correctionMeta || {};
    const processedKey = meta.parentProcessedStorageName || (meta.sourceBucket === "processed" ? meta.sourceStorageName : "");
    let processedNode = (processedKey ? processedNodes.get(processedKey) : null)
      || (meta.sourceDisplayName ? processedNodesByName.get(meta.sourceDisplayName) : null)
      || (meta.sourceStorageName ? processedNodesByName.get(meta.sourceStorageName) : null);

    if (processedNode) {
      ensureCorrectionGroup(processedNode.corrections, processedNode.correctionMap, file);
      processedNode.updatedAt = Math.max(processedNode.updatedAt || 0, file.updatedAt || file.timestamp || 0);
      return;
    }

    const archiveStorageName = meta.sourceArchiveStorageName || file.archiveStorageName || null;
    const fallbackTitle = meta.sourceArchiveName || meta.sourceDisplayName || file.archiveFilename || file.outputFilename || "Standalone Corrections";
    const groupKey = archiveStorageName 
      ? `archive:${archiveStorageName}` 
      : `orphan:${file.relatedJobId || file.id}`;
    const group = ensureArchiveGroup(groupKey, {
      title: fallbackTitle,
      archiveFilename: fallbackTitle,
      archiveStorageName,
      standaloneType: archiveStorageName ? null : "corrected",
      updatedAt: file.updatedAt || file.timestamp || 0,
    });

    processedNode = ensureSyntheticProcessedNode(group, file);
    if (processedNode) {
      ensureCorrectionGroup(processedNode.corrections, processedNode.correctionMap, file);
      processedNode.updatedAt = Math.max(processedNode.updatedAt || 0, file.updatedAt || file.timestamp || 0);
      return;
    }

    ensureCorrectionGroup(group.orphanCorrections, group.orphanMap, file);
    group.updatedAt = Math.max(group.updatedAt || 0, file.updatedAt || file.timestamp || 0);
  });

  return [...groups.values()]
    .map((group) => ({
      ...group,
      processed: group.processed
        .map((node) => ({
          ...node,
          corrections: [...node.corrections]
            .map((correction) => ({
              ...correction,
              files: [...correction.files].sort((a, b) => (b.updatedAt || b.timestamp || 0) - (a.updatedAt || a.timestamp || 0)),
            }))
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
        }))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
      orphanCorrections: [...group.orphanCorrections]
        .map((correction) => ({
          ...correction,
          files: [...correction.files].sort((a, b) => (b.updatedAt || b.timestamp || 0) - (a.updatedAt || a.timestamp || 0)),
        }))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    }))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

async function loadFileManager() {
  if (!currentUser || !fmFileGrid) return;
  await refreshJobs({ quiet: true });
  renderFileManager();
}

function renderFileManager() {
  if (!fmFileGrid) return;

  const archiveGroups = buildFileManagerHierarchy();
  updateQuotaBar(getEffectiveQuotaBytes());

  if (!archiveGroups.length) {
    fmFileGrid.innerHTML = "";
    if (fmEmpty) fmEmpty.classList.remove("hidden");
    return;
  }
  if (fmEmpty) fmEmpty.classList.add("hidden");

  const renderBadge = (label, tone = "") => `<span class="badge ${tone}">${escapeHtml(label)}</span>`;

  // Build a flat list of all files with type tag and actions
  const rows = [];

  for (const group of archiveGroups) {
    const uploadItem = group.uploadItem;

    // Archive row (uploaded ZIP)
    if (uploadItem) {
      rows.push({
        name: group.title,
        type: "UPLOADED",
        typeTone: "badge-orange",
        size: fmtSize(uploadItem.size || uploadItem.zipSize || 0),
        date: new Date(uploadItem.updatedAt || uploadItem.timestamp).toLocaleDateString(),
        canDelete: !!uploadItem.deleteUrl,
        canLoadCorrections: false,
        previewUrl: uploadItem.previewUrl || null,
        downloadUrl: uploadItem.downloadUrl || null,
        id: uploadItem.id,
      });
    }

    // Processed CSV rows
    for (const node of group.processed) {
      const file = node.file;
      rows.push({
        name: file.outputFilename || file.storageName || "Processed.csv",
        type: "PROCESSED",
        typeTone: "badge-blue",
        size: fmtSize(file.size || file.csvSize || 0),
        date: new Date(file.updatedAt || file.timestamp).toLocaleDateString(),
        canDelete: !node.synthetic && !!file.deleteUrl,
        canLoadCorrections: !node.synthetic,
        previewUrl: file.previewUrl || null,
        downloadUrl: file.downloadUrl || null,
        id: file.id,
      });

      // Correction output rows
      for (const correction of node.corrections) {
        for (const cfile of correction.files) {
          rows.push({
            name: cfile.outputFilename || cfile.storageName || "Corrected.csv",
            type: "CORRECTED",
            typeTone: "badge-green",
            size: fmtSize(cfile.size || cfile.csvSize || 0),
            date: new Date(cfile.updatedAt || cfile.timestamp).toLocaleDateString(),
            canDelete: !!cfile.deleteUrl,
            canLoadCorrections: false,
            previewUrl: cfile.previewUrl || null,
            downloadUrl: cfile.downloadUrl || null,
            id: cfile.id,
          });
        }
      }
    }

    // Orphan correction rows
    for (const correction of group.orphanCorrections) {
      for (const cfile of correction.files) {
        rows.push({
          name: cfile.outputFilename || cfile.storageName || "Corrected.csv",
          type: "CORRECTED",
          typeTone: "badge-green",
          size: fmtSize(cfile.size || cfile.csvSize || 0),
          date: new Date(cfile.updatedAt || cfile.timestamp).toLocaleDateString(),
          canDelete: !!cfile.deleteUrl,
          canLoadCorrections: false,
          previewUrl: cfile.previewUrl || null,
          downloadUrl: cfile.downloadUrl || null,
          id: cfile.id,
        });
      }
    }
  }

  // Pagination
  const PAGE_SIZE = 20;
  let fmPage = (window._fmPage = window._fmPage || 1);
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  if (fmPage > totalPages) fmPage = totalPages;
  window._fmPage = fmPage;
  const start = (fmPage - 1) * PAGE_SIZE;
  const pageRows = rows.slice(start, start + PAGE_SIZE);

  fmFileGrid.innerHTML = pageRows.map((row) => {
    const actions = [];
    if (row.canLoadCorrections)
      actions.push(`<button class="btn-icon tooltip" data-tooltip="Load this CSV into the Unit Converter for unit transformations and corrections." aria-label="Load in Corrections" onclick="loadInventoryFileInUnits('${escapeHtml(row.id)}')">🌡️</button>`);
    if (row.previewUrl)
      actions.push(`<button class="btn-icon tooltip" data-tooltip="Preview the first 12 rows of this CSV file before downloading." aria-label="Preview CSV" onclick="previewInventoryFileCsv('${escapeHtml(row.id)}')" style="color: var(--cyan);">👁️</button>`);
    if (row.downloadUrl)
      actions.push(`<button class="btn-icon tooltip" data-tooltip="Download this CSV file to your computer." aria-label="Download" onclick="downloadInventoryFile('${escapeHtml(row.id)}')" style="color: var(--success);">💾</button>`);
    if (row.canDelete)
      actions.push(`<button class="btn-icon cancel tooltip" data-tooltip="Permanently delete this file from the server. This action cannot be undone." aria-label="Delete" onclick="deleteFileFromManager('${escapeHtml(row.id)}')">🗑️</button>`);

    return `
      <div class="fm-flat-row">
        <div class="fm-flat-name" title="${escapeHtml(row.name)}">${escapeHtml(row.name)}</div>
        <div class="fm-flat-meta">
          ${renderBadge(row.type, row.typeTone)}
          <span class="fm-flat-size">${row.size}</span>
          <span class="fm-flat-date">${row.date}</span>
        </div>
        <div class="fm-flat-actions">${actions.join("")}</div>
      </div>`;
  }).join("");

  // Pager
  if (totalPages > 1) {
    fmFileGrid.innerHTML += `
      <div class="fm-pager">
        <button ${fmPage <= 1 ? "disabled" : ""} onclick="fmGoPage(${fmPage - 1})">Prev</button>
        <span class="fm-pager-info">${fmPage} / ${totalPages}</span>
        <button ${fmPage >= totalPages ? "disabled" : ""} onclick="fmGoPage(${fmPage + 1})">Next</button>
      </div>`;
  }
}

window.fmGoPage = (p) => {
  window._fmPage = p;
  renderFileManager();
};

window.deleteFileFromManager = (id) => {
  showConfirm("Are you sure you want to delete this file permanently from the server?", async () => {
    try {
      const file = getFileInventoryItem(id);
      if (!file?.deleteUrl) throw new Error("File action is no longer available. Refresh and try again.");
      const res = await apiFetch(file.deleteUrl, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error || "Delete failed.");
      await refreshJobs({ quiet: true });
      toast("File deleted.", "info");
    } catch (err) {
      toast(err.message, "error");
    }
  });
};

window.downloadInventoryFile = async (id) => {
  const file = getFileInventoryItem(id);
  if (!file?.downloadUrl) return;

  const fallbackName = file.outputFilename || file.filename || file.storageName || "download.bin";
  try {
    const savedName = await fetchAndSaveFile(file.downloadUrl, fallbackName);
    toast(`Download started: ${savedName}`, "success");
  } catch (err) {
    if (err?.name !== "AbortError") {
      toast(err.message, "error");
    }
  }
};

window.previewInventoryFileCsv = async (id) => {
  const file = getFileInventoryItem(id);
  if (!file?.previewUrl) return;

  const previewName = file.outputFilename || file.storageName || "Preview.csv";
  try {
    await previewCsvFromApi(file.previewUrl, previewName, file.kind === "corrected" ? "CORRECTED_PREVIEW" : "CSV_PREVIEW");
  } catch (err) {
    toast(err.message, "error");
  }
};

window.loadInventoryFileInUnits = (id) => {
  const file = getFileInventoryItem(id);
  if (!file?.downloadUrl) return;

  navigateTo("pageCorrections", "/corrections");
  const targetName = file.outputFilename || file.storageName || "Data.csv";
  toast(`Loading ${targetName} into Unit Converter...`, "info");

  if (typeof window.loadCsvFromUrlForUnits === "function") {
    window.loadCsvFromUrlForUnits(file.downloadUrl, targetName, buildUnitSourceContextFromInventory(file));
    return;
  }

  if (file.relatedJobId && typeof window.loadRemoteCsvForUnits === "function") {
    window.loadRemoteCsvForUnits(file.relatedJobId, targetName, buildUnitSourceContextFromInventory(file));
  }
};

// ── Cleanup (Handled in early listener) ──────────────────────────────────

// ── PWA Service Worker ────────────────────────────────────────────────────
if ("serviceWorker" in navigator) {
  let reloadedForNewWorker = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloadedForNewWorker) return;
    reloadedForNewWorker = true;
    window.location.reload();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(APP_VERSION)}`, {
      updateViaCache: "none",
    }).then(reg => {
      console.log("SW registered:", reg.scope);

      if (reg.waiting) {
        reg.waiting.postMessage("SKIP_WAITING");
      }

      reg.addEventListener("updatefound", () => {
        const nextWorker = reg.installing;
        if (!nextWorker) return;
        nextWorker.addEventListener("statechange", () => {
          if (nextWorker.state === "installed" && navigator.serviceWorker.controller) {
            nextWorker.postMessage("SKIP_WAITING");
          }
        });
      });

      reg.update().catch(() => { });
    }).catch(e => console.warn("SW failed:", e));
  });
}

// ── Init ──────────────────────────────────────────────────────────────────
async function init() {
  await enterStudio();
}

init().then(async () => {
  await syncCurrentAuthSession();

  // Home Wizard Initialization
  homeWizard = new Wizard({
    id: "homeWizard",
    titleId: "homeStepTitle",
    btnPrev: "btnPrevHome",
    btnNext: "btnNextHome",
    btnNextCta: "btnNextHomeCta",
    titles: [
      "Data Source",
      "Upload Data",
      "ERA5 Request",
      "CMIP6 Request",
      "Review Variables",
      "Select Outputs",
      "Select Region",
      "Review Job",
    ],
    stepIds: HOME_STEP_IDS,
    isEnabled: homeStepEnabled,
    onStepChange: (step) => {
      // Move the nav controls into the active card's step-label row
      const controls = document.getElementById("homeWizardControls");
      if (controls) {
        const activeStep = document.querySelector("#homeWizard .wizard-step.active");
        const stepLabel = activeStep?.querySelector(".step-label");
        if (stepLabel) {
          stepLabel.appendChild(controls);
          controls.style.display = "";
        }
      }
      if (step === "review") {
        if (selectedSource === "era5") {
          fetchEra5Estimate().then(() => generateJobSummary());
        } else {
          generateJobSummary();
        }
      }
      if (step === "region") refreshRegionUI();
      if (step === "era5") {
        renderEra5Controls();
        void refreshEra5TokenStatus();
        onEra5SelectionChanged();
      }
      if (step === "cmip6") void refreshGeeStatus();
      if (step === "esgf") updateEsgfValidation();
      if (step === "aws") { renderAwsVarGrid(); updateAwsValidation(); }
    },
    validate: (step) => {
      if (step === "source") return selectedSource === "upload" || selectedSource === "era5" || selectedSource === "cmip6" || selectedSource === "esgf" || selectedSource === "aws";
      if (step === "upload") return !!(selectedFiles.length || selectedRemoteArchives.length);
      if (step === "era5") return era5SelectionErrors().length === 0;
      if (step === "cmip6") return cmip6SelectionErrors().length === 0;
      if (step === "esgf") return esgfSelectionErrors().length === 0;
      if (step === "aws") return awsSelectionErrors().length === 0;
      if (step === "outputs") return [...variantGrid.querySelectorAll(".variant-chip.selected")].length > 0;
      if (step === "region") {
        if (regionSelectionErrors().length) return false;
        return true;
      }
      return true;
    }
  });

  const btnAddFilter = document.getElementById("btnAddFilter");
  if (btnAddFilter) {
    btnAddFilter.addEventListener("click", () => {
      const lat = parseFloat(document.getElementById("inputLat").value);
      const lon = parseFloat(document.getElementById("inputLon").value);
      if (!isNaN(lat) && !isNaN(lon)) {
        const rLat = parseFloat(lat.toFixed(2));
        const rLon = parseFloat(lon.toFixed(2));

        const isDup = spatialFilters.some(p => p.lat === rLat && p.lon === rLon);
        if (isDup) {
          window.toast && window.toast("This coordinate is already in the list.", "warn");
          return;
        }

        spatialFilters.push({ lat: rLat, lon: rLon });
        renderFilterTable();
        document.getElementById("inputLat").value = "";
        document.getElementById("inputLon").value = "";
      }
    });
  }

  const btnSkipPeek = document.getElementById("btnSkipPeek");
  if (btnSkipPeek) {
    btnSkipPeek.addEventListener("click", () => {
      if (homeWizard) homeWizard.goTo("outputs");
    });
  }

  // ── Region picker wiring ────────────────────────────────────────────────
  document.querySelectorAll("[data-region-tab]").forEach((btn) => {
    btn.addEventListener("click", () => setRegionTab(btn.dataset.regionTab));
  });

  // "input" rather than "change" so the estimate and the Next button track
  // typing — a bbox typed and not blurred would otherwise look invalid.
  // M-38: Debounce expensive bboxEstimate and homeWizard.updateUI calls
  let bboxDebounceTimer = null;
  const debouncedBboxUpdate = () => {
    clearTimeout(bboxDebounceTimer);
    bboxDebounceTimer = setTimeout(() => {
      updateBboxEstimate();
      if (homeWizard) homeWizard.updateUI();
    }, 150); // 150ms debounce
  };

  REGION_BBOX_EDGES.forEach((edge) => {
    const el = document.getElementById(
      "inputBbox" + edge.charAt(0).toUpperCase() + edge.slice(1)
    );
    if (el) el.addEventListener("input", debouncedBboxUpdate);
  });

  const gridStepEl = document.getElementById("inputGridStep");
  if (gridStepEl) gridStepEl.addEventListener("input", debouncedBboxUpdate);

  const btnBboxFromGrid = document.getElementById("btnBboxFromGrid");
  if (btnBboxFromGrid) btnBboxFromGrid.addEventListener("click", () => {
    const grid = effectiveRegionGrid();
    if (!grid) {
      window.toast && window.toast("Peek an archive first — no grid extent known yet.", "warn");
      return;
    }
    // Echo the dataset's own numbers verbatim, including a 0-360 longitude
    // convention, so the box the user sees is the box the file uses.
    document.getElementById("inputBboxNorth").value = grid.north;
    document.getElementById("inputBboxSouth").value = grid.south;
    document.getElementById("inputBboxWest").value = grid.west;
    document.getElementById("inputBboxEast").value = grid.east;
    updateBboxEstimate();
    if (homeWizard) homeWizard.updateUI();
  });

  const btnBboxClear = document.getElementById("btnBboxClear");
  if (btnBboxClear) btnBboxClear.addEventListener("click", () => {
    REGION_BBOX_EDGES.forEach((edge) => {
      const el = document.getElementById(
        "inputBbox" + edge.charAt(0).toUpperCase() + edge.slice(1)
      );
      if (el) el.value = "";
    });
    regionBbox = { north: null, south: null, east: null, west: null };
    updateBboxEstimate();
    if (homeWizard) homeWizard.updateUI();
  });

  const btnRegionUpload = document.getElementById("btnRegionUpload");
  if (btnRegionUpload) btnRegionUpload.addEventListener("click", uploadRegionBoundary);

  // ── Source selection + ERA5 request wiring ──────────────────────────────
  document.querySelectorAll("[data-source]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setSelectedSource(btn.dataset.source);
      // The region estimate is grid-dependent and the grid just changed.
      refreshRegionUI();
    });
  });

  document.querySelectorAll("[data-era5-level]").forEach((btn) => {
    btn.addEventListener("click", () => setEra5LevelType(btn.dataset.era5Level));
  });

  ["inputEra5Start", "inputEra5End"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("input", onEra5SelectionChanged);
  });

  const hourPresets = {
    btnEra5HoursAll: ERA5_HOURS,
    btnEra5Hours6: ["00:00", "06:00", "12:00", "18:00"],
    btnEra5HoursNone: [],
  };
  Object.entries(hourPresets).forEach(([btnId, hours]) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.addEventListener("click", () => {
      era5SelectedHours = new Set(hours);
      renderEra5Controls();
      onEra5SelectionChanged();
    });
  });

  // Default to every 6 hours: a full 24-hour day over any useful date range is
  // usually far more data than a researcher actually wants, and starting at
  // "all" makes the first estimate they see needlessly alarming.
  era5SelectedHours = new Set(hourPresets.btnEra5Hours6);

  async function restartJob(id) {
    try {
      const res = await apiFetch(`/api/jobs/restart/${id}`, { method: "POST" });
      if (!res.ok) throw new Error("Failed to restart job.");
      window.toast?.("Job re-queued successfully", "success");
      await refreshJobs({ quiet: true });
    } catch (err) {
      window.toast?.(err.message, "error");
    }
  }

  // Bind restart to global window for dynamic cards
  window.restartJob = restartJob;

  handleRouting(window.location.pathname);
});
