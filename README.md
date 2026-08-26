# 🌧️ IMDAA Converter — NetCDF → CSV  (v2.0 PWA)

Convert IMDAA `.nc` files inside a ZIP archive into a **wide-format CSV** with real-time progress in the browser.  
Runs as a **Progressive Web App (PWA)** — installable on any device.

---

## Architecture

```
Browser PWA (frontend/)
     ↕  HTTP + Socket.IO
Node.js Express (app/server.js)   ← API, job management, real-time events
     ↕  child_process spawn
Python Worker (python/convert.py) ← xarray, NetCDF4, pandas (your original logic)
```

---

## Modes

| | 🌐 Online | 📴 Offline |
|---|---|---|
| **Server** | Cloud / remote | `localhost:3000` (your machine) |
| **File size** | Up to **5 GB** per file | **Unlimited** |
| **Data privacy** | Uploaded to server | Never leaves your device |
| **Processing** | Python on server | Python on your machine |

---

## Quick Start

### Prerequisites

- **Node.js** ≥ 18 → [nodejs.org](https://nodejs.org)
- **Python** ≥ 3.9 → [python.org](https://python.org)

### 1. Install & Start

```bash
# Clone/open the project folder, then:
bash start.sh             # Online mode  (5 GB max per file)
bash start.sh offline     # Offline mode (unlimited, fully local)
```

This script automatically:
- Detects Node.js (nvm, Homebrew, Volta)
- Installs Python deps (`xarray`, `pandas`, `netCDF4`)
- Installs Node deps (`express`, `socket.io`, `multer`)
- Starts the server at **http://localhost:3000**

### 2. Open the App

Navigate to **http://localhost:3000** in your browser.

### 3. Install as PWA (optional)

In Chrome/Edge: click the **⊕ Install** icon in the address bar.  
The app works offline after installation.

---

## Manual Setup

```bash
# Python deps
pip install -r python/requirements.txt

# Node deps
cd app && npm install

# Start: Online mode (5 GB per-file limit)
MODE=online node server.js

# Start: Offline mode (unlimited)
MODE=offline node server.js
```

---

## Project Structure

```
Imdaa_NCDF/
├── app/
│   ├── server.js          ← Express + Socket.IO API
│   ├── package.json
│   ├── uploads/           ← Temp ZIP files (auto-cleaned)
│   └── outputs/           ← Generated CSVs
│
├── python/
│   ├── convert.py         ← Core logic (xarray pipeline)
│   ├── worker_entry.py    ← CLI entry called by Node
│   └── requirements.txt
│
├── frontend/
│   ├── index.html         ← App UI
│   ├── manifest.json      ← PWA manifest
│   ├── sw.js              ← Service Worker
│   ├── css/style.css
│   ├── js/app.js          ← Main controller
│   └── icons/
│
├── docker-compose.yml     ← Cloud deployment
├── start.sh               ← One-click start
└── README.md
```

---

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/upload` | Upload ZIP → `{ jobId }` |
| `POST` | `/api/peek/:jobId` | Trigger peek, result via Socket.IO |
| `POST` | `/api/convert/:jobId` | Start conversion `{ variants: [...] }` |
| `GET` | `/api/status/:jobId` | Poll job status |
| `GET` | `/api/download/:jobId` | Download output CSV |
| `DELETE` | `/api/job/:jobId` | Cleanup temp files |

**Socket.IO events** (join room `jobId`):
- `peek_result` — `{ rows: [...] }`
- `diagnostic` — `{ columns, rows }`
- `start` — `{ total, variants }`
- `progress` — `{ done, total, percent, ts_key }`
- `done` — `{ columns, errors }`
- `error` — `{ message }`

---

## Docker (Cloud Deployment)

```bash
docker-compose up --build
# API at http://localhost:3000
```

---

## Feature Parity with Original Colab Script

| Original Feature | Web App |
|---|---|
| ZIP file input | Drag & drop + file picker |
| Peek components table | Interactive table with height badges |
| Filename variant selection | Checkbox chips |
| Height dim expansion | `2t_2m`, `10u_10m`, etc. |
| Diagnostic column mapping | Shown before every conversion |
| Progress bar | Real-time via Socket.IO |
| Error log | Live log panel |
| CSV download | Streaming download button |

```javascript
applyCoordPreset("KANGSABATI");
```