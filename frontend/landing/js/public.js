// HTML escaping utility
function escHtml(str) {
  const el = document.createElement("span");
  el.textContent = String(str || "");
  return el.innerHTML;
}

// Safe local alias — the Firebase SDK is optional on the landing page
// (auth.js degrades gracefully, so we must never reference a bare `firebase`).
const firebase = typeof window.firebase !== "undefined" ? window.firebase : null;

const PUBLIC_ASSET_VERSION = "20260510-01";
const MEMBERSHIP_ROUTE = "/membership";
const DEFAULT_DASHBOARD_NEXT = "/dashboard";

if (window.firebaseConfig && window.firebase && !firebase.apps.length) {
  firebase.initializeApp(window.firebaseConfig);
}

const isStandalone =
  window.matchMedia("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;

if (isStandalone && window.location.pathname === "/") {
  window.location.replace("/dashboard");
}

// Redirect logged-in users away from the public membership gateway
firebase?.auth?.().onAuthStateChanged(user => {
  if (user && window.location.pathname === MEMBERSHIP_ROUTE) {
    window.location.replace(DEFAULT_DASHBOARD_NEXT);
  }
});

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

const membershipPlanGrid = document.getElementById("publicMembershipPlanGrid");
const membershipStatusEl = document.getElementById("publicMembershipStatus");
const membershipWorkspaceState = document.getElementById("publicMembershipWorkspaceState");
const membershipForm = document.getElementById("publicMembershipForm");
const membershipPendingCard = document.getElementById("publicMembershipPendingCard");
const membershipFullName = document.getElementById("membershipFullName");
const membershipPhone = document.getElementById("membershipPhone");
const membershipBackground = document.getElementById("membershipBackground");
const membershipPurpose = document.getElementById("membershipPurpose");
const membershipSelectedPlan = document.getElementById("publicMembershipSelectedPlan");
const btnSubmitMembershipRequest = document.getElementById("btnSubmitMembershipRequest");
const btnMembershipSignIn = document.getElementById("btnMembershipSignIn");

let currentPublicUser = firebase?.auth?.().currentUser || null;
let publicMembershipCatalog = [];
let publicMembershipStatus = null;
let selectedMembershipPlanId = "";

function sanitizeNextPath(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return DEFAULT_DASHBOARD_NEXT;
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) return DEFAULT_DASHBOARD_NEXT;
  const barePath = rawPath.split("?")[0].split("#")[0];
  if (barePath === "/" || barePath === "/login" || barePath === "/signup" || barePath === MEMBERSHIP_ROUTE) {
    return DEFAULT_DASHBOARD_NEXT;
  }
  return rawPath;
}

function membershipGatewayHref(nextPath = DEFAULT_DASHBOARD_NEXT) {
  return `${MEMBERSHIP_ROUTE}?next=${encodeURIComponent(sanitizeNextPath(nextPath))}`;
}

async function buildAuthHeaders() {
  const user = firebase?.auth?.().currentUser || null;
  if (!user) return {};
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

async function fetchMembershipCatalog() {
  const res = await fetch("/api/membership/catalog");
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.error || "Failed to load memberships.");
  }
  publicMembershipCatalog = Array.isArray(payload.plans) ? payload.plans : [];
  return payload;
}

async function fetchMembershipStatus({ quiet = false } = {}) {
  const user = firebase?.auth?.().currentUser || null;
  if (!user) {
    publicMembershipStatus = null;
    return null;
  }

  try {
    const res = await fetch("/api/membership/status", {
      headers: await buildAuthHeaders(),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload.error || "Failed to load membership status.");
    }
    publicMembershipStatus = payload;
    return payload;
  } catch (err) {
    if (!quiet) {
      toast(err.message || "Failed to load membership status.", "error");
    }
    return publicMembershipStatus;
  }
}

function getEffectiveMembershipState() {
  return publicMembershipStatus?.policy?.membership || null;
}

