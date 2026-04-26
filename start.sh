#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
#  IMDAA Converter — Quick Start Script
#  Usage:  bash start.sh            → Online mode  (1 GB upload limit)
#          bash start.sh offline    → Offline mode (unlimited, local processing)
# ──────────────────────────────────────────────────────────────────────────────

MODE="${1:-online}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$SCRIPT_DIR/app"
PY_DIR="$SCRIPT_DIR/python"

echo ""
echo "  🌧️  IMDAA Converter | mode: $MODE"
echo "  ──────────────────────────────────────────────"

# ── Find Node.js (NVM, Homebrew, Volta, system) ───────────────────────────
NODE_BIN=""
NPM_BIN=""

# Load nvm if available
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[ -s "$NVM_DIR/nvm.sh" ] && source "$NVM_DIR/nvm.sh" --no-use 2>/dev/null

for candidate in \
  "$(command -v node 2>/dev/null)" \
  "$HOME/.nvm/versions/node/$(ls $HOME/.nvm/versions/node 2>/dev/null | sort -V | tail -1)/bin/node" \
  "/opt/homebrew/bin/node" \
  "/usr/local/bin/node" \
  "$HOME/.volta/bin/node"; do
  if [ -x "$candidate" ]; then
    NODE_BIN="$candidate"
    NPM_BIN="$(dirname "$candidate")/npm"
    break
  fi
done

if [ -z "$NODE_BIN" ]; then
  echo "  ❌  Node.js not found."
  echo "      Install from: https://nodejs.org  (LTS recommended)"
  echo "      Or with Homebrew: brew install node"
  exit 1
fi
echo "  ✅  Node.js $($NODE_BIN --version)   ($NODE_BIN)"

# ── Find Python ───────────────────────────────────────────────────────────
PYTHON_BIN=""
for candidate in python3 python python3.12 python3.11 python3.10 python3.9; do
  if command -v "$candidate" &>/dev/null; then
    PYTHON_BIN="$(command -v $candidate)"
    break
  fi
done

if [ -z "$PYTHON_BIN" ]; then
  echo "  ❌  Python not found. Install Python 3.9+ from https://python.org"
  exit 1
fi
echo "  ✅  Python $($PYTHON_BIN --version)   ($PYTHON_BIN)"

# ── Install Python deps if missing ────────────────────────────────────────
if ! $PYTHON_BIN -c "import xarray, pandas, netCDF4" &>/dev/null; then
  echo "  📦  Installing Python dependencies (xarray, pandas, netCDF4…)"
  $PYTHON_BIN -m pip install -q -r "$PY_DIR/requirements.txt"
  echo "  ✅  Python deps installed."
else
  echo "  ✅  Python deps already installed."
fi

# ── Install Node deps ─────────────────────────────────────────────────────
if [ ! -d "$APP_DIR/node_modules" ]; then
  echo "  📦  Installing Node.js dependencies…"
  (cd "$APP_DIR" && "$NPM_BIN" install --silent)
  echo "  ✅  Node deps installed."
else
  echo "  ✅  Node deps already installed."
fi

# ── Create required directories ───────────────────────────────────────────
mkdir -p "$APP_DIR/uploads" "$APP_DIR/outputs"

# ── Launch ────────────────────────────────────────────────────────────────
echo ""
echo "  🚀  Starting on http://localhost:3000"
echo "  💡  Open: http://localhost:3000"
echo "      Then select '📴 Offline' mode in the UI for local processing."
echo "  ⌛  Ctrl+C to stop."
echo ""

export MODE="$MODE"
export PYTHON_BIN="$PYTHON_BIN"
export PORT=3000

(cd "$APP_DIR" && "$NODE_BIN" server.js)
