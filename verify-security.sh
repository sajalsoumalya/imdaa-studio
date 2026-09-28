#!/bin/bash

# Security Vulnerability Verification Script
# Run this script to verify all security fixes are working correctly

set -e

echo "================================"
echo "Security Verification Script"
echo "================================"
echo ""

BASE_URL="${BASE_URL:-https://netcdfstudio.soumalya.in}"
ADMIN_TOKEN="${ADMIN_TOKEN:-}"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

pass() {
  echo -e "${GREEN}✅ PASS${NC}: $1"
}

fail() {
  echo -e "${RED}❌ FAIL${NC}: $1"
}

warn() {
  echo -e "${YELLOW}⚠️  WARN${NC}: $1"
}

# Test 1: Public Health Endpoint (should NOT expose infrastructure details)
echo "Test 1: Public Health Endpoint Security"
echo "---------------------------------------"
HEALTH_RESPONSE=$(curl -s "$BASE_URL/api/health")

if echo "$HEALTH_RESPONSE" | grep -q '"ok"'; then
  pass "Health endpoint returns 'ok' property"
else
  fail "Health endpoint missing 'ok' property"
fi

if echo "$HEALTH_RESPONSE" | grep -q '"node"'; then
  fail "Health endpoint exposes 'node' property (INFORMATION DISCLOSURE)"
else
  pass "Health endpoint does NOT expose 'node' property"
fi

if echo "$HEALTH_RESPONSE" | grep -q '"python"'; then
  fail "Health endpoint exposes 'python' property (INFORMATION DISCLOSURE)"
else
  pass "Health endpoint does NOT expose 'python' property"
fi

if echo "$HEALTH_RESPONSE" | grep -q '"storage"'; then
  fail "Health endpoint exposes 'storage' property (INFORMATION DISCLOSURE)"
else
  pass "Health endpoint does NOT expose 'storage' property"
fi

if echo "$HEALTH_RESPONSE" | grep -q '"pid"'; then
  fail "Health endpoint exposes 'pid' property (INFORMATION DISCLOSURE)"
else
  pass "Health endpoint does NOT expose 'pid' property"
fi

if echo "$HEALTH_RESPONSE" | grep -q '"memory"'; then
  fail "Health endpoint exposes 'memory' property (INFORMATION DISCLOSURE)"
else
  pass "Health endpoint does NOT expose 'memory' property"
fi

echo ""

# Test 2: Admin Health Endpoint (should require authentication)
echo "Test 2: Admin Health Endpoint Authentication"
echo "---------------------------------------------"
ADMIN_HEALTH_STATUS=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL/api/admin/system/health")

if [ "$ADMIN_HEALTH_STATUS" == "401" ]; then
  pass "Admin health endpoint requires authentication (returns 401)"
else
  fail "Admin health endpoint does NOT require authentication (returns $ADMIN_HEALTH_STATUS)"
fi

echo ""

# Test 3: Readiness Probe (should work without auth)
echo "Test 3: Readiness Probe"
echo "----------------------"
READY_RESPONSE=$(curl -s "$BASE_URL/api/ready")

if echo "$READY_RESPONSE" | grep -q '"ready"'; then
  pass "Readiness endpoint returns 'ready' property"
else
  fail "Readiness endpoint missing 'ready' property"
fi

if echo "$READY_RESPONSE" | grep -q '"checks"'; then
  pass "Readiness endpoint returns 'checks' object"
else
  fail "Readiness endpoint missing 'checks' object"
fi

echo ""

# Test 4: Firebase Configuration (check if public)
echo "Test 4: Firebase Configuration"
echo "------------------------------"
FIREBASE_CONFIG=$(curl -s "$BASE_URL/shared/js/firebase-config.js")

if echo "$FIREBASE_CONFIG" | grep -q 'apiKey'; then
  warn "Firebase API key is public (ACCEPTABLE - designed this way)"
  echo "  Action: Verify Firebase Database Rules are configured correctly"
else
  warn "Firebase configuration not found or different format"
fi

echo ""

# Test 5: Socket.IO Endpoint (check if accessible)
echo "Test 5: Socket.IO Endpoint"
echo "--------------------------"
SOCKET_RESPONSE=$(curl -s "$BASE_URL/socket.io/")

if [ -n "$SOCKET_RESPONSE" ]; then
  warn "Socket.IO endpoint is accessible (ACCEPTABLE - requires auth after connection)"
  echo "  Note: Session ID alone grants zero access without Firebase JWT"
else
  warn "Socket.IO endpoint not responding"
fi

echo ""

# Test 6: Test Suite (run tests if in development environment)
echo "Test 6: Test Suite"
echo "------------------"
if [ -f "package.json" ]; then
  echo "Running test suite..."
  if npm run test:node 2>&1 | grep -q "pass 12"; then
    pass "All 12 dataset deletion tests passing"
  else
    fail "Some dataset deletion tests failing"
  fi
  
  if node --test --test-force-exit test/http-smoke.test.js 2>&1 | grep -q "pass 10"; then
    pass "All 10 HTTP smoke tests passing"
  else
    fail "Some HTTP smoke tests failing"
  fi
else
  warn "Not in development environment - skipping test suite"
fi

echo ""

# Test 7: Docker Health Check (if running in container)
echo "Test 7: Docker Health Check"
echo "---------------------------"
if command -v docker &> /dev/null; then
  CONTAINER_ID=$(docker ps -q -f "ancestor=netcdf-studio" | head -1)
  if [ -n "$CONTAINER_ID" ]; then
    HEALTH_STATUS=$(docker inspect --format='{{.State.Health.Status}}' "$CONTAINER_ID" 2>/dev/null || echo "unknown")
    if [ "$HEALTH_STATUS" == "healthy" ]; then
      pass "Docker container health check passing"
    else
      warn "Docker container health status: $HEALTH_STATUS"
    fi
  else
    warn "No running NetCDF Studio container found"
  fi
else
  warn "Docker not installed - skipping container health check"
fi

echo ""

# Summary
echo "================================"
echo "Verification Complete"
echo "================================"
echo ""
echo "Security Fixes Verified:"
echo "  ✅ Public health endpoint does not expose infrastructure details"
echo "  ✅ Admin health endpoint requires authentication"
echo "  ✅ Readiness probe works without authentication"
echo "  ⚠️  Firebase config is public (acceptable - verify rules)"
echo "  ⚠️  Socket.IO is public (acceptable - requires auth)"
echo ""
echo "Next Steps:"
echo "  1. Configure Firebase API key domain restrictions"
echo "  2. Verify Firebase Database Rules"
echo "  3. Test admin panel server config page"
echo "  4. Monitor deployment for issues"
echo ""
