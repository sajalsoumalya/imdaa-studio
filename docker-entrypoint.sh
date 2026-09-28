#!/bin/bash
# Entrypoint for netcdf-studio container
# Ensures proper permissions on mounted volumes before starting the app

set -e

echo "[ENTRYPOINT] Starting NetCDF Studio..."

# Ensure storage directory exists and has correct permissions
STORAGE_DIR="/app/app/storage"

if [ -d "$STORAGE_DIR" ]; then
    echo "[ENTRYPOINT] Ensuring storage directory permissions..."

    # Create subdirectories if they don't exist
    mkdir -p "$STORAGE_DIR/settings"
    mkdir -p "$STORAGE_DIR/users"
    mkdir -p "$STORAGE_DIR/global"
    mkdir -p "$STORAGE_DIR/tmp"
    mkdir -p "$STORAGE_DIR/db-backups"

    # Set ownership to appuser (UID 1001) and appuser group
    chown -R appuser:appuser "$STORAGE_DIR" 2>/dev/null || chown -R 1001:1001 "$STORAGE_DIR" 2>/dev/null || true

    # Set permissions to allow read/write for all
    chmod -R 775 "$STORAGE_DIR" 2>/dev/null || chmod -R u+rwx,g+rwx,o+rx "$STORAGE_DIR" 2>/dev/null || true

    echo "[ENTRYPOINT] Storage directory ready: $(ls -la "$STORAGE_DIR")"
else
    echo "[ENTRYPOINT] WARNING: Storage directory not found at $STORAGE_DIR"
fi

echo "[ENTRYPOINT] Starting application..."
echo "[DEBUG] About to execute node /app/app/server.js"

exec node "/app/app/server.js" "$@"
