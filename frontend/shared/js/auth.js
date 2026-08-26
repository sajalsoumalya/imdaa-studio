/**
 * IMDAA PWA - Authentication Module (Firebase)
 * ===========================================
 * Handles Email/Password Auth, Password Reset, and session state.
 * Gracefully degrades if the Firebase SDK is not loaded (e.g., ad-blocker,
 * CDN block, or offline environment). All auth functions simply no-op in that case.
 */

// Firebase SDK availability check
const firebaseAvailable = typeof firebase !== 'undefined' && typeof window.firebaseConfig !== 'undefined';

// Initialize Firebase only if SDK is loaded
if (firebaseAvailable && !firebase.apps.length) {
    firebase.initializeApp(window.firebaseConfig);
}

// The compat `auth` instance — only exists when the Firebase SDK is loaded.
// If Firebase SDK is not available, we still grab DOM references
// but all auth functions will no-op below. This prevents “auth is not defined”.
const auth = firebaseAvailable && typeof firebase.auth === 'function' ? firebase.auth() : null;
const authAvailable = firebaseAvailable && !!auth;

// DOM references — safe because they use document.getElementById only
const authModal = document.getElementById("authOverlay");
const authCard  = document.getElementById("authCard");
const authTitle = document.getElementById("authTitle");
const authSub   = document.getElementById("authSub");
const authEmail = document.getElementById("authEmail");
const authPass  = document.getElementById("authPass");
const authPassConfirm = document.getElementById("authPassConfirm");
const btnAction    = document.getElementById("btnAuthAction");
const btnToggle    = document.getElementById("btnToggleAuth");
const btnReset     = document.getElementById("btnResetPass");
const btnAccLogout = document.getElementById("btnAccLogout");
const btnAccReset  = document.getElementById("btnResetPassAlt") || document.getElementById("btnResetPass");
const toggleTxt    = document.getElementById("toggleText");
const authForm     = document.getElementById("authForm");

const pageContext = document.body?.dataset.appPage || "dashboard";
const isDashboardPage = pageContext === "dashboard";
const isPublicPage = pageContext === "public";

let isLoginMode = true;

// ── Auth Route Check ──────────────────────────────────────────────────────────

function isAuthRoute(pathname = window.location.pathname) {
    return pathname === "/login" || pathname === "/signup";
}

// ── Path Sanitization ────────────────────────────────────────────────────────

function sanitizeNextPath(rawPath) {
    if (!rawPath || typeof rawPath !== "string") return "/dashboard";
    if (!rawPath.startsWith("/") || rawPath.startsWith("//")) return "/dashboard";
    const barePath = rawPath.split("?")[0].split("#")[0];
    if (barePath === "/" || barePath === "/login" || barePath === "/signup") return "/dashboard";
    return rawPath;
}

// ── Post-Auth Path ────────────────────────────────────────────────────────────

function getPostAuthPath() {
    const params = new URLSearchParams(window.location.search);
    return sanitizeNextPath(params.get("next"));
}

// ── Auth Scroll Lock ────────────────────────────────────────────────────────

function setAuthScrollLock(locked) {
    document.body?.classList.toggle("auth-locked", Boolean(locked) && authAvailable);
}

// ── Auth Mode ────────────────────────────────────────────────────────────────

function setAuthMode(nextIsLoginMode) {
    isLoginMode = nextIsLoginMode;
    // If Firebase not available, just update text labels without API calls
    if (!authAvailable) {
        if (authTitle) authTitle.textContent = isLoginMode ? "Access NetCDF Studio" : "Create Your Account";
        if (authSub)   authSub.textContent = isLoginMode
            ? "IMDAA archives to processed CSV, research-ready data, and data mapping workflows."
            : "Create your account first. We will guide you through the required NetCDF Studio setup right after sign in.";
        if (btnAction) btnAction.textContent = isLoginMode ? "Sign In" : "Create Account";
        if (toggleTxt) toggleTxt.textContent = isLoginMode ? "Need an account?" : "Already have access?";
        if (btnToggle) btnToggle.textContent = isLoginMode ? "Create Account" : "Sign In";
        if (authPass) authPass.placeholder = isLoginMode ? "Password" : "Create Password";
        if (authPassConfirm) authPassConfirm.placeholder = "Confirm Password";
        return;
    }

    if (!authCard || !authTitle || !authSub || !btnAction || !toggleTxt || !btnToggle || !authPass) return;
    authCard?.classList.toggle("signup-mode", !isLoginMode);
    authPassConfirm?.classList.toggle("hidden", isLoginMode);
    if (authPass) {
        authPass.autocomplete = isLoginMode ? "current-password" : "new-password";
    }
    if (authPassConfirm) {
        authPassConfirm.required = !isLoginMode;
        if (isLoginMode) authPassConfirm.value = "";
    }

    authTitle.textContent = isLoginMode ? "Access NetCDF Studio" : "Create Your Account";
    authSub.textContent = isLoginMode
        ? "IMDAA archives to processed CSV, research-ready data, and data mapping workflows."
        : "Create your account first. We will guide you through the required NetCDF Studio setup right after sign in.";
    btnAction.textContent = isLoginMode ? "Sign In" : "Create Account";
    toggleTxt.textContent = isLoginMode ? "Need an account?" : "Already have access?";
    btnToggle.textContent = isLoginMode ? "Create Account" : "Sign In";
    authPass.placeholder = isLoginMode ? "Password" : "Create Password";
    if (authPassConfirm) {
        authPassConfirm.placeholder = "Confirm Password";
    }
}

