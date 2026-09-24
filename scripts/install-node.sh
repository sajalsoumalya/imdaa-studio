#!/bin/bash

###################################################################################################
# NetCDF Studio Node - Automated Installation & Configuration Script
###################################################################################################
#
# This script installs and configures netcdf-studio-node as a system service.
# It handles dependencies, installation, configuration, and service setup.
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/YOUR_REPO/main/scripts/install-node.sh | bash -s -- --server URL --token TOKEN
#
# Or download and run:
#   chmod +x install-node.sh
#   ./install-node.sh --server http://admin.example.com:3000 --token YOUR_TOKEN
#
# For unattended installation:
#   ./install-node.sh --server URL --token TOKEN --unattended
#
###################################################################################################

set -e  # Exit on error
set -u  # Exit on undefined variable

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Default values
NETCDF_STUDIO_VERSION="latest"
NODE_MIN_VERSION="18.0.0"
NPM_MIN_VERSION="8.0.0"
CONFIG_DIR="/etc/netcdf-studio"
LOG_DIR="/var/log/netcdf-studio"
SERVICE_NAME="netcdf-studio-node"
UNATTENDED=false
SERVER_URL=""
API_TOKEN=""

# Logging functions
log_info()    { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
log_warn()    { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error()   { echo -e "${RED}[ERROR]${NC} $1"; }

# Error handling
error_exit() {
    log_error "$1"
    exit 1
}

# Check if running as root
check_root() {
    if [[ $EUID -ne 0 ]] && [[ "$UNATTENDED" != "true" ]]; then
        log_warn "This script requires root privileges for system-wide installation."
        log_info "Re-running with sudo..."
        exec sudo bash "$0" "$@"
    fi
}

# Parse command line arguments
parse_args() {
    while [[ $# -gt 0 ]]; do
        case $1 in
            --server)
                SERVER_URL="$2"
                shift 2
                ;;
            --token)
                API_TOKEN="$2"
                shift 2
                ;;
            --version)
                NETCDF_STUDIO_VERSION="$2"
                shift 2
                ;;
            --unattended)
                UNATTENDED=true
                shift
                ;;
            --help)
                show_help
                exit 0
                ;;
            *)
                error_exit "Unknown option: $1\nUse --help for usage information."
                ;;
        esac
    done

    if [[ -z "$SERVER_URL" ]] || [[ -z "$API_TOKEN" ]]; then
        error_exit "Missing required arguments.\nUse: --server URL --token TOKEN\nRun with --help for more information."
    fi
}

show_help() {
    cat << EOF
NetCDF Studio Node - Installation Script

USAGE:
    $0 [OPTIONS]

OPTIONS:
    --server URL       NetCDF Studio server URL (required)
                       Example: http://admin.example.com:3000

    --token TOKEN      API token for authentication (required)
                       Get token from: NetCDF Studio Dashboard → Settings → API Tokens

    --version VERSION  Install specific version (default: latest)

    --unattended       Run without prompts (for automated installation)

    --help             Show this help message

EXAMPLES:
    # Interactive installation
    $0 --server http://admin.example.com:3000 --token abc123...

    # Unattended installation
    $0 --server http://admin.example.com:3000 --token abc123... --unattended

    # Install specific version
    $0 --server http://admin.example.com:3000 --token abc123... --version 2.0.0

EOF
}

# Check operating system
check_os() {
    log_info "Detecting operating system..."

    if [[ -f /etc/os-release ]]; then
        . /etc/os-release
        OS=$ID
        OS_VERSION=$VERSION_ID
        log_info "Detected: $PRETTY_NAME"
    elif [[ -f /etc/redhat-release ]]; then
        OS="rhel"
        log_info "Detected: Red Hat / CentOS"
    else
        OS="unknown"
        log_warn "Unable to detect OS. Using generic installation method."
    fi
}

