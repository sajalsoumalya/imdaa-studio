/**
 * Membership Setup Wizard — Post-Login Onboarding
 * New users complete the full flow.
 * Renewals only complete the plan-selection step before waiting for approval.
 */
(() => {
  "use strict";

  let wizardData = {
    profile: null,
    policy: null,
    plans: [],
    requests: [],
    activeRequest: null,
    config: {},
    selectedPlanId: null,
  };

  let wizardFlow = {
    mode: "new",
    progressPanels: [0, 1, 2, 3, 4, 5],
    entryPanel: 0,
  };

  const overlay = document.getElementById("membershipWizardOverlay");
  if (!overlay) return;

  const panels = [
    document.getElementById("mwPanel1"),
    document.getElementById("mwPanel2"),
    document.getElementById("mwPanel3"),
    document.getElementById("mwPanel4"),
    document.getElementById("mwPanel5"),
    document.getElementById("mwPanel6"),
  ];

  const panelExpired = document.getElementById("mwPanelExpired");
  const dots = [
    document.getElementById("mwDot1"),
    document.getElementById("mwDot2"),
    document.getElementById("mwDot3"),
    document.getElementById("mwDot4"),
    document.getElementById("mwDot5"),
    document.getElementById("mwDot6"),
  ];

  const stepsBar = overlay.querySelector(".mw-tui-steps");
  const titleEl = document.getElementById("mwTitle");
  const subTextEl = document.getElementById("mwSubText");
  const btnClose = document.getElementById("mwBtnClose");
  const btnDismiss = document.getElementById("mwBtnDismiss");
  const btnConfirmPlan = document.getElementById("mwBtnConfirmPlan");
  const btnLogout = document.getElementById("mwBtnLogout");

  const PANEL_COPY = {
    0: { title: "Let's create your account", lead: "A few things for you to review." },
    1: { title: "Tell us about yourself", lead: "Enter your personal details." },
    2: { title: "Describe your work", lead: "What best describes your research?" },
    3: { title: "Organization details", lead: "Tell us where you work and how you will use the workspace." },
    4: { title: "Choose your plan", lead: "Select a membership plan for approval." },
    5: { title: "Awaiting Approval", lead: "Your request is waiting for admin approval." },
  };

  function notify(message, type = "info", duration = 3500) {
    if (typeof window.toast === "function") {
      window.toast(message, type, duration);
      return;
    }
    if (type === "error") {
      console.error(message);
      return;
    }
    console.log(message);
  }

  async function getAuthHeaders() {
    const headers = { "Content-Type": "application/json" };
    try {
      const user = firebase?.auth?.().currentUser;
      if (user) {
        const token = await user.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
    } catch (_) {}
    return headers;
  }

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

  let _mwReleaseTrap = null;

  function showOverlay() {
    overlay.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    if (typeof window.trapFocus === "function") _mwReleaseTrap = window.trapFocus(overlay.querySelector(".mw-modal") || overlay);
  }

  function hideOverlay() {
    overlay.classList.add("hidden");
    document.body.style.overflow = "";
    if (typeof _mwReleaseTrap === "function") { _mwReleaseTrap(); _mwReleaseTrap = null; }
  }

  function getMembershipState() {
    return String(wizardData.policy?.membership?.state || "NONE").toUpperCase();
  }

  function getCurrentRequest() {
    return wizardData.activeRequest ||
      (wizardData.requests || []).find(request => String(request?.status || "").toUpperCase() === "PENDING") ||
      (wizardData.requests || [])[0] ||
      null;
  }

  function splitNameParts(profile = {}) {
    const firstName = String(profile.firstName || "").trim();
    const lastName = String(profile.lastName || "").trim();
    if (firstName || lastName) {
      return { firstName, lastName };
    }

    const fullName = String(profile.fullName || profile.displayName || "").trim();
    if (!fullName) {
      return { firstName: "", lastName: "" };
    }

    const parts = fullName.split(/\s+/).filter(Boolean);
    return {
      firstName: parts[0] || "",
      lastName: parts.slice(1).join(" "),
    };
  }

  function hasIdentity(profile = {}) {
    const resolvedFullName = String(
      profile.fullName ||
      [profile.firstName, profile.lastName].filter(Boolean).join(" ")
    ).trim();
    const phone = String(profile.phone || "").trim();
    return resolvedFullName.length > 2 && phone.length > 5;
  }

  function hasCompleteMembershipProfile(profile = {}) {
    return hasIdentity(profile) &&
      String(profile.background || "").trim().length > 0 &&
      String(profile.purpose || "").trim().length > 0;
  }

  function hasPendingApproval() {
    const membership = wizardData.policy?.membership || {};
    const state = getMembershipState();
    const requestStatus = String(getCurrentRequest()?.status || "").toUpperCase();
    return membership.isPending === true ||
      state === "PENDING" ||
      state === "DISCUSSION" ||
      requestStatus === "PENDING" ||
      requestStatus === "REQUESTED" ||
      requestStatus === "DISCUSSION";
  }

  function resolveEntryPanelForNewUser() {
    const profile = wizardData.profile || {};

    if (!hasIdentity(profile)) {
      return 0;
    }
    if (!String(profile.background || "").trim()) {
      return 2;
    }
    if (!String(profile.purpose || "").trim()) {
      return 3;
    }
    return 4;
  }

  function resolveFlow() {
    const membership = wizardData.policy?.membership || {};

    if (membership.isActive === true || getMembershipState() === "ACTIVE") {
      return null;
    }

    if (hasPendingApproval()) {
      return {
        mode: "pending",
        progressPanels: [],
        entryPanel: 5,
      };
    }

    if (hasCompleteMembershipProfile(wizardData.profile || {})) {
      return {
        mode: "renewal",
        progressPanels: [4],
        entryPanel: 4,
      };
    }

    return {
      mode: "new",
      progressPanels: [0, 1, 2, 3, 4, 5],
      entryPanel: resolveEntryPanelForNewUser(),
    };
  }

  function syncHeader(panelIndex) {
    if (!titleEl || !subTextEl) return;

    const copy = PANEL_COPY[panelIndex] || PANEL_COPY[0];
    const request = getCurrentRequest();
    const requestStatus = String(request?.status || "").toUpperCase();
    const membership = wizardData.policy?.membership || {};

    if (wizardFlow.mode === "renewal") {
      if (panelIndex === 4) {
        const hadPreviousMembership = Boolean(membership.planId || membership.expiresAt || wizardData.requests?.length);
        titleEl.textContent = hadPreviousMembership ? "Choose your renewal plan" : "Choose your plan";
        subTextEl.textContent = "Step 1 of 1. Select a membership plan and send it for approval.";
        return;
      }
      if (panelIndex === 5) {
        titleEl.textContent = "Awaiting Approval";
        subTextEl.textContent = "Your renewal request has been submitted and is waiting for approval.";
        return;
      }
    }

    if (wizardFlow.mode === "pending") {
      titleEl.textContent = requestStatus === "DECLINED" ? "Request Declined" : "Awaiting Approval";
      subTextEl.textContent = requestStatus === "DECLINED"
        ? "Your last membership request was declined. Submit a fresh request when you are ready."
        : "Your request has already been submitted and is waiting for admin approval.";
      return;
    }

    const stepNumber = panelIndex + 1;
    const totalSteps = 6;
    titleEl.textContent = copy.title;
    subTextEl.textContent = `Step ${stepNumber} of ${totalSteps}. ${copy.lead}`;
  }

  function syncProgress(panelIndex) {
    const progressPanels = Array.isArray(wizardFlow.progressPanels) ? wizardFlow.progressPanels : [];
    const shouldShow = Boolean(stepsBar && progressPanels.length > 0 && progressPanels.includes(panelIndex));

    if (stepsBar) {
      stepsBar.classList.toggle("hidden", !shouldShow);
    }

    dots.forEach((dot, index) => {
      if (!dot) return;

      const visible = shouldShow && index < progressPanels.length;
      dot.classList.toggle("hidden", !visible);
      dot.classList.remove("active", "done");

      if (!visible) {
        dot.textContent = "";
        return;
      }

      const activeProgressIndex = progressPanels.indexOf(panelIndex);
      if (index < activeProgressIndex) {
        dot.classList.add("done");
        dot.innerHTML = '<i class="fa-solid fa-check"></i>';
      } else if (index === activeProgressIndex) {
        dot.classList.add("active");
        dot.innerHTML = `<span>${index + 1}</span>`;
      } else {
        dot.innerHTML = `<span>${index + 1}</span>`;
      }
    });
  }

  function syncActionLabels(panelIndex) {
    if (btnConfirmPlan && panelIndex === 4) {
      btnConfirmPlan.textContent = wizardFlow.mode === "renewal" ? "Send Renewal Request" : "Send for Approval";
    }
    if (btnDismiss && panelIndex === 5) {
      btnDismiss.textContent = "Return to Dashboard";
    }
    if (btnClose) {
      btnClose.classList.toggle("hidden", panelIndex !== 5);
    }
  }

  function showPanel(index) {
    panels.forEach((panel, panelIndex) => {
      if (panel) panel.classList.toggle("hidden", panelIndex !== index);
    });
    if (panelExpired) {
      panelExpired.classList.add("hidden");
    }

    syncHeader(index);
    syncProgress(index);
    syncActionLabels(index);
  }

  function ensureSelectedPlan() {
    const availablePlanIds = new Set((wizardData.plans || []).map(plan => String(plan.id || "").toUpperCase()));
    const candidateIds = [
      wizardData.selectedPlanId,
      getCurrentRequest()?.requestedPlanId,
      wizardData.policy?.membership?.requestedPlanId,
      wizardData.policy?.membership?.planId,
      wizardData.plans?.[0]?.id,
    ]
      .map(value => String(value || "").toUpperCase())
      .filter(Boolean);

    wizardData.selectedPlanId = candidateIds.find(id => availablePlanIds.has(id)) || null;
  }

  function populateProfileStep() {
    const profile = wizardData.profile || {};
    const firstNameInput = document.getElementById("mwFirstName");
    const lastNameInput = document.getElementById("mwLastName");
    const phoneInput = document.getElementById("mwPhone");
    const { firstName, lastName } = splitNameParts(profile);

    if (firstNameInput) firstNameInput.value = firstName;
    if (lastNameInput) lastNameInput.value = lastName;
    if (phoneInput) phoneInput.value = profile.phone || "";
  }

  function populateWorkStep() {
    const list = document.getElementById("mwWorkList");
    const nextButton = document.getElementById("mwBtnNext3");
    if (!list) return;

    const selectedBackground = String(wizardData.profile?.background || "").trim();
    const cards = list.querySelectorAll(".mw-option-card");

    cards.forEach(card => {
      const isSelected = selectedBackground && card.dataset.work === selectedBackground;
      card.classList.toggle("selected", isSelected);
      card.setAttribute("tabindex", "0");
      card.setAttribute("role", "button");
      const selectCard = () => {
        cards.forEach(item => item.classList.remove("selected"));
        card.classList.add("selected");
        wizardData.profile = { ...(wizardData.profile || {}), background: card.dataset.work || "" };
        if (nextButton) nextButton.disabled = false;
      };
      card.onclick = selectCard;
      card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectCard(); } });
    });

    if (nextButton) {
      nextButton.disabled = !selectedBackground;
    }
  }

  function populateOrgStep() {
    const profile = wizardData.profile || {};
    const orgInput = document.getElementById("mwOrgName");
    const purposeInput = document.getElementById("mwPurpose");
    if (orgInput) orgInput.value = profile.organization || "";
    if (purposeInput) purposeInput.value = profile.purpose || "";
  }

  function populatePlanStep() {
    const grid = document.getElementById("mwPlansGrid");
    if (!grid) return;

    const plans = wizardData.plans || [];
    ensureSelectedPlan();

    if (plans.length === 0) {
      grid.innerHTML = '<div class="mw-tui-loading"><i class="fa-solid fa-spinner fa-spin"></i> Loading plans...</div>';
      if (btnConfirmPlan) btnConfirmPlan.disabled = true;
      return;
    }

    grid.innerHTML = plans.map(plan => {
      const planId = String(plan.id || "").toUpperCase();
      const isDiscuss = plan.discussionRequired === true;
      const isSelected = String(wizardData.selectedPlanId || "").toUpperCase() === planId;
      const storageInGb = Number(plan.storageLimitGb) ||
        (Number(plan.storageLimit) > 0 ? Math.round(Number(plan.storageLimit) / 1073741824) : 0);
      const threadLabel = Number(plan.threadLimit) > 0 ? `${plan.threadLimit} Thread` : "Custom";

      return `
        <div class="mw-plan-card-tui ${isSelected ? "selected" : ""} ${isDiscuss ? "full-width" : ""}" data-plan-id="${escHtml(plan.id)}">
          <div class="mw-plan-tick"><i class="fa-solid fa-square-check"></i></div>
          <div class="mw-plan-name-tui">${escHtml(plan.label || plan.id || "Plan")}</div>
          ${isDiscuss
            ? `<div class="mw-plan-desc-tui">${escHtml(plan.description || "Institutional or team onboarding required.")}</div>`
            : `
              <div class="mw-plan-specs-tui" style="font-style: italic; color: var(--fg-dim); font-size: 0.75rem;">
                ${escHtml(threadLabel)} - ${storageInGb > 0 ? `${storageInGb}GB Storage` : "Custom Storage"} - ${escHtml((plan.allowedSources || ["upload"]).join(" + "))}
              </div>
              <div class="mw-plan-price-tui" style="color: var(--magenta); font-weight: 800; margin-top: 4px;">${escHtml(plan.priceLabel || "")}</div>
            `}
        </div>
      `;
    }).join("");

    grid.querySelectorAll(".mw-plan-card-tui").forEach(card => {
      card.setAttribute("tabindex", "0");
      card.setAttribute("role", "button");
      const selectPlan = () => {
        grid.querySelectorAll(".mw-plan-card-tui").forEach(item => item.classList.remove("selected"));
        card.classList.add("selected");
        wizardData.selectedPlanId = String(card.dataset.planId || "").toUpperCase();
        if (btnConfirmPlan) btnConfirmPlan.disabled = false;
      };
      card.onclick = selectPlan;
      card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectPlan(); } });
    });

    if (btnConfirmPlan) {
      btnConfirmPlan.disabled = !wizardData.selectedPlanId;
    }
  }

  function populateStatusStep() {
    const statusEl = document.getElementById("mwStatusText");
    if (!statusEl) return;

    const request = getCurrentRequest();
    if (!request) {
      statusEl.innerHTML = '<p>No membership request is available yet.</p>';
      return;
    }

    const requestStatus = String(request.status || "").toUpperCase();
    const planLabel = request.requestedPlanLabel || request.requestedPlanId || wizardData.policy?.membership?.label || "Membership";
    const submittedHeading = wizardFlow.mode === "renewal"
      ? "Thank you for continuing with us."
      : "Thank you for setting up your workspace.";
    const submittedMessage = "Please wait while the admin approves your request.";

    if (requestStatus === "APPROVED") {
      statusEl.innerHTML = `
        <div class="mw-review-grid">
          <div class="mw-review-item">
            <span class="mw-review-label">Plan</span>
            <span class="mw-review-value">${escHtml(planLabel)}</span>
          </div>
          <div class="mw-review-item">
            <span class="mw-review-label">Status</span>
            <span class="mw-review-value" style="color: var(--green);">APPROVED</span>
          </div>
        </div>
        <p style="margin-top: 20px;">Your membership has been approved. You now have access to the processing workspace.</p>
      `;
      return;
    }

    if (requestStatus === "DECLINED") {
      statusEl.innerHTML = `
        <div class="mw-review-grid">
          <div class="mw-review-item">
            <span class="mw-review-label">Plan</span>
            <span class="mw-review-value">${escHtml(planLabel)}</span>
          </div>
          <div class="mw-review-item">
            <span class="mw-review-label">Status</span>
            <span class="mw-review-value" style="color: var(--error);">DECLINED</span>
          </div>
        </div>
        <p style="margin-top: 20px;">${escHtml(request.adminNote || "Your request was declined. Please contact the administrator or submit a fresh request.")}</p>
      `;
      return;
    }

    statusEl.innerHTML = `
      <div class="mw-status-card">
        <p style="margin-top: 24px; margin-bottom: 10px; font-size: 1.15rem; font-weight: 700;">
          ${escHtml(submittedHeading)}
        </p>
        <p style="font-size: 0.92rem; color: var(--fg-dim); line-height: 1.75;">
          ${escHtml(submittedMessage)}
        </p>
      </div>
    `;
  }

  function escAttr(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function goToPlanSelection() {
    wizardFlow = {
      mode: "renewal",
      progressPanels: [4],
      entryPanel: 4,
    };
    populatePlanStep();
    showPanel(4);
  }

  document.getElementById("mwBtnNext1")?.addEventListener("click", () => {
    populateProfileStep();
    showPanel(1);
  });

  const checkTerms = document.getElementById("mwCheckTerms");
  const checkConsent = document.getElementById("mwCheckConsent");
  const btnNext1 = document.getElementById("mwBtnNext1");
  [checkTerms, checkConsent].forEach(input => {
    input?.addEventListener("change", () => {
      if (btnNext1) {
        btnNext1.disabled = !(checkTerms?.checked && checkConsent?.checked);
      }
    });
  });

  document.getElementById("mwBtnBackTo1")?.addEventListener("click", () => showPanel(0));

  document.getElementById("mwBtnNext2")?.addEventListener("click", () => {
    const firstName = document.getElementById("mwFirstName")?.value.trim() || "";
    const lastName = document.getElementById("mwLastName")?.value.trim() || "";
    const phone = document.getElementById("mwPhone")?.value.trim() || "";

    if (!firstName || !lastName || !phone) {
      notify("Please fill all personal details.", "error");
      return;
    }

    wizardData.profile = {
      ...(wizardData.profile || {}),
      firstName,
      lastName,
      fullName: `${firstName} ${lastName}`.trim(),
      phone,
    };

    populateWorkStep();
    showPanel(2);
  });

  document.getElementById("mwBtnBackTo2")?.addEventListener("click", () => {
    populateProfileStep();
    showPanel(1);
  });

  document.getElementById("mwBtnNext3")?.addEventListener("click", () => {
    if (!String(wizardData.profile?.background || "").trim()) {
      notify("Please select your work background.", "error");
      return;
    }
    populateOrgStep();
    showPanel(3);
  });

  document.getElementById("mwBtnBackTo3")?.addEventListener("click", () => {
    populateWorkStep();
    showPanel(2);
  });

  document.getElementById("mwBtnNext4")?.addEventListener("click", async () => {
    const organization = document.getElementById("mwOrgName")?.value.trim() || "";
    const purpose = document.getElementById("mwPurpose")?.value.trim() || "";

    if (!organization || !purpose) {
      notify("Please fill organization and purpose.", "error");
      return;
    }

    wizardData.profile = {
      ...(wizardData.profile || {}),
      organization,
      purpose,
    };

    const button = document.getElementById("mwBtnNext4");
    const originalLabel = button?.textContent || "Continue";

    if (button) {
      button.disabled = true;
      button.textContent = "Saving...";
    }

    try {
      const result = await saveProfile(wizardData.profile);
      if (!result?.ok) {
        notify(result?.error || "Failed to save profile.", "error");
        return;
      }

      wizardData.profile = { ...(wizardData.profile || {}), ...(result.profile || {}) };
      if (result.policy) {
        wizardData.policy = result.policy;
      }

      populatePlanStep();
      showPanel(4);
    } catch (_) {
      notify("Network error while saving the profile.", "error");
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = originalLabel;
      }
    }
  });

  document.getElementById("mwBtnBackTo4")?.addEventListener("click", () => {
    if (wizardFlow.mode === "renewal") {
      hideOverlay();
      return;
    }
    populateOrgStep();
    showPanel(3);
  });

  btnConfirmPlan?.addEventListener("click", async () => {
    if (!wizardData.selectedPlanId) {
      notify("Choose a membership plan first.", "error");
      return;
    }

    const originalLabel = btnConfirmPlan.textContent || "Send for Approval";
    btnConfirmPlan.disabled = true;
    btnConfirmPlan.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Submitting...';

    try {
      const result = await submitMembershipRequest({
        planId: wizardData.selectedPlanId,
        ...wizardData.profile,
      });

      if (!result?.ok) {
        notify(result?.error || "Failed to submit request.", "error");
        return;
      }

      wizardData.activeRequest = result.request || null;
      wizardData.requests = [
        ...(result.request ? [result.request] : []),
        ...(wizardData.requests || []).filter(request => request?.id !== result?.request?.id),
      ];
      if (result.policy) {
        wizardData.policy = result.policy;
      }

      populateStatusStep();
      showPanel(5);
      notify("Request submitted. Waiting for approval.", "success", 5000);
    } catch (_) {
      notify("Network error. Please try again.", "error");
    } finally {
      btnConfirmPlan.disabled = false;
      btnConfirmPlan.textContent = originalLabel;
    }
  });

  btnDismiss?.addEventListener("click", hideOverlay);
  btnClose?.addEventListener("click", hideOverlay);

  document.getElementById("mwBtnRenew")?.addEventListener("click", () => {
    showOverlay();
    goToPlanSelection();
  });

  btnLogout?.addEventListener("click", async () => {
    try {
      await firebase?.auth?.().signOut?.();
    } catch (_) {
      notify("Unable to sign out right now.", "error");
      return;
    }
    hideOverlay();
  });

  async function initWizard() {
    if (!overlay.classList.contains("hidden")) return;

    const data = await fetchMembershipStatus();
    if (!data?.ok) return;

    wizardData.profile = data.profile || {};
    wizardData.policy = data.policy || {};
    wizardData.plans = data.plans || [];
    wizardData.requests = data.requests || [];
    wizardData.activeRequest = data.activeRequest || null;
    wizardData.config = data.config || {};
    wizardData.selectedPlanId = null;

    const nextFlow = resolveFlow();
    if (!nextFlow) return;

    wizardFlow = nextFlow;
    showOverlay();

    if (wizardFlow.entryPanel >= 1) populateProfileStep();
    if (wizardFlow.entryPanel >= 2) populateWorkStep();
    if (wizardFlow.entryPanel >= 3) populateOrgStep();
    if (wizardFlow.entryPanel >= 4) populatePlanStep();
    if (wizardFlow.entryPanel >= 5) populateStatusStep();

    showPanel(wizardFlow.entryPanel);
  }

  firebase?.auth?.().onAuthStateChanged(user => {
    if (user) {
      setTimeout(initWizard, 1000);
    } else {
      hideOverlay();
    }
  });

  document.addEventListener("DOMContentLoaded", () => {
    setTimeout(() => {
      if (firebase?.auth?.().currentUser) {
        initWizard();
      }
    }, 2000);
  });

  window.membershipWizard = { init: initWizard, hide: hideOverlay };
})();
