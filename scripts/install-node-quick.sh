#!/bin/bash

###################################################################################################
# NetCDF Studio Node - Quick Install Script (One-Liner Friendly)
###################################################################################################
#
# Usage (one-liner for documentation/GitHub):
#   curl -fsSL https://raw.githubusercontent.com/YOUR_REPO/main/scripts/install-node-quick.sh | bash -s -- --server URL --token TOKEN
#
# Example:
#   curl -fsSL https://raw.githubusercontent.com/YOUR_REPO/main/scripts/install-node-quick.sh | bash -s -- --server http://admin.example.com:3000 --token abc123...
#
###################################################################################################

set -e

# Download and execute full installer
SCRIPT_URL="https://raw.githubusercontent.com/YOUR_REPO/main/scripts/install-node.sh"
TEMP_SCRIPT=$(mktemp)

cleanup() {
    rm -f "$TEMP_SCRIPT"
}
trap cleanup EXIT

# Download installer
curl -fsSL "$SCRIPT_URL" -o "$TEMP_SCRIPT"

# Make executable
chmod +x "$TEMP_SCRIPT"

# Execute with same arguments
bash "$TEMP_SCRIPT" "$@"
