"""
CMIP6 downloads via Google Earth Engine (NASA/NEX-GDDP-CMIP6)
=============================================================
Fetches CMIP6 climate projections from the NASA NEX-GDDP-CMIP6 ImageCollection
hosted on Google Earth Engine and produces a CSV shaped identically to the
IMDAA / ERA5 output so the rest of the pipeline is unchanged.

Credentials are read from environment variables — NEVER from argv (world-readable
via /proc). The Node.js parent sets:
  GEE_REFRESH_TOKEN   — OAuth2 refresh token for the signed-in user
  GEE_CLIENT_ID       — OAuth2 client ID (shared application credential)
  GEE_CLIENT_SECRET   — OAuth2 client secret (shared application credential)
  GEE_PROJECT         — Google Cloud project ID for the EE session

Supported spec fields:
  model       — one of the 35 NEX-GDDP models (e.g. "ACCESS-CM2")
  scenario    — "historical" | "ssp245" | "ssp585"
  variables   — list of variable names (e.g. ["tas", "pr"])
  dateStart   — "YYYY-MM-DD"
  dateEnd     — "YYYY-MM-DD"
  region      — optional IMDAA region dict (bounding box or polygon)
"""

from __future__ import annotations

import json
import os
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from convert import TEMP_DIR, convert_imdaa, emit  # noqa: E402


class GeeError(Exception):
    """A problem with the GEE session or the NEX-GDDP request."""


# ── Public constants ──────────────────────────────────────────────────────────

ATTRIBUTION = (
    "CMIP6 climate projections obtained from NASA NEX-GDDP-CMIP6 via Google Earth Engine. "
    "NEX-GDDP-CMIP6 is produced by NASA Earth Exchange. "
    "Data use subject to the NASA Earth Science Data and Information Policy and the "
    "CMIP6 Terms of Use: https://pcmdi.llnl.gov/CMIP6/TermsOfUse/TermsOfUse6-1.html"
)

GEE_COLLECTION = "NASA/NEX-GDDP-CMIP6"


# ── Helpers ───────────────────────────────────────────────────────────────────

def _get_credentials():
    """Build google.oauth2.credentials.Credentials from env vars."""
    access_token = os.environ.get("GEE_ACCESS_TOKEN", "")
    if access_token:
        try:
            from google.oauth2.credentials import Credentials
        except ImportError as exc:
            raise GeeError("google-auth is not installed.") from exc
        return Credentials(
            token=access_token,
            scopes=["https://www.googleapis.com/auth/earthengine"],
        )

    refresh_token = os.environ.get("GEE_REFRESH_TOKEN", "")
    client_id = os.environ.get("GEE_CLIENT_ID", "")
    client_secret = os.environ.get("GEE_CLIENT_SECRET", "")

    if not refresh_token:
        raise GeeError(
            "Google Earth Engine is not connected. "
            "Sign in with Google from the CMIP6 panel before requesting a download."
        )
    if not client_id or not client_secret:
        raise GeeError("GEE OAuth client credentials are not configured on this server.")

    try:
        from google.oauth2.credentials import Credentials
    except ImportError as exc:
        raise GeeError(
            "google-auth is not installed in this Python environment. "
            "Ask the server administrator to run: pip install google-auth"
        ) from exc

    return Credentials(
        token=None,
        refresh_token=refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=client_id,
        client_secret=client_secret,
        scopes=["https://www.googleapis.com/auth/earthengine"],
    )


def _init_ee(project: str) -> None:
    """Authenticate with Earth Engine and initialise the session."""
    try:
        import ee
    except ImportError as exc:
        raise GeeError(
            "earthengine-api is not installed in this Python environment. "
            "Ask the server administrator to run: pip install earthengine-api"
        ) from exc

    creds = _get_credentials()
    try:
        ee.Initialize(credentials=creds, project=project or None, opt_url="https://earthengine.googleapis.com")
    except Exception as exc:
        msg = str(exc)
        if "PERMISSION_DENIED" in msg or "403" in msg:
            raise GeeError(
                "Earth Engine access denied. Make sure the signed-in Google account "
                "has the 'Earth Engine User' role on the project."
            ) from exc
        if "invalid_grant" in msg or "Token has been expired" in msg:
            raise GeeError(
                "Your Google Earth Engine session has expired. "
                "Please disconnect and sign in again from the CMIP6 panel."
            ) from exc
        raise GeeError(f"Could not initialize Earth Engine: {exc}") from exc