# Install system dependencies
install_dependencies() {
    log_info "Installing system dependencies..."

    case $OS in
        ubuntu|debian)
            apt-get update -qq
            apt-get install -y -qq curl wget gnupg2 ca-certificates lsb-release build-essential python3 || {
                error_exit "Failed to install dependencies via apt-get"
            }
            ;;
        rhel|centos|fedora|rocky|almalinux)
            yum install -y -q curl wget gnupg2 ca-certificates lsb-release gcc-c++ make python3 || {
                error_exit "Failed to install dependencies via yum"
            }
            ;;
        *)
            log_warn "Unknown OS. Assuming dependencies are already installed."
            ;;
    esac

    log_success "System dependencies installed"
}

# Install Node.js
install_nodejs() {
    log_info "Checking Node.js installation..."

    if command -v node &> /dev/null; then
        NODE_VERSION=$(node -v | sed 's/v//')
        log_info "Found Node.js version: $NODE_VERSION"

        # Check minimum version
        if [[ $(echo -e "$NODE_MIN_VERSION\n$NODE_VERSION" | sort -V | head -n1) != "$NODE_MIN_VERSION" ]]; then
            log_warn "Node.js version $NODE_VERSION is below minimum required ($NODE_MIN_VERSION)"
            log_info "Upgrading Node.js..."
        else
            log_success "Node.js version is compatible"
            return 0
        fi
    else
        log_info "Node.js not found. Installing..."
    fi

    # Install Node.js 20.x LTS via NodeSource
    case $OS in
        ubuntu|debian)
            curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
                && apt-get install -y -qq nodejs \
                || error_exit "Failed to install Node.js"
            ;;
        rhel|centos|fedora|rocky|almalinux)
            curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - \
                && yum install -y -q nodejs \
                || error_exit "Failed to install Node.js"
            ;;
        *)
            log_warn "Using nvm (Node Version Manager) for generic installation..."
            install_nvm
            ;;
    esac

    # Verify installation
    if command -v node &> /dev/null; then
        log_success "Node.js $(node -v) installed successfully"
    else
        error_exit "Node.js installation failed"
    fi
}

