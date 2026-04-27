/**
 * IMDAA Converter — Main Application Controller (Production v3)
 * ================================================================
 * Clean auto-background architecture:
 *   Home: Upload → Analyze → Select → Submit (auto-redirect)
 *   Requests: Live progress, Cancel, Download
 *   Files: Manage uploaded/processed files
 */

// ── API Base URL ─────────────────────────────────────────────────────────
const CLOUD_API  = "";           // empty = same origin
const LOCAL_API  = "http://localhost:3000";

let API_BASE = CLOUD_API;
let currentMode = "online";
let jobId       = null;
let selectedFile = null;

// Firebase Context
const getDB = () => firebase.database();
let currentUser = null;
let activeJobRef = null;
let localSocket = null;

// Unique Device ID for Offline Mode Download Guard
let deviceId = localStorage.getItem("imdaa_device_id");
if (!deviceId) {
    deviceId = "dev_" + Math.random().toString(36).substring(2, 11);
    localStorage.setItem("imdaa_device_id", deviceId);
}

// ── DOM refs ──────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const cardSetup     = $("cardSetup");
const setupMac      = $("setupMac");
const setupWin      = $("setupWin");
const btnCopySetup  = $("btnCopySetup");
const btnCheckAgain = $("btnCheckAgain");
const cardPerf      = $("cardPerf");
const threadRange   = $("threadRange");
const threadVal     = $("threadVal");
const btnCleanup    = $("btnCleanup");
const cardUpload    = $("cardUpload");

const modeOnline    = $("modeOnline");
const modeOffline   = $("modeOffline");
const localStatus   = $("localStatus");
const setupCmd      = $("setupCmd");

const dropZone   = $("dropZone");
const fileInput  = $("fileInput");
const fileChosen = $("fileChosen");
const fcName     = $("fcName");
const fcSize     = $("fcSize");
const fcClear    = $("fcClear");
const dzLimit    = $("dzLimit");
const btnPeek    = $("btnPeek");
const uploadProgress = $("uploadProgress");
const uploadBar      = $("uploadBar");
const uploadPctText  = $("uploadPctText");

const cardPeek     = $("cardPeek");
const cardVariants = $("cardVariants");

const peekBody   = $("peekBody");
const variantGrid = $("variantGrid");
const selCount    = $("selCount");
const btnSelAll   = $("btnSelAll");
const btnSelNone  = $("btnSelNone");
const btnConvert  = $("btnConvert");
const convertSpinner = $("convertSpinner");

const toastWrap = $("toastWrap");
const navLinks = document.querySelectorAll(".nav-link");
const pages    = document.querySelectorAll(".page-content");

// New elements
const trackBanner     = $("trackBanner");
const trackBannerSub  = $("trackBannerSub");
const cardConvStarted = $("cardConvStarted");
const btnGoToRequests = $("btnGoToRequests");

// Requests page
const globalJobFeed   = $("globalJobFeed");
const reqEmpty        = $("reqEmpty");
const quotaText       = $("quotaText");
const quotaBar        = $("quotaBar");

// Files page
const fmFileGrid      = $("fmFileGrid");
const fmEmpty         = $("fmEmpty");
const fmQuotaText     = $("fmQuotaText");
const fmQuotaBar      = $("fmQuotaBar");
const fmTabProcessed  = $("fmTabProcessed");
const fmTabUploaded   = $("fmTabUploaded");

// ── Routing Module ───────────────────────────────────────────────────────
const ROUTE_MAP = {
    "/":          "pageHome",
    "/login":     "pageHome",
    "/requests":  "pageRequests",
    "/files":     "pageFiles",
    "/units":     "pageUnits",
    "/account":   "pageAccount",
    "/about":     "pageAbout"
};