function getDashboardCtaState() {
  if (!currentPublicUser) {
    return {
      href: "/signup",
      label: "GET_STARTED_FREE",
    };
  }
  return {
    href: DEFAULT_DASHBOARD_NEXT,
    label: "GO_TO_DASHBOARD",
  };
}

function syncPublicCtas() {
  const ctaState = getDashboardCtaState();
  const isLoggedIn = !!currentPublicUser;

  // ── Nav CTA (GET_STARTED_FREE → GO_TO_DASHBOARD) ──
  const navCta = document.querySelector("[data-public-nav-cta]");
  if (navCta) {
    navCta.setAttribute("href", ctaState.href);
    navCta.textContent = ctaState.label;
  }

  // ── Dashboard link buttons ──
  const dashboardCtas = document.querySelectorAll("[data-dashboard-link]");
  dashboardCtas.forEach(cta => {
    if (!cta) return;
    cta.setAttribute("href", ctaState.href);
    cta.textContent = isLoggedIn ? "GO_TO_DASHBOARD" : "GET_STARTED_FREE";
  });

  // ── Header CTA — swap Get Started ↔ [S] Name avatar ──
  const headerCtaBtn = document.getElementById("btnHeaderCta");
  if (headerCtaBtn) headerCtaBtn.style.display = isLoggedIn ? "none" : "";

  // Legacy dashboard button — always hidden now (avatar replaces it)
  const headerDashboardBtn = document.getElementById("btnHeaderDashboard");
  if (headerDashboardBtn) headerDashboardBtn.style.display = "none";

  const avatarWrap = document.getElementById("publicUserAvatarWrap");
  if (avatarWrap) {
    avatarWrap.style.display = isLoggedIn ? "" : "none";
    if (isLoggedIn && currentPublicUser) {
      const fullName = currentPublicUser.displayName || currentPublicUser.email || "?";
      const firstName = fullName.split(" ")[0];
      const initEl = document.getElementById("publicUserInitial");
      const nameEl = document.getElementById("publicUserName");
      const emailEl = document.getElementById("publicAvatarEmail");
      if (initEl) initEl.textContent = firstName.charAt(0).toUpperCase();
      if (nameEl) nameEl.textContent = firstName;
      if (emailEl) emailEl.textContent = fullName;
    }
  }

  // ── Hide guest-only elements for logged-in users ──
  // Memberships section
  const membershipSection = document.getElementById("memberships");
  if (membershipSection) membershipSection.style.display = isLoggedIn ? "none" : "";

  // "Memberships" nav link
  const membershipNavLink = document.querySelector('a[href="#memberships"]');
  if (membershipNavLink) membershipNavLink.style.display = isLoggedIn ? "none" : "";

  // Pricing section
  const pricingSection = document.getElementById("pricing");
  if (pricingSection) pricingSection.style.display = isLoggedIn ? "none" : "";

  // "Plans" nav link
  const plansNavLink = document.querySelector('a[href="#pricing"]');
  if (plansNavLink) plansNavLink.style.display = isLoggedIn ? "none" : "";

  // All GET_STARTED_FREE buttons
  document.querySelectorAll('a[href="/signup"]').forEach(el => {
    el.style.display = isLoggedIn ? "none" : "";
  });

  // Login footer link
  document.querySelectorAll('a[href="/login"]').forEach(el => {
    el.style.display = isLoggedIn ? "none" : "";
  });

  // Final CTA section — change copy for logged-in users
  const finalCtaSection = document.querySelector(".public-final-cta");
  if (finalCtaSection && isLoggedIn) {
    const h2 = finalCtaSection.querySelector("h2");
    const p = finalCtaSection.querySelector("p");
    const kicker = finalCtaSection.querySelector(".hero-kicker");
    if (kicker) kicker.textContent = "Welcome back";
    if (h2) h2.textContent = "Your workspace is ready.";
    if (p) p.textContent = "Jump into your dashboard to upload archives, apply corrections, and download research-ready CSV datasets.";
  }
}

