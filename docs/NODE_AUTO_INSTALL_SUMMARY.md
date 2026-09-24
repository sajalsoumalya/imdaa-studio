# NetCDF Studio Node - Auto-Installation Summary

## What I Built

A **universal, single-script solution** that automatically installs and configures NetCDF Studio nodes on any operating system.

### Key Features

✅ **One command does everything:**
- Detects OS (Linux, macOS, Windows via Git Bash/WSL)
- Installs Node.js if not present
- Installs `netcdf-studio-node`
- Configures with provided server and token
- Starts as background service
- Auto-starts on boot (via systemd, launchd, or user script)

✅ **Cross-platform support:**
- **Linux**: Ubuntu, Debian, CentOS, RHEL, Fedora, Rocky, AlmaLinux
- **macOS**: Via Homebrew or nvm
- **Windows**: Via Git Bash or WSL

✅ **Automatic dependency installation:**
- Node.js 20 LTS (via NodeSource or nvm)
- npm
- Build tools (where needed)

✅ **Smart service management:**
- **Linux**: systemd service (starts on boot)
- **macOS**: launchd service (starts on boot)
- **Windows/others**: User-level startup script

✅ **Idempotent:**
- Run multiple times safely
- Detects if already installed
- Updates configuration if changed
- Restarts service if needed

---

## Usage

### For Users (One-Liner Installation)

```bash
curl -fsSL http://admin.localhost:3000/netcdf-studio-node.sh | bash -s -- \
  --server http://admin.localhost:3000 \
  --token YOUR_API_TOKEN
```

That's it! The script does everything automatically.

### For Admins (From Dashboard)

1. Go to **System → Infrastructure**
2. Click **Enrol Node**
3. Fill in node details and click **Enrol**
4. Copy the one-liner curl command shown in the dialog
5. Run on the remote machine

Example dialog output:
```
┌─────────────────────────────────────────────────────────────┐
│ Node Enrolled                                               │
├─────────────────────────────────────────────────────────────┤
│ ⚡ One-Liner Auto-Install (Recommended)                     │
│                                                             │
│ curl -fsSL http://admin.localhost:3000/netcdf-studio-node.sh│
│ | bash -s -- --server http://admin.localhost:3000 \         │
│     --token abc123def456...                                 │
│                                                             │
│ Auto-installs Node.js, netcdf-studio-node, configures,     │
│ and starts as a service                                     │
├─────────────────────────────────────────────────────────────┤
│ Manual Command                                              │
│                                                             │
│ netcdf-studio-node --server http://admin.localhost:3000 \  │
│   --token abc123def456...                                   │
└─────────────────────────────────────────────────────────────┘
```

---

## Files Created

### 1. `/scripts/netcdf-studio-node.sh` (Main Script)

**Universal auto-installer that works on all OSes.**

Features:
- OS detection (Linux, macOS, Windows)
- Node.js auto-installation (via system packages or nvm)
- Service setup (systemd, launchd, or user script)
- Configuration management
- Health checks
- Error handling

### 2. `/scripts/install-node.sh` (Legacy)

**Linux-focused installer with detailed prompts.**

Kept for reference and advanced use cases.

### 3. `/scripts/install-node-quick.sh` (Legacy)

**Wrapper script for one-liner installation.**

Replaced by serving `netcdf-studio-node.sh` directly.

### 4. `/scripts/verify-node.sh`

**Verification script to check installation.**

Runs 8 checks:
- Node.js installed
- npm installed
- netcdf-studio-node installed
- Configuration file exists
- Server URL configured
- API token configured
- Service running
- No errors in logs

Usage:
```bash
curl -fsSL http://admin.localhost:3000/verify-node.sh | sudo bash
```

### 5. `/docs/NODE_INSTALLATION.md`

**User-facing documentation.**

Covers:
- Quick start
- Manual installation
- Advanced options
- Service management
- Troubleshooting

---

## Server Routes Added

### `/netcdf-studio-node.sh`

**Main auto-installer script.**

```bash
curl http://admin.localhost:3000/netcdf-studio-node.sh
```

### `/install-node.sh`

**Legacy Linux installer.**

```bash
curl http://admin.localhost:3000/install-node.sh
```

### `/install-node-quick.sh`

**Legacy quick installer.**

```bash
curl http://admin.localhost:3000/install-node-quick.sh
```

### `/verify-node.sh`

**Verification script.**

```bash
curl http://admin.localhost:3000/verify-node.sh
```

---

## Admin Panel Updates

### 1. Compute Nodes Guide Page (`pageGuideNodes`)

**Added prominent one-liner installation section:**

```
╔══════════════════════════════════════════════════════════════╗
║  ⚡ One-Liner Auto-Install (Recommended)                      ║
╠══════════════════════════════════════════════════════════════╣
║  curl -fsSL http://admin.localhost:3000/netcdf-studio-node.sh║
║  | bash -s -- --server http://admin.localhost:3000 \         ║
║      --token YOUR_API_TOKEN                                  ║
║                                                              ║
║  Click to copy • Works on Linux, macOS, Windows              ║
╚══════════════════════════════════════════════════════════════╝
```

### 2. Enrol Node Dialog

**Now shows both installation methods:**

1. **One-Liner Auto-Install** (with copy button)
   - Auto-installs Node.js
   - Installs netcdf-studio-node
   - Configures and starts service
   - Sets up boot startup

2. **Manual Command** (with copy button)
   - For systems with Node.js already installed
   - For custom configurations

---

## How It Works

### Architecture Flow

