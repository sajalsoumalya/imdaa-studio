from __future__ import annotations
"""
IMDAA NetCDF → CSV  |  Core Processing Library
================================================
All logic ported directly from the Colab notebook (v6.1).
No Colab/widget/IPython dependencies — pure Python + xarray/pandas.

Progress is reported via JSON lines to stdout so the Node.js worker
can parse and forward them over Socket.IO.
"""

import xarray as xr
import pandas as pd
import zipfile
import gzip
import os
import tempfile
import re
import json
import sys
import shutil
from collections import defaultdict
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor, as_completed
import numpy as np

# convert.py is imported both as a sibling module (worker_entry) and directly by
# other tools, so make the sibling import work regardless of entry point.
sys.path.insert(0, str(Path(__file__).parent))

from region import (
    RegionError,
    apply_region_to_dataset,
    describe_grid,
    filter_dataframe_geojson,
    normalize_region,
)

# ── Paths ────────────────────────────────────────────────────────────────────
APP_ROOT = Path(__file__).parent.parent

# Scratch space for extracted .nc files and pickled chunks.
#
# This used to be APP_ROOT/python/temp_nc — inside the repo, and inside the
# container's own filesystem rather than the mounted volume. Downloaded
# reanalysis is far larger than an uploaded archive, so writing it there fills
# the container disk instead of the storage volume. NETCDF_TEMP_DIR (set by
# server.js) points at $STORAGE_ROOT/tmp; the in-repo path stays as a
# last-resort fallback so a bare `python worker_entry.py` still runs.


def _resolve_temp_dir() -> Path:
    """First writable candidate wins: NETCDF_TEMP_DIR, $STORAGE_ROOT/tmp, in-repo."""
    candidates = []
    # IMDAA_TEMP_DIR is still honoured: a worker image built before the rename
    # may be paired with a newer server, or vice versa, during a rolling deploy.
    for legacy in ("NETCDF_TEMP_DIR", "IMDAA_TEMP_DIR"):
        if os.environ.get(legacy):
            candidates.append(Path(os.environ[legacy]))
    if os.environ.get("STORAGE_ROOT"):
        candidates.append(Path(os.environ["STORAGE_ROOT"]) / "tmp")
    candidates.append(APP_ROOT / "python" / "temp_nc")

    for path in candidates:
        try:
            path.mkdir(parents=True, exist_ok=True)
            probe = path / ".write_test"
            probe.touch()
            probe.unlink()
            return path
        except OSError:
            continue  # not writable — try the next candidate

    # Every candidate failed; the OS temp dir always works and is better than
    # raising at import time.
    return Path(tempfile.gettempdir())


TEMP_DIR = _resolve_temp_dir()

# Clean up stale temp .nc files from previous crashed runs
for _stale in TEMP_DIR.glob("tmp*.nc"):
    try:
        _stale.unlink()
    except OSError:
        pass

# ── Constants ────────────────────────────────────────────────────────────────
AUX_NAME_KW = [
    "lat", "lon", "time", "bnds", "bounds",
    "valid_time", "number", "realization",
]
SPATIAL_DIMS = {"lat", "latitude", "lon", "longitude", "x", "y", "nx", "ny"}
KEY_COORDS   = ["time", "lat", "lon"]
HEIGHT_DIMS  = {
    "height", "lev", "level", "plev", "pressure", "depth",
    "isobaricinhpa", "sigma", "hybrid",
}

# Standard GRIB to Unit Fallbacks for IMDAA
GRIB_UNIT_FALLBACK = {
    "param8.1.0": "m",        # APCP: Accumulated Precipitation
    "param11.1.0": "K",       # Temp
    "param33.1.0": "m s**-1", # U-Wind
    "param34.1.0": "m s**-1", # V-Wind
    "param52.1.0": "fraction", # RH
    "msnswrf": "W m**-2",     # Shortwave Radiation
}


