/**
 * Membership Setup Wizard — Post-Login Onboarding
 * Shows a multi-step modal after login when membership action is needed.
 * Steps: Profile → Plan → Approval → Status
 */
(() => {
  "use strict";

  // ── State ──────────────────────────────────────────────────────────
  let wizardData = {
    profile: null,
    policy: null,
    plans: [],
    requests: [],
    activeRequest: null,
    config: {},
    selectedPlanId: null,
  };

  // ── DOM Refs ───────────────────────────────────────────────────────
  const overlay = document.getElementById("membershipWizardOverlay");
  const panels = [
    document.getElementById("mwPanel1"),
    document.getElementById("mwPanel2"),
    document.getElementById("mwPanel3"),
    document.getElementById("mwPanel4"),
  ];
  const panelExpired = document.getElementById("mwPanelExpired");
  const dots = [
    document.getElementById("mwDot1"),
    document.getElementById("mwDot2"),
    document.getElementById("mwDot3"),
    document.getElementById("mwDot4"),
  ];
  const stepsBar = document.getElementById("mwStepsBar");
  const btnClose = document.getElementById("mwBtnClose");

  if (!overlay) return;

  // ── Auth Helper ────────────────────────────────────────────────────
  async function getAuthHeaders() {
    const headers = { "Content-Type": "application/json" };
    try {
      const user = firebase?.auth?.().currentUser;
      if (user) {
        const token = await user.getIdToken();
        if (token) headers["Authorization"] = `Bearer ${token}`;
      }
    } catch (_) {}
    return headers;
  }

  // ── API Calls ──────────────────────────────────────────────────────
  async function fetchMembershipStatus() {
    try {
      const res = await fetch("/api/membership/status", { headers: await getAuthHeaders() });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  async function saveProfile(data) {
    const res = await fetch("/api/profile", {
      method: "PUT",
      headers: await getAuthHeaders(),
      body: JSON.stringify(data),
    });
    return await res.json();
  }

  async function submitMembershipRequest(data) {
    const res = await fetch("/api/membership/request", {
      method: "POST",
      headers: await getAuthHeaders(),
      body: JSON.stringify(data),
    });
    return await res.json();
  }

  // ── Show / Hide ────────────────────────────────────────────────────
  function showOverlay() {
    overlay.classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function hideOverlay() {
    overlay.classList.add("hidden");
    document.body.style.overflow = "";
  }

  function showPanel(index) {
    panels.forEach((p, i) => {
      if (p) p.classList.toggle("hidden", i !== index);
    });
    if (panelExpired) panelExpired.classList.add("hidden");
    updateDots(index);
  }

  function showExpiredPanel() {
    panels.forEach(p => { if (p) p.classList.add("hidden"); });
    if (panelExpired) panelExpired.classList.remove("hidden");
    if (stepsBar) stepsBar.classList.add("hidden");
  }

  function updateDots(activeIndex) {
    dots.forEach((dot, i) => {
      if (!dot) return;
      dot.classList.remove("mw-dot-active", "mw-dot-done");
      if (i < activeIndex) {
        dot.classList.add("mw-dot-done");
        dot.innerHTML = '<i class="fa-solid fa-check"></i>';
      } else if (i === activeIndex) {
        dot.classList.add("mw-dot-active");
        dot.innerHTML = `<span>${i + 1}</span>`;
      } else {
        dot.innerHTML = `<span>${i + 1}</span>`;
      }
    });
  }

  // ── Determine Required Step ────────────────────────────────────────
  function getRequiredStep() {
    const { profile, policy } = wizardData;
    if (!policy) return null;

    const membership = policy.membership || {};
    const state = membership.state || "NONE";

    // Admin — no wizard needed
    if (policy.role === "admin") return null;

    // Active membership — all good
    if (state === "ACTIVE" && membership.isActive) return null;

    // Expired — show expired panel
    if (state === "EXPIRED") return "expired";

    // Pending — show step 4
    if (state === "PENDING" || state === "DISCUSSION") return 4;

    // Check if profile is incomplete
    const hasProfile = Boolean(
      profile &&
      (profile.fullName || profile.firstName) &&
      profile.phone
    );
    if (!hasProfile) return 1;

    // Check if plan is selected and request exists
    const hasRequest = wizardData.activeRequest || wizardData.requests.length > 0;
    if (hasRequest) {
      const req = wizardData.activeRequest || wizardData.requests[0];
      if (req.status === "PENDING") return 4;
      if (req.status === "APPROVED") return null;
    }

    // No active request — check if plan is selected
    if (membership.planId && !membership.needsSelection) return 3;

    return 2;
  }

  // ── Populate Steps ─────────────────────────────────────────────────

  function populateProfileStep() {
    const { profile } = wizardData;
    if (!profile) return;

    const nameInput = document.getElementById("mwFullName");
    const phoneInput = document.getElementById("mwPhone");
    const bgSelect = document.getElementById("mwBackground");
    const purposeInput = document.getElementById("mwPurpose");

    if (nameInput) nameInput.value = profile.fullName || profile.displayName || "";
    if (phoneInput) phoneInput.value = profile.phone || "";
    if (bgSelect) bgSelect.value = profile.background || "";
    if (purposeInput) purposeInput.value = profile.purpose || "";
  }

  function populatePlanStep() {
    const grid = document.getElementById("mwPlansGrid");
    if (!grid) return;

    const plans = wizardData.plans || [];
    grid.innerHTML = plans.map(plan => `
      <div class="mw-plan-card ${wizardData.selectedPlanId === plan.id ? 'selected' : ''}" data-plan-id="${plan.id}">
        <div class="mw-plan-header">
          <div class="mw-plan-name">${escHtml(plan.label || plan.id)}</div>
          <div class="mw-plan-price">${escHtml(plan.priceLabel || "")}</div>
        </div>
        <div class="mw-plan-headline">${escHtml(plan.headline || "")}</div>
        <div class="mw-plan-specs">
          <div class="mw-plan-spec">
            <span class="mw-spec-label">Storage</span>
            <span class="mw-spec-value">${plan.storageLimitGb ? plan.storageLimitGb + " GB" : "Custom"}</span>
          </div>
          <div class="mw-plan-spec">
            <span class="mw-spec-label">Threads</span>
            <span class="mw-spec-value">${plan.threadLimit ?? "Custom"}</span>
          </div>
        </div>
        <div class="mw-plan-desc">${escHtml(plan.description || "")}</div>
        ${plan.discussionRequired
          ? '<div class="mw-plan-badge">Discussion Required</div>'
          : '<div class="mw-plan-badge mw-plan-badge-ready">Available</div>'
        }
      </div>
    `).join("");

    // Bind click
    grid.querySelectorAll(".mw-plan-card").forEach(card => {
      card.addEventListener("click", () => {
        grid.querySelectorAll(".mw-plan-card").forEach(c => c.classList.remove("selected"));
        card.classList.add("selected");
        wizardData.selectedPlanId = card.dataset.planId;
        const btnConfirm = document.getElementById("mwBtnConfirmPlan");
        if (btnConfirm) btnConfirm.disabled = false;
      });
    });
  }

  function populateReviewStep() {
    const card = document.getElementById("mwReviewCard");
    if (!card) return;

    const { profile } = wizardData;
    const plan = (wizardData.plans || []).find(p => p.id === wizardData.selectedPlanId);

    card.innerHTML = `
      <div class="mw-review-grid">
        <div class="mw-review-item">
          <span class="mw-review-label">Name</span>
          <span class="mw-review-value">${escHtml(profile?.fullName || profile?.displayName || "—")}</span>
        </div>
        <div class="mw-review-item">
          <span class="mw-review-label">Phone</span>
          <span class="mw-review-value">${escHtml(profile?.phone || "—")}</span>
        </div>
        <div class="mw-review-item">
          <span class="mw-review-label">Background</span>
          <span class="mw-review-value">${escHtml(profile?.background || "—")}</span>
        </div>
        <div class="mw-review-item mw-review-item-full">
          <span class="mw-review-label">Purpose</span>
          <span class="mw-review-value">${escHtml(profile?.purpose || "—")}</span>
        </div>
        <div class="mw-review-item mw-review-item-full mw-review-plan">
          <span class="mw-review-label">Selected Plan</span>
          <span class="mw-review-value">${escHtml(plan?.label || wizardData.selectedPlanId || "—")} · ${escHtml(plan?.priceLabel || "")}</span>
        </div>
      </div>
    `;
  }

  function populateStatusStep() {
    const req = wizardData.activeRequest || (wizardData.requests || [])[0];
    if (!req) return;

    const codeEl = document.getElementById("mwAuthCode");
    const textEl = document.getElementById("mwStatusText");
    const waLink = document.getElementById("mwWhatsappLink");
    const waSection = document.getElementById("mwWhatsappSection");
    const titleEl = document.getElementById("mwStatusTitle");

    if (codeEl) codeEl.textContent = req.authCode || "—";

    if (req.status === "APPROVED") {
      if (titleEl) titleEl.innerHTML = '<i class="fa-solid fa-check-circle" style="color:var(--green);"></i> Membership Approved';
      if (textEl) textEl.textContent = "Your membership has been approved. You now have full access to the processing workspace.";
      if (waSection) waSection.classList.add("hidden");
    } else if (req.status === "DECLINED") {
      if (titleEl) titleEl.innerHTML = '<i class="fa-solid fa-xmark-circle" style="color:var(--error);"></i> Request Declined';
      if (textEl) textEl.textContent = req.adminNote || "Your membership request was declined. Please contact the administrator.";
      if (waSection) waSection.classList.add("hidden");
    } else {
      if (titleEl) titleEl.innerHTML = '<i class="fa-solid fa-hourglass-half"></i> Awaiting Approval';
      if (textEl) textEl.textContent = "Your request is being reviewed. Send the WhatsApp message below to expedite the process.";
      if (waSection) waSection.classList.remove("hidden");
      if (waLink && req.whatsappUrl) {
        waLink.href = req.whatsappUrl;
      }
    }

    // Allow dismiss when pending
    if (btnClose) btnClose.classList.remove("hidden");
  }

  function populateExpiredPanel() {
    const info = document.getElementById("mwExpiredInfo");
    if (!info) return;

    const membership = wizardData.policy?.membership || {};
    const plan = membership.plan;
    const expiredAt = membership.expiresAt ? new Date(membership.expiresAt).toLocaleDateString("en-IN") : "Unknown";

    info.innerHTML = `
      <div class="mw-review-grid">
        <div class="mw-review-item">
          <span class="mw-review-label">Plan</span>
          <span class="mw-review-value">${escHtml(membership.label || "—")}</span>
        </div>
        <div class="mw-review-item">
          <span class="mw-review-label">Expired On</span>
          <span class="mw-review-value">${expiredAt}</span>
        </div>
        <div class="mw-review-item">
          <span class="mw-review-label">Auth Code</span>
          <span class="mw-review-value">${escHtml(membership.authCode || "—")}</span>
        </div>
      </div>
    `;
  }

  // ── Event Handlers ─────────────────────────────────────────────────

  // Step 1: Save Profile
  document.getElementById("mwBtnSaveProfile")?.addEventListener("click", async () => {
    const fullName = document.getElementById("mwFullName")?.value.trim();
    const phone = document.getElementById("mwPhone")?.value.trim();
    const background = document.getElementById("mwBackground")?.value;
    const purpose = document.getElementById("mwPurpose")?.value.trim();

    if (!fullName) return toast?.("Full name is required.", "error") || alert("Full name is required.");
    if (!phone) return toast?.("Phone number is required.", "error") || alert("Phone number is required.");

    const btn = document.getElementById("mwBtnSaveProfile");
    if (btn) { btn.disabled = true; btn.textContent = "Saving..."; }

    try {
      const result = await saveProfile({ fullName, phone, background, purpose });
      if (result.ok) {
        wizardData.profile = result.profile;
        if (result.policy) wizardData.policy = result.policy;
        showPanel(1);
        populatePlanStep();
      } else {
        toast?.(result.error || "Failed to save profile.", "error");
      }
    } catch (err) {
      toast?.("Network error. Please try again.", "error");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Save Profile & Continue →"; }
    }
  });

  // Step 2: Back / Confirm Plan
  document.getElementById("mwBtnBackToProfile")?.addEventListener("click", () => {
    showPanel(0);
    populateProfileStep();
  });

  document.getElementById("mwBtnConfirmPlan")?.addEventListener("click", () => {
    if (!wizardData.selectedPlanId) return;
    showPanel(2);
    populateReviewStep();
  });

  // Step 3: Back / Submit
  document.getElementById("mwBtnBackToPlan")?.addEventListener("click", () => {
    showPanel(1);
    populatePlanStep();
  });

  document.getElementById("mwBtnSubmitRequest")?.addEventListener("click", async () => {
    const btn = document.getElementById("mwBtnSubmitRequest");
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Submitting...'; }

    try {
      const result = await submitMembershipRequest({
        planId: wizardData.selectedPlanId,
        fullName: wizardData.profile?.fullName,
        phone: wizardData.profile?.phone,
        background: wizardData.profile?.background,
        purpose: wizardData.profile?.purpose,
      });

      if (result.ok) {
        wizardData.activeRequest = result.request;
        if (result.policy) wizardData.policy = result.policy;
        showPanel(3);
        populateStatusStep();
        toast?.("Membership request submitted!", "success");
      } else {
        toast?.(result.error || "Failed to submit request.", "error");
      }
    } catch (err) {
      toast?.("Network error. Please try again.", "error");
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Send for Approval'; }
    }
  });

  // Step 4: Dismiss
  document.getElementById("mwBtnDismiss")?.addEventListener("click", hideOverlay);
  btnClose?.addEventListener("click", hideOverlay);

  // Expired: Renew / Dismiss
  document.getElementById("mwBtnRenew")?.addEventListener("click", () => {
    if (stepsBar) stepsBar.classList.remove("hidden");
    showPanel(1);
    populatePlanStep();
  });
  document.getElementById("mwBtnDismissExpired")?.addEventListener("click", hideOverlay);

  // ── Utility ────────────────────────────────────────────────────────
  function escHtml(str) {
    const el = document.createElement("span");
    el.textContent = String(str || "");
    return el.innerHTML;
  }

  // ── Main Entry Point ──────────────────────────────────────────────
  async function initWizard() {
    const data = await fetchMembershipStatus();
    if (!data || !data.ok) return;

    wizardData.profile = data.profile || {};
    wizardData.policy = data.policy || {};
    wizardData.plans = data.plans || [];
    wizardData.requests = data.requests || [];
    wizardData.activeRequest = data.activeRequest || null;
    wizardData.config = data.config || {};

    const step = getRequiredStep();
    if (step === null) return; // No action needed

    showOverlay();

    if (step === "expired") {
      const kicker = document.getElementById("mwKicker");
      const title = document.getElementById("mwTitle");
      if (kicker) kicker.textContent = "Membership Expired";
      if (title) title.textContent = "Your membership needs renewal";
      showExpiredPanel();
      populateExpiredPanel();
      return;
    }

    // Show the right step, marking previous ones as done
    const stepIndex = step - 1;

    if (stepIndex >= 1) {
      populateProfileStep();  // Mark step 1 as done
    }
    if (stepIndex >= 2) {
      populatePlanStep();     // Mark step 2 as done
    }

    showPanel(stepIndex);

    switch (step) {
      case 1:
        populateProfileStep();
        break;
      case 2:
        populatePlanStep();
        break;
      case 3:
        populateReviewStep();
        break;
      case 4:
        populateStatusStep();
        break;
    }
  }

  // ── Listen for Login ──────────────────────────────────────────────
  window.addEventListener("user-ready", (e) => {
    if (!e.detail?.uid) return;
    // Small delay to let the auth overlay finish hiding
    setTimeout(initWizard, 600);
  });

  // Expose for testing
  window.membershipWizard = { init: initWizard, hide: hideOverlay };
})();
