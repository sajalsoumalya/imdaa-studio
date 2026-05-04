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
    
    // Update Header Labels
    const title = document.getElementById("mwTitle");
    const sub = document.getElementById("mwSubText");
    
    if (title && sub) {
      switch(index) {
        case 0: 
          title.textContent = "Complete your profile";
          sub.textContent = "Step 1 of 4. Tell us who is using IMDAA Studio.";
          break;
        case 1:
          title.textContent = "Choose your plan";
          sub.textContent = "Step 2 of 4. Select a plan for your research.";
          break;
        case 2:
          title.textContent = "Confirm & Submit";
          sub.textContent = "Step 3 of 4. Review your details.";
          break;
        case 3:
          title.textContent = "Awaiting Approval";
          sub.textContent = "Step 4 of 4. Your request is being reviewed.";
          break;
      }
    }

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
      dot.classList.remove("active", "done");
      if (i < activeIndex) {
        dot.classList.add("done");
        dot.innerHTML = '<i class="fa-solid fa-check"></i>';
      } else if (i === activeIndex) {
        dot.classList.add("active");
        dot.innerHTML = `<span>${i + 1}</span>`;
      } else {
        dot.innerHTML = `<span>${i + 1}</span>`;
      }
    });
  }

  // ── Determine Required Step ────────────────────────────────────────
  function getRequiredStep() {
    const { profile, policy } = wizardData;
    console.log("[MW] Checking required step...", { profile, policy });
    
    if (!policy) {
      console.log("[MW] No policy found.");
      return null;
    }

    const membership = policy.membership || {};
    const state = String(membership.state || "NONE").toUpperCase();
    console.log("[MW] Current State:", state);

    // Active membership — all good
    if (state === "ACTIVE" && membership.isActive) {
      console.log("[MW] Membership is Active. Skipping.");
      return null;
    }

    // Expired — show expired panel
    if (state === "EXPIRED") {
      console.log("[MW] Membership Expired.");
      return "expired";
    }

    // Check if profile is incomplete (Forced Step 1)
    const hasProfile = Boolean(
      profile &&
      profile.fullName && profile.fullName.trim().length > 2 &&
      profile.phone && profile.phone.trim().length > 5
    );
    if (!hasProfile) {
      console.log("[MW] Profile Incomplete. Show Step 1.");
      return 1;
    }

    // Pending — show step 4 (Status)
    if (state === "PENDING" || state === "DISCUSSION" || state === "REQUESTED") {
      console.log("[MW] Status is Pending. Show Step 4.");
      return 4;
    }

    // Check if plan is selected and request exists
    const hasRequest = wizardData.activeRequest || (wizardData.requests && wizardData.requests.length > 0);
    if (hasRequest) {
      const req = wizardData.activeRequest || wizardData.requests[0];
      if (req.status === "PENDING") {
        console.log("[MW] Request is Pending. Show Step 4.");
        return 4;
      }
    }

    // No active request — check if plan is selected (Forced Step 2)
    if (membership.planId && !membership.needsSelection) {
      console.log("[MW] Plan Selected. Show Step 3.");
      return 3;
    }

    console.log("[MW] Selection Needed. Show Step 2.");
    return 2; // Selection needed
  }

  // ── Populate Steps ─────────────────────────────────────────────────

  function populateProfileStep() {
    const { profile } = wizardData;
    if (!profile) return;

    const nameInput = document.getElementById("mwFullName");
    const phoneInput = document.getElementById("mwPhone");
    const bgSelect = document.getElementById("mwBackground");
    const purposeInput = document.getElementById("mwPurpose");

    // Try multiple fallbacks for name
    if (nameInput) {
      nameInput.value = profile.fullName || 
                       (profile.firstName ? (profile.firstName + " " + (profile.lastName || "")).trim() : "") || 
                       profile.displayName || "";
    }
    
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
      const paymentLink = wizardData.config?.paymentLink;
      if (titleEl) titleEl.innerHTML = '<i class="fa-solid fa-hourglass-half"></i> Awaiting Approval';
      
      let statusHtml = `
        <p style="margin-bottom: 16px;">Please await until the Admin approve your request.</p>
        <p style="margin-bottom: 16px; font-weight: 700; color: var(--fg);">Make sure you have paid for your membership.</p>
        <p style="margin-bottom: 24px; color: var(--fg-dim); font-size: 0.8rem;">If not, please make the payment using the link below. Thank you!</p>
      `;

      if (paymentLink) {
        statusHtml += `
          <a href="${paymentLink}" target="_blank" class="btn btn-primary mw-wa-btn" style="width:100%; margin-bottom: 24px; background: var(--green); border-color: var(--green); display: flex; align-items: center; justify-content: center; text-decoration: none;">
            <i class="fa-solid fa-credit-card" style="margin-right: 8px;"></i> COMPLETE_PAYMENT
          </a>
        `;
      }
      if (textEl) textEl.innerHTML = statusHtml;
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
    // Prevent double init
    if (!overlay.classList.contains("hidden")) return;
    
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

    const stepIndex = step - 1;
    if (stepIndex >= 1) populateProfileStep();
    if (stepIndex >= 2) populatePlanStep();

    showPanel(stepIndex);

    switch (step) {
      case 1: populateProfileStep(); break;
      case 2: populatePlanStep(); break;
      case 3: populateReviewStep(); break;
      case 4: populateStatusStep(); break;
    }
  }

  // ── Listen for Auth State ─────────────────────────────────────────
  firebase?.auth?.().onAuthStateChanged(user => {
    if (user) {
      console.log("[MW] Auth detected, scheduling wizard...");
      setTimeout(initWizard, 1000);
    } else {
      hideOverlay();
    }
  });

  // Also check on load for existing sessions
  document.addEventListener("DOMContentLoaded", () => {
    setTimeout(() => {
      if (firebase?.auth?.().currentUser) {
        console.log("[MW] User found on load, init wizard.");
        initWizard();
      }
    }, 2000); // 2 second safety delay for slow networks
  });

  // Expose for testing
  window.membershipWizard = { init: initWizard, hide: hideOverlay };
})();