# ── Progress reporting ────────────────────────────────────────────────────────
def emit(event: str, **kwargs):
    """Write a JSON progress event to stdout (one line = one event)."""
    payload = {"event": event, **kwargs}
    print(json.dumps(payload), flush=True)


# ── Helper utilities ─────────────────────────────────────────────────────────
def safe_col(s: str) -> str:
    """Clean any string to a valid column identifier."""
    return re.sub(r"[^a-zA-Z0-9]+", "_", str(s)).strip("_")


def get_fname_var(nc_path: str) -> str:
    return re.split(r"_\d{8,}", Path(nc_path).stem)[0]


def get_ts_key(nc_path: str) -> str:
    m = re.search(r"_(\d{8,})", Path(nc_path).stem)
    return m.group(1) if m else Path(nc_path).stem


def get_data_vars(ds: xr.Dataset) -> list:
    """
    Return only genuine gridded data vars.
    Rejects:
      • vars whose name exactly matches an aux keyword
      • vars with NO spatial dimension (pure scalars)
    Height/level dims are allowed — handled in nc_to_df().
    """
    out = []
    for v in ds.data_vars:
        vl = v.lower()
        if any(k == vl for k in AUX_NAME_KW):
            continue
        if not {d.lower() for d in ds[v].dims} & SPATIAL_DIMS:
            continue
        out.append(v)
    return out


def col_base_name(fv: str, iv: str) -> str:
    """
    Column base = internal var name (safe).
    Fall back to fname_var only if internal var is a cryptic 'param8.1.0' style.
    """
    if re.match(r"^param\d", iv, re.I):
        return safe_col(fv)
    return safe_col(iv)


def haversine_vectorized(lats, lons, points):
    """
    Calculate the minimum distance from each (lat, lon) pair to any point in 'points'.
    lats, lons are numpy arrays. points is a list of {'lat', 'lon'} dicts.
    Returns a numpy array of distances in km.
    """
    R = 6371.0  # Earth radius in km
    
    # Initialize with infinity
    min_dist = np.full(lats.shape, np.inf)
    
    rad_lats = np.radians(lats)
    rad_lons = np.radians(lons)
    
    for p in points:
        p_lat = np.radians(p['lat'])
        p_lon = np.radians(p['lon'])
        
        dlat = rad_lats - p_lat
        dlon = rad_lons - p_lon
        
        # Handle longitude wrap-around
        dlon = (dlon + np.pi) % (2 * np.pi) - np.pi
        
        a = np.sin(dlat / 2)**2 + np.cos(rad_lats) * np.cos(p_lat) * np.sin(dlon / 2)**2
        c = 2 * np.arctan2(np.sqrt(a), np.sqrt(1 - a))
        dist = R * c
        
        min_dist = np.minimum(min_dist, dist)
        
    return min_dist