// ── Auth Overlay ────────────────────────────────────────────────────────────

window.showAuthOverlay = (forceLogin = false) => {
    if (!authModal) return;
    if (forceLogin && firebaseAvailable) {
        setAuthMode(true);
    }
    authModal.classList.add("show");
    setAuthScrollLock(true);
};

window.hideAuthOverlay = () => {
    if (!authModal) return;
    authModal.classList.remove("show");
    setAuthScrollLock(false);
};

// ── Auth Login ──────────────────────────────────────────────────────────────

const handleAuth = async () => {
    const email = authEmail.value.trim();
    const pass  = authPass.value.trim();

    if (!email || !pass) return toast("Please enter email and password.", "warn");

    // If Firebase not available, just show info and don't attempt sign in
    if (!authAvailable) {
        toast("Firebase authentication is not available on this page.", "info");
        return;
    }

    btnAction.disabled = true;
    const originalText = btnAction.textContent;
    btnAction.innerHTML = '<span class="spinner"></span>';

    try {
        if (isLoginMode) {
            await auth.signInWithEmailAndPassword(email, pass);
            toast("Welcome back!", "success");
        } else {
            const confirmPass = authPassConfirm?.value.trim() || "";
            if (!confirmPass) {
                throw new Error("Please confirm your password.");
            }
            if (pass !== confirmPass) {
                throw new Error("Password and confirm password do not match.");
            }

            await auth.createUserWithEmailAndPassword(email, pass);
            toast("Account created. Complete the setup wizard to unlock NetCDF Studio.", "success");
        }
    } catch (err) {
        toast(err.message, "error");
    } finally {
        btnAction.disabled = false;
        btnAction.textContent = originalText;
    }
};

// Toggle between Login/Signup
if (btnToggle) {
    btnToggle.addEventListener("click", (e) => {
        e.preventDefault();

        if (isPublicPage) {
            window.location.assign(isLoginMode ? "/signup" : "/login");
            return;
        }

        setAuthMode(!isLoginMode);
    });
}

// Password Reset
const handleReset = async (e) => {
    if (e) e.preventDefault();
    // If Firebase not available, just show info
    if (!authAvailable) {
        toast("Firebase authentication is not available on this page.", "info");
        return;
    }
    const email = authEmail.value.trim() || (auth.currentUser ? auth.currentUser.email : "");
    if (!email) return toast("Enter your email first.", "warn");
    try {
        await auth.sendPasswordResetEmail(email);
        toast("Password reset email sent!", "success");
    } catch (err) {
        toast(err.message, "error");
    }
};

if (btnReset) btnReset.addEventListener("click", handleReset);
if (document.getElementById("btnResetPassAlt")) {
    document.getElementById("btnResetPassAlt").addEventListener("click", handleReset);
}

if (btnAccLogout) {
    btnAccLogout.addEventListener("click", () => {
        // If Firebase not available, just hide the overlay
        if (authAvailable) auth.signOut();
        window.hideAuthOverlay?.();
    });
}

// Handle form submit (Enter key support)
if (authForm) {
    authForm.addEventListener("submit", (e) => {
        e.preventDefault();
        handleAuth();
    });
}

// ── Auth Observer ─────────────────────────────────────────────────────────

// Only set up observer if Firebase is available
if (authAvailable) {
    auth.onAuthStateChanged(async (user) => {
        if (user) {
            window.hideAuthOverlay?.();

            if (isDashboardPage) {
                document.body?.classList.remove("dashboard-auth-pending");
            }

            window.dispatchEvent(new CustomEvent("user-ready", {
                detail: {
                    uid: user.uid,
                    email: user.email,
                    displayName: user.displayName || "",
                    creationTime: user.metadata?.creationTime || null,
                    lastSignInTime: user.metadata?.lastSignInTime || null
                }
            }));

            if (isPublicPage && isAuthRoute()) {
                const nextPath = getPostAuthPath();
                if (typeof window.resolvePublicPostAuthPath === "function") {
                    try {
                        const resolvedPath = await window.resolvePublicPostAuthPath(user, nextPath);
                        window.location.replace(resolvedPath || nextPath);
                        return;
                    } catch (err) {
                        console.warn("Membership redirect fallback:", err);
                    }
                }
                window.location.replace(nextPath);
            }
        } else {
            window.dispatchEvent(new CustomEvent("user-logout"));

            if (isDashboardPage) {
                document.body?.classList.add("dashboard-auth-pending");
                setAuthScrollLock(true);
                const nextPath = sanitizeNextPath(`${window.location.pathname || "/dashboard"}${window.location.search || ""}`);
                window.location.replace(`/login?next=${encodeURIComponent(nextPath)}`);
                return;
            }

            setAuthMode(true);
            if (window.location.pathname === "/signup") {
                setAuthMode(false);
            }

            if (isAuthRoute()) {
                window.showAuthOverlay(window.location.pathname !== "/signup");
            } else {
                window.hideAuthOverlay?.();
            }
        }
    });
}

// Fallback: if Firebase not available, just hide overlay on auth route change
if (!authAvailable && isPublicPage && isAuthRoute()) {
    if (window.location.pathname === "/signup") {
        setAuthMode(false);
    }
    window.showAuthOverlay(window.location.pathname !== "/signup");
}

// Initial mode set (safe even if Firebase not available)
setAuthMode(true);

if (isPublicPage && isAuthRoute()) {
    if (window.location.pathname === "/signup") {
        setAuthMode(false);
    }
    window.showAuthOverlay(window.location.pathname !== "/signup");
}