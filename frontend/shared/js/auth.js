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
    const relativePath = sanitizeNextPath(params.get("next"));
    const host = window.location.hostname;
    const isLocalDev = host === "localhost" || host === "127.0.0.1" || host.endsWith(".local");
    // On root domain (not app.*, not localhost), redirect to app subdomain
    if (!isLocalDev && !host.startsWith("app.") && !host.startsWith("admin.")) {
        return `${window.location.protocol}//app.${host}${relativePath}`;
    }
    return relativePath;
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
if (document.getElementById("btnResetPassView")) {
    document.getElementById("btnResetPassView").addEventListener("click", handleReset);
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

// ── Google Sign-In ──────────────────────────────────────────────────────────

const GOOGLE_BTN_INNER = `<svg width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M17.64 9.2a10.3 10.3 0 0 0-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62z" fill="#4285f4"/><path d="M9 18a8.6 8.6 0 0 0 5.96-2.18l-2.92-2.26a5.43 5.43 0 0 1-8.07-2.85H.96v2.33A9 9 0 0 0 9 18z" fill="#34a853"/><path d="M3.97 10.71A5.4 5.4 0 0 1 3.68 9a5.4 5.4 0 0 1 .29-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.04l3.01-2.33z" fill="#fbbc05"/><path d="M9 3.58a4.86 4.86 0 0 1 3.44 1.35l2.58-2.58A8.64 8.64 0 0 0 9 0 9 9 0 0 0 .96 4.96L3.97 7.3A5.36 5.36 0 0 1 9 3.58z" fill="#ea4335"/></svg> Sign in with Google`;

const btnGoogleSignIn = document.getElementById("btnGoogleSignIn");

async function handleGoogleSignIn() {
    if (!authAvailable) {
        toast("Firebase authentication is not available on this page.", "info");
        return;
    }
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });

    if (btnGoogleSignIn) {
        btnGoogleSignIn.disabled = true;
        btnGoogleSignIn.innerHTML = '<span class="spinner"></span> Signing in…';
    }
    try {
        const result = await auth.signInWithPopup(provider);
        if (result && result.user) {
            try { sessionStorage.setItem("gee_auto_connect", "1"); } catch { /* ignore */ }
        }
    } catch (err) {
        console.error("[Google Sign-In]", err.code, err.message, err);
        if (err.code === "auth/popup-blocked") {
            // Fallback to redirect-based sign-in when popups are blocked
            try { sessionStorage.setItem("gee_auto_connect", "1"); } catch { /* ignore */ }
            auth.signInWithRedirect(provider);
            return;
        } else if (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request") {
            // User closed the popup — silent, no toast
        } else if (err.code === "auth/account-exists-with-different-credential") {
            toast(
                "This Google email is linked to a password account. Sign in with your password first, then link Google from Account Settings.",
                "error"
            );
        } else if (err.code === "auth/unauthorized-domain") {
            toast(
                "Google Sign-In is not authorized for this domain. Please contact the administrator.",
                "error"
            );
        } else {
            toast(err.message || `Google sign-in failed (${err.code || "unknown"}).`, "error");
        }
        if (btnGoogleSignIn) {
            btnGoogleSignIn.disabled = false;
            btnGoogleSignIn.innerHTML = GOOGLE_BTN_INNER;
        }
    }
}

if (btnGoogleSignIn) {
    btnGoogleSignIn.addEventListener("click", handleGoogleSignIn);
}

// Expose for use from dashboard "Link Google Account" button
window.handleGoogleSignIn = handleGoogleSignIn;

// ── Handle redirect sign-in result (fallback when popups blocked) ─────────
if (authAvailable) {
    auth.getRedirectResult().catch((err) => {
        if (err.code && err.code !== "auth/redirect-cancelled-by-user") {
            console.error("[Google Redirect]", err.code, err.message);
        }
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
                const host = window.location.hostname;
                // The login page lives on the ROOT domain. On app.* the server serves
                // the dashboard shell for every path (incl. /login), so redirecting to
                // /login on this same host reloads this dashboard page → infinite loop.
                // Send logged-out app.* users to the root-domain login; getPostAuthPath
                // then brings them back to app.* after a successful sign-in.
                if (host.startsWith("app.")) {
                    const rootHost = host.slice(4);
                    window.location.replace(`${window.location.protocol}//${rootHost}/login?next=${encodeURIComponent(nextPath)}`);
                } else {
                    window.location.replace(`/login?next=${encodeURIComponent(nextPath)}`);
                }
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