# ── Core file → DataFrame ────────────────────────────────────────────────────
def nc_to_df(tmp_path: str, fv: str, region: dict | None = None):
    """
    Open one .nc file.
    For each data var:
      • No height dim  →  one column  <base>
      • Has height dim →  one column per unique height  <base>_<H><units>

    `region` (optional) is applied to the *dataset* before any dataframe is
    built, so a bbox or polygon never materialises rows it is about to discard.
    Point mode does not touch this path — see region.py for why.

    Returns (DataFrame | None, mapping_list).
    mapping_list: [(internal_var, col_name, height_val_or_None), ...]
    """
    ds    = xr.open_dataset(tmp_path)

    if region and region.get("mode") in ("bbox", "geojson"):
        ds = apply_region_to_dataset(ds, region)

    dvars = get_data_vars(ds)

    if not dvars:
        ds.close()
        return None, []

    # Map actual dimension names to standard KEY_COORDS
    def find_alias(names, targets):
        for n in names:
            if str(n).lower() in targets: return n
        return None

    lat_alias = find_alias(list(ds.coords) + list(ds.dims), {"lat", "latitude", "latitudes"})
    lon_alias = find_alias(list(ds.coords) + list(ds.dims), {"lon", "longitude", "longitudes"})
    time_alias = find_alias(list(ds.coords) + list(ds.dims), {"time", "valid_time", "t"})
    
    rename_map = {}
    if lat_alias: rename_map[lat_alias] = "lat"
    if lon_alias: rename_map[lon_alias] = "lon"
    if time_alias: rename_map[time_alias] = "time"
    actual_keys = [lat_alias, lon_alias, time_alias]

    all_chunks = []
    mapping    = []

    for iv in dvars:
        base  = col_base_name(fv, iv)
        u     = ds[iv].attrs.get("units")
        if not u or u == "—":
            u = GRIB_UNIT_FALLBACK.get(iv, "—")
        
        h_dim = next(
            (d for d in ds[iv].dims if d.lower() in HEIGHT_DIMS), None
        )

        if h_dim and ds[iv].sizes[h_dim] >= 1:
            h_coord  = ds[h_dim]
            h_units  = h_coord.attrs.get("units", "m")
            h_values = h_coord.values

            for h_val in h_values:
                try:
                    h_label = f"{int(float(h_val))}{h_units}"
                except Exception:
                    h_label = safe_col(str(h_val))

                col_name = f"{base}_{h_label} ({u})"
                mapping.append((iv, col_name, h_val))

                sliced = (
                    ds[iv]
                    .sel({h_dim: h_val}, method="nearest")
                    .drop_vars([h_dim], errors="ignore")
                )
                chunk = sliced.to_dataframe(name=col_name).reset_index()
                chunk = chunk.rename(columns=rename_map)
                
                keep  = [c for c in chunk.columns
                         if c in KEY_COORDS or c == col_name]
                chunk = chunk[keep].copy()

                if "lat" in chunk.columns:
                    chunk["lat"] = chunk["lat"].round(4)
                if "lon" in chunk.columns:
                    chunk["lon"] = chunk["lon"].round(4)

                all_chunks.append(chunk)

        else:
            col_name = f"{base} ({u})"
            mapping.append((iv, col_name, None))

            chunk = ds[[iv]].rename({iv: col_name}).to_dataframe().reset_index()
            chunk = chunk.rename(columns=rename_map)
            
            keep  = [c for c in chunk.columns
                     if c in KEY_COORDS or c == col_name]
            chunk = chunk[keep].copy()

            if "lat" in chunk.columns:
                chunk["lat"] = chunk["lat"].round(4)
            if "lon" in chunk.columns:
                chunk["lon"] = chunk["lon"].round(4)

            all_chunks.append(chunk)

    ds.close()

    if not all_chunks:
        return None, mapping

    result = all_chunks[0]
    for extra in all_chunks[1:]:
        kc = [c for c in KEY_COORDS
              if c in result.columns and c in extra.columns]
        new_cols = [c for c in extra.columns
                    if c not in kc and c not in result.columns]
        if new_cols:
            result = pd.merge(result, extra[kc + new_cols], on=kc, how="outer")

    return result, mapping


