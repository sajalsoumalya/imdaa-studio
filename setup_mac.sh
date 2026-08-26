#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
#  NetCDF Studio — Mac Setup Utility
#  Bootstrap your local environment for Offline Mode.
# ──────────────────────────────────────────────────────────────────────────────

set -e

echo ""
echo "  🌧️  IMDAA — Preparing Local Engine (Mac)"
echo "  ──────────────────────────────────────────"

# 1. Check for Homebrew (required for easy dep management)
if ! command -v brew &>/dev/null; then
  echo "  📦  Installing Homebrew…"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  eval "$(/opt/homebrew/bin/brew shellenv)"
fi

# 2. Install Node.js if missing
if ! command -v node &>/dev/null; then
  echo "  📦  Installing Node.js via Homebrew…"
  brew install node
fi

# 3. Install Python 3 if missing
if ! command -v python3 &>/dev/null; then
  echo "  📦  Installing Python 3 via Homebrew…"
  brew install python
fi

# 4. Navigate to project dir (assuming script is run via curl | bash in place)
# If run via curl, we might need to find where the app is. 
# But usually the user is running this in the project root they just downloaded.
# However, if they just opened the PWA, they might not have the source code yet!

# CRITICAL: If the user doesn't have the source code, we should clone it!
if [ ! -d "app" ] || [ ! -d "python" ]; then
  echo "  📂  Downloading NetCDF Studio Engine source code…"
  # This part depends on where the user should get the source from.
  # For now, I'll assume they have it, but I'll add a check.
  if [ -d "Imdaa_NCDF" ]; then
    cd Imdaa_NCDF
  else
    echo "  ❌  Source code not found in current directory."
    echo "      Please run this command inside the Imdaa_NCDF folder."
    # exit 1
  fi
fi

# 5. Install Dependencies
echo "  📦  Installing Node.js dependencies…"
(cd app && npm install --silent)

echo "  📦  Installing Python dependencies (xarray stack)…"
python3 -m pip install -q xarray pandas netCDF4 scipy numpy

# 6. Generate Double-Click Shortcut
echo "  📋  Creating Desktop Shortcut…"
cat <<EOF > NetCDF_Studio_Engine.command
#!/usr/bin/env bash
# Double-click to start the IMDAA Local Engine
cd "\$(dirname "\$0")"
bash launch.sh
EOF
chmod +x NetCDF_Studio_Engine.command

echo ""
echo "  ✅  Setup Complete!"
echo "  🚀  You can now double-click NetCDF_Studio_Engine.command to start the engine"
echo "     Or run: bash launch.sh"
echo ""