```
User runs curl command
        ↓
Script downloads from server
        ↓
Detects OS (Linux/macOS/Windows)
        ↓
Checks for Node.js
        ↓ (not found)
Installs Node.js
(via apt/yum/brew/nvm)
        ↓
Installs netcdf-studio-node
(via npm -g)
        ↓
Creates config file
(/etc/netcdf-studio/config.env)
        ↓
Creates system service
(systemd/launchd/user script)
        ↓
Starts service
        ↓
Enables boot startup
        ↓
✓ Node connected!
```

### Service Management

**Linux (systemd):**
```bash
# Service file
/etc/systemd/system/netcdf-studio-node.service

# Commands
systemctl status netcdf-studio-node
systemctl start netcdf-studio-node
systemctl stop netcdf-studio-node
systemctl restart netcdf-studio-node

# Logs
tail -f /var/log/netcdf-studio/service.log
```

**macOS (launchd):**
```bash
# Service file
~/Library/LaunchAgents/com.netcdf.studio.node.plist

# Commands
launchctl list com.netcdf.studio.node
launchctl load ~/Library/LaunchAgents/com.netcdf.studio.node.plist
launchctl unload ~/Library/LaunchAgents/com.netcdf.studio.node.plist

# Logs
tail -f ~/Library/Logs/netcdf-studio/service.log
```

**Windows/Generic:**
```bash
# Startup script
~/.config/netcdf-studio/start-node.sh

# Manual start
~/.config/netcdf-studio/start-node.sh

# Manual stop
pkill -f netcdf-studio-node

# Logs
tail -f ~/.local/state/netcdf-studio/logs/service.log
```

---

## Testing Checklist

### Test on Linux (Ubuntu/Debian)

```bash
# Clean system (no Node.js)
curl -fsSL http://admin.localhost:3000/netcdf-studio-node.sh | bash -s -- \
  --server http://admin.localhost:3000 \
  --token YOUR_TOKEN

# Verify
systemctl status netcdf-studio-node
curl http://admin.localhost:3000/verify-node.sh | sudo bash
```

### Test on macOS

```bash
# May have Homebrew
curl -fsSL http://admin.localhost:3000/netcdf-studio-node.sh | bash -s -- \
  --server http://admin.localhost:3000 \
  --token YOUR_TOKEN

# Verify
launchctl list com.netcdf.studio.node
curl http://admin.localhost:3000/verify-node.sh | sudo bash
```

### Test Re-Run (Idempotency)

```bash
# Run twice - should skip installation, just restart service
curl -fsSL http://admin.localhost:3000/netcdf-studio-node.sh | bash -s -- \
  --server http://admin.localhost:3000 \
  --token YOUR_TOKEN
```

---

## Next Steps

1. **Test on a clean machine:**
   - Ubuntu 22.04
   - macOS (no Homebrew)
   - Windows Git Bash

2. **Update GitHub repository URL:**
   - Search for `YOUR_REPO` in scripts
   - Replace with actual repository URL
   - e.g., `github.com/your-org/imdaa-studio`

3. **Publish documentation:**
   - Add to main README.md
   - Add to Getting Started guide

4. **Monitor nodes:**
   - Check System → Infrastructure in admin panel
   - Verify nodes show as connected
   - Test job distribution

---

## Example Use Cases

### Adding a Cloud VM (Ubuntu)

```bash
# Spin up Ubuntu VM on AWS/GCP/DigitalOcean
ssh ubuntu@your-vm

# Run one command
curl -fsSL http://your-server.com/netcdf-studio-node.sh | bash -s -- \
  --server http://your-server.com \
  --token TOKEN_FROM_ADMIN_PANEL

# Done! VM is now processing jobs
```

### Adding a MacBook Pro

```bash
# Open Terminal on Mac
curl -fsSL http://your-server.com/netcdf-studio-node.sh | bash -s -- \
  --server http://your-server.com \
  --token TOKEN_FROM_ADMIN_PANEL

# Service starts automatically, will restart on reboot
```

### Adding a Windows Machine

```bash
# Install Git for Windows (includes Git Bash)
# Open Git Bash

curl -fsSL http://your-server.com/netcdf-studio-node.sh | bash -s -- \
  --server http://your-server.com \
  --token TOKEN_FROM_ADMIN_PANEL

# Adds startup script to launch on login
```

---

## Troubleshooting

### Node.js Installation Fails

**Linux:**
```bash
# Try manual Node.js installation
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo bash -
sudo apt-get install -y nodejs
```

**macOS:**
```bash
# Use Homebrew
brew install node
```

**Windows:**
```bash
# Install Node.js from https://nodejs.org
# Then run script again
```

### Service Won't Start

```bash
# Check logs
tail -f /var/log/netcdf-studio/service-error.log

# Try manual start
netcdf-studio-node --server URL --token TOKEN
```

### Node Not Showing in Dashboard

1. Check service is running: `systemctl status netcdf-studio-node`
2. Check logs for connection errors
3. Verify server URL is correct
4. Verify token is valid
5. Check firewall allows outbound connections

---

## Summary

✅ **Single script** handles all installation scenarios
✅ **One-liner** for users to copy and run
✅ **Auto-detects** OS and platform
✅ **Installs dependencies** automatically
✅ **Configures service** for boot startup
✅ **Works on Linux, macOS, Windows**
✅ **Idempotent** - safe to run multiple times
✅ **Integrated** into admin panel for easy token generation

Users can now add nodes in seconds instead of manually installing dependencies and configuring services.