# Install nvm as fallback
install_nvm() {
    log_info "Installing nvm..."
    curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
    export NVM_DIR="$HOME/.nvm"
    [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
    nvm install 20
    nvm use 20
}

# Install netcdf-studio-node
install_netcdf_studio() {
    log_info "Installing netcdf-studio-node (version: $NETCDF_STUDIO_VERSION)..."

    if [[ "$NETCDF_STUDIO_VERSION" == "latest" ]]; then
        npm install -g netcdf-studio-node \
            || error_exit "Failed to install netcdf-studio-node from npm"
    else
        npm install -g "netcdf-studio-node@$NETCDF_STUDIO_VERSION" \
            || error_exit "Failed to install netcdf-studio-node@$NETCDF_STUDIO_VERSION"
    fi

    # Verify installation
    if command -v netcdf-studio-node &> /dev/null; then
        INSTALLED_VERSION=$(netcdf-studio-node --version 2>/dev/null || echo "unknown")
        log_success "netcdf-studio-node $INSTALLED_VERSION installed"
    else
        error_exit "netcdf-studio-node installation verification failed"
    fi
}

# Create configuration
create_config() {
    log_info "Creating configuration..."

    # Create config directory
    mkdir -p "$CONFIG_DIR" || error_exit "Failed to create config directory"
    mkdir -p "$LOG_DIR" || error_exit "Failed to create log directory"

    # Create configuration file
    cat > "$CONFIG_DIR/config.env" << EOF
# NetCDF Studio Node Configuration
# Generated by install-node.sh on $(date)

# Server Connection
NETCDF_STUDIO_SERVER_URL="${SERVER_URL}"
NETCDF_STUDIO_API_TOKEN="${API_TOKEN}"

# Logging
LOG_LEVEL=info
LOG_DIR=${LOG_DIR}

# Performance
MAX_CONCURRENT_JOBS=2
ENABLE_GPU=false
EOF

    # Set permissions
    chmod 600 "$CONFIG_DIR/config.env"
    chown root:root "$CONFIG_DIR/config.env"

    log_success "Configuration created at $CONFIG_DIR/config.env"
}

# Create systemd service
create_systemd_service() {
    log_info "Creating systemd service..."

    cat > /etc/systemd/system/$SERVICE_NAME.service << EOF
[Unit]
Description=NetCDF Studio Node - Distributed Processing Worker
Documentation=https://github.com/YOUR_REPO/netcdf-studio-node
After=network.target network-online.target
Wants=network-online.target

[Service]
Type=simple
User=root
Group=root
Environment="NODE_ENV=production"
EnvironmentFile=$CONFIG_DIR/config.env
ExecStart=/usr/bin/netcdf-studio-node --server \${NETCDF_STUDIO_SERVER_URL} --token \${NETCDF_STUDIO_API_TOKEN}
Restart=on-failure
RestartSec=10
StandardOutput=append:$LOG_DIR/service.log
StandardError=append:$LOG_DIR/service-error.log

# Security hardening
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadOnlyPaths=/
ReadWritePaths=$LOG_DIR $CONFIG_DIR

[Install]
WantedBy=multi-user.target
EOF

    # Reload systemd
    systemctl daemon-reload

    log_success "Systemd service created"
}

# Start and enable service
start_service() {
    log_info "Starting netcdf-studio-node service..."

    # Enable service to start on boot
    systemctl enable $SERVICE_NAME.service

    # Start service
    systemctl start $SERVICE_NAME.service

    # Wait for service to start
    sleep 3

    # Check status
    if systemctl is-active --quiet $SERVICE_NAME.service; then
        log_success "Service started successfully"
        log_info "Status: $(systemctl status $SERVICE_NAME.service --no-pager | head -n 3)"
    else
        log_error "Service failed to start"
        log_info "Checking logs..."
        tail -n 20 "$LOG_DIR/service-error.log" 2>/dev/null || journalctl -u $SERVICE_NAME.service -n 20 --no-pager
        exit 1
    fi
}

# Health check
health_check() {
    log_info "Running health check..."

    sleep 5

    # Check if service is running
    if systemctl is-active --quiet $SERVICE_NAME.service; then
        log_success "Service is running"
    else
        log_error "Service is not running"
        return 1
    fi

    # Check recent logs for errors
    if grep -qi "error\|fatal\|failed" "$LOG_DIR/service.log" 2>/dev/null; then
        log_warn "Found errors in service log:"
        grep -i "error\|fatal\|failed" "$LOG_DIR/service.log" | tail -n 5
    fi

    # Check connection to server
    log_info "Testing connection to $SERVER_URL..."
    if curl -fsS --max-time 10 "$SERVER_URL/api/health" > /dev/null 2>&1; then
        log_success "Connection to server successful"
    else
        log_warn "Unable to reach server health endpoint (this may be normal if not configured)"
    fi

    log_success "Health check completed"
}

# Print summary
print_summary() {
    cat << EOF

${GREEN}╔════════════════════════════════════════════════════════════════╗
║                 Installation Complete!                        ║
╚════════════════════════════════════════════════════════════════╝${NC}

${BLUE}Configuration:${NC}
  Server URL      : $SERVER_URL
  Config File     : $CONFIG_DIR/config.env
  Log Directory   : $LOG_DIR

${BLUE}Service Management:${NC}
  Status          : systemctl status $SERVICE_NAME
  Start           : systemctl start $SERVICE_NAME
  Stop            : systemctl stop $SERVICE_NAME
  Restart         : systemctl restart $SERVICE_NAME
  Logs            : tail -f $LOG_DIR/service.log

${BLUE}Next Steps:${NC}
  1. Verify service is running: systemctl status $SERVICE_NAME
  2. Check logs: tail -f $LOG_DIR/service.log
  3. Monitor in dashboard: $SERVER_URL/admin

${GREEN}Thank you for using NetCDF Studio!${NC}

EOF
}

# Main installation flow
main() {
    clear
    echo -e "${GREEN}╔════════════════════════════════════════════════════════════════╗"
    echo -e "║      NetCDF Studio Node - Installation Script                ║"
    echo -e "╚════════════════════════════════════════════════════════════════╝${NC}"
    echo ""

    # Parse arguments
    parse_args "$@"

    # Run installation steps
    check_root "$@"
    check_os
    install_dependencies
    install_nodejs
    install_netcdf_studio
    create_config
    create_systemd_service
    start_service
    health_check
    print_summary
}

# Run main function
main "$@"
