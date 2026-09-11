"""
CMIP6 downloads via ESGF
========================
Fetches CMIP6 NetCDF files from the Earth System Grid Federation (ESGF)
and feeds them into the existing convert_imdaa() pipeline, so a CMIP6 CSV
is shaped identically to one from an uploaded IMDAA archive.

Two input modes:
  dataset_id  — an ESGF dataset instance ID, e.g.
                  CMIP6.ScenarioMIP.MOHC.HadGEM3-GC31-LL.ssp585.r1i1p1f3.Amon.tas.gn.v20190831
                The worker resolves this to file HTTP URLs via the ESGF search API.
  file_url    — a direct HTTPS URL to a .nc file on an ESGF HTTP node.
                The worker downloads it immediately without querying ESGF.

No credentials are needed for open-access CMIP6 data. Restricted datasets
that require an ESGF OpenID will fail with a 401 and a clear error message.
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from convert import TEMP_DIR, convert_imdaa, emit  # noqa: E402


class Cmip6Error(Exception):
    """A problem with the CMIP6 request or the ESGF response."""


ATTRIBUTION = (
    "CMIP6 model output obtained from the Earth System Grid Federation (ESGF). "
    "Data providers and modelling groups retain all intellectual property rights. "
    "Use of this data is subject to the CMIP6 Terms of Use: "
    "https://pcmdi.llnl.gov/CMIP6/TermsOfUse/TermsOfUse6-1.html"
)

# ESGF search nodes tried in order. LLNL is canonical; DKRZ and NCI are mirrors.
ESGF_SEARCH_NODES = [
    "https://esgf-node.llnl.gov/esg-search/search",
    "https://esgf-data.dkrz.de/esg-search/search",
    "https://esgf.nci.org.au/esg-search/search",
]

# CMIP6 dataset instance IDs start with "CMIP6." and use dot-separated facets.
_ESGF_ID_RE = re.compile(r"^CMIP6\.[A-Za-z0-9_\-\.]+$", re.IGNORECASE)
_URL_RE = re.compile(r"^https?://", re.IGNORECASE)

_LAYOUT_ENCODING_KEYS = (
    "chunksizes", "contiguous", "original_shape", "source", "preferred_chunks"
)


def _is_dataset_id(value: str) -> bool:
    return bool(_ESGF_ID_RE.match(value.strip()))


def _is_url(value: str) -> bool:
    return bool(_URL_RE.match(value.strip()))


# ── ESGF search ──────────────────────────────────────────────────────────────

def resolve_dataset_id(dataset_id: str) -> list[dict]:
    """
    Query the ESGF search API for the HTTP file URLs of a dataset.

    Returns a list of dicts: {url, filename, size, checksum, checksum_type}.
    Raises Cmip6Error if the dataset is not found or has no HTTP URLs.
    """
    # Strip the node-suffix portion (after '|') if present.
    clean_id = dataset_id.strip().split("|")[0].rstrip(".")

    last_err: Exception | None = None

    for node in ESGF_SEARCH_NODES:
        try:
            files = _query_node(node, clean_id)
            if files is not None:
                return files
        except Cmip6Error:
            raise
        except Exception as exc:
            last_err = exc

    raise Cmip6Error(
        f"Could not reach any ESGF search node to resolve '{clean_id}'. "
        f"Last error: {last_err}"
    )


def _query_node(node: str, clean_id: str) -> list[dict] | None:
    """
    Try one ESGF node. Returns the file list, or None if the dataset was not
    found on this particular node (so the caller can try another).
    Raises Cmip6Error for definitive failures (bad ID format, no HTTP access).
    """
    # Primary: dataset_id exact match with wildcard node suffix.
    params = urllib.parse.urlencode({
        "type": "File",
        "dataset_id": f"{clean_id}|*",
        "format": "application/solr+json",
        "limit": "500",
        "fields": "id,title,size,url,checksum,checksum_type",
        "distrib": "true",
    })
    docs = _solr_query(node, params)

    # Fallback: instance_id prefix match (catches some publishing conventions).
    if not docs:
        params2 = urllib.parse.urlencode({
            "type": "File",
            "instance_id": f"{clean_id}.*",
            "format": "application/solr+json",
            "limit": "500",
            "fields": "id,title,size,url,checksum,checksum_type",
            "distrib": "true",
        })
        docs = _solr_query(node, params2)

    if not docs:
        return None  # not found on this node

    files = []
    for doc in docs:
        http_url = _extract_http_url(doc.get("url") or [])
        if http_url and http_url.lower().endswith(".nc"):
            files.append({
                "url": http_url,
                "filename": doc.get("title") or Path(urlparse(http_url).path).name,
                "size": int(doc.get("size", 0)),
                "checksum": (doc.get("checksum") or [None])[0],
                "checksum_type": (doc.get("checksum_type") or [None])[0],
            })

    if not files:
        raise Cmip6Error(
            "Dataset found on ESGF but no HTTP download URLs are available. "
            "The files may be on OPeNDAP/GridFTP only, or the serving node is offline."
        )
    return files


def _solr_query(node: str, params: str) -> list[dict]:
    url = f"{node}?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": "imdaa-studio/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data.get("response", {}).get("docs", [])


def _extract_http_url(url_list: list[str]) -> str | None:
    """Extract the first HTTPServer URL from the ESGF url field."""
    for entry in url_list:
        parts = entry.split("|")
        if len(parts) >= 2 and "HTTPServer" in parts[-1]:
            return parts[0]
    return None


# ── Download ─────────────────────────────────────────────────────────────────

def _download_file(url: str, dest: Path, phase_callback) -> None:
    req = urllib.request.Request(url, headers={"User-Agent": "imdaa-studio/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            total = int(resp.getheader("Content-Length") or 0)
            downloaded = 0
            with open(dest, "wb") as fh:
                while True:
                    block = resp.read(65536)
                    if not block:
                        break
                    fh.write(block)
                    downloaded += len(block)
                    if total:
                        pct = int(downloaded / total * 100)
                        phase_callback(
                            "downloading",
                            f"{pct}% ({downloaded // 1048576} MB / {total // 1048576} MB)",
                        )
    except urllib.error.HTTPError as exc:
        if exc.code == 401:
            raise Cmip6Error(
                "This dataset requires an ESGF OpenID login. "
                "Only open-access CMIP6 datasets are supported at this time."
            ) from exc
        raise Cmip6Error(f"HTTP {exc.code} downloading {dest.name}: {exc.reason}") from exc
    except urllib.error.URLError as exc:
        raise Cmip6Error(f"Could not reach download URL: {exc.reason}") from exc


# ── Repackage & convert ───────────────────────────────────────────────────────

def _stamp(value) -> str:
    try:
        import pandas as pd
        return pd.Timestamp(value).strftime("%Y%m%d")
    except Exception:
        from datetime import datetime, timezone
        return datetime.fromtimestamp(int(value) / 1e9, tz=timezone.utc).strftime("%Y%m%d")


def _write_member(
    zf: zipfile.ZipFile, subset, workdir: Path, member_name: str
) -> None:
    subset = subset.copy()
    for name in list(subset.variables):
        for key in _LAYOUT_ENCODING_KEYS:
            subset[name].encoding.pop(key, None)
    tmp = workdir / f".part_{member_name}"
    subset.to_netcdf(tmp)
    try:
        zf.write(tmp, arcname=member_name)
    finally:
        tmp.unlink(missing_ok=True)


def _repackage_to_archive(nc_files: list[Path], workdir: Path) -> Path:
    """
    Repackage NetCDF files into an IMDAA-shaped ZIP so convert_imdaa() can
    process them without modification: one <var>_<YYYYMMDD>.nc member per
    variable per day.
    """
    import numpy as np
    import xarray as xr

    archive = workdir / "cmip6_archive.zip"
    members = 0

    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_STORED) as zf:
        for nc_path in nc_files:
            with xr.open_dataset(nc_path) as ds:
                time_name = next(
                    (n for n in ("time", "valid_time", "t") if n in ds.coords or n in ds.dims),
                    None,
                )
                data_vars = [str(v) for v in ds.data_vars]
                if not data_vars:
                    continue

                for var in data_vars:
                    # Avoid names that get_fname_var() would re-split.
                    safe_var = re.sub(r"_(?=\d{8,}$)", "-", str(var))

                    if time_name is None:
                        _write_member(zf, ds[[var]], workdir, f"{safe_var}_00000000.nc")
                        members += 1
                        continue

                    days = ds[time_name].dt.floor("D").values
                    for day in np.unique(days):
                        indices = np.nonzero(days == day)[0].tolist()
                        subset = ds[[var]].isel({time_name: indices})
                        _write_member(zf, subset, workdir, f"{safe_var}_{_stamp(day)}.nc")
                        members += 1

    if not members:
        raise Cmip6Error("The downloaded CMIP6 data contained no usable variables.")
    return archive


def _write_attribution(output_csv: str, attribution: str | None) -> None:
    try:
        target = Path(output_csv).with_suffix(".LICENSE.txt")
        target.write_text((attribution or ATTRIBUTION).strip() + "\n", encoding="utf-8")
        emit("attribution", path=str(target), text=(attribution or ATTRIBUTION))
    except OSError as exc:
        print(f"[cmip6] could not write attribution sidecar: {exc}", file=sys.stderr, flush=True)


def _cleanup(workdir: Path) -> None:
    try:
        for child in sorted(workdir.rglob("*"), reverse=True):
            child.unlink() if child.is_file() else child.rmdir()
        workdir.rmdir()
    except OSError:
        pass


# ── Public entry point ────────────────────────────────────────────────────────

def download_cmip6(spec: dict, output_csv: str, threads: int = 4,
                   job_id: str | None = None) -> dict:
    """
    Download CMIP6 data and convert it to CSV.

    spec must contain either:
      dataset_id  — ESGF instance ID (resolved to file URLs via search API)
      file_url    — direct HTTPS URL to a .nc file on an ESGF HTTP node

    When *job_id* is provided, the work directory is deterministic and survives
    process death — a restart detects existing intermediate files and skips
    completed phases (download, repackage) instead of re-running them.

    Returns the same {"success": bool, ...} shape as convert_imdaa().
    """
    dir_tag = f"cmip6_{job_id}" if job_id else f"cmip6_{os.getpid()}"
    workdir = Path(TEMP_DIR) / dir_tag
    workdir.mkdir(parents=True, exist_ok=True)

    result = {"success": False}

    def phase(name, message=None):
        emit("phase", phase=name, message=message)

    try:
        dataset_id = (spec.get("dataset_id") or "").strip()
        file_url = (spec.get("file_url") or "").strip()

        if not dataset_id and not file_url:
            raise Cmip6Error("Provide either a CMIP6 dataset ID or a direct HTTPS file URL.")

        archive = workdir / "cmip6_archive.zip"

        # ── Checkpoint: skip download + repackage if archive exists ────────
        if archive.exists() and archive.stat().st_size > 0:
            emit("info", message="Resuming: CMIP6 archive found from previous run, skipping re-download.")
        else:
            nc_files: list[Path] = []

            if file_url:
                if not _is_url(file_url):
                    raise Cmip6Error(f"Not a valid URL: {file_url!r}")
                fname = Path(urlparse(file_url).path).name
                dest = workdir / (fname if fname.lower().endswith(".nc") else "cmip6_download.nc")
                phase("downloading", f"Downloading {dest.name}")
                _download_file(file_url, dest, phase)
                if not dest.exists() or dest.stat().st_size == 0:
                    raise Cmip6Error("Downloaded file is empty.")
                nc_files.append(dest)

            else:
                if not _is_dataset_id(dataset_id):
                    raise Cmip6Error(
                        f"'{dataset_id}' does not look like a CMIP6 dataset instance ID. "
                        "Expected: CMIP6.<MIP>.<Institution>.<Model>.<Experiment>"
                        ".<Member>.<Table>.<Variable>.<Grid>.<Version>"
                    )
                phase("resolving", f"Looking up '{dataset_id}' on ESGF.")
                files = resolve_dataset_id(dataset_id)

                phase("downloading", f"Downloading {len(files)} file(s) from ESGF.")
                for i, f in enumerate(files):
                    emit("phase", phase="downloading", message=f"File {i + 1}/{len(files)}: {f['filename']}")
                    dest = workdir / f["filename"]
                    _download_file(f["url"], dest, phase)
                    if dest.exists() and dest.stat().st_size > 0:
                        nc_files.append(dest)

            if not nc_files:
                raise Cmip6Error("No NetCDF files were successfully downloaded.")

            phase("converting", f"Repackaging {len(nc_files)} file(s) for conversion.")
            archive = _repackage_to_archive(nc_files, workdir)

        result = convert_imdaa(
            [str(archive)],
            output_csv,
            None,
            threads=threads,
            region=spec.get("region"),
            job_id=job_id,
        )

        if result.get("success"):
            _write_attribution(output_csv, spec.get("attribution"))

        return result

    except Cmip6Error as exc:
        emit("error", message=str(exc))
        return {"success": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001
        emit("error", message=f"CMIP6 download failed: {exc}")
        return {"success": False, "error": str(exc)}
    finally:
        if result.get("success"):
            _cleanup(workdir)
        elif job_id:
            emit("info", message="Checkpoint data preserved for resume on restart.")