# ── Peek ─────────────────────────────────────────────────────────────────────
def peek_components(zip_paths: list[str]) -> tuple:
    """
    Scan one file per filename-variant across multiple ZIPs.

    Returns (rows, grid): rows is a list of row-dicts suitable for JSON
    serialisation, grid is a describe_grid() summary of the horizontal grid or
    None when it could not be read (curvilinear grid, or every file failed).

    The grid is read here because peek already opens a dataset per variant, so
    it costs nothing extra — and without it the dashboard cannot size a bounding
    box against the real resolution and would have to guess one.
    """
    all_nc_info = [] # list of (nc_name, zip_path)
    for zp in zip_paths:
        with zipfile.ZipFile(zp, "r") as zf:
            nc_names = [
                n for n in zf.namelist()
                if n.endswith(".nc") and not os.path.basename(n).startswith("._")
            ]
            for n in nc_names:
                all_nc_info.append((n, zp))

    if not all_nc_info:
        emit("error", message="No .nc files found in any ZIP.")
        return ([], None)

    total = len(all_nc_info)
    emit("info", message=f"{total} .nc files found across {len(zip_paths)} ZIP(s).")

    var_to_file: dict = {} # fv -> (nc_name, zip_path)
    for n, zp in all_nc_info:
        fv = get_fname_var(n)
        if fv and fv not in var_to_file:
            var_to_file[fv] = (n, zp)

    emit("info",
         message=f"{len(var_to_file)} filename variant(s) detected.",
         variants=sorted(var_to_file.keys()))

    rows = []
    grid = None
    for fv, (nc_name, zp) in sorted(var_to_file.items()):
        tmp_path = None
        try:
            with zipfile.ZipFile(zp, "r") as zf:
                with zf.open(nc_name) as f:
                    tmp = tempfile.NamedTemporaryFile(
                        suffix=".nc",
                        delete=False,
                        dir=str(TEMP_DIR),
                    )
                    tmp.write(f.read())
                    tmp.close()
                    tmp_path = tmp.name

            ds    = xr.open_dataset(tmp_path)
            dvars = get_data_vars(ds)

            # First variant that yields a readable 1-D grid describes the whole
            # job. Wrapped because a bad grid must not fail the peek: the
            # variable listing is what the user actually came here for, and the
            # grid only feeds a size estimate that degrades to "unavailable".
            if grid is None:
                try:
                    grid = describe_grid(ds)
                except Exception as grid_exc:
                    emit("info", message=f"Grid summary unavailable: {grid_exc}")

            if dvars:
                for iv in dvars:
                    attrs = ds[iv].attrs
                    ln    = attrs.get("long_name",
                            attrs.get("standard_name", iv))
                    u     = attrs.get("units")
                    if not u or u == "—":
                        u = GRIB_UNIT_FALLBACK.get(iv, "—")
                    
                    dims  = list(ds[iv].dims)
                    base  = col_base_name(fv, iv)
                    h_dim = next(
                        (d for d in dims if d.lower() in HEIGHT_DIMS), None
                    )

                    if h_dim:
                        h_units   = ds[h_dim].attrs.get("units", "m")
                        h_vals    = list(ds[h_dim].values)
                        h_labels  = []
                        col_names = []
                        for hv in h_vals:
                            try:
                                hl = f"{int(float(hv))}{h_units}"
                            except Exception:
                                hl = safe_col(str(hv))
                            h_labels.append(hl)
                            col_names.append(f"{base}_{hl}")
                        rows.append({
                            "fname_var": fv,
                            "internal_var": iv,
                            "long_name": ln,
                            "units": u,
                            "dims": dims,
                            "height_dim": h_dim,
                            "height_labels": h_labels,
                            "csv_columns": col_names,
                        })
                    else:
                        rows.append({
                            "fname_var": fv,
                            "internal_var": iv,
                            "long_name": ln,
                            "units": u,
                            "dims": dims,
                            "height_dim": None,
                            "height_labels": [],
                            "csv_columns": [base],
                        })
            else:
                rows.append({
                    "fname_var": fv,
                    "internal_var": None,
                    "long_name": "(no gridded data vars)",
                    "units": "—",
                    "dims": [],
                    "height_dim": None,
                    "height_labels": [],
                    "csv_columns": [],
                })

            ds.close()
        except Exception as exc:
            rows.append({
                "fname_var": fv,
                "internal_var": "error",
                "long_name": str(exc),
                "units": "—",
                "dims": [],
                "height_dim": None,
                "height_labels": [],
                "csv_columns": [],
            })
        finally:
            if tmp_path and os.path.exists(tmp_path):
                os.unlink(tmp_path)

    return (rows, grid)