def _build_geometry(region: dict | None):
    """Convert an IMDAA region dict to an ee.Geometry, or return None for global."""
    if not region:
        return None

    import ee

    rtype = region.get("type", "")

    if rtype == "bbox":
        w = region.get("west", -180)
        e = region.get("east", 180)
        s = region.get("south", -90)
        n = region.get("north", 90)
        return ee.Geometry.Rectangle([w, s, e, n])

    if rtype in ("polygon", "Polygon"):
        coords = region.get("coordinates") or region.get("coords")
        if coords:
            return ee.Geometry.Polygon(coords)

    if rtype in ("points", "grid"):
        pts = region.get("points") or []
        if pts:
            lons = [p.get("lon", p.get("x", 0)) for p in pts]
            lats = [p.get("lat", p.get("y", 0)) for p in pts]
            w, e = min(lons), max(lons)
            s, n = min(lats), max(lats)
            pad = 0.25
            return ee.Geometry.Rectangle([w - pad, s - pad, e + pad, n + pad])

    return None


def _fetch_collection(model: str, scenario: str, variables: list[str],
                      date_start: str, date_end: str,
                      geometry, phase_cb) -> list[dict]:
    """
    Filter NASA/NEX-GDDP-CMIP6 and extract values as a list of row dicts.
    Returns [{"date": "YYYY-MM-DD", "lon": float, "lat": float, "<var>": float, ...}]
    """
    import ee

    phase_cb("fetching", f"Querying {GEE_COLLECTION} ({model} · {scenario})")

    ic = (
        ee.ImageCollection(GEE_COLLECTION)
        .filter(ee.Filter.eq("model", model))
        .filter(ee.Filter.eq("scenario", scenario))
        .filterDate(date_start, date_end)
        .select(variables)
    )

    count = ic.size().getInfo()
    if count == 0:
        raise GeeError(
            f"No images found for model={model}, scenario={scenario}, "
            f"variables={variables}, {date_start}–{date_end}. "
            "Check that the date range and scenario are valid for this model."
        )

    phase_cb("fetching", f"Found {count} image(s) — downloading values")

    scale = 25_000  # NEX-GDDP native resolution ≈ 25 km

    # getRegion returns [[id, lon, lat, time, var1, var2, ...], ...]
    # The first row is the header.
    if geometry:
        raw = ic.getRegion(geometry, scale).getInfo()
    else:
        # Global — warn and use a coarse scale to keep response size sane.
        raw = ic.getRegion(ee.Geometry.Rectangle([-180, -90, 180, 90]), scale * 4).getInfo()

    if not raw or len(raw) < 2:
        raise GeeError("Earth Engine returned no data for this selection. Try a smaller region or date range.")

    header = raw[0]
    # header: ['id', 'longitude', 'latitude', 'time', var1, var2, ...]
    try:
        lon_i = header.index("longitude")
        lat_i = header.index("latitude")
        time_i = header.index("time")
    except ValueError as exc:
        raise GeeError(f"Unexpected getRegion header format: {header}") from exc

    var_indices = {v: header.index(v) for v in variables if v in header}
    missing = [v for v in variables if v not in var_indices]
    if missing:
        raise GeeError(
            f"Variable(s) {missing} not found in collection output. "
            "Available: " + ", ".join(str(h) for h in header[4:])
        )

    rows = []
    for row in raw[1:]:
        if any(row[i] is None for i in var_indices.values()):
            continue
        ms = row[time_i]
        try:
            import datetime
            date_str = datetime.datetime.utcfromtimestamp(ms / 1000).strftime("%Y-%m-%d")
        except Exception:
            date_str = str(ms)
        entry = {"date": date_str, "lon": row[lon_i], "lat": row[lat_i]}
        for v, idx in var_indices.items():
            entry[v] = row[idx]
        rows.append(entry)

    return rows