function findPlan(planId) {
  const normalized = String(planId || "").toUpperCase();
  return publicMembershipCatalog.find(plan => String(plan.id || "").toUpperCase() === normalized) || null;
}

function ensureSelectedPlan() {
  const membership = getEffectiveMembershipState();
  if (!selectedMembershipPlanId) {
    selectedMembershipPlanId =
      membership?.requestedPlanId ||
      membership?.planId ||
      publicMembershipCatalog[0]?.id ||
      "";
  }
}

function renderMembershipPlanCards() {
  if (!membershipPlanGrid) return;
  ensureSelectedPlan();

  membershipPlanGrid.innerHTML = publicMembershipCatalog.map(plan => {
    const storageLabel = plan.storageLimitGb ? `${plan.storageLimitGb}GB` : "Discussion";
    const threadLabel = Number.isFinite(Number(plan.threadLimit)) && Number(plan.threadLimit) > 0
      ? `${plan.threadLimit} thread${Number(plan.threadLimit) === 1 ? "" : "s"}`
      : "Custom";

    return `
      <article class="public-membership-card ${selectedMembershipPlanId === plan.id ? "active" : ""}">
        <div class="public-membership-card-head">
          <div>
            <strong>${plan.label || plan.id}</strong>
            <span>${plan.headline || plan.description || "Membership plan"}</span>
          </div>
          <div class="public-membership-price">${plan.priceLabel || "Discussion required"}</div>
        </div>
        <div class="public-membership-feature-grid">
          <div class="public-membership-feature">
            <span>STORAGE</span>
            <strong>${storageLabel}</strong>
          </div>
          <div class="public-membership-feature">
            <span>THREADS</span>
            <strong>${threadLabel}</strong>
          </div>
          <div class="public-membership-feature">
            <span>FLOW</span>
            <strong>${plan.discussionRequired ? "Discussion" : "Approval"}</strong>
          </div>
          <div class="public-membership-feature">
            <span>STATUS</span>
            <strong>${plan.active === false ? "Hidden" : "Available"}</strong>
          </div>
        </div>
        <div class="public-membership-copy">${plan.description || "Plan details will appear here."}</div>
        <div class="public-btn-row" style="margin-top:auto;">
          <a href="/signup?plan=${escHtml(plan.id)}" class="btn btn-primary" style="width:100%; text-align:center; text-decoration:none;">Get Started with ${escHtml(plan.label || plan.id)}</a>
        </div>
      </article>
    `;
  }).join("");
}

function renderMembershipPendingCard(membership) {
  const request = publicMembershipStatus?.activeRequest || membership?.activeRequest || null;
  if (!membershipPendingCard) return;

  if (!request && !membership) {
    membershipPendingCard.classList.add("hidden");
membershipPendingCard.innerHTML = "";
    return;
  }

  const expiryCopy = membership?.expiresAt
    ? new Date(membership.expiresAt).toLocaleDateString()
    : "Pending approval";

  membershipPendingCard.classList.remove("hidden");
  membershipPendingCard.innerHTML = `
    <div class="public-snapshot-label">${membership?.canProcess ? "Active Membership" : membership?.isPending ? "Approval Pending" : "Membership Status"}</div>
    <div class="public-membership-note">
      ${membership?.canProcess
        ? `${membership.label || "Membership"} is active. Server allowance is visible in your protected profile and dashboard.`
        : membership?.isPending
          ? `Your request is waiting for admin approval. The admin will review and activate your plan.`
          : `Your previous membership is not active. Submit a fresh request to continue.`}
    </div>
    <div class="public-membership-feature-grid" style="margin-top: 14px;">
      <div class="public-membership-feature">
        <span>STATUS</span>
        <strong>${membership?.state || request?.status || "NONE"}</strong>
      </div>
      <div class="public-membership-feature">
        <span>PLAN</span>
        <strong>${membership?.plan?.label || membership?.planId || "—"}</strong>
      </div>
    <div class="public-membership-feature-grid" style="margin-top: 14px;">
      <div class="public-membership-feature">
        <span>AUTH_CODE</span>
        <strong>${escHtml(requestCode)}</strong>
      </div>
      <div class="public-membership-feature">
        <span>STATUS</span>
        <strong>${membership?.state || request?.status || "NONE"}</strong>
      </div>
      <div class="public-membership-feature">
        <span>PLAN</span>
        <strong>${membership?.label || request?.requestedPlanLabel || request?.requestedPlanId || "Membership"}</strong>
      </div>
      <div class="public-membership-feature">
        <span>EXPIRY</span>
        <strong>${expiryCopy}</strong>
      </div>
    </div>
    <div class="public-btn-row" style="margin-top: 16px;">
      <button type="button" class="btn btn-primary" disabled>PENDING_ADMIN_APPROVAL</button>
      <a href="${getDashboardCtaState().href}" class="btn btn-ghost">${membership?.canProcess ? "ENTER_DASHBOARD" : "RETURN_LATER"}</a>
    </div>
  `;
}

