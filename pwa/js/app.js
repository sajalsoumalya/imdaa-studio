/**
 * IMDAA Converter — Main Application Controller
 * ================================================
 * Handles:
 *  - Online / Offline mode detection & switching
 *  - File drag-and-drop + input
 *  - API orchestration (upload → peek → convert → download)
 *  - Socket.IO real-time progress + log rendering
 *  - Peek table & variant chip rendering
 *  - Diagnostic table rendering
 *  - Toast notifications
 *  - PWA Service Worker registration
 */

// ── API Base URL ─────────────────────────────────────────────────────────
const CLOUD_API  = "";           // empty = same origin (served by Express)
const LOCAL_API  = "http://localhost:3000";

let API_BASE = CLOUD_API;
let currentMode = "online";      // "online" | "offline"
let jobId       = null;
let selectedFile = null;
let downloadUrl = null;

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
const btnDownload   = $("btnDownload");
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
const cardProgress = $("cardProgress");
const cardDone     = $("cardDone");

const peekBody   = $("peekBody");
const variantGrid = $("variantGrid");
const selCount    = $("selCount");
const btnSelAll   = $("btnSelAll");
const btnSelNone  = $("btnSelNone");
const btnConvert  = $("btnConvert");
const convertSpinner = $("convertSpinner");
const btnBack     = $("btnBack") || { addEventListener: ()=>{} };

const progFill     = $("progFill");
const progText     = $("progText");
const progPct      = $("progPct");
const progSubLabel = $("progSubLabel");
const offlineBannerSafe = $("offlineBanner") || { classList: { add:()=>{}, remove:()=>{} } };
const diagWrap     = $("diagWrap");
const diagBody     = $("diagBody");
const diagExpect   = $("diagExpect");
const logPanel     = $("logPanel");

const dlSub       = $("dlSub");
const dlRows      = $("dlRows");
const dlCols      = $("dlCols");
const dlErrors    = $("dlErrors");
const errorSummary = $("errorSummary");

const toastWrap = $("toastWrap");

const navLinks = document.querySelectorAll(".nav-link");
const pages    = document.querySelectorAll(".page-content");
const btnRunBackground = $("btnRunBackground");

// ── Routing Module ───────────────────────────────────────────────────────
const ROUTE_MAP = {
    "/":         "pageHome",
    "/login":     "pageHome",
    "/requests": "pageRequests",
    "/units":    "pageUnits",
    "/account":  "pageAccount",
    "/about":    "pageAbout"
};

function handleRouting(path) {
    const pageId = ROUTE_MAP[path] || "pageHome";
    
    // Auth logic for /login
    if (path === "/login") {
        if (typeof showAuthOverlay === "function") showAuthOverlay(true);
    }

    // Direct page visibility logic
    pages.forEach(p => p.classList.toggle("active", p.id === pageId));
    navLinks.forEach(l => {
        const linkPath = "/" + l.dataset.page.replace("page", "").toLowerCase();
        const finalLinkPath = linkPath === "/home" ? "/" : linkPath;
        l.classList.toggle("active", finalLinkPath === path);
    });
    
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function navigateTo(pageId, path) {
    if (window.location.pathname === path) return;
    window.history.pushState({ pageId }, "", path);
    handleRouting(path);
}

// Global popstate for back/forward
window.addEventListener("popstate", (e) => {
    handleRouting(window.location.pathname);
});

// Update Link Click Handlers
navLinks.forEach(link => {
  link.addEventListener("click", e => {
    e.preventDefault();
    const pageId = link.dataset.page;
    const path   = "/" + pageId.replace("page", "").toLowerCase();
    const finalPath = path === "/home" ? "/" : path;
    navigateTo(pageId, finalPath);
  });
});

if (btnRunBackground) {
    btnRunBackground.addEventListener("click", () => {
        toast("🏃‍♂️ Task moved to background. Monitor progress in 'My Requests'.", "info");
        
        // Mark as backgrounded in Firebase so it doesn't auto-restore on Home
        if (currentUser && window.jobId) {
            getDB().ref(`jobs/${currentUser.uid}/${window.jobId}`).update({ backgrounded: true });
        }

        // Navigate
        navigateTo("pageRequests", "/requests");
        
        // Hide processing cards on Home page
        [cardPeek, cardVariants, cardProgress, diagWrap].forEach(c => {
            if (c) c.classList.add("hidden");
        });
        
        // Reset Home state for a fresh job
        selectedFile = null;
        if (fileInput) fileInput.value = "";
        if (fileChosen) fileChosen.classList.add("hidden");
        if (dropZone) dropZone.classList.remove("hidden");
        btnPeek.disabled = true;
    });
}

// ── User State Integration ────────────────────────────────────────────────
window.addEventListener("user-ready", (e) => {
    currentUser = e.detail;
    window.currentUser = currentUser; // Expose globally for other modules
    if (document.getElementById("accEmail")) {
        document.getElementById("accEmail").textContent = currentUser.email;
    }
    
    // Listen to user's heartbeat feed for Requests page
    const userJobsRef = getDB().ref("jobs/" + currentUser.uid).on("value", snapshot => {
        const data = snapshot.val();
        renderDashboard(data);

        // Ensure socket is connected for dashboard commands
        if (!localSocket || !localSocket.connected) {
            connectSocket("global_sync");
        }

        // Auto-restore progress view on Home tab if a job is active and NOT backgrounded
        if (data && !window._progressRestored) {
            const activeJobArr = Object.entries(data)
                .filter(([id, j]) => (j.status === "converting" || j.status === "uploaded") && j.mode === currentMode && !j.backgrounded)
                .sort((a, b) => b[1].timestamp - a[1].timestamp);
            
            if (activeJobArr.length > 0) {
                const [id, job] = activeJobArr[0];
                if (Date.now() - job.timestamp < 3600000) {
                    window.jobId = id;
                    window._progressRestored = true;
                    showCard(cardProgress);
                    connectSocket(id);
                    addLog(`Reconnected to active job: ${job.filename}`, "info");
                }
            } else {
                // If no foreground job found, still check if we need to sync sockets for dashboard anyway
                // (but don't show cards)
                if (!localSocket || !localSocket.connected) connectSocket("global_sync");
            }
        }
    });
});
function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

// ── Utility: timestamp ───────────────────────────────────────────────────
function ts() {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

// ── Thread range sync ──────────────────────────────────────────────────
threadRange.addEventListener("input", () => {
    const val = parseInt(threadRange.value);
    threadVal.textContent = val;
    
    // Show resource warning for high thread counts
    if (val > 8) {
        threadVal.style.color = "var(--warn)";
        toast("High thread count may exhaust disk space or RAM.", "warn", 2000);
    } else {
        threadVal.style.color = "var(--success)";
    }
});

// ── Toast ─────────────────────────────────────────────────────────────────
function toast(msg, type = "info", ms = 3500) {
  const icons = { success: "✅", error: "❌", warn: "⚠️", info: "ℹ️" };
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${icons[type] || "ℹ️"}</span><span>${msg}</span>`;
  toastWrap.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// ── Log panel ─────────────────────────────────────────────────────────────
function addLog(msg, type = "info") {
  const line = document.createElement("div");
  line.className = `log-line ${type}`;
  line.innerHTML = `<span class="ltime">${ts()}</span><span class="lmsg">${msg}</span>`;
  logPanel.appendChild(line);
  logPanel.scrollTop = logPanel.scrollHeight;
}

function clearLog() {
  logPanel.innerHTML = "";
}

// ── Show / hide cards ─────────────────────────────────────────────────────
function showCard(card) {
  [cardUpload, cardPeek, cardVariants, cardProgress, cardDone].forEach(c => {
    c.classList.toggle("hidden", c !== card && c !== cardUpload);
  });
  // Card upload is always visible unless we're on done
  if (card === cardDone) {
    cardUpload.classList.add("hidden");
    cardPeek.classList.add("hidden");
    cardVariants.classList.add("hidden");
    cardProgress.classList.add("hidden");
  }
  card.classList.remove("hidden");
  card.scrollIntoView({ behavior: "smooth", block: "start" });
}

function updateQuotaBar(totalBytes) {
    const qBar = $("quotaBar");
    const qText = $("quotaText");
    if (!qBar || !qText) return;

    const LIMIT = 10 * 1024 * 1024 * 1024; // 10 GB
    const pct = Math.min(100, (totalBytes / LIMIT) * 100);
    qBar.style.width = `${pct}%`;
    qText.textContent = `${fmtSize(totalBytes)} / 10 GB used`;

    if (totalBytes >= LIMIT) {
        qBar.style.background = "var(--error)";
        qText.style.color = "var(--error)";
    } else if (totalBytes >= LIMIT * 0.8) {
        qBar.style.background = "var(--warn)";
        qText.style.color = "var(--warn)";
    } else {
        qBar.style.background = "var(--accent)";
        qText.style.color = "var(--accent)";
    }
}

// ── Mode Management ───────────────────────────────────────────────────────
async function probeLocalServer() {
  try {
    const res = await fetch(`${LOCAL_API}/api/health`, { signal: AbortSignal.timeout(2500) });
    const data = await res.json();
    return data.ok ? data : false;
  } catch {
    return false;
  }
}

async function setMode(mode) {
  currentMode = mode;

  modeOnline.classList.toggle("active",  mode === "online");
  modeOffline.classList.toggle("active", mode === "offline");
  modeOnline.setAttribute("aria-checked",  String(mode === "online"));
  modeOffline.setAttribute("aria-checked", String(mode === "offline"));

  if (mode === "offline") {
    API_BASE = LOCAL_API;
    // offlineBanner no longer exists - using Navbar indicators
    if (dzLimit) dzLimit.textContent = "Offline Mode · Unlimited file size";

    if (localStatus) localStatus.textContent = "⏳ Checking local server at localhost:3000…";
    const alive = await probeLocalServer();
    if (alive) {
      if (localStatus) localStatus.innerHTML = `🟢 Local Engine Active (v${alive.version || "?.?"})`;
      cardSetup.classList.add("hidden");
      cardPerf.classList.remove("hidden");
      
      // Dynamic threads based on hardware
      if (alive.cores) {
          threadRange.max = alive.cores * 2; 
          threadRange.value = Math.min(alive.cores, 8);
          threadVal.textContent = threadRange.value;
      }
      
      toast("Local server detected ✅", "success");
    } else {
      localStatus.innerHTML = "❌ Local engine not found. Setup required.";
      cardSetup.classList.remove("hidden");
      cardUpload.classList.add("hidden");
      
      // OS Detection for instructions
      const platform = navigator.platform.toLowerCase();
      const isWin = platform.includes("win");
      setupWin.classList.toggle("hidden", !isWin);
      setupMac.classList.toggle("hidden", isWin);

      toast("Local server not detected. Prepare your system.", "warn");
      
      // Update setup command relative to where they opened the app
      const origin = window.location.origin;
      setupCmd.textContent = `curl -sSL ${origin}/setup_mac.sh | bash`;
    }
  } else {
    API_BASE = CLOUD_API;
    // offlineBanner removed
    cardSetup.classList.add("hidden");
    cardPerf.classList.add("hidden"); 
    cardUpload.classList.remove("hidden");
    if (dzLimit) dzLimit.textContent = "Online Mode · Max 3 GB";
  }
}

btnCopySetup.addEventListener("click", () => {
  navigator.clipboard.writeText(setupCmd.textContent);
  toast("Command copied to clipboard! 📋", "success");
});

btnCheckAgain.addEventListener("click", () => setMode("offline"));

modeOnline.addEventListener("click",  () => setMode("online"));
modeOffline.addEventListener("click", () => setMode("offline"));
modeOnline.addEventListener("keydown",  e => e.key === "Enter" && setMode("online"));
modeOffline.addEventListener("keydown", e => e.key === "Enter" && setMode("offline"));

// Online + Offline Socket.IO for real-time events
function connectSocket(id) {
  const socketUrl = currentMode === "offline" ? LOCAL_API : window.location.origin;
  
  // Reuse existing socket if same URL and connected
  if (localSocket && localSocket.connected && localSocket.io.uri === socketUrl) {
      if (id) localSocket.emit("join", id);
      return;
  }

  // If different mode or disconnected, clean up and reconnect
  if (localSocket) localSocket.disconnect();

  localSocket = io(socketUrl);
  
  localSocket.on("connect", () => {
      if (id) localSocket.emit("join", id);
  });

  localSocket.on("info",      evt => addLog(evt.message, "info"));
  localSocket.on("error",     evt => { addLog(evt.message, "error"); toast(evt.message, "error"); });
  localSocket.on("peek_result", evt => renderPeekTable(evt.rows));
  localSocket.on("progress",  evt => {
      const pct = evt.percent ?? Math.round(evt.done / evt.total * 100);
      updateProgressBar(pct, evt.done, evt.total);

      // Cloud Bridge
      if (currentUser && jobId === id) {
          getDB().ref(`jobs/${currentUser.uid}/${id}`).update({
              percent: pct,
              done: evt.done,
              total: evt.total,
              status: "converting"
          });
      }
  });
  localSocket.on("done",  evt => {
      renderDoneCard(evt);
      if (currentUser && jobId === id) {
          getDB().ref(`jobs/${currentUser.uid}/${id}`).update({ status: "done" });
      }
  });
}

// ── File Drag & Drop ──────────────────────────────────────────────────────
dropZone.addEventListener("click", () => fileInput.click());
dropZone.addEventListener("keydown", e => e.key === "Enter" && fileInput.click());
dropZone.addEventListener("dragover", e => { e.preventDefault(); dropZone.classList.add("drag-over"); });
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
dropZone.addEventListener("drop", e => {
  e.preventDefault();
  dropZone.classList.remove("drag-over");
  const file = e.dataTransfer.files[0];
  if (file) handleFile(file);
});
fileInput.addEventListener("change", () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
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

    // Headers
    if (currentUser) xhr.setRequestHeader("x-uid", currentUser.uid);
    xhr.setRequestHeader("x-filename", file.name);
    xhr.setRequestHeader("x-device", deviceId);

    // Show progress UI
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
        try {
          const res = JSON.parse(xhr.responseText);
          resolve(res);
        } catch (e) {
          reject(new Error("Invalid server response"));
        }
      } else {
        try {
          const err = JSON.parse(xhr.responseText || "{}");
          reject(new Error(err.error || "Upload failed"));
        } catch (e) {
          reject(new Error(`Server error: ${xhr.status}`));
        }
      }
    };

    xhr.onerror = () => reject(new Error("Network connection lost"));
    xhr.send(formData);
  });
}

// Subscribe to Job State in RTDB
function subscribeToJob(id) {
    if (activeJobRef) activeJobRef.off();
    if (!currentUser) return;

    activeJobRef = getDB().ref(`jobs/${currentUser.uid}/${id}`);
    activeJobRef.on("value", (snap) => {
        const data = snap.val();
        if (!data) return;

        // Reactive UI updates
        if (data.status === "peeking") {
            addLog("Preparing peek...", "info");
        }
        if (data.status === "peeked" && data.peekRows) {
            renderPeekTable(data.peekRows);
        }
        if (data.status === "converting") {
            cardProgress.classList.remove("hidden");
        }
        if (data.percent) {
            updateProgressBar(data.percent, data.done, data.total);
        }
        if (data.status === "done") {
            renderDoneCard(data);
        }
        if (data.error) {
            addLog(data.error, "error");
            toast(data.error, "error");
        }
    });

    // Also listen to logs sub-collection
    activeJobRef.child("logs").limitToLast(10).on("child_added", (snap) => {
        const log = snap.val();
        addLog(log.msg, log.type || "info");
    });
}

let jobStartTime = null;

function updateProgressBar(pct, done, total) {
    progFill.style.width = `${pct}%`;
    progPct.textContent  = `${pct}%`;
    if (done !== undefined) {
        progText.textContent = `${done} / ${total} time-steps`;
    }
    
    if (pct > 0 && !jobStartTime) jobStartTime = Date.now();
    let etaStr = "";
    if (jobStartTime && pct > 0 && pct < 100) {
        const elapsed = (Date.now() - jobStartTime) / 1000;
        const totalEst = (elapsed / pct) * 100;
        const remaining = Math.round(totalEst - elapsed);
        const min = Math.floor(remaining / 60);
        const sec = remaining % 60;
        etaStr = `<br><span style="color:var(--accent-2); font-size:0.75rem;">⏱️ Est. remaining: ${min > 0 ? min+'m ' : ''}${sec}s</span>`;
    }

    // Custom user message
    progSubLabel.innerHTML = `Thank you for using this tool! <br> Your data is getting processed: <b>${pct}%</b> ${etaStr} <br> Check your Requests above.`;
}

// ── Peek ─────────────────────────────────────────────────────────────────
btnPeek.addEventListener("click", async () => {
  if (!selectedFile) return;
  if (!currentUser) return toast("SignIn to continue", "warn");

  btnPeek.disabled  = true;

  // Reset state
  jobId = null;
  jobStartTime = null;
  peekBody.innerHTML  = "";
  variantGrid.innerHTML = "";
  [cardPeek, cardVariants, cardProgress, cardDone].forEach(c => c.classList.add("hidden"));

  try {
    addLog(`Initiating upload: ${selectedFile.name}...`, "info");
    const upData = await uploadFile(selectedFile);
    if (!upData.jobId) throw new Error(upData.error || "Upload failed.");

    jobId = upData.jobId;
    addLog(`Upload complete → JobID: ${jobId}`, "success");
    
    // Hide upload UI after success
    if (uploadProgress) uploadProgress.classList.add("hidden");
    if (fileChosen) fileChosen.classList.add("hidden");
    if (dropZone) dropZone.classList.add("hidden");

    // Connect to global sync + local fallback
    subscribeToJob(jobId);
    connectSocket(jobId);

    // 3. Trigger peek
    const headers = {};
    if (currentUser) headers["x-uid"] = currentUser.uid;

    const pkRes = await fetch(`${API_BASE}/api/peek/${jobId}`, { 
        method: "POST",
        headers: headers
    });
    if (!pkRes.ok) throw new Error("Peek request failed.");

    addLog("Peeking components…", "info");
    progSubLabel.textContent = "Peeking…";

  } catch (err) {
    toast(err.message, "error");
    addLog(err.message, "error");
  } finally {
    btnPeek.disabled  = false;
  }
});

// ── Render Peek Table ─────────────────────────────────────────────────────
function renderPeekTable(rows) {
  if (!rows || rows.length === 0) {
    toast("No data vars found.", "warn");
    return;
  }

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

    const colBadges = (row.csv_columns || [])
      .map(c => `<span class="col-badge">${c}</span>`)
      .join("");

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

  // Build variant chips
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
    chip.addEventListener("click", () => {
      chip.classList.toggle("selected");
      updateSelCount();
    });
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

// ── Convert ───────────────────────────────────────────────────────────────
btnConvert.addEventListener("click", async () => {
  const selectedVariants = [...variantGrid.querySelectorAll(".variant-chip.selected")]
    .map(c => c.dataset.fv);
  if (!selectedVariants.length) { toast("Select at least one variant.", "warn"); return; }

  btnConvert.disabled = true;
  convertSpinner.style.display = "inline-block";

  clearLog();
  diagWrap.classList.add("hidden");
  progFill.style.width = "0%";
  progPct.textContent  = "0%";
  progText.textContent = "0 / 0 time-steps";
  progSubLabel.innerHTML = "Thank you for using this tool! <br> Starting your request… <br> Check your Requests above.";

  cardProgress.classList.remove("hidden");
  cardProgress.scrollIntoView({ behavior: "smooth" });
  cardDone.classList.add("hidden");

  connectSocket(jobId);

  try {
    const headers = { "Content-Type": "application/json" };
    if (currentUser) headers["x-uid"] = currentUser.uid;

    const res = await fetch(`${API_BASE}/api/convert/${jobId}`, {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ 
        variants: selectedVariants,
        threads: parseInt(threadRange.value)
      })
    });
    if (!res.ok) throw new Error((await res.json()).error || "Convert request failed.");
    addLog(`Convert started for: ${selectedVariants.join(", ")}`, "info");
    
    // Ensure cloud tracking is active immediately
    if (currentUser && jobId) {
        getDB().ref(`jobs/${currentUser.uid}/${jobId}`).update({
            status: "converting",
            timestamp: Date.now(),
            filename: selectedFile ? selectedFile.name : "Active Job",
            mode: currentMode
        });
    }
  } catch (err) {
    toast(err.message, "error");
    addLog(err.message, "error");
    btnConvert.disabled = false;
    convertSpinner.style.display = "none";
  }
});

// Back button removed in favor of Navbar

// ── Diagnostic Table ──────────────────────────────────────────────────────
function renderDiagnostic(evt) {
  diagBody.innerHTML = "";
  (evt.rows || []).forEach(row => {
    const tr = document.createElement("tr");
    if (row.error) {
      tr.innerHTML = `<td><b>${row.fv}</b></td><td colspan="3" style="color:var(--error)">${row.error}</td>`;
    } else {
      tr.innerHTML = `
        <td><b>${row.fv}</b></td>
        <td>${row.iv}</td>
        <td>${row.height ?? "—"}</td>
        <td class="diag-col-name">${row.column}</td>
      `;
    }
    diagBody.appendChild(tr);
  });

  if (evt.columns?.length) {
    diagExpect.innerHTML =
      `Expected final columns: <b>time | lat | lon | ${evt.columns.join("  |  ")}</b>`;
  }

  diagWrap.classList.remove("hidden");
}

// ── Conversion Done ───────────────────────────────────────────────────────
function renderDoneCard(evt) {
  progFill.style.width = "100%";
  progPct.textContent  = "100%";
  progSubLabel.textContent = "Complete!";
  
  if (evt.status === "done") {
      addLog("✅ Conversion complete!", "success");
  }

  // Show done card
  dlCols.textContent   = evt.columns?.length ?? "—";
  dlErrors.textContent = evt.errors?.length ?? 0;
  dlSub.textContent    = "Your CSV is ready. Columns: " + (evt.columns || []).join(" | ");

  if (evt.errors?.length) {
    errorSummary.classList.remove("hidden");
    errorSummary.innerHTML = `<div class="badge badge-orange">⚠ ${evt.errors.length} warnings</div>`;
  }

  // Smart Download Check
  const isOffline = evt.mode === "offline";
  const isSameDevice = evt.deviceId === deviceId;
  const canDownload = !isOffline || isSameDevice;

  if (canDownload) {
      downloadUrl = `${API_BASE}/api/download/${jobId}/IMDAA_Processed_Data.csv`;
      btnDownload.classList.remove("hidden");
      btnDownload.disabled = false;
      addLog("Download button enabled.", "info");
  } else {
      downloadUrl = null;
      btnDownload.classList.add("hidden");
      addLog("🔒 Download restricted to processing machine.", "warn");
      toast("Download locked. Access this from the computer used for processing.", "info");
  }

  cardDone.classList.remove("hidden");
  cardDone.scrollIntoView({ behavior: "smooth" });

  convertSpinner.style.display = "none";
  btnConvert.disabled = false;
}

// ── Download ──────────────────────────────────────────────────────────────
btnDownload.addEventListener("click", () => {
  if (!downloadUrl) return;
  toast("Downloading to your default folder...", "success");
  
  const link = document.createElement("a");
  link.href = downloadUrl;
  // This attribute hints to the browser to download instead of navigate
  link.setAttribute("download", `IMDAA_Processed_${jobId}.csv`);
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  
  // Cleanup
  setTimeout(() => {
      document.body.removeChild(link);
  }, 100);
});

btnCleanup.addEventListener("click", async () => {
  if (!confirm("This will permanently delete ALL uploaded ZIPs and generated CSVs from your local disk. Continue?")) return;
  try {
    const res = await fetch(`${API_BASE}/api/cleanup`, { method: "POST" });
    if (res.ok) {
        toast("Disk storage cleared! ✅", "success");
        setTimeout(() => location.reload(), 1000);
    }
  } catch (err) {
    toast("Cleanup failed.", "error");
  }
});

// ── New Job ───────────────────────────────────────────────────────────────
btnNewJob.addEventListener("click", async () => {
  // Cleanup old job on server
  if (jobId) {
    fetch(`${API_BASE}/api/job/${jobId}`, { method: "DELETE" }).catch(() => {});
  }
  jobId = null;
  selectedFile = null;
  fileInput.value = "";
  fileChosen.classList.remove("show");
  btnPeek.disabled = true;
  errorSummary.classList.add("hidden");
  [cardPeek, cardVariants, cardProgress, cardDone].forEach(c => c.classList.add("hidden"));
  cardUpload.classList.remove("hidden");
  cardUpload.scrollIntoView({ behavior: "smooth" });
});

// ── PWA Service Worker ────────────────────────────────────────────────────
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").then(reg => {
      console.log("SW registered:", reg.scope);
    }).catch(e => console.warn("SW registration failed:", e));
  });
}

// ── Setup Wizard ────────────────────────────────────────────────────────
btnCopySetup.addEventListener("click", () => {
    const isWin = !setupWin.classList.contains("hidden");
    const cmd = isWin ? "launch.bat" : "bash launch.sh";
    navigator.clipboard.writeText(cmd);
    toast("Command copied to clipboard!", "success");
});

btnCheckAgain.addEventListener("click", () => {
    setMode("offline");
});

// ── Realtime Sync Dashboard ───────────────────────────────────────────────

const globalJobFeed   = $("globalJobFeed");
const reqEmpty        = $("reqEmpty");

function renderDashboard(jobsData) {
    if (!jobsData || Object.keys(jobsData).length === 0) {
        reqEmpty.style.display = "block";
        globalJobFeed.innerHTML = "";
        updateQuotaBar(0);
        return;
    }
    reqEmpty.style.display = "none";

    const jobs = Object.entries(jobsData).sort((a, b) => (b[1].timestamp || 0) - (a[1].timestamp || 0));
    
    // Sum storage usage (10GB Limit)
    let totalBytes = 0;
    jobs.forEach(([, j]) => { if (j.status === 'done' && j.size) totalBytes += j.size; });
    updateQuotaBar(totalBytes);

    globalJobFeed.innerHTML = jobs.map(([id, job]) => {
      const isComplete = job.status === 'done';
      const isOffline  = job.mode === 'offline';
      const canDownload = !isOffline || job.deviceId === deviceId;

      return `
      <div class="job-item">
        <div class="job-meta-row">
            <div class="job-icon">${isComplete ? '✅' : job.status === 'converting' ? '⚙️' : '⏳'}</div>
            <div class="job-meta" style="flex: 1;">
              <div class="job-title">${job.filename || 'Untitled Job'}</div>
              <div style="font-size:0.7rem; color:var(--text-3); font-weight: 500;">
                <span class="badge ${isOffline ? 'badge-blue' : 'badge-green'}">${(job.mode || '??').toUpperCase()}</span>
                ${new Date(job.timestamp).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
              </div>
            </div>
        </div>
        
        ${!isComplete ? `
          <div class="job-progress-bg" style="height: 6px; background: rgba(255,255,255,0.05); border-radius: 100px; overflow: hidden; margin: 4px 0;">
            <div class="job-progress-bar" style="width: ${job.percent || 0}%; height: 100%; background: var(--accent); transition: width 0.4s ease;"></div>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 0.65rem; color: var(--text-3);">
            <span>${(job.status || 'processing').toUpperCase()}</span>
            <span>${job.percent || 0}%</span>
          </div>
        ` : ''}

        <div class="job-controls" style="margin-top: auto;">
          ${job.status === 'converting' ? `
            <button class="btn-icon" title="Pause" onclick="controlJob('${id}', 'pause')">⏸</button>
            <button class="btn-icon cancel" title="Cancel" onclick="controlJob('${id}', 'cancel')">✕</button>
          ` : ''}
          ${job.status === 'paused' ? `
            <button class="btn-icon" style="color:var(--success)" title="Resume" onclick="controlJob('${id}', 'resume')">▶</button>
            <button class="btn-icon cancel" title="Cancel" onclick="controlJob('${id}', 'cancel')">✕</button>
          ` : ''}
          ${isComplete ? `
            ${canDownload ? 
               `<button class="btn btn-primary" style="padding: 6px 14px; font-size: 0.7rem; text-transform: none;" onclick="downloadJob('${id}')">💾 Save CSV</button>` :
               `<span style="font-size:0.65rem; color:var(--text-3); align-self:center;">Remote Device</span>`
            }
            <button class="btn-icon cancel" title="Delete" onclick="deleteJob('${id}')" style="margin-left: auto;">🗑️</button>
          ` : ''}
          ${(!isComplete && job.status !== 'converting' && job.status !== 'paused') ? `
            <button class="btn-icon cancel" title="Delete" onclick="deleteJob('${id}')" style="margin-left: auto;">🗑️</button>
          ` : ''}
        </div>
      </div>`;
    }).join("");
}

window.controlJob = (id, cmd) => {
    // Cloud command
    if (currentUser) {
        getDB().ref(`jobs/${currentUser.uid}/${id}`).update({ command: cmd });
    }
    
    // Local Socket.IO command (Instant local feedback)
    if (localSocket && localSocket.connected) {
        localSocket.emit("command", { jobId: id, cmd });
    }

    // UI Feedback: If cancelling on Home tab, clean up immediately
    if (cmd === "cancel" && window.jobId === id) {
        [cardPeek, cardVariants, cardProgress, diagWrap].forEach(c => {
            if (c) c.classList.add("hidden");
        });
        selectedFile = null;
        if (fileInput) fileInput.value = "";
        dropZone.classList.remove("hidden");
        btnPeek.disabled = true;
    }

    toast(`Command sent: ${cmd}`, "info");
};

window.deleteJob = async (id) => {
    if (!confirm("Delete this job? The processed CSV will also be removed from the server.")) return;

    // Remove CSV from server disk
    try {
        await fetch(`${API_BASE}/api/job/${id}`, { method: "DELETE" });
    } catch { /* server may have restarted; continue anyway */ }

    // Remove Firebase record
    getDB().ref(`jobs/${currentUser.uid}/${id}`).remove();
    toast("Job deleted. ✅", "info");
};

window.downloadJob = async (id) => {
    const snap = await getDB().ref(`jobs/${currentUser.uid}/${id}`).once('value');
    const job = snap.val();
    if (!job) return;

    const base = job.mode === "offline" ? LOCAL_API : API_BASE;
    const cleanName = (job.filename || `IMDAA_Job_${id}`).replace('.zip', '') + '.csv';
    window.location.href = `${base}/api/download/${id}/${cleanName}`;
};

window.viewResults = async (id) => {
    // Logic to show the result card for an old job
    const snap = await getDB().ref(`jobs/${currentUser.uid}/${id}`).once('value');
    const job = snap.val();
    if (job) {
        jobId = id;
        renderDoneCard(job);
    }
};

// Initial listener moved to top for consistency

// ── Init ──────────────────────────────────────────────────────────────────
async function init() {
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches;

  if (isStandalone) {
    // If installed, try to default to Offline if the local server is alive
    const alive = await probeLocalServer();
    if (alive) {
      setMode("offline");
      addLog("🚀 Running in Standalone Mode — Local Engine active.", "success");
    } else {
      setMode("online");
    }
  } else {
    // In regular browser tab, always force online
    setMode("online");
    console.log("Browser Mode: Mode toggle restricted to installed PWA.");
  }
}

// Start
init().then(() => {
    // Initial route
    handleRouting(window.location.pathname);
});