# ── Parallel Worker ──────────────────────────────────────────────────────────
def process_ts_chunk(ts_key: str, fv_to_nc_data: dict, sel_fvs: list,
                    spatial_filters: list | None = None,
                    threshold: float = 50.0,
                    region: dict | None = None):
    """Worker function to process all variants for a single time-step."""
    tmp_paths = []
    variant_dfs = []
    errors = []

    mode = (region or {}).get("mode")

    try:
        for fv in sel_fvs:
            nc_info = fv_to_nc_data.get(fv)
            if not nc_info:
                errors.append(f"ts={ts_key}: missing variant {fv}")
                continue

            nc_name, zp = nc_info
            with zipfile.ZipFile(zp, "r") as zf:
                fd, tpath = tempfile.mkstemp(suffix=".nc", dir=str(TEMP_DIR))
                with os.fdopen(fd, 'wb') as tmp:
                    with zf.open(nc_name) as f:
                        shutil.copyfileobj(f, tmp)

                tmp_paths.append(tpath)

                chunk, _ = nc_to_df(tpath, fv, region=region)
                if chunk is not None:
                    # Points mode: the original post-materialisation haversine
                    # filter, unchanged, so legacy jobs stay byte-identical.
                    if spatial_filters and "lat" in chunk.columns and "lon" in chunk.columns:
                        lats = chunk["lat"].values
                        lons = chunk["lon"].values
                        dists = haversine_vectorized(lats, lons, spatial_filters)
                        chunk = chunk[dists <= threshold].copy()

                    # Polygon mode: the bbox subset above already trimmed to the
                    # geometry's envelope; this drops the corners outside it.
                    elif mode == "geojson":
                        chunk = filter_dataframe_geojson(chunk, region)

                    variant_dfs.append(chunk)

        if not variant_dfs:
            return None, errors

        merged = variant_dfs[0]
        for vdf in variant_dfs[1:]:
            kc = [c for c in KEY_COORDS if c in merged.columns and c in vdf.columns]
            new_cols = [c for c in vdf.columns if c not in kc and c not in merged.columns]
            if new_cols:
                merged = pd.merge(merged, vdf[kc + new_cols], on=kc, how="outer")
        
        return merged, errors

    except Exception as exc:
        return None, [f"ts={ts_key}: EXCEPTION — {exc}"]
    finally:
        for p in tmp_paths:
            if os.path.exists(p):
                os.unlink(p)


# ── Converter ─────────────────────────────────────────────────────────────────
def _region_summary(region: dict) -> str:
    """Human tail for the start event, so the log says what was actually applied."""
    mode = region.get("mode")

    if mode == "points":
        return f" [Spatial Filter: {len(region['points'])} pts, {region['thresholdKm']}km]"
    if mode == "bbox":
        bb = region["bbox"]
        return (f" [BBox: {bb['south']}..{bb['north']}N, {bb['west']}..{bb['east']}E]")
    if mode == "geojson":
        return f" [Region file: {Path(region['path']).name}]"
    return ""