function prefillMembershipForm() {
  const profile = publicMembershipStatus?.profile || {};
  if (membershipFullName && !membershipFullName.value) {
    membershipFullName.value = profile.fullName || [profile.firstName, profile.lastName].filter(Boolean).join(" ") || "";
  }
  if (membershipPhone && !membershipPhone.value) {
    membershipPhone.value = profile.phone || "";
  }
  if (membershipBackground && !membershipBackground.value) {
    membershipBackground.value = profile.background || "";
  }
  if (membershipPurpose && !membershipPurpose.value) {
    membershipPurpose.value = profile.purpose || "";
  }
}

function renderMembershipWorkspace() {
  const membership = getEffectiveMembershipState();
  const selectedPlan = findPlan(selectedMembershipPlanId);
  if (membershipSelectedPlan) {
    membershipSelectedPlan.textContent = selectedPlan
      ? `${selectedPlan.label} · ${selectedPlan.priceLabel || "Discussion required"}`
      : "Choose a membership card";
  }

  if (!membershipWorkspaceState || !membershipForm || !membershipPendingCard) return;

  if (!currentPublicUser) {
    membershipWorkspaceState.textContent = "Sign in first. Then choose a plan, fill in your details, and send the approval request to the admin gateway.";
    membershipForm.classList.add("hidden");
    membershipPendingCard.classList.add("hidden");
    if (btnMembershipSignIn) btnMembershipSignIn.classList.remove("hidden");
    return;
  }

  if (btnMembershipSignIn) btnMembershipSignIn.classList.add("hidden");
  prefillMembershipForm();

  if (membership?.canProcess) {
    membershipWorkspaceState.textContent = "Membership is active. You can go directly to the protected dashboard or reopen the public catalog whenever you need plan details.";
    membershipForm.classList.add("hidden");
    renderMembershipPendingCard(membership);
    return;
  }

  if (membership?.isPending) {
    membershipWorkspaceState.textContent = "Approval is pending. The admin will tally your details, selected membership, and auth code before activating the plan.";
    membershipForm.classList.add("hidden");
    renderMembershipPendingCard(membership);
    return;
  }

  if (String(membership?.state || "").toUpperCase() === "EXPIRED") {
    membershipWorkspaceState.textContent = "This membership expired. Choose a new plan and submit a renewal request to restore access.";
  } else {
    membershipWorkspaceState.textContent = "Choose a membership plan below, confirm your contact details, and submit for admin approval.";
  }

  membershipForm.classList.remove("hidden");
  membershipPendingCard.classList.add("hidden");
}

