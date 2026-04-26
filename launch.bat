@echo off
setlocal
echo.
echo   🌧️  IMDAA Converter | Windows Processing Engine
echo   ──────────────────────────────────────────────

:: Check for Node.js
node -v >nul 2>&1
if %errorlevel% neq 0 (
    echo   📦  Node.js not found. Attempting to install via winget...
    winget install OpenJS.NodeJS.LTS
    echo   ⚠️  Please restart this script after installation completes.
    pause
    exit /b
)
echo   ✅  Node.js installed.

:: Check for Python
python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo   📦  Python not found. Attempting to install via winget...
    winget install Python.Python.3.12
    echo   ⚠️  Please restart this script after installation completes.
    pause
    exit /b
)
echo   ✅  Python installed.

:: Install Node deps
echo   📦  Verifying Node.js libraries...
cd app && npm install --silent && cd ..

:: Install Python deps
echo   📦  Updating Python data stack...
python -m pip install -q xarray pandas netCDF4 scipy numpy

:: Create directories
if not exist "app\uploads" mkdir app\uploads
if not exist "app\outputs" mkdir app\outputs

echo.
echo   🚀  Engine Started
echo   💡  Access the PWA at: http://localhost:3000
echo   💡  Install as PWA to unlock 'Offline Mode' (Local Processing).
echo   ⌛  Press Ctrl+C to stop the engine.
echo.

set MODE=offline
set PYTHON_BIN=python
set PORT=3000

cd app
node server.js
pause