def _rows_to_archive(rows: list[dict], variables: list[str], workdir: Path) -> Path:
    """
    Convert GEE row dicts to an IMDAA-shaped ZIP archive so convert_imdaa()
    can process it without modification.
    One NetCDF per variable per day: <var>_<YYYYMMDD>.nc
    """
    import numpy as np
    try:
        import xarray as xr
    except ImportError as exc:
        raise GeeError("xarray is required to convert GEE output: pip install xarray") from exc

    # Group rows by (date, variable)
    from collections import defaultdict
    by_date: dict[str, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    lons: dict[str, list] = defaultdict(list)
    lats: dict[str, list] = defaultdict(list)

    for row in rows:
        d = row["date"]
        for v in variables:
            if v in row:
                by_date[d][v].append(row[v])
                lons[d].append(row["lon"])
                lats[d].append(row["lat"])

    archive = workdir / "cmip6_gee_archive.zip"
    members = 0

    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_STORED) as zf:
        for date_str, var_data in sorted(by_date.items()):
            day_tag = date_str.replace("-", "")
            day_lons = np.array(lons[date_str])
            day_lats = np.array(lats[date_str])

            for var, values in var_data.items():
                arr = np.array(values, dtype=np.float32)
                ds = xr.Dataset(
                    {var: xr.DataArray(arr, dims=["points"])},
                    coords={
                        "longitude": xr.DataArray(day_lons, dims=["points"]),
                        "latitude": xr.DataArray(day_lats, dims=["points"]),
                        "time": np.datetime64(date_str),
                    },
                )
                tmp = workdir / f".part_{var}_{day_tag}.nc"
                ds.to_netcdf(tmp)
                try:
                    zf.write(tmp, arcname=f"{var}_{day_tag}.nc")
                    members += 1
                finally:
                    tmp.unlink(missing_ok=True)

    if not members:
        raise GeeError("No usable data could be repackaged from the GEE response.")
    return archive


def _write_attribution(output_csv: str) -> None:
    try:
        from pathlib import Path as P
        target = P(output_csv).with_suffix(".LICENSE.txt")
        target.write_text(ATTRIBUTION.strip() + "\n", encoding="utf-8")
        emit("attribution", path=str(target), text=ATTRIBUTION)
    except OSError as exc:
        print(f"[cmip6_gee] could not write attribution sidecar: {exc}", file=sys.stderr, flush=True)


def _cleanup(workdir: Path) -> None:
    try:
        for child in sorted(workdir.rglob("*"), reverse=True):
            child.unlink() if child.is_file() else child.rmdir()
        workdir.rmdir()
    except OSError:
        pass


# ── Public entry point ────────────────────────────────────────────────────────

def download_cmip6_gee(spec: dict, output_csv: str, threads: int = 4) -> dict:
    """
    Download CMIP6 data from NASA/NEX-GDDP-CMIP6 via GEE and convert to CSV.

    Required spec fields:
      model, scenario, variables (list), dateStart, dateEnd

    Optional:
      region  — IMDAA region dict
      project — GEE Cloud project (falls back to GEE_PROJECT env var)

    Returns {"success": bool, ...} matching convert_imdaa() shape.
    """
    workdir = Path(TEMP_DIR) / f"cmip6_gee_{os.getpid()}"
    workdir.mkdir(parents=True, exist_ok=True)

    def phase(name, message=None):
        emit("phase", phase=name, message=message)

    try:
        model = (spec.get("model") or "").strip()
        scenario = (spec.get("scenario") or "").strip()
        variables = spec.get("variables") or []
        date_start = (spec.get("dateStart") or "").strip()
        date_end = (spec.get("dateEnd") or "").strip()
        region = spec.get("region")
        project = (spec.get("project") or os.environ.get("GEE_PROJECT") or "").strip()

        if not model:
            raise GeeError("A CMIP6 model name is required (e.g. ACCESS-CM2).")
        if not scenario:
            raise GeeError("A scenario is required: historical, ssp245, or ssp585.")
        if not variables:
            raise GeeError("At least one variable is required (e.g. tas, pr).")
        if not date_start or not date_end:
            raise GeeError("Date range (dateStart and dateEnd) is required.")

        phase("authenticating", "Connecting to Google Earth Engine")
        _init_ee(project)

        geometry = _build_geometry(region)

        rows = _fetch_collection(model, scenario, variables, date_start, date_end, geometry, phase)

        phase("converting", f"Repackaging {len(rows)} row(s) for conversion")
        archive = _rows_to_archive(rows, variables, workdir)

        result = convert_imdaa(
            [str(archive)],
            output_csv,
            None,
            threads=threads,
            region=region,
        )

        if result.get("success"):
            _write_attribution(output_csv)

        return result

    except GeeError as exc:
        emit("error", message=str(exc))
        return {"success": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001
        emit("error", message=f"GEE CMIP6 download failed: {exc}")
        return {"success": False, "error": str(exc)}
    finally:
        _cleanup(workdir)
