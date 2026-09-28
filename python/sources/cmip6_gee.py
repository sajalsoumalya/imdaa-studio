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
  models      — list of NEX-GDDP models (e.g. ["ACCESS-CM2", "NorESM2-MM"]);
                a single legacy `model` string is still accepted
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
    """
    Build Earth Engine credentials from user OAuth or service account.

    User OAuth mode (preferred):
    - GEE_CLIENT_ID: OAuth client ID
    - GEE_CLIENT_SECRET: OAuth client secret
    - GEE_REFRESH_TOKEN: User's refresh token

    Service account mode (fallback):
    - GEE_SERVICE_ACCOUNT_EMAIL: Service account email
    - GEE_SERVICE_ACCOUNT_KEY: Private key (JSON format)
    """
    client_id = os.environ.get("GEE_CLIENT_ID", "").strip()
    client_secret = os.environ.get("GEE_CLIENT_SECRET", "").strip()
    refresh_token = os.environ.get("GEE_REFRESH_TOKEN", "").strip()

    if client_id and client_secret and refresh_token:
        try:
            import ee
            import google.oauth2.credentials
            import google.auth.transport.requests
        except ImportError as exc:
            raise GeeError(
                "earthengine-api and google-auth-oauthlib required. "
                "Run: pip install earthengine-api google-auth-oauthlib"
            ) from exc

        print("[GEE] Using user OAuth authentication", flush=True)
        # Build credentials from refresh token
        creds = google.oauth2.credentials.Credentials(
            token=None,
            refresh_token=refresh_token,
            client_id=client_id,
            client_secret=client_secret,
            scopes=["https://www.googleapis.com/auth/earthengine"],
        )
        # Refresh the token (this also populates the access token)
        request = google.auth.transport.requests.Request()
        creds.refresh(request)
        return creds

    # Fallback to service account
    sa_email = os.environ.get("GEE_SERVICE_ACCOUNT_EMAIL", "").strip()
    sa_key = os.environ.get("GEE_SERVICE_ACCOUNT_KEY", "").strip()

    if not sa_email or not sa_key:
        raise GeeError(
            "Earth Engine credentials not configured. "
            "For user auth: set GEE_CLIENT_ID, GEE_CLIENT_SECRET, GEE_REFRESH_TOKEN. "
            "For service account: set GEE_SERVICE_ACCOUNT_EMAIL, GEE_SERVICE_ACCOUNT_KEY."
        )

    try:
        import ee
    except ImportError as exc:
        raise GeeError(
            "earthengine-api is not installed. Run: pip install earthengine-api"
        ) from exc

    return ee.ServiceAccountCredentials(sa_email, key_data=sa_key)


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
    print(f"[GEE] Initializing with project={project!r}", flush=True)
    try:
        ee.Initialize(credentials=creds, project=project or None, opt_url="https://earthengine.googleapis.com")
    except Exception as exc:
        msg = str(exc)
        if "PERMISSION_DENIED" in msg or "403" in msg:
            raise GeeError(
                "Earth Engine access denied. Make sure the server's service account "
                "has the 'Earth Engine User' role on the project and the EE API is enabled."
            ) from exc
        raise GeeError(f"Could not initialize Earth Engine: {exc}") from exc


def _build_geometry(region: dict | None):
    """Convert an IMDAA region dict to an ee.Geometry, or return None for global."""
    if not region:
        return None

    import ee

    rtype = region.get("mode") or region.get("type", "")

    if rtype == "bbox":
        bb = region.get("bbox", region)
        w = bb.get("west", -180)
        e = bb.get("east", 180)
        s = bb.get("south", -90)
        n = bb.get("north", 90)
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

    try:
        count = ic.size().getInfo()
    except Exception as exc:
        msg = str(exc)
        # NEX-GDDP-CMIP6 is a PUBLIC asset, so "not found / does not exist or
        # caller does not have access" here is almost never about the asset name —
        # it means the Cloud project used to initialise Earth Engine is not
        # registered/enabled for Earth Engine (or no project was supplied).
        low = msg.lower()
        if ("does not exist or caller does not have access" in low
                or "not found" in low
                or "earth engine" in low and "not" in low):
            raise GeeError(
                "Earth Engine could not load the NASA/NEX-GDDP-CMIP6 collection. "
                "This dataset is public, so this almost always means your Google "
                "Cloud project is not set up for Earth Engine. Fix it by: "
                "(1) setting the 'GEE Project' field to a Cloud project ID you own; "
                "(2) enabling the Earth Engine API on that project at "
                "https://console.cloud.google.com/apis/library/earthengine.googleapis.com ; "
                "(3) registering the project for Earth Engine at "
                "https://code.earthengine.google.com/register . "
                f"(Earth Engine said: {msg})"
            ) from exc
        raise GeeError(f"Earth Engine query failed: {msg}") from exc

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
            date_str = datetime.datetime.fromtimestamp(ms / 1000, tz=datetime.timezone.utc).strftime("%Y-%m-%d")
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


