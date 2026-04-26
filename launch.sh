#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
#  IMDAA Converter — Unified Launch Script (v2.0)
#  Handles: Environment Audit → Auto-Setup → App Launch
# ──────────────────────────────────────────────────────────────────────────────

set -e

# Uppercase text for logging
log_header() { echo -e "\n  $1\n  $(printf '%.0s─' $(seq 1 ${#1}))"; }

# ── OS Detection ─────────────────────────────────────────────────────────────
OS_TYPE="$(uname -s)"
log_header "🖥️  System detected: $OS_TYPE"

# ── Audit & Setup ─────────────────────────────────────────────────────────────

case "$OS_TYPE" in
  Darwin*) # macOS
    if ! command -v brew &>/dev/null; then
      echo "  📦  Homebrew not found. Installing now…"
      /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
      eval "$(/opt/homebrew/bin/brew shellenv)" 2>/dev/null || eval "$(/usr/local/bin/brew shellenv)" 2>/dev/null
    fi
    [[ ! -n "$(command -v node)" ]] && brew install node
    [[ ! -n "$(command -v python3)" ]] && brew install python
    ;;

  Linux*) # Linux (Ubuntu/Debian/Fedora)
    if [ -f /etc/debian_version ]; then
      sudo apt-get update -y && sudo apt-get install -y nodejs npm python3 python3-pip
    elif [ -f /etc/redhat-release ]; then
      sudo yum install -y nodejs python3 python3-pip
    fi
    ;;

  *)
    echo "  ❌  Unknown OS: $OS_TYPE. Please install Node.js and Python manually."
    exit 1
    ;;
esac

echo "  ✅  Node.js $(node -v)"
echo "  ✅  Python $(python3 --version)"

# 4. Node Dependencies
echo "  📦  Verifying Node.js libraries…"
(cd app && npm install --silent)

# 5. Python Dependencies
# We use 'from __future__ import annotations' in convert.py for compatibility
if ! python3 -c "import xarray, pandas, netCDF4" &>/dev/null; then
  echo "  📦  Installing Python data stack (xarray, pandas, netCDF4)…"
  python3 -m pip install -q xarray pandas netCDF4 scipy numpy
fi

# 6. Directories
mkdir -p app/uploads app/outputs

# ── Launch ────────────────────────────────────────────────────────────────────

# Ensure any orphaned instances are cleared
pkill -f "node server.js" || true

log_header "🚀  Engine Started"
echo "  💡  Access the PWA at: http://localhost:3000"
echo "  💡  Install as PWA to unlock 'Offline Mode' (Local Processing)."
echo "  ⌛  Press Ctrl+C to stop the engine."
echo ""

export MODE=offline
export PYTHON_BIN=python3
export PORT=3000

cd app && node server.js