function handleRouting(path) {
    const pageId = ROUTE_MAP[path] || "pageHome";
    
    if (path === "/login") {
        if (typeof showAuthOverlay === "function") showAuthOverlay(true);
    }

    pages.forEach(p => p.classList.toggle("active", p.id === pageId));
    navLinks.forEach(l => {
        const linkPath = "/" + l.dataset.page.replace("page", "").toLowerCase();
        const finalLinkPath = linkPath === "/home" ? "/" : linkPath;
        l.classList.toggle("active", finalLinkPath === path);
    });
    
    // Load file manager data when navigating to Files
    if (pageId === "pageFiles" && currentUser) {
        loadFileManager();
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
}

function navigateTo(pageId, path) {
    if (window.location.pathname === path) return;
    window.history.pushState({ pageId }, "", path);
    handleRouting(path);
}

window.addEventListener("popstate", () => handleRouting(window.location.pathname));

navLinks.forEach(link => {
  link.addEventListener("click", e => {
    e.preventDefault();
    const pageId = link.dataset.page;
    const path   = "/" + pageId.replace("page", "").toLowerCase();
    const finalPath = path === "/home" ? "/" : path;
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

// ── User State ────────────────────────────────────────────────────────────
window.addEventListener("user-ready", (e) => {
    currentUser = e.detail;
    window.currentUser = currentUser;
    if ($("accEmail")) $("accEmail").textContent = currentUser.email;
    
    // Connect socket for dashboard commands
    if (!localSocket || !localSocket.connected) connectSocket("global_sync");

    // Listen to user's job feed
    getDB().ref("jobs/" + currentUser.uid).on("value", snapshot => {
        const data = snapshot.val();
        renderDashboard(data);
        updateTrackBanner(data);
    });
});

// ── Utilities ─────────────────────────────────────────────────────────────
function fmtSize(bytes) {
  if (!bytes || bytes === 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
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
  el.innerHTML = `<span style="color:var(--fg-dark)">[${time}s]</span> ${prefix} ${msg.toUpperCase()}`;
  
  tuiLog.appendChild(el);
  tuiLog.scrollTop = tuiLog.scrollHeight;
  if (logStatus) logStatus.textContent = type.toUpperCase();
}

function clearLog() {
  if (tuiLog) tuiLog.innerHTML = "";
}

// ── Thread Range ──────────────────────────────────────────────────────────
threadRange.addEventListener("input", () => {
    const val = parseInt(threadRange.value);
    threadVal.textContent = `[ ${val} ]`;
    threadVal.style.color = val > 8 ? "var(--warn)" : "var(--success)";
});

// ── Mode Toggle ──────────────────────────────────────────────────────────
async function probeLocalServer() {
  try {
    const c = new AbortController();
    setTimeout(() => c.abort(), 1500);
    const r = await fetch(`${LOCAL_API}/api/health`, { signal: c.signal });
    return r.ok;
  } catch { return false; }
}

function showCard(card) {
  [cardUpload, cardPeek, cardVariants].forEach(c => {
    if (c) c.classList.toggle("hidden", c !== card && c !== cardUpload);
  });
  if (card !== cardUpload) {
    cardUpload.classList.add("hidden");
  }
}

async function setMode(m) {
  currentMode = m;
  modeOnline.classList.toggle("active", m === "online");
  modeOffline.classList.toggle("active", m === "offline");
  API_BASE = m === "offline" ? LOCAL_API : CLOUD_API;

  if (m === "offline") {
    const alive = await probeLocalServer();
    if (!alive) {
      addLog("OFFLINE ENGINE NOT DETECTED", "error");
      cardUpload.classList.add("hidden");
      cardSetup.classList.remove("hidden");
      if (navigator.userAgent.includes("Win")) { setupWin.classList.remove("hidden"); setupMac.classList.add("hidden"); }
      else { setupMac.classList.remove("hidden"); setupWin.classList.add("hidden"); }
      return;
    }
    cardSetup.classList.add("hidden");
    cardPerf.classList.remove("hidden");
    cardUpload.classList.remove("hidden");
    if (dzLimit) dzLimit.textContent = "[ UNRESTRICTED_ACCESS ]";
    if (localStatus) localStatus.textContent = "[ OFFLINE_ENGINE_ACTIVE ]";
    addLog("LINKED TO LOCAL ENGINE", "success");
  } else {
    cardSetup.classList.add("hidden");
    cardPerf.classList.add("hidden"); 
    cardUpload.classList.remove("hidden");
    if (dzLimit) dzLimit.textContent = "[ 3GB_UPLINK_LIMIT ]";
    if (localStatus) localStatus.textContent = "[ READY_FOR_UPLINK ]";
    addLog("CONNECTED TO CLOUD STATION", "info");
  }
}

btnCheckAgain.addEventListener("click", () => setMode("offline"));
modeOnline.addEventListener("click",  () => setMode("online"));
modeOffline.addEventListener("click", () => setMode("offline"));

// ── Socket.IO ─────────────────────────────────────────────────────────────
function connectSocket(id) {
  const socketUrl = currentMode === "offline" ? LOCAL_API : window.location.origin;
  
  if (localSocket && localSocket.connected && localSocket.io.uri === socketUrl) {
      if (id) localSocket.emit("join", id);
      return;
  }

  if (localSocket) localSocket.disconnect();

  localSocket = io(socketUrl);
  
  localSocket.on("connect", () => {
      if (id) localSocket.emit("join", id);
  });

  localSocket.on("info",      evt => addLog(evt.message, "info"));
  localSocket.on("error",     evt => { addLog(evt.message, "error"); toast(evt.message, "error"); });
  localSocket.on("peek_result", evt => renderPeekTable(evt.rows));
  localSocket.on("progress",  evt => {
      // Logic removed: Server handles DB updates for status/progress.
      // We only need to ensure the local UI is responsive if needed, 
      // but renderDashboard is already listening to the DB.
  });
  localSocket.on("done",  evt => {
      // Logic removed: Server handles the transition to 'done'.
      addLog("CONVERSION_COMPLETE", "success");
      toast("✅ Conversion complete! Check My Requests for your CSV.", "success", 6000);
  });
}

// ── File Upload (XHR with progress) ───────────────────────────────────────
dropZone.addEventListener("click", () => fileInput.click());
dropZone.addEventListener("keydown", e => e.key === "Enter" && fileInput.click());
dropZone.addEventListener("dragover", e => { e.preventDefault(); dropZone.classList.add("drag-over"); });
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
dropZone.addEventListener("drop", e => {
  e.preventDefault();
  dropZone.classList.remove("drag-over");
  if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
});
fileInput.addEventListener("change", () => {
  if (fileInput.files.length) handleFile(fileInput.files[0]);
});
fcClear.addEventListener("click", () => {
  selectedFile = null;
  fileChosen.classList.add("hidden");
  dropZone.classList.remove("hidden");
  fileInput.value = "";
  btnPeek.disabled = true;
});

function handleFile(file) {
  if (!file.name.toLowerCase().endsWith(".zip")) {
    toast("Please select a .zip file.", "error");
    return;
  }
  if (currentMode === "online" && file.size > 3221225472) {
    toast("File exceeds 3 GB limit. Use Offline Mode for larger files.", "warn", 6000);
    return;
  }
  selectedFile = file;
  fcName.textContent = file.name;
  fcSize.textContent = fmtSize(file.size);
  fileChosen.classList.remove("hidden");
  dropZone.classList.add("hidden");
  btnPeek.disabled = false;
}

async function uploadFile(file) {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append("file", file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/api/upload`);

    if (currentUser) xhr.setRequestHeader("x-uid", currentUser.uid);
    xhr.setRequestHeader("x-filename", file.name);
    xhr.setRequestHeader("x-device", deviceId);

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
        catch (e) { reject(new Error("Invalid server response")); }
      } else {
        try { reject(new Error(JSON.parse(xhr.responseText || "{}").error || "Upload failed")); }
        catch (e) { reject(new Error(`Server error: ${xhr.status}`)); }
      }
    };

    xhr.onerror = () => reject(new Error("Network connection lost"));
    xhr.send(formData);
  });
}

// ── Peek ─────────────────────────────────────────────────────────────────
btnPeek.addEventListener("click", async () => {
  if (!selectedFile) return;
  if (!currentUser) return toast("Sign in to continue", "warn");

  btnPeek.disabled = true;

  jobId = null;
  peekBody.innerHTML = "";
  variantGrid.innerHTML = "";
  [cardPeek, cardVariants].forEach(c => c.classList.add("hidden"));

  try {
    addLog(`Uploading ${selectedFile.name}...`, "info");
    const upData = await uploadFile(selectedFile);
    if (!upData.jobId) throw new Error(upData.error || "Upload failed.");

    jobId = upData.jobId;
    
    if (uploadProgress) uploadProgress.classList.add("hidden");
    if (fileChosen) fileChosen.classList.add("hidden");
    if (dropZone) dropZone.classList.add("hidden");

    connectSocket(jobId);

    const headers = {};
    if (currentUser) headers["x-uid"] = currentUser.uid;

    const pkRes = await fetch(`${API_BASE}/api/peek/${jobId}`, { 
        method: "POST",
        headers: headers
    });
    if (!pkRes.ok) throw new Error("Peek request failed.");
    addLog("Analyzing archive components…", "info");

  } catch (err) {
    toast(err.message, "error");
    addLog(err.message, "error");
  } finally {
    btnPeek.disabled = false;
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
      ? `<span class="badge badge-orange">${row.height_dim} · ${row.height_labels.length} level${row.height_labels.length > 1 ? "s" : ""}</span><br>
         <span style="color:var(--text-3);font-size:.72em">${row.height_labels.join(", ")}</span>`
      : `<span style="color:var(--text-3)">— no height dim</span>`;

    const colBadges = (row.csv_columns || []).map(c => `<span class="col-badge">${c}</span>`).join("");

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><b>${row.fname_var}</b></td>
      <td><span class="badge badge-blue">${row.internal_var || "—"}</span></td>
      <td>
        <span style="color:var(--text-2)">${row.long_name || "—"}</span><br>
        <span style="color:var(--accent-2);font-size:.72em">${row.units || "—"}</span>
      </td>
      <td>${heightCell}</td>
      <td>${colBadges || "—"}</td>
    `;
    peekBody.appendChild(tr);
  });

  cardPeek.classList.remove("hidden");
  cardPeek.scrollIntoView({ behavior: "smooth" });
  buildVariantChips([...variants]);
}

// ── Variant Chips ─────────────────────────────────────────────────────────
function buildVariantChips(variants) {
  variantGrid.innerHTML = "";
  variants.forEach(fv => {
    const chip = document.createElement("div");
    chip.className = "variant-chip selected";
    chip.dataset.fv = fv;
    chip.innerHTML = `
      <span class="vc-icon">📄</span>
      <span>${fv}</span>
      <span class="vc-check">✓</span>
    `;
    chip.addEventListener("click", () => { chip.classList.toggle("selected"); updateSelCount(); });
    variantGrid.appendChild(chip);
  });
  updateSelCount();
  cardVariants.classList.remove("hidden");
  cardVariants.scrollIntoView({ behavior: "smooth" });
}

function updateSelCount() {
  const n = [...variantGrid.querySelectorAll(".variant-chip.selected")].length;
  selCount.textContent = `${n} selected`;
  btnConvert.disabled = n === 0;
}

btnSelAll.addEventListener("click", () => {
  variantGrid.querySelectorAll(".variant-chip").forEach(c => c.classList.add("selected"));
  updateSelCount();
});
btnSelNone.addEventListener("click", () => {
  variantGrid.querySelectorAll(".variant-chip").forEach(c => c.classList.remove("selected"));
  updateSelCount();
});

// ── Convert (Auto-Background) ─────────────────────────────────────────────
btnConvert.addEventListener("click", async () => {
  const selectedVariants = [...variantGrid.querySelectorAll(".variant-chip.selected")]
    .map(c => c.dataset.fv);
  if (!selectedVariants.length) { toast("Select at least one variant.", "warn"); return; }

  btnConvert.disabled = true;
  if (convertSpinner) convertSpinner.style.display = "inline-block";

  connectSocket(jobId);

  try {
    const headers = { "Content-Type": "application/json" };
    if (currentUser) headers["x-uid"] = currentUser.uid;

    const res = await fetch(`${API_BASE}/api/convert/${jobId}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ 
        variants: selectedVariants,
        threads: parseInt(threadRange.value)
      })
    });
    if (!res.ok) throw new Error((await res.json()).error || "Convert request failed.");

    addLog(`INIT_TRANSFORM [ID:${jobId.slice(0,8)}]`, "info");
    addLog(`THREADS_ALLOCATED: ${threadRange.value}`, "info");

    // Update Firebase immediately
    if (currentUser && jobId) {
        getDB().ref(`jobs/${currentUser.uid}/${jobId}`).update({
            status: "converting",
            timestamp: Date.now(),
            filename: selectedFile ? selectedFile.name : "Active Job",
            mode: currentMode
        });
    }

    // Show confirmation and auto-redirect
    [cardUpload, cardPeek, cardVariants].forEach(c => c.classList.add("hidden"));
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

  } catch (err) {
    toast(err.message, "error");
    btnConvert.disabled = false;
    if (convertSpinner) convertSpinner.style.display = "none";
  }
});

function resetHomeForNewJob() {
    selectedFile = null;
    jobId = null;
    if (fileInput) fileInput.value = "";
    if (fileChosen) fileChosen.classList.add("hidden");
    if (dropZone) dropZone.classList.remove("hidden");
    if (btnPeek) btnPeek.disabled = true;
    if (btnConvert) { btnConvert.disabled = false; }
    if (convertSpinner) convertSpinner.style.display = "none";
    [cardPeek, cardVariants].forEach(c => { if (c) c.classList.add("hidden"); });
    cardUpload.classList.remove("hidden");
}

// ── Track Banner (Home Page) ─────────────────────────────────────────────
function updateTrackBanner(jobsData) {
    if (!jobsData || !trackBanner) return;
    
    const activeJobs = Object.entries(jobsData)
        .filter(([, j]) => j.status === "converting" || j.status === "uploaded")
        .length;
    
    if (activeJobs > 0) {
        trackBanner.classList.remove("hidden");
        trackBannerSub.textContent = `${activeJobs} active job${activeJobs > 1 ? 's' : ''} running on our servers.`;
    } else {
        trackBanner.classList.add("hidden");
    }
}

// ── Quota Bar ─────────────────────────────────────────────────────────────
const QUOTA_LIMIT = 10 * 1024 * 1024 * 1024; // 10 GB

function updateQuotaBar(totalBytes) {
    const pct = Math.min(100, (totalBytes / QUOTA_LIMIT) * 100);
    const label = `${fmtSize(totalBytes)} / 10 GB`;
    
    if (quotaBar) { quotaBar.style.width = `${pct}%`; }
    if (quotaText) { quotaText.textContent = label; }
    if (fmQuotaBar) { fmQuotaBar.style.width = `${pct}%`; }
    if (fmQuotaText) { fmQuotaText.textContent = label; }

    const color = pct > 90 ? "var(--error)" : pct > 70 ? "var(--warn)" : "var(--accent)";
    if (quotaBar) quotaBar.style.background = color;
    if (fmQuotaBar) fmQuotaBar.style.background = color;
}

// ── Dashboard (Requests Page) ─────────────────────────────────────────────
function renderDashboard(jobsData) {
    if (!jobsData || Object.keys(jobsData).length === 0) {
        if (reqEmpty) reqEmpty.style.display = "block";
        if (globalJobFeed) globalJobFeed.innerHTML = "";
        updateQuotaBar(0);
        return;
    }
    if (reqEmpty) reqEmpty.style.display = "none";

    const jobs = Object.entries(jobsData).sort((a, b) => (b[1].timestamp || 0) - (a[1].timestamp || 0));
    
    let totalBytes = 0;
    jobs.forEach(([, j]) => { if (j.status === 'done' && j.size) totalBytes += j.size; });
    updateQuotaBar(totalBytes);

    if (!globalJobFeed) return;

    globalJobFeed.innerHTML = jobs.map(([id, job]) => {
      const isComplete = job.status === 'done';
      const isCancelled = job.status === 'cancelled';
      const isError = job.status === 'error';
      const isActive = job.status === 'converting';
      const isUploaded = job.status === 'uploaded';
      const isOffline  = job.mode === 'offline';
      const canDownload = !isOffline || job.deviceId === deviceId;

      const statusIcon = isComplete ? '✅' : isActive ? '⚙️' : isCancelled ? '❌' : isError ? '⚠️' : isUploaded ? '📦' : '⏳';
      const statusBadge = isComplete ? 'badge-green' : isActive ? 'badge-blue' : isCancelled ? 'badge-red' : isError ? 'badge-red' : 'badge-orange';

      return `
      <div class="job-item">
        <div class="job-meta-row">
            <div class="job-icon">${statusIcon}</div>
            <div class="job-meta" style="flex: 1;">
              <div class="job-title">${job.filename || 'Untitled Job'}</div>
              <div style="font-size:0.7rem; color:var(--text-3); font-weight: 500;">
                <span class="badge ${statusBadge}">${(job.status || 'unknown').toUpperCase()}</span>
                ${new Date(job.timestamp || 0).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'})}
              </div>
            </div>
        </div>
        
        ${isActive ? `
          <div style="height: 6px; background: rgba(255,255,255,0.05); border-radius: 100px; overflow: hidden; margin: 4px 0;">
            <div style="width: ${job.percent || 0}%; height: 100%; background: var(--accent); transition: width 0.4s ease;"></div>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 0.65rem; color: var(--text-3);">
            <span>CONVERTING</span>
            <span>${job.percent || 0}%</span>
          </div>
        ` : ''}

        <div class="job-controls" style="margin-top: auto;">
          ${isActive ? `
            <button class="btn-icon cancel" title="Cancel" onclick="controlJob('${id}', 'cancel')">✕ Cancel</button>
          ` : ''}
          ${isUploaded ? `
            <button class="btn-icon cancel" title="Cancel Upload" onclick="controlJob('${id}', 'cancel')">✕ Cancel</button>
          ` : ''}
          ${isComplete ? `
            ${canDownload ? 
               `<button class="btn btn-primary" style="padding: 6px 14px; font-size: 0.7rem; text-transform: none;" onclick="downloadJob('${id}')">💾 Save CSV</button>` :
               `<span style="font-size:0.65rem; color:var(--text-3);">Remote Device</span>`
            }
          ` : ''}
          ${(isComplete || isCancelled || isError || isUploaded) ? `
            <button class="btn-icon cancel" title="Delete" onclick="deleteJob('${id}')" style="margin-left: auto;">🗑️</button>
          ` : ''}
        </div>
      </div>`;
    }).join("");
}

// ── Job Actions ───────────────────────────────────────────────────────────
window.controlJob = (id, cmd) => {
    if (currentUser) {
        getDB().ref(`jobs/${currentUser.uid}/${id}`).update({ command: cmd });
    }
    if (localSocket && localSocket.connected) {
        localSocket.emit("command", { jobId: id, cmd });
    }
    toast(`Job ${cmd === 'cancel' ? 'cancelled' : cmd}.`, "info");
};

window.deleteJob = async (id) => {
    if (!confirm("Delete this job and its files?")) return;
    try { await fetch(`${API_BASE}/api/job/${id}`, { method: "DELETE" }); } catch {}
    if (currentUser) getDB().ref(`jobs/${currentUser.uid}/${id}`).remove();
    toast("Job deleted. ✅", "info");
};

window.downloadJob = async (id) => {
    if (!currentUser) return;
    const snap = await getDB().ref(`jobs/${currentUser.uid}/${id}`).once('value');
    const job = snap.val();
    if (!job) return;
    const base = job.mode === "offline" ? LOCAL_API : API_BASE;
    const cleanName = (job.filename || `Job_${id}`).replace('.zip', '') + '.csv';
    window.location.href = `${base}/api/download/${id}/${cleanName}`;
};

// ── File Manager (Files Page) ─────────────────────────────────────────────
let fmCurrentTab = "processed";

if (fmTabProcessed) fmTabProcessed.addEventListener("click", () => setFmTab("processed"));
if (fmTabUploaded) fmTabUploaded.addEventListener("click", () => setFmTab("uploaded"));

function setFmTab(tab) {
    fmCurrentTab = tab;
    if (fmTabProcessed) fmTabProcessed.classList.toggle("active", tab === "processed");
    if (fmTabUploaded) fmTabUploaded.classList.toggle("active", tab === "uploaded");
    loadFileManager();
}

async function loadFileManager() {
    if (!currentUser || !fmFileGrid) return;

    try {
        const res = await fetch(`${API_BASE}/api/files/${currentUser.uid}`);
        const data = await res.json();
        const files = data.files || [];

        const filtered = fmCurrentTab === "processed"
            ? files.filter(f => f.hasCsv && f.status === "done")
            : files; // Show all files in "All Files" tab

        if (filtered.length === 0) {
            fmFileGrid.innerHTML = "";
            fmEmpty.classList.remove("hidden");
            return;
        }
        fmEmpty.classList.add("hidden");

        // Calculate quota from processed files
        let totalBytes = 0;
        files.forEach(f => { if (f.hasCsv) totalBytes += f.csvSize; });
        updateQuotaBar(totalBytes);

        fmFileGrid.innerHTML = filtered.map(f => {
            const size = f.hasCsv ? f.csvSize : f.zipSize;
            const icon = f.status === 'done' ? '📊' : f.status === 'converting' ? '⚙️' : f.status === 'error' ? '⚠️' : '📦';
            const dateStr = new Date(f.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
            const statusBadge = f.status === 'done' ? 'badge-green' : f.status === 'converting' ? 'badge-blue' : f.status === 'error' ? 'badge-red' : f.status === 'cancelled' ? 'badge-red' : 'badge-orange';

            return `
            <div class="file-card">
                <div class="fc-icon">${icon}</div>
                <div class="fc-meta">
                    <div class="fc-name">${f.filename}</div>
                    <div class="fc-detail">
                        ${fmtSize(size)} · ${dateStr} · 
                        <span class="badge ${statusBadge}">${(f.status || 'unknown').toUpperCase()}</span>
                        ${f.status === 'converting' ? ` · ${f.percent || 0}%` : ''}
                    </div>
                </div>
                <div class="fc-actions">
                    ${f.status === 'done' && f.hasCsv ? `<button class="btn-icon" title="Load in Unit Converter" onclick="loadFileInUnits('${f.id}', '${f.filename}')">🌡️</button>` : ''}
                    ${f.status === 'done' ? `<button class="btn-icon" title="Download CSV" onclick="downloadJob('${f.id}')" style="color: var(--success);">💾</button>` : ''}
                    <button class="btn-icon cancel" title="Delete" onclick="deleteFileFromManager('${f.id}')">🗑️</button>
                </div>
            </div>`;
        }).join("");
    } catch (err) {
        console.error("File manager load error:", err);
        toast("Failed to load files.", "error");
    }
}

window.deleteFileFromManager = async (id) => {
    if (!confirm("Delete this file permanently?")) return;
    try { await fetch(`${API_BASE}/api/job/${id}`, { method: "DELETE" }); } catch {}
    if (currentUser) getDB().ref(`jobs/${currentUser.uid}/${id}`).remove();
    toast("File deleted. ✅", "info");
    setTimeout(loadFileManager, 500);
};

window.loadFileInUnits = (id, filename) => {
    // Navigate to Unit Converter and trigger file load from server
    navigateTo("pageUnits", "/units");
    toast(`Loading ${filename} into Unit Converter...`, "info");
    
    // Trigger the "Load from My Requests" logic in unit-converter.js
    if (typeof window.loadRemoteCsvForUnits === "function") {
        window.loadRemoteCsvForUnits(id, filename);
    }
};

// ── Cleanup ───────────────────────────────────────────────────────────────
btnCleanup.addEventListener("click", async () => {
  if (!confirm("Clear ALL local disk storage?")) return;
  try {
    const res = await fetch(`${API_BASE}/api/cleanup`, { method: "POST" });
    if (res.ok) { toast("Disk cleared! ✅", "success"); setTimeout(() => location.reload(), 1000); }
  } catch { toast("Cleanup failed.", "error"); }
});

// ── Setup Wizard ──────────────────────────────────────────────────────────
btnCopySetup.addEventListener("click", () => {
    const isWin = !setupWin.classList.contains("hidden");
    navigator.clipboard.writeText(isWin ? "launch.bat" : "bash launch.sh");
    toast("Command copied!", "success");
});

// ── PWA Service Worker ────────────────────────────────────────────────────
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").then(reg => {
      console.log("SW registered:", reg.scope);
    }).catch(e => console.warn("SW failed:", e));
  });
}

// ── Init ──────────────────────────────────────────────────────────────────
async function init() {
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches;
  if (isStandalone) {
    const alive = await probeLocalServer();
    if (alive) { setMode("offline"); addLog("Standalone Mode — Local Engine active.", "success"); }
    else { setMode("online"); }
  } else {
    setMode("online");
    console.log("Browser Mode: Mode toggle restricted to installed PWA.");
  }
}

init().then(() => handleRouting(window.location.pathname));
