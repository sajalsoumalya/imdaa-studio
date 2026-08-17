#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
#  IMDAA Converter — Local Engine Launcher
#  Starts the offline server at http://localhost:3000
# ──────────────────────────────────────────────────────────────────────────────

set -e

# Get the directory where this script is located
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo ""
echo "  🌧️  IMDAA Converter — Starting Local Engine"
echo "  ──────────────────────────────────────────"

# Check for Node.js
if ! command -v node &>/dev/null; then
  echo "  ❌  Node.js not found. Please install Node.js ≥ 18."
  echo "     Visit https://nodejs.org or run setup_mac.sh"
  exit 1
fi

# Check for Python 3
if ! command -v python3 &>/dev/null; then
  echo "  ❌  Python 3 not found. Please install Python ≥ 3.9."
  exit 1
fi

# Check if dependencies are installed
if [ ! -d "app/node_modules" ]; then
  echo "  📦  Installing Node.js dependencies…"
  (cd app && npm install)
fi

if ! python3 -c "import xarray, pandas, netCDF4" &>/dev/null; then
  echo "  📦  Installing Python dependencies…"
  python3 -m pip install -q xarray pandas netCDF4 scipy numpy
fi

# Start the server in offline mode
echo "  🚀  Starting server at http://localhost:3000"
echo "  📱  Open this URL in your browser"
echo "  🛑  Press Ctrl+C to stop"
echo ""

MODE=offline node app/server.js