function renderMembershipStatus() {
  const membership = getEffectiveMembershipState();
  if (!membershipStatusEl) return;

  if (!currentPublicUser) {
    membershipStatusEl.textContent = "Sign in first to request a membership and receive your approval code.";
    return;
  }

  if (membership?.canProcess) {
    membershipStatusEl.textContent = `${membership.label || "Membership"} is active. Dashboard access is ready, and the current allowance stays visible inside your profile.`;
    return;
  }

  if (membership?.isPending) {
    membershipStatusEl.textContent = `Approval pending for ${membership.requestedPlanLabel || membership.label || "your selected plan"}. Your request is pending admin approval.`;
    return;
  }

  if (String(membership?.state || "").toUpperCase() === "EXPIRED") {
    membershipStatusEl.textContent = "The last membership expired. Select a renewal plan below to unlock the workspace again.";
    return;
  }

  membershipStatusEl.textContent = "No active membership is attached to this account yet. Choose a plan below to unlock the protected processing workspace.";
}

function renderPublicMembershipExperience() {
  renderMembershipPlanCards();
  syncPublicCtas();
}

async function refreshPublicMembershipExperience({ quiet = false } = {}) {
  try {
    currentPublicUser = firebase?.auth?.().currentUser || currentPublicUser;
    if (publicMembershipCatalog.length === 0) {
      await fetchMembershipCatalog();
    }
    if (firebase?.auth?.().currentUser) {
      await fetchMembershipStatus({ quiet });
    } else {
      publicMembershipStatus = null;
    }
  } catch (err) {
    if (!quiet) {
      toast(err.message || "Failed to load membership catalog.", "error");
    }
  } finally {
    renderPublicMembershipExperience();
  }
}

window.resolvePublicPostAuthPath = async function resolvePublicPostAuthPath(_user, fallbackPath = DEFAULT_DASHBOARD_NEXT) {
  // Always send to dashboard; the internal Setup Wizard will handle membership logic
  return sanitizeNextPath(fallbackPath);
};

membershipForm?.addEventListener("submit", async event => {
  event.preventDefault();

  if (!currentPublicUser) {
    toast("Sign in first to submit a membership request.", "warn");
    return;
  }
  if (!selectedMembershipPlanId) {
    toast("Choose a membership plan first.", "warn");
    return;
  }

  const submitButton = btnSubmitMembershipRequest;
  const originalLabel = submitButton?.textContent || "SEND_FOR_APPROVAL";

  try {
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "SENDING...";
    }

    const response = await fetch("/api/membership/request", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(await buildAuthHeaders()),
      },
      body: JSON.stringify({
        planId: selectedMembershipPlanId,
        fullName: membershipFullName?.value.trim() || "",
        phone: membershipPhone?.value.trim() || "",
        background: membershipBackground?.value || "",
        purpose: membershipPurpose?.value.trim() || "",
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || "Failed to submit membership request.");
    }

    toast(payload.message || "Membership request submitted.", "success", 5000);
    await refreshPublicMembershipExperience({ quiet: true });
  } catch (err) {
    toast(err.message || "Failed to submit membership request.", "error");
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = originalLabel;
    }
  }
});

window.addEventListener("user-ready", async event => {
  currentPublicUser = event.detail || firebase?.auth?.().currentUser || null;
  await refreshPublicMembershipExperience({ quiet: true });
});

window.addEventListener("user-logout", () => {
  currentPublicUser = null;
  publicMembershipStatus = null;
  renderPublicMembershipExperience();
});

