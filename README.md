# 🌧️ NetCDF Studio — NetCDF → CSV  (v2.0 PWA)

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

## How It Works

NetCDF Studio is an **online web app**. You upload IMDAA `.zip` archives, the
server runs the Python conversion + correction pipeline, and you download the
resulting CSV. To add processing capacity, connect one or more **Compute Nodes**
(secondary machines running the `netcdf-studio-node` agent).

| | Details |
|---|---|
| **Server** | Cloud / remote |
| **File size** | Up to **3 GB** per uploaded file |
| **Processing** | Python on the server (+ optional Compute Nodes) |
| **Auth** | Email or Google Sign-In |

---

## Quick Start

### Prerequisites

- **Node.js** ≥ 18 → [nodejs.org](https://nodejs.org)
- **Python** ≥ 3.9 → [python.org](https://python.org)

### 1. Install & Start

```bash
# Clone/open the project folder, then:
bash start.sh
```

This script automatically:
- Detects Node.js and Python 3
- Installs Python deps (`xarray`, `pandas`, `netCDF4`)
- Installs Node deps (`express`, `socket.io`, `multer`)
- Starts the server at **http://localhost:3000**

> For production, set a real, persistent `SERVER_SECRET`. Local runs use an
> ephemeral dev secret when `NODE_ENV` is not `production`.

### 2. Open the App

Navigate to **http://localhost:3000** in your browser.

### 3. Install as PWA (optional)

In Chrome/Edge: click the **⊕ Install** icon in the address bar.  
Installing adds the app to your desktop and speeds up repeat loads via the service-worker cache.

---

## Manual Setup

```bash
# Python deps
pip install -r python/requirements.txt

# Node deps
cd app && npm install

# Start the server
node server.js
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