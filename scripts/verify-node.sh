#!/bin/bash

###################################################################################################
# NetCDF Studio Node - Verification Script
###################################################################################################
#
# Verifies that netcdf-studio-node is correctly installed and configured
#
# Usage: sudo ./verify-node.sh
#
###################################################################################################

set -u

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

PASS=0
FAIL=0
WARN=0

check_pass() { echo -e "${GREEN}✓${NC} $1"; ((PASS++)); }
check_fail() { echo -e "${RED}✗${NC} $1"; ((FAIL++)); }
check_warn() { echo -e "${YELLOW}⚠${NC} $1"; ((WARN++)); }
check_info() { echo -e "${BLUE}ℹ${NC} $1"; }

echo -e "${BLUE}NetCDF Studio Node - Verification${NC}"
echo "=================================="
echo ""

# Check if running as root
if [[ $EUID -ne 0 ]]; then
   check_warn "Not running as root. Some checks may fail."
   echo "   Re-run with sudo for complete verification."
fi

# 1. Check Node.js
echo -e "\n${BLUE}[1/8] Checking Node.js...${NC}"
if command -v node &> /dev/null; then
    NODE_VERSION=$(node -v)
    check_pass "Node.js installed: $NODE_VERSION"
else
    check_fail "Node.js not found"
fi

# 2. Check npm
echo -e "\n${BLUE}[2/8] Checking npm...${NC}"
if command -v npm &> /dev/null; then
    NPM_VERSION=$(npm -v)
    check_pass "npm installed: $NPM_VERSION"
else
    check_fail "npm not found"
fi

# 3. Check netcdf-studio-node binary
echo -e "\n${BLUE}[3/8] Checking netcdf-studio-node...${NC}"
if command -v netcdf-studio-node &> /dev/null; then
    VERSION=$(netcdf-studio-node --version 2>/dev/null || echo "unknown")
    check_pass "netcdf-studio-node installed: v$VERSION"
else
    check_fail "netcdf-studio-node binary not found in PATH"
fi

# 4. Check configuration file
echo -e "\n${BLUE}[4/8] Checking configuration...${NC}"
CONFIG_FILE="/etc/netcdf-studio/config.env"
if [[ -f "$CONFIG_FILE" ]]; then
    check_pass "Configuration file exists: $CONFIG_FILE"

    # Check if server URL is set
    if grep -q "NETCDF_STUDIO_SERVER_URL=" "$CONFIG_FILE" 2>/dev/null; then
        SERVER_URL=$(grep "NETCDF_STUDIO_SERVER_URL=" "$CONFIG_FILE" | cut -d'=' -f2 | tr -d '"')
        if [[ -n "$SERVER_URL" ]]; then
            check_pass "Server URL configured: $SERVER_URL"
        else
            check_fail "Server URL is empty"
        fi
    else
        check_fail "Server URL not found in configuration"
    fi

    # Check if token is set
    if grep -q "NETCDF_STUDIO_API_TOKEN=" "$CONFIG_FILE" 2>/dev/null; then
        TOKEN=$(grep "NETCDF_STUDIO_API_TOKEN=" "$CONFIG_FILE" | cut -d'=' -f2 | tr -d '"')
        if [[ -n "$TOKEN" ]]; then
            check_pass "API token configured (length: ${#TOKEN})"
        else
            check_fail "API token is empty"
        fi
    else
        check_fail "API token not found in configuration"
    fi

    # Check file permissions
    PERMS=$(stat -c "%a" "$CONFIG_FILE" 2>/dev/null || stat -f "%OLp" "$CONFIG_FILE" 2>/dev/null)
    if [[ "$PERMS" == "600" ]]; then
        check_pass "Configuration file permissions are secure (600)"
    else
        check_warn "Configuration file permissions are $PERMS (should be 600)"
    fi
else
    check_fail "Configuration file not found: $CONFIG_FILE"
fi

# 5. Check log directory
echo -e "\n${BLUE}[5/8] Checking log directory...${NC}"
LOG_DIR="/var/log/netcdf-studio"
if [[ -d "$LOG_DIR" ]]; then
    check_pass "Log directory exists: $LOG_DIR"

    # Check if log files exist
    if [[ -f "$LOG_DIR/service.log" ]]; then
        LINES=$(wc -l < "$LOG_DIR/service.log" | tr -d ' ')
        check_pass "Service log exists ($LINES lines)"
    else
        check_info "Service log not found (will be created when service starts)"
    fi
else
    check_fail "Log directory not found: $LOG_DIR"
fi

# 6. Check systemd service
echo -e "\n${BLUE}[6/8] Checking systemd service...${NC}"
SERVICE_NAME="netcdf-studio-node"
SERVICE_FILE="/etc/systemd/system/$SERVICE_NAME.service"

if [[ -f "$SERVICE_FILE" ]]; then
    check_pass "Systemd service file exists"

    if systemctl is-enabled --quiet $SERVICE_NAME.service 2>/dev/null; then
        check_pass "Service is enabled (will start on boot)"
    else
        check_warn "Service is not enabled"
    fi

    if systemctl is-active --quiet $SERVICE_NAME.service 2>/dev/null; then
        check_pass "Service is running"
    else
        check_fail "Service is not running"
    fi
else
    check_fail "Systemd service file not found: $SERVICE_FILE"
fi

# 7. Check server connectivity
echo -e "\n${BLUE}[7/8] Checking server connectivity...${NC}"
if [[ -f "$CONFIG_FILE" ]]; then
    SERVER_URL=$(grep "NETCDF_STUDIO_SERVER_URL=" "$CONFIG_FILE" | cut -d'=' -f2 | tr -d '"')

    if [[ -n "$SERVER_URL" ]]; then
        check_info "Testing connection to $SERVER_URL..."

        if curl -fsS --max-time 10 "$SERVER_URL/api/health" > /dev/null 2>&1; then
            check_pass "Server health check successful"
        elif curl -fsS --max-time 10 "$SERVER_URL/" > /dev/null 2>&1; then
            check_pass "Server is reachable (no health endpoint)"
        else
            check_warn "Cannot reach server at $SERVER_URL"
            check_info "This may be normal if server is on a private network"
        fi
    fi
else
    check_info "Skipping connectivity test (no configuration)"
fi

# 8. Check recent logs for errors
echo -e "\n${BLUE}[8/8] Checking recent logs...${NC}"
if [[ -f "$LOG_DIR/service.log" ]]; then
    ERRORS=$(grep -ci "error\|fatal\|failed" "$LOG_DIR/service.log" 2>/dev/null || echo "0")
    if [[ "$ERRORS" -eq 0 ]]; then
        check_pass "No errors found in logs"
    else
        check_warn "Found $ERRORS error(s) in logs"
        echo ""
        echo "   Recent errors:"
        grep -i "error\|fatal\|failed" "$LOG_DIR/service.log" | tail -n 3 | sed 's/^/   /'
    fi
fi

# Summary
echo -e "\n${BLUE}==================================${NC}"
echo -e "${GREEN}Passed: $PASS${NC}"
echo -e "${RED}Failed: $FAIL${NC}"
echo -e "${YELLOW}Warnings: $WARN${NC}"
echo ""

if [[ $FAIL -eq 0 ]]; then
    echo -e "${GREEN}✓ All critical checks passed!${NC}"
    echo ""
    exit 0
else
    echo -e "${RED}✗ Some checks failed. Review the output above.${NC}"
    echo ""
    exit 1
fi