def _csv_escape(value: str) -> str:
    """Minimal RFC-4180 escaping for a single field. Model names are safe
    identifiers today, but a stray comma/quote must never corrupt the merge."""
    s = str(value)
    if any(c in s for c in (",", '"', "\n", "\r")):
        return '"' + s.replace('"', '""') + '"'
    return s


def _final_gz_path(output_csv: str) -> Path:
    """convert_imdaa writes `<output_csv>.gz`; the combined file must land on the
    exact same path so the Node side finds it via resolveStoredFile()."""
    p = Path(output_csv)
    return p.with_name(p.name + ".gz")


def _merge_model_csvs(part_paths, output_csv):
    """Stream per-model gzipped CSVs into one combined gzipped CSV with a leading
    `model` column. `part_paths` is a list of (model, gz_path).

    Headers are identical across models (same requested variables), so a line
    stream is memory-safe and preserves the gzip-on-disk contract. If a header
    mismatch is detected the whole merge falls back to a pandas reindex path.

    Returns (final_gz_path_str, columns_list).
    """
    import gzip

    final_path = _final_gz_path(output_csv)
    final_path.parent.mkdir(parents=True, exist_ok=True)

    ref_header = None
    header_cols = None
    mismatch = False

    tmp_path = final_path.with_suffix(".gz.part")
    with gzip.open(tmp_path, "wt", newline="", encoding="utf-8") as out:
        wrote_header = False
        for model, gz in part_paths:
            with gzip.open(gz, "rt", newline="", encoding="utf-8") as fh:
                header_line = fh.readline()
                if header_line == "":
                    continue
                header_line = header_line.rstrip("\n").rstrip("\r")
                if ref_header is None:
                    ref_header = header_line
                    header_cols = ["model"] + header_line.split(",")
                elif header_line != ref_header:
                    mismatch = True
                    break
                if not wrote_header:
                    out.write("model," + header_line + "\n")
                    wrote_header = True
                prefix = _csv_escape(model) + ","
                for line in fh:
                    if not line.endswith("\n"):
                        line += "\n"
                    out.write(prefix + line)

    if mismatch:
        tmp_path.unlink(missing_ok=True)
        return _merge_model_csvs_pandas(part_paths, output_csv)

    tmp_path.rename(final_path)

    return str(final_path), (header_cols or ["model"])


def _merge_model_csvs_pandas(part_paths, output_csv):
    """Fallback merge for the rare case of differing per-model headers: align on
    column names via pandas, then write the same gzipped-CSV contract."""
    import gzip

    import pandas as pd

    final_path = _final_gz_path(output_csv)
    final_path.parent.mkdir(parents=True, exist_ok=True)

    frames = []
    for model, gz in part_paths:
        df = pd.read_csv(gz)  # .gz auto-detected by extension
        df.insert(0, "model", model)
        frames.append(df)
    combined = pd.concat(frames, ignore_index=True, sort=False)

    with gzip.open(final_path, "wt", newline="", encoding="utf-8") as out:
        combined.to_csv(out, index=False)

    return str(final_path), list(combined.columns)


# ── Public entry point ────────────────────────────────────────────────────────

