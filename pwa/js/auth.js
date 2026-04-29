/**
 * IMDAA PWA - Authentication Module (Firebase)
 * ===========================================
 * Handles Email/Password Auth, Password Reset, and session state.
 */

// Initialize Firebase
if (!firebase.apps.length) {
    firebase.initializeApp(window.firebaseConfig);
}

const auth      = firebase.auth();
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

let isLoginMode = true;

// ── Auth Logic ────────────────────────────────────────────────────────────

function setAuthMode(nextIsLoginMode) {
    isLoginMode = nextIsLoginMode;
    authCard?.classList.toggle("signup-mode", !isLoginMode);
    authPassConfirm?.classList.toggle("hidden", isLoginMode);
    if (authPass) {
        authPass.autocomplete = isLoginMode ? "current-password" : "new-password";
    }
    if (authPassConfirm) {
        authPassConfirm.required = !isLoginMode;
        if (isLoginMode) authPassConfirm.value = "";
    }

    authTitle.textContent = isLoginMode ? "Access IMDAA Studio" : "Create Your Account";
    authSub.textContent = isLoginMode
        ? "IMDAA archives to processed CSV, research-ready data, and data mapping workflows."
        : "Create your account first. We will guide you through the required IMDAA Studio setup right after sign in.";
    btnAction.textContent = isLoginMode ? "Sign In" : "Create Account";
    toggleTxt.textContent = isLoginMode ? "Need an account?" : "Already have access?";
    btnToggle.textContent = isLoginMode ? "Create Account" : "Sign In";
    authPass.placeholder = isLoginMode ? "Password" : "Create Password";
    if (authPassConfirm) {
        authPassConfirm.placeholder = "Confirm Password";
    }
}

window.showAuthOverlay = (forceLogin = false) => {
    if (forceLogin) {
        setAuthMode(true);
    }
    authModal.classList.add("show");
};

const handleAuth = async () => {
    const email = authEmail.value.trim();
    const pass  = authPass.value.trim();

    if (!email || !pass) return toast("Please enter email and password.", "warn");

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
            toast("Account created. Complete the setup wizard to unlock IMDAA Studio.", "success");
        }
    } catch (err) {
        toast(err.message, "error");
    } finally {
        btnAction.disabled = false;
        btnAction.textContent = originalText;
    }
};

// Toggle between Login/Signup
btnToggle.addEventListener("click", (e) => {
    e.preventDefault();
    setAuthMode(!isLoginMode);
});

// Password Reset

const handleReset = async (e) => {
    if (e) e.preventDefault();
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
    btnAccLogout.addEventListener("click", () => auth.signOut());
}

// Handle form submit (Enter key support)
document.getElementById("authForm").addEventListener("submit", (e) => {
    e.preventDefault();
    handleAuth();
});

// ── Auth Observer ─────────────────────────────────────────────────────────

auth.onAuthStateChanged((user) => {
    if (user) {
        // Logged In
        authModal.classList.remove("show");
        
        // Broadcast user state
        window.dispatchEvent(new CustomEvent("user-ready", {
            detail: {
                uid: user.uid,
                email: user.email,
                displayName: user.displayName || "",
                creationTime: user.metadata?.creationTime || null,
                lastSignInTime: user.metadata?.lastSignInTime || null
            }
        }));
    } else {
        // Logged Out
        setAuthMode(true);
        authModal.classList.add("show");
        window.dispatchEvent(new CustomEvent("user-logout"));
    }
});

setAuthMode(true);
