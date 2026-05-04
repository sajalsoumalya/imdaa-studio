const PUBLIC_ASSET_VERSION = "20260504-02";

// ── PWA Standalone Redirect ──────────────────────────────────────────────
// If the app is running as an installed PWA (standalone mode),
// skip the index page entirely and go to the dashboard.
// The dashboard's auth guard will handle login if needed.
const isStandalone =
  window.matchMedia("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;

if (isStandalone && window.location.pathname === "/") {
  window.location.replace("/dashboard");
}

// ── Toast ────────────────────────────────────────────────────────────────
function toast(message, type = "info", duration = 3500) {
  const wrap = document.getElementById("toastWrap");
  if (!wrap) return;

  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = `[ ${String(type).toUpperCase()} ] ${message}`;
  wrap.appendChild(el);

  window.setTimeout(() => {
    el.style.opacity = "0";
    window.setTimeout(() => el.remove(), 300);
  }, duration);
}

window.toast = toast;

// ── CTA Sync ─────────────────────────────────────────────────────────────
function syncPublicCtas(user) {
  const navCta = document.querySelector("[data-public-nav-cta]");
  if (navCta) {
    navCta.setAttribute("href", user ? "/dashboard" : "/login?next=%2Fdashboard");
    navCta.textContent = user ? "ENTER_DASHBOARD" : "SIGN_IN";
  }

  const dashboardCtas = document.querySelectorAll("[data-dashboard-link]");
  dashboardCtas.forEach(cta => {
    if (!cta) return;

    cta.setAttribute("href", user ? "/dashboard" : "/login?next=%2Fdashboard");

    if (cta.id === "btnPublicDashboardCta") {
      cta.textContent = user ? "CONTINUE_TO_DASHBOARD" : "ENTER_DASHBOARD";
      return;
    }

    if (cta.classList.contains("btn")) {
      cta.textContent = user ? "GO_TO_DASHBOARD" : "ENTER_DASHBOARD";
    }
  });
}

window.addEventListener("user-ready", event => {
  syncPublicCtas(event.detail || null);
});

window.addEventListener("user-logout", () => {
  syncPublicCtas(null);
});

syncPublicCtas(null);

// ── Service Worker ───────────────────────────────────────────────────────
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(PUBLIC_ASSET_VERSION)}`, {
      updateViaCache: "none"
    }).catch(err => {
      console.warn("Public SW failed:", err);
    });
  });
}

// ── Mobile Navigation Toggle ─────────────────────────────────────────────
const mobileMenuBtn = document.getElementById("btnMobileMenu");
const publicNavLinks = document.getElementById("publicNavLinks");

if (mobileMenuBtn && publicNavLinks) {
  mobileMenuBtn.addEventListener("click", () => {
    const isOpen = publicNavLinks.classList.toggle("show");
    mobileMenuBtn.innerHTML = isOpen
      ? '<i class="fa-solid fa-xmark"></i>'
      : '<i class="fa-solid fa-bars"></i>';
  });

  // Auto-close on link click
  publicNavLinks.querySelectorAll("a").forEach(link => {
    link.addEventListener("click", () => {
      publicNavLinks.classList.remove("show");
      mobileMenuBtn.innerHTML = '<i class="fa-solid fa-bars"></i>';
    });
  });
}

// ── PWA Install Logic ────────────────────────────────────────────────────

// Detect device/OS
function detectDevice() {
  const ua = navigator.userAgent || "";
  const platform = navigator.platform || "";

  if (/iPhone|iPad|iPod/.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    return { os: "iOS", device: /iPad/.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "iPad" : "iPhone", icon: "fa-brands fa-apple" };
  }
  if (/Android/.test(ua)) {
    return { os: "Android", device: /Mobile/.test(ua) ? "Android Phone" : "Android Tablet", icon: "fa-brands fa-android" };
  }
  if (/Windows/.test(ua)) {
    return { os: "Windows", device: "Windows PC", icon: "fa-brands fa-windows" };
  }
  if (/Macintosh|MacIntel/.test(ua) || /Mac OS/.test(ua)) {
    return { os: "macOS", device: "Mac", icon: "fa-brands fa-apple" };
  }
  if (/Linux/.test(ua)) {
    return { os: "Linux", device: "Linux Desktop", icon: "fa-brands fa-linux" };
  }
  if (/CrOS/.test(ua)) {
    return { os: "ChromeOS", device: "Chromebook", icon: "fa-brands fa-chrome" };
  }
  return { os: "Unknown", device: "this device", icon: "fa-solid fa-desktop" };
}

// Capture the beforeinstallprompt event (Chrome/Edge/Samsung)
let deferredInstallPrompt = null;

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  updateInstallUI();
});

// Listen for successful install
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  updateInstallUI();
  toast("IMDAA Studio installed successfully!", "success");
});

function updateInstallUI() {
  const installSection = document.getElementById("installSection");
  const btnInstall = document.getElementById("btnInstallApp");
  const installStatus = document.getElementById("installStatus");
  const deviceInfo = document.getElementById("detectedDevice");

  if (!installSection || !btnInstall) return;

  const detected = detectDevice();

  // Show detected device
  if (deviceInfo) {
    deviceInfo.innerHTML = `<i class="${detected.icon}"></i> Detected: ${detected.device} (${detected.os})`;
  }

  // Already installed as PWA
  if (isStandalone) {
    btnInstall.disabled = true;
    btnInstall.innerHTML = '<i class="fa-solid fa-check"></i> Already Installed';
    if (installStatus) installStatus.textContent = "IMDAA Studio is running as an installed application.";
    return;
  }

  // iOS — no beforeinstallprompt, must use Share → Add to Home Screen
  if (detected.os === "iOS") {
    btnInstall.innerHTML = '<i class="fa-solid fa-arrow-up-from-bracket"></i> Install on ' + detected.device;
    btnInstall.onclick = () => {
      toast("Tap the Share button (↑) in Safari, then select 'Add to Home Screen'.", "info", 6000);
    };
    if (installStatus) installStatus.textContent = "Use Safari's Share menu → 'Add to Home Screen'.";
    return;
  }

  // Chrome/Edge — native install prompt available
  if (deferredInstallPrompt) {
    btnInstall.innerHTML = '<i class="fa-solid fa-download"></i> Install Application';
    btnInstall.disabled = false;
    btnInstall.onclick = async () => {
      deferredInstallPrompt.prompt();
      const result = await deferredInstallPrompt.userChoice;
      if (result.outcome === "accepted") {
        deferredInstallPrompt = null;
      }
      updateInstallUI();
    };
    if (installStatus) installStatus.textContent = "One-click install available for " + detected.device + ".";
    return;
  }

  // Fallback — browser doesn't support native install
  btnInstall.innerHTML = '<i class="fa-solid fa-download"></i> Install Application';
  btnInstall.onclick = () => {
    if (detected.os === "macOS" || detected.os === "Windows" || detected.os === "Linux") {
      toast("Open this site in Chrome or Edge, then click the install icon (⊕) in the address bar.", "info", 6000);
    } else {
      toast("Open this site in Chrome, tap the menu (⋮), then select 'Add to Home Screen'.", "info", 6000);
    }
  };
  if (installStatus) installStatus.textContent = "Use Chrome or Edge for one-click install.";
}

// Run on load
window.addEventListener("load", updateInstallUI);