def download_cmip6_gee(spec: dict, output_csv: str, threads: int = 4,
                       job_id: str | None = None) -> dict:
    """
    Download CMIP6 data from NASA/NEX-GDDP-CMIP6 via GEE and convert to CSV.

    Required spec fields:
      models (list) or model (str), scenario, variables (list), dateStart, dateEnd

    Optional:
      region  — IMDAA region dict
      project — GEE Cloud project (falls back to GEE_PROJECT env var)

    Multi-model behaviour: each model runs the same per-model pipeline
    (_fetch_collection → _rows_to_archive → convert_imdaa) into its own temp CSV;
    the parts are then stream-merged into one combined gzipped CSV with a leading
    `model` column. A single model keeps the historical output shape exactly (no
    `model` column), so single-model runs are byte-for-byte unchanged.

    When *job_id* is provided, the work directory is deterministic and survives
    process death.  On restart, models whose ``part.csv.gz`` already exists are
    skipped — saving the GEE API calls that fetched them.

    Returns {"success": bool, ...} matching convert_imdaa() shape.
    """
    import convert as convert_mod  # module handle for muting per-model events

    dir_tag = f"cmip6_gee_{job_id}" if job_id else f"cmip6_gee_{os.getpid()}"
    workdir = Path(TEMP_DIR) / dir_tag
    workdir.mkdir(parents=True, exist_ok=True)

    result_final = {"success": False}

    def phase(name, message=None):
        emit("phase", phase=name, message=message)

    try:
        # Accept the new models[] list; fall back to the legacy scalar `model`.
        raw_models = spec.get("models")
        if not raw_models:
            single = (spec.get("model") or "").strip()
            raw_models = [single] if single else []
        seen = set()
        models = []
        for m in raw_models:
            name = str(m).strip()
            if name and name not in seen:
                seen.add(name)
                models.append(name)

        scenario = (spec.get("scenario") or "").strip()
        variables = spec.get("variables") or []
        date_start = (spec.get("dateStart") or "").strip()
        date_end = (spec.get("dateEnd") or "").strip()
        region = spec.get("region")
        project = (spec.get("project") or os.environ.get("GEE_PROJECT") or "").strip()

        if not models:
            raise GeeError("At least one CMIP6 model is required (e.g. ACCESS-CM2).")
        if not scenario:
            raise GeeError("A scenario is required: historical, ssp245, or ssp585.")
        if not variables:
            raise GeeError("At least one variable is required (e.g. tas, pr).")
        if not date_start or not date_end:
            raise GeeError("Date range (dateStart and dateEnd) is required.")

        phase("authenticating", "Connecting to Google Earth Engine")
        _init_ee(project)

        geometry = _build_geometry(region)

        # ── Single model: historical behaviour, no `model` column ──────────────
        if len(models) == 1:
            rows = _fetch_collection(
                models[0], scenario, variables, date_start, date_end, geometry, phase
            )
            phase("converting", f"Repackaging {len(rows)} row(s) for conversion")
            archive = _rows_to_archive(rows, variables, workdir)
            result_final = convert_imdaa(
                [str(archive)], output_csv, None, threads=threads, region=region,
                job_id=job_id,
            )
            if result_final.get("success"):
                _write_attribution(output_csv)
            return result_final

        # ── Multiple models: per-model convert → combined CSV with model col ───
        # convert_imdaa emits its own start/done/error/progress; the Node download
        # handler treats ANY of those as job completion/failure, so they must be
        # muted while stepping through models. Only our final `done` reaches Node.
        n = len(models)
        parts = []    # (model, gz_path) for models that produced data
        skipped = []  # (model, reason) for models that failed / were empty

        orig_emit = convert_mod.emit

        def _muted_emit(event, **kwargs):
            # Drop the lifecycle events that would drive the parent job; keep the
            # informational ones so worker logs still show per-model detail.
            if event in ("start", "done", "error", "progress", "diagnostic"):
                return
            orig_emit(event, **kwargs)

        for i, model in enumerate(models):
            phase("fetching", f"Model {i + 1}/{n}: {model}")
            mdir = workdir / f"m{i}"
            mdir.mkdir(parents=True, exist_ok=True)

            # ── Checkpoint: skip model if its output CSV already exists ────
            part_gz = mdir / "part.csv.gz"
            if part_gz.exists() and part_gz.stat().st_size > 0:
                emit("info", message=f"Resuming: model {model} already processed, skipping.")
                parts.append((model, str(part_gz)))
                emit("progress", done=i + 1, total=n)
                continue

            try:
                rows = _fetch_collection(
                    model, scenario, variables, date_start, date_end, geometry, phase
                )
                archive = _rows_to_archive(rows, variables, mdir)
                convert_mod.emit = _muted_emit
                try:
                    result = convert_imdaa(
                        [str(archive)], str(mdir / "part.csv"), None,
                        threads=threads, region=region,
                        job_id=f"{job_id}_m{i}" if job_id else None,
                    )
                finally:
                    convert_mod.emit = orig_emit
                out_path = result.get("output")
                if result.get("success") and out_path and os.path.exists(out_path):
                    parts.append((model, out_path))
                else:
                    skipped.append((model, result.get("error") or "no data produced"))
            except GeeError as exc:
                convert_mod.emit = orig_emit
                skipped.append((model, str(exc)))
            except Exception as exc:  # noqa: BLE001
                convert_mod.emit = orig_emit
                skipped.append((model, str(exc)))
            # Coarse progress: one "step" per finished model.
            emit("progress", done=i + 1, total=n)

        if not parts:
            reasons = "; ".join(f"{m}: {r}" for m, r in skipped) or "no data"
            msg = f"No CMIP6 data could be produced for the selected models. {reasons}"
            emit("error", message=msg)
            return {"success": False, "error": msg}

        phase("converting", f"Combining {len(parts)} model(s) into one CSV")
        final_path, columns = _merge_model_csvs(parts, output_csv)

        _write_attribution(output_csv)

        errors = [f"{m}: {r}" for m, r in skipped]
        note = ""
        if skipped:
            note = " Skipped: " + "; ".join(f"{m} ({r})" for m, r in skipped)
        emit(
            "done", output=final_path, compressed=True, columns=columns,
            errors=errors,
            message=f"Combined {len(parts)} of {n} model(s) into one CSV.{note}",
        )
        result_final = {
            "success": True,
            "output": final_path,
            "compressed": True,
            "columns": columns,
            "errors": errors,
        }
        return result_final

    except GeeError as exc:
        emit("error", message=str(exc))
        return {"success": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001
        emit("error", message=f"GEE CMIP6 download failed: {exc}")
        return {"success": False, "error": str(exc)}
    finally:
        if result_final.get("success"):
            _cleanup(workdir)
        elif job_id:
            emit("info", message="Checkpoint data preserved for resume on restart.")
