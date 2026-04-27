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
const authTitle = document.getElementById("authTitle");
const authSub   = document.getElementById("authSub");
const authEmail = document.getElementById("authEmail");
const authPass  = document.getElementById("authPass");
const btnAction    = document.getElementById("btnAuthAction");
const btnToggle    = document.getElementById("btnToggleAuth");
const btnReset     = document.getElementById("btnResetPass");
const btnAccLogout = document.getElementById("btnAccLogout");
const btnAccReset  = document.getElementById("btnResetPassAlt") || document.getElementById("btnResetPass");
const toggleTxt    = document.getElementById("toggleText");

let isLoginMode = true;

// ── Auth Logic ────────────────────────────────────────────────────────────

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
            await auth.createUserWithEmailAndPassword(email, pass);
            toast("Account created successfully!", "success");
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
    isLoginMode = !isLoginMode;
    authTitle.textContent = isLoginMode ? "Sign In to IMDAA" : "Create Account";
    authSub.textContent   = isLoginMode ? "Access cross-device sync & offline engine" : "Join the global IMDAA community";
    btnAction.textContent = isLoginMode ? "Sign In" : "Sign Up";
    toggleTxt.textContent = isLoginMode ? "New user?" : "Existing user?";
    btnToggle.textContent = isLoginMode ? "Create Account" : "Sign In";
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
        window.dispatchEvent(new CustomEvent("user-ready", { detail: { uid: user.uid, email: user.email } }));
    } else {
        // Logged Out
        authModal.classList.add("show");
        window.dispatchEvent(new CustomEvent("user-logout"));
    }
});