refreshPublicMembershipExperience({ quiet: true });

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(PUBLIC_ASSET_VERSION)}`, {
      updateViaCache: "none"
    }).catch(err => {
      console.warn("Public SW failed:", err);
    });
  });
}

const mobileMenuBtn = document.getElementById("btnMobileMenu");
const publicNavLinks = document.getElementById("publicNavLinks");

if (mobileMenuBtn && publicNavLinks) {
  mobileMenuBtn.addEventListener("click", () => {
    const isOpen = publicNavLinks.classList.toggle("show");
    mobileMenuBtn.innerHTML = isOpen
      ? '<i class="fa-solid fa-xmark"></i>'
      : '<i class="fa-solid fa-bars"></i>';
  });

  publicNavLinks.querySelectorAll("a").forEach(link => {
    link.addEventListener("click", () => {
      publicNavLinks.classList.remove("show");
      mobileMenuBtn.innerHTML = '<i class="fa-solid fa-bars"></i>';
    });
  });
}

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

let deferredInstallPrompt = null;

window.addEventListener("beforeinstallprompt", e => {
  // Don't prevent default - let the browser show the mini banner if it wants to
  // Just save the event for when user clicks your custom install button
  deferredInstallPrompt = e;
  updateInstallUI();
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  updateInstallUI();
  toast("NetCDF Studio installed successfully!", "success");
});

function updateInstallUI() {
  const installSection = document.getElementById("installSection");
  const btnInstall = document.getElementById("btnInstallApp");
  const installStatus = document.getElementById("installStatus");
  const deviceInfo = document.getElementById("detectedDevice");

  if (!installSection || !btnInstall) return;

  const detected = detectDevice();

  if (deviceInfo) {
    deviceInfo.innerHTML = `<i class="${detected.icon}"></i> Detected: ${detected.device} (${detected.os})`;
  }

  if (isStandalone) {
    btnInstall.disabled = true;
    btnInstall.innerHTML = '<i class="fa-solid fa-check"></i> Already Installed';
    if (installStatus) installStatus.textContent = "NetCDF Studio is running as an installed application.";
    return;
  }

  if (detected.os === "iOS") {
    btnInstall.innerHTML = `<i class="fa-solid fa-arrow-up-from-bracket"></i> Install on ${detected.device}`;
    btnInstall.onclick = () => {
      toast("Tap the Share button (↑) in Safari, then select 'Add to Home Screen'.", "info", 6000);
    };
    if (installStatus) installStatus.textContent = "Use Safari's Share menu → 'Add to Home Screen'.";
    return;
  }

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
    if (installStatus) installStatus.textContent = `One-click install available for ${detected.device}.`;
    return;
  }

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

window.addEventListener("load", () => {
  updateInstallUI();
  if (window.location.pathname === MEMBERSHIP_ROUTE) {
    document.getElementById("memberships")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
});

// ── Theme Toggle ─────────────────────────────────────────────────────────
const themeToggleBtn = document.getElementById("btnThemeToggle");
if (themeToggleBtn) {
  function syncThemeIcon() {
    const isDark = document.documentElement.dataset.theme === "dark";
    themeToggleBtn.innerHTML = isDark
      ? '<i class="fa-solid fa-sun"></i>'
      : '<i class="fa-solid fa-moon"></i>';
  }
  syncThemeIcon();
  themeToggleBtn.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("atmonexus_theme", next);
    syncThemeIcon();
  });
}

// ── Public page user avatar dropdown ─────────────────────────────────────
(function wirePublicAvatarDropdown() {
  const wrap = document.getElementById("publicUserAvatarWrap");
  const btn  = document.getElementById("btnPublicUserAvatar");
  const drop = document.getElementById("publicUserDropdown");
  if (!btn || !drop) return;

  function close() {
    drop.classList.add("hidden");
    btn.setAttribute("aria-expanded", "false");
  }

  btn.addEventListener("click", e => {
    e.stopPropagation();
    const open = !drop.classList.contains("hidden");
    open ? close() : (drop.classList.remove("hidden"), btn.setAttribute("aria-expanded", "true"));
  });

  document.addEventListener("click", e => { if (wrap && !wrap.contains(e.target)) close(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });

  document.getElementById("btnPublicLogout")?.addEventListener("click", () => {
    close();
    firebase?.auth?.().signOut().then(() => window.location.replace("/login"));
  });
})();