def convert_imdaa(zip_paths: list[str], output_csv: str,
                  selected_fname_vars: list | None = None,
                  threads: int = 4,
                  spatial_filters: list | None = None,
                  threshold: float = 50.0,
                  region: dict | None = None,
                  job_id: str | None = None) -> dict:
    """
    Convert multiple ZIPs of IMDAA .nc files to a wide CSV.

    `region` is optional; when omitted it is derived from spatial_filters and
    threshold so there is exactly one region shape downstream.
    """
    output_csv = Path(output_csv)

    try:
        region = normalize_region(region, spatial_filters, threshold)
    except RegionError as exc:
        emit("error", message=f"Invalid region: {exc}")
        return {"success": False, "error": str(exc)}

    # Points mode keeps driving the legacy haversine filter, so re-derive the
    # legacy arguments from the canonical region rather than trusting two
    # sources of truth to agree.
    if region["mode"] == "points":
        spatial_filters = region["points"]
        threshold = region["thresholdKm"]
    else:
        spatial_filters = None

    # Group:  ts_map[ts_key][fname_var] = (nc_path_in_zip, zip_path)
    ts_map: dict = defaultdict(dict)
    all_fvs_discovered = set()

    for zp in zip_paths:
        with zipfile.ZipFile(zp, "r") as zf:
            all_nc = [
                n for n in zf.namelist()
                if n.endswith(".nc") and not os.path.basename(n).startswith("._")
            ]
            for n in all_nc:
                fv = get_fname_var(n)
                all_fvs_discovered.add(fv)
                if selected_fname_vars and fv not in selected_fname_vars:
                    continue
                ts_map[get_ts_key(n)][fv] = (n, zp)

    if not ts_map:
        emit("error", message="No matching files for selected variants.")
        return {"success": False, "error": "No matching files."}

    all_ts   = sorted(ts_map.keys())
    total_ts = len(all_ts)
    sel_fvs  = selected_fname_vars or sorted(all_fvs_discovered)

    emit("start", total=total_ts, variants=sel_fvs,
         region_mode=region["mode"],
         message=f"{total_ts} time-steps × {len(sel_fvs)} variants to process." +
                 _region_summary(region))

    # ── Diagnostic pass (first timestep) ─────────────────────────────────────
    first_ts    = all_ts[0]
    expect_cols = []
    diag_rows   = []

    for fv in sel_fvs:
        nc_info = ts_map[first_ts].get(fv)
        if not nc_info:
            diag_rows.append({"fv": fv, "error": f"missing for ts={first_ts}"})
            continue
        
        nc_name, zp = nc_info
        tmp_path = None
        try:
            with zipfile.ZipFile(zp, "r") as zf:
                with zf.open(nc_name) as f:
                    tmp = tempfile.NamedTemporaryFile(
                        suffix=".nc",
                        delete=False,
                        dir=str(TEMP_DIR),
                    )
                    tmp.write(f.read())
                    tmp.close()
                    tmp_path = tmp.name

                # Region is applied here too, which makes this pass double as a
                # pre-flight check: a region that misses the grid entirely, or a
                # geometry we cannot read, raises RegionError now — before the
                # process pool spins up — instead of quietly writing an empty CSV.
                _, mapping = nc_to_df(tmp_path, fv, region=region)
                for iv, col, hval in mapping:
                    expect_cols.append(col)
                    diag_rows.append({
                        "fv": fv, "iv": iv,
                        "height": str(hval) if hval is not None else None,
                        "column": col,
                    })
        except RegionError as exc:
            emit("error", message=f"Region cannot be applied: {exc}")
            return {"success": False, "error": str(exc)}
        except Exception as exc:
            diag_rows.append({"fv": fv, "error": str(exc)})
        finally:
            if tmp_path and os.path.exists(tmp_path):
                os.unlink(tmp_path)

    emit("diagnostic", columns=expect_cols, rows=diag_rows)

    # ── Main processing loop (Parallel) ───────────────────────────────────────
    error_log: list = []
    if job_id:
        chunk_dir = Path(TEMP_DIR) / f"chunks_{job_id}"
        chunk_dir.mkdir(parents=True, exist_ok=True)
    else:
        chunk_dir = Path(tempfile.mkdtemp(prefix="chunk_frames_", dir=str(TEMP_DIR)))
    chunk_files: dict[str, Path] = {}
    present_key_cols: set[str] = set()
    discovered_value_cols: set[str] = set()

    # ── Checkpoint: detect existing pickles from a previous partial run ───
    preexisting: set[str] = set()
    if job_id:
        ts_key_set = set(all_ts)
        for pkl_file in chunk_dir.glob("*.pkl"):
            ts_candidate = pkl_file.stem
            if ts_candidate not in ts_key_set:
                continue
            try:
                frame = pd.read_pickle(pkl_file)
                present_key_cols.update(c for c in KEY_COORDS if c in frame.columns)
                discovered_value_cols.update(
                    c for c in frame.columns if c not in KEY_COORDS
                )
                chunk_files[ts_candidate] = pkl_file
                preexisting.add(ts_candidate)
            except Exception:
                pkl_file.unlink(missing_ok=True)

    if preexisting:
        emit("info", message=f"Resuming: {len(preexisting)} of {total_ts} timesteps already processed, skipping.")

    remaining_ts = [tk for tk in all_ts if tk not in preexisting]
    completed_count = len(preexisting)

    try:
        # We use a ProcessPool for true parallel CPU/Memory isolation.
        # NetCDF4/HDF5 is not thread-safe, so separate processes are required.
        with ProcessPoolExecutor(max_workers=max(1, int(threads))) as executor:
            future_to_ts = {
                executor.submit(process_ts_chunk, tk, ts_map[tk], sel_fvs,
                                spatial_filters=spatial_filters,
                                threshold=threshold,
                                region=region): tk
                for tk in remaining_ts
            }

            for future in as_completed(future_to_ts):
                ts_key = future_to_ts[future]
                merged = None
                try:
                    merged, errors = future.result()
                    if errors:
                        error_log.extend(errors)

                    if merged is not None:
                        present_key_cols.update(c for c in KEY_COORDS if c in merged.columns)
                        discovered_value_cols.update(
                            c for c in merged.columns if c not in KEY_COORDS
                        )

                        chunk_path = chunk_dir / f"{safe_col(ts_key) or 'chunk'}.pkl"
                        merged.to_pickle(chunk_path)
                        chunk_files[ts_key] = chunk_path
                except Exception as exc:
                    error_log.append(f"ts={ts_key}: Future error — {exc}")

                completed_count += 1
                emit("progress",
                     done=completed_count,
                     total=total_ts,
                     percent=round(completed_count / total_ts * 100, 1),
                     ts_key=ts_key)

        header_cols = (
            [c for c in KEY_COORDS if c in present_key_cols]
            + sorted(discovered_value_cols)
        )

        csv_written = False
        output_csv.parent.mkdir(parents=True, exist_ok=True)

        # Written gzipped: climate CSV compresses about 4x, which is the
        # difference between a 100 GB volume holding 100 GB of results and
        # roughly 400 GB. The server serves it with Content-Encoding: gzip, so
        # the researcher still downloads and opens a plain .csv, and
        # pandas.read_csv() reads the stored file directly either way.
        #
        # ONE gzip handle for every chunk rather than repeated to_csv(mode="a"):
        # appending would concatenate separate gzip members, which is legal but
        # needlessly awkward for anything reading the file with a plain
        # decompressor.
        final_path = output_csv.with_name(output_csv.name + ".gz")

        with gzip.open(final_path, "wt", newline="", encoding="utf-8", compresslevel=6) as handle:
            for ts_key in all_ts:
                chunk_path = chunk_files.get(ts_key)
                if not chunk_path:
                    continue

                frame = pd.read_pickle(chunk_path)
                frame = frame.reindex(columns=header_cols)
                frame.to_csv(handle, index=False, header=not csv_written)
                csv_written = True

        if not csv_written:
            # No rows: drop the empty archive rather than leaving a 20-byte
            # gzip file that looks like a successful conversion.
            final_path.unlink(missing_ok=True)

        # ── Summary ───────────────────────────────────────────────────────────
        if csv_written:
            emit("done",
                 output=str(final_path),
                 compressed=True,
                 columns=header_cols,
                 expected_columns=expect_cols,
                 errors=error_log,
                 message="Conversion complete.")
            return {
                "success": True,
                "output": str(final_path),
                "compressed": True,
                "columns": header_cols,
                "errors": error_log,
            }

        emit("error", message="No data written. Check diagnostic output.", errors=error_log)
        return {
            "success": False,
            "error": "No data written.",
            "errors": error_log,
        }
    finally:
        if job_id and not csv_written:
            emit("info", message=f"Checkpoint preserved ({len(chunk_files)} chunks) for resume on restart.")
        else:
            shutil.rmtree(chunk_dir, ignore_errors=True)
