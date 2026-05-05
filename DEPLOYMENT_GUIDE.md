# 🌧️ IMDAA Converter — Full VPS Deployment Guide
> **Platform**: Oracle Cloud Free Tier (4 CPU / 24 GB RAM)  
> **Control Panel**: [Coolify](https://coolify.io) — Free & Open-Source  
> **Stack**: Node.js · Python · Firebase · SSL via Let's Encrypt

---

## 📋 Table of Contents

1. [Why Coolify?](#1-why-coolify)
2. [Phase 1 — Oracle Cloud VPS Setup](#2-phase-1--oracle-cloud-vps-setup)
3. [Phase 2 — Install Coolify Control Panel](#3-phase-2--install-coolify-control-panel)
4. [Phase 3 — Secure Access & Firewall Rules](#4-phase-3--secure-access--firewall-rules)
5. [Phase 4 — Point a Domain to Your VPS](#5-phase-4--point-a-domain-to-your-vps)
6. [Phase 5 — Set Up SSL (HTTPS)](#6-phase-5--set-up-ssl-https)
7. [Phase 6 — Deploy the IMDAA Application](#7-phase-6--deploy-the-imdaa-application)
8. [Phase 7 — Firebase Configuration for Production](#8-phase-7--firebase-configuration-for-production)
9. [Phase 8 — Final Checks & Go Live](#9-phase-8--final-checks--go-live)
10. [Maintenance & Updates](#10-maintenance--updates)

---

## 1. Why Coolify?

| Feature | Coolify | Alternatives |
|---|---|---|
| **License** | Open-source (Apache 2.0) | HestiaCP, aaPanel |
| **Best for** | Node.js / Docker apps | PHP-heavy stacks |
| **Reverse Proxy** | Traefik (built-in) | Nginx manual config |
| **SSL** | Auto Let's Encrypt | Manual Certbot |
| **GitHub Deploy** | ✅ One-click | ❌ Manual FTP |
| **Resource usage** | ~200 MB RAM | ~100 MB RAM |

**Bottom line**: Coolify is the best modern choice for your Node.js + Python application. It handles everything — SSL, domains, deployment, environment variables — through a clean web UI.

---

## 2. Phase 1 — Oracle Cloud VPS Setup

### Step 1: Create a Compute Instance

1. Log in to [Oracle Cloud Console](https://cloud.oracle.com)
2. Go to **Compute → Instances → Create Instance**
3. Configure:
   - **Name**: `imdaa-server`
   - **Image**: Ubuntu 22.04 LTS (Canonical)
   - **Shape**: `VM.Standard.A1.Flex` (ARM — Free Tier)
     - Click **Edit Shape** → Set **4 OCPUs and 24 GB RAM**
   - **Networking**: Keep defaults (Public IPv4 will be assigned)
   - **SSH Keys**: Upload your SSH public key OR let Oracle generate one (download the `.key` file)
4. Click **Create**

> ⏱️ The instance takes 2-3 minutes to provision.

### Step 2: Get Your Public IP

Once running, note the **Public IP Address** from the instance details page.
```
Example: 140.85.X.X
```

### Step 3: Connect via SSH

```bash
# If using a downloaded key from Oracle:
chmod 400 ~/Downloads/ssh-key.key
ssh -i ~/Downloads/ssh-key.key ubuntu@<YOUR_PUBLIC_IP>
```

### Step 4: Initial Server Hardening

```bash
# Update all packages
sudo apt-get update && sudo apt-get upgrade -y

# Create a non-root user (replace 'deploy' with your preferred username)
sudo adduser deploy
sudo usermod -aG sudo deploy

# Copy SSH keys to new user
sudo rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy

# Switch to the new user for the rest of setup
su - deploy
```

---

## 3. Phase 2 — Install Coolify Control Panel

### Step 1: One-Line Installation

```bash
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash
```

This script automatically installs:
- Docker & Docker Compose
- Coolify application (~200 MB)
- Traefik reverse proxy
- All required dependencies

> ⏱️ Takes approximately **5-10 minutes** depending on network speed.

### Step 2: Access the Coolify Dashboard

Once complete, the terminal will print:

```
Coolify is ready! Access it at: http://<YOUR_IP>:8000
```

Open your browser and go to:
```
http://<YOUR_PUBLIC_IP>:8000
```

### Step 3: Create Your Admin Account

1. The first-run wizard will appear.
2. Enter your **email** and **password** for the Coolify admin account.
3. Click **Register**.

> ⚠️ **IMPORTANT**: This is the control panel password — use a strong, unique password and store it securely.

---

## 4. Phase 3 — Secure Access & Firewall Rules

You must open specific ports in **Oracle Cloud's Security List** AND in the **Ubuntu firewall** (UFW).

### Step A: Oracle Cloud Security Rules

1. In Oracle Console → Go to **Networking → Virtual Cloud Networks**
2. Click your VCN → **Subnets** → your subnet → **Security Lists**
3. Click **Add Ingress Rules** and add the following:

| Rule | Protocol | Source CIDR | Port |
|---|---|---|---|
| SSH | TCP | 0.0.0.0/0 | 22 |
| HTTP | TCP | 0.0.0.0/0 | 80 |
| HTTPS | TCP | 0.0.0.0/0 | 443 |
| Coolify UI | TCP | 0.0.0.0/0 | 8000 |
| App (Dev) | TCP | 0.0.0.0/0 | 3000 |

> 🔒 After setup is fully done, you should restrict port `8000` to only your home IP for security.

### Step B: Ubuntu UFW Firewall

```bash
# Enable UFW
sudo ufw allow 22/tcp       # SSH (CRITICAL - do this first!)
sudo ufw allow 80/tcp       # HTTP
sudo ufw allow 443/tcp      # HTTPS
sudo ufw allow 8000/tcp     # Coolify UI
sudo ufw allow 3000/tcp     # App (temporary)
sudo ufw enable

# Verify
sudo ufw status
```

### Step C: Fix Oracle's Internal Firewall (iptables)

Oracle Cloud adds its own iptables rules that block ports even after UFW changes. Run this to clear them:

```bash
sudo iptables -F INPUT
sudo iptables -F FORWARD
sudo iptables -P INPUT ACCEPT
sudo iptables -P FORWARD ACCEPT

# Make iptables changes persist across reboots
sudo apt-get install -y iptables-persistent
sudo netfilter-persistent save
```

---

## 5. Phase 4 — Point a Domain to Your VPS

You need a domain name to get free SSL. Options:
- **Buy**: Namecheap, Cloudflare, GoDaddy (~$10/year for `.com`)
- **Free**: [Freenom](https://freenom.com) for `.tk`, `.ml` domains
- **Free Subdomain**: [Duck DNS](https://duckdns.org) for `your-app.duckdns.org`

### Using DuckDNS (Recommended for free)

1. Go to [duckdns.org](https://duckdns.org) and sign in with Google.
2. Create a subdomain, e.g. `imdaa-converter.duckdns.org`
3. Enter your **Oracle Cloud Public IP** in the IP field and click **Update IP**.

That's it! Your domain now points to your VPS.

### Using Your Own Domain (Cloudflare — Recommended)

1. Sign up at [Cloudflare](https://cloudflare.com) (free plan).
2. Add your domain.
3. Go to **DNS → Records → Add Record**:
   ```
   Type: A
   Name: @          (for root domain)
   Name: imdaa      (for imdaa.yourdomain.com)
   Name: admin      (for admin.yourdomain.com)
   IPv4: <YOUR_PUBLIC_IP>
   Proxy: DNS only (grey cloud) ← Important for SSL
   TTL: Auto
   ```
4. Update your domain's nameservers at your registrar to Cloudflare's nameservers.

> ⏱️ DNS propagation takes 5 minutes – 24 hours.

---

## 6. Phase 5 — Set Up SSL (HTTPS)

This is handled automatically by Coolify. No manual Certbot needed!

### In the Coolify Dashboard:

1. Go to **Settings → Configuration**
2. Scroll to **Let's Encrypt Email**
3. Enter your email address. Click Save.
4. Coolify will automatically issue SSL certificates for any domain you configure on your applications.

### For this project

- Point both the public app domain and the admin subdomain to the same server IP.
- Keep Cloudflare on `DNS only` while the first certificate is being issued.
- The Docker Compose stack expects:
  - `${APP_DOMAIN}` for the main site
  - `${ADMIN_DOMAIN}` for the admin site
  - `${TRAEFIK_CERTRESOLVER}` only if your Coolify Traefik resolver is named something other than `letsencrypt`

---

## 7. Phase 6 — Deploy the IMDAA Application

### Step 1: Push Your Code to GitHub

```bash
# On your LOCAL machine (Mac)
cd /Users/soumalya/Documents/Imdaa_NCDF

# Initialize git if not already done
git init
git add .

# Create a .gitignore FIRST to protect secrets
cat > .gitignore << 'EOF'
app/node_modules/
app/uploads/
app/outputs/
app/firebase-service-key.json
pwa/js/firebase-config.js
*.env
.DS_Store
EOF

git add .
git commit -m "feat: IMDAA Converter v2.4 — Production Build"

# Create a repo on GitHub and push
git remote add origin https://github.com/YOUR_USERNAME/imdaa-converter.git
git push -u origin main
```

> ⚠️ **CRITICAL**: Never commit `firebase-service-key.json` or `firebase-config.js`. Add them as environment variables in Coolify instead.

### Step 2: Create the Dockerfile

Create `/Users/soumalya/Documents/Imdaa_NCDF/Dockerfile` in your **project root**:

```dockerfile
# ── Stage 1: Python + Node.js Base ───────────────────────────────────────────
FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive
ENV NODE_VERSION=20

# Install system dependencies
RUN apt-get update && apt-get install -y \
    curl \
    python3 \
    python3-pip \
    && curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | bash - \
    && apt-get install -y nodejs \
    && apt-get clean

# Install Python data stack
RUN pip3 install --no-cache-dir \
    xarray pandas netCDF4 scipy numpy

# ── App Setup ─────────────────────────────────────────────────────────────────
WORKDIR /app

# Install Node dependencies
COPY app/package*.json ./app/
RUN cd app && npm install --production

# Copy application code
COPY app/ ./app/
COPY pwa/ ./pwa/
COPY python/ ./python/

# Create required directories
RUN mkdir -p app/uploads app/outputs

# ── Runtime ───────────────────────────────────────────────────────────────────
ENV PORT=3000
ENV MODE=online
ENV PYTHON_BIN=python3

EXPOSE 3000

CMD ["node", "app/server.js"]
```

### Step 3: Connect GitHub to Coolify

1. In Coolify Dashboard → **Sources → GitHub**
2. Click **Connect GitHub** → Authorize Coolify
3. Select your repository (`imdaa-converter`)

### Step 4: Create a New Application in Coolify

1. In Coolify Dashboard → **Projects → New Project** → Name it `IMDAA`
2. Inside the project → **New Resource → Application**
3. Select **GitHub** as source
4. Choose your repository → Branch: `main`
5. **Build Pack**: Select **Dockerfile** (Coolify will auto-detect your Dockerfile)

### Step 5: Configure Application Settings

In the Coolify app settings page:

**General:**
```
Name: imdaa-converter
Port: 3000
```

**Domains:**
```
https://imdaa.yourdomain.com
```
Enable **Force HTTPS** ✓  
Enable **Generate SSL Certificate** ✓

**Environment Variables** (click + Add Variable for each):
```
MODE          = online
PORT          = 3000
PYTHON_BIN    = python3
ADMIN_KEY     = [generate a strong random string]
```

### Step 6: Add Firebase Service Account as Secret File

In Coolify → App → **Storage → Add Storage (File)**:
```
Mount Path : /app/app/firebase-service-key.json
Content    : [Paste the full JSON content of your firebase-service-key.json]
```

Also add your `firebase-config.js` content as environment variable OR as a secret file:
```
Mount Path: /app/pwa/js/firebase-config.js
Content:    [Paste full file content]
```

### Step 7: Deploy!

Click the big **Deploy** button. Coolify will:
1. Pull your code from GitHub
2. Build the Docker image (~3-5 minutes)
3. Start the container
4. Configure Traefik reverse proxy with your domain
5. Issue SSL certificate from Let's Encrypt

Watch the **Build Logs** in real-time. You'll see:
```
✅ Build successful
✅ Container started
✅ SSL certificate issued
🚀 Application is live!
```

---

## 8. Phase 7 — Firebase Configuration for Production

### Update Firebase Security Rules

In [Firebase Console](https://console.firebase.google.com) → **Realtime Database → Rules**:

```json
{
  "rules": {
    "jobs": {
      "$uid": {
        ".read": "$uid === auth.uid",
        ".write": "$uid === auth.uid"
      }
    }
  }
}
```

### Update Authorized Domains in Firebase Auth

1. Firebase Console → **Authentication → Settings → Authorized domains**
2. Add your production domain: `imdaa.yourdomain.com`

### Update CORS in `server.js`

In your `app/server.js`, update the CORS origin to allow your production domain:

```javascript
const io = new Server(server, { 
  cors: { 
    origin: [
      "https://imdaa.yourdomain.com",
      "http://localhost:3000"
    ] 
  } 
});
```

---

## 9. Phase 8 — Final Checks & Go Live

### Verification Checklist

```bash
# SSH into your VPS and check container status
ssh deploy@<YOUR_IP>
docker ps

# Should show something like:
# CONTAINER ID   IMAGE           STATUS    PORTS
# abc123def      imdaa-convert   Up 5m     0.0.0.0:3000->3000/tcp
```

Test each of the following in your browser:

- [ ] `https://imdaa.yourdomain.com` — App loads ✅
- [ ] SSL padlock shows in browser ✅
- [ ] Sign In / Sign Up works ✅
- [ ] Home page shows Online Mode ✅
- [ ] File upload works ✅
- [ ] My Requests page shows jobs ✅
- [ ] Unit Converter page works ✅

### Test the API directly:

```bash
curl https://imdaa.yourdomain.com/api/health
# Expected: {"status":"ok","mode":"online","version":"2.4.0"}
```

---

## 10. Maintenance & Updates

### Deploying New Code Updates

1. Make changes on your local Mac.
2. Push to GitHub:
   ```bash
   git add .
   git commit -m "fix: your description"
   git push
   ```
3. In Coolify → Open your app → Click **Redeploy** (or enable **Auto Deploy on Git Push**).

### Viewing Live Application Logs

In Coolify Dashboard → Your App → **Logs** tab.

Or via SSH:
```bash
docker logs -f <container_id> --tail=100
```

### Backing Up Job Outputs

```bash
# Create a backup of outputs
ssh deploy@<YOUR_IP> "docker cp <container_id>:/app/app/outputs ./backup_$(date +%Y%m%d)"
```

### Setting Up Auto-Restart on Crash

In Coolify → App Settings → **Restart Policy**: Set to **Always**. This ensures the app automatically restarts if it crashes.

### Resource Monitoring

In Coolify Dashboard → **Server → Resources** — you can monitor CPU, RAM, and disk usage in real-time.

---

## 📌 Quick Reference Card

| Item | Value |
|---|---|
| **Coolify Dashboard** | `http://<IP>:8000` |
| **App URL** | `https://imdaa.yourdomain.com` |
| **App Port** | `3000` |
| **SSH Command** | `ssh deploy@<YOUR_IP>` |
| **Logs** | Coolify UI → Logs tab |
| **Redeploy** | Coolify UI → Redeploy button |
| **Firebase Console** | [console.firebase.google.com](https://console.firebase.google.com) |

---

## 🆘 Troubleshooting

### "502 Bad Gateway" after deploy
The container may still be starting. Wait 30 seconds and refresh. Check Coolify logs for startup errors.

### SSL Certificate fails
- Ensure DNS has fully propagated: `nslookup imdaa.yourdomain.com`
- Ensure ports 80 and 443 are open in both Oracle Security List AND UFW.
- Check Let's Encrypt rate limits (5 certificates per domain per week).

### Firebase Admin "Service Account not found"
- Verify the secret file is mounted at the exact path `/app/app/firebase-service-key.json`.
- Check the JSON content is valid using [jsonlint.com](https://jsonlint.com).

### App shows "Offline Mode" on server
- Ensure `MODE=online` is set in Coolify environment variables.
- Redeploy after adding the variable.

---

*Guide last updated: April 2026 | IMDAA Converter v2.4.0*
