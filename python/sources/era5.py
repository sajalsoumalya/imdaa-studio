"""
ERA5 downloads via the Copernicus Climate Data Store
====================================================
Fetches ERA5 reanalysis from CDS and hands the result into the *existing*
convert_imdaa() pipeline, so an ERA5 CSV is byte-shaped identically to one
produced from an uploaded IMDAA archive — same column naming, same correction
modules, same region masking. That reuse is the entire point of this module;
nothing here re-implements conversion.

Two things make that reuse possible:

  1. nc_to_df() already resolves `valid_time`/`latitude`/`longitude` aliases,
     which are exactly ERA5's coordinate names. No conversion change is needed.
  2. convert_imdaa() groups work by the IMDAA filename convention
     `<variable>_<YYYYMMDD>.nc`. So the download is repackaged into that layout
     (see _repackage_to_archive) rather than teaching the converter a second
     one.

CREDENTIALS ARE READ FROM THE ENVIRONMENT, NEVER FROM argv. Anything sharing a
container can read another process's command line out of /proc; it cannot read
its environment. server.js passes the token via spawnPython's extraEnv.

The CDS request is submitted asynchronously and its request ID is persisted to a
checkpoint file (cds_request_id.txt in the workdir). If the server restarts
mid-queue, the next run reconnects to the same CDS request instead of creating a
duplicate — the Copernicus API quota is finite.

Progress is reported as coarse PHASES, not a percentage. The wait is dominated by
queue time inside CDS, which we do not control and cannot predict. A smooth bar
sitting at 40% for twenty minutes reads as a hang; `queued_at_cds` reads as what
it is.
"""

from __future__ import annotations

import os
import re
import sys
import time
import zipfile
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from convert import TEMP_DIR, convert_imdaa, emit  # noqa: E402


class Era5Error(Exception):
    """A problem with the ERA5 request or the CDS response."""


# CDS dataset ids. Single-level is the default; pressure-level requests are
# routed by the presence of `levels` rather than by asking the user to name a
# dataset they should not have to know about.
DATASET_SINGLE = "reanalysis-era5-single-levels"
DATASET_PRESSURE = "reanalysis-era5-pressure-levels"

# A request is rejected above this many (variable × timestep) units before
# anything is downloaded. The server applies its own plan-scaled limit too; this
# is a backstop for direct worker invocation.
MAX_REQUEST_UNITS = 2_000_000

ALL_HOURS = [f"{h:02d}:00" for h in range(24)]

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _parse_date(value: str, field: str) -> date:
    if not isinstance(value, str) or not _DATE_RE.match(value.strip()):
        raise Era5Error(f"{field} must be a date in YYYY-MM-DD form (got {value!r}).")
    try:
        return datetime.strptime(value.strip(), "%Y-%m-%d").date()
    except ValueError as exc:
        raise Era5Error(f"{field} is not a real calendar date: {value!r} ({exc}).") from exc


def build_cds_request(spec: dict) -> tuple[str, dict]:
    """
    Turn a validated request spec into (dataset_id, cds_request).

    Pure and side-effect free so it can be tested without cdsapi installed or a
    network round trip — the request body is the part most likely to be wrong,
    and the slowest to debug against a live queue.

    The date range is sent as a "YYYY-MM-DD/YYYY-MM-DD" string rather than
    year/month/day lists. Those lists form a CARTESIAN PRODUCT at CDS: a request
    for 28 Jan to 3 Feb expressed as years=[2020], months=[1,2], days=[28..3]
    also pulls 28-31 February and 1-3 January. The range form cannot express
    that mistake.
    """
    variables = spec.get("variables") or []
    if not isinstance(variables, list) or not variables:
        raise Era5Error("Select at least one ERA5 variable.")
    if not all(isinstance(v, str) and v.strip() for v in variables):
        raise Era5Error("ERA5 variable names must be non-empty strings.")

    start = _parse_date(spec.get("dateStart"), "dateStart")
    end = _parse_date(spec.get("dateEnd"), "dateEnd")
    if end < start:
        raise Era5Error("dateEnd must not be before dateStart.")

    # ERA5 is a reanalysis: it trails real time by ~5 days, so a request ending
    # tomorrow returns nothing and the user waits in the CDS queue to find out.
    if start > date.today():
        raise Era5Error("dateStart is in the future; ERA5 is a reanalysis of the past.")

    # `None` means "not specified" and defaults to every hour. An explicitly
    # EMPTY list is an error, not a default: silently turning "no hours
    # selected" into "all 24 hours" hands the user 24x the data they asked for,
    # after they have already waited in the CDS queue for it.
    hours = spec.get("hours")
    if hours is None:
        hours = ALL_HOURS
    if not isinstance(hours, list) or not hours:
        raise Era5Error("At least one hour must be requested.")
    for h in hours:
        if not isinstance(h, str) or not re.match(r"^\d{2}:\d{2}$", h):
            raise Era5Error(f"Hour must be in HH:MM form (got {h!r}).")

    request = {
        "product_type": ["reanalysis"],
        "variable": [v.strip() for v in variables],
        "date": f"{start.isoformat()}/{end.isoformat()}",
        "time": hours,
        "data_format": "netcdf",
        # Ask for a plain .nc when possible. CDS still returns a .zip for some
        # multi-variable requests, which _extract_downloads handles.
        "download_format": "unarchived",
    }

    levels = spec.get("levels") or []
    if levels:
        request["pressure_level"] = [str(l) for l in levels]
        dataset = DATASET_PRESSURE
    else:
        dataset = DATASET_SINGLE

    # CDS `area` is [North, West, South, East] — an order that is easy to get
    # wrong and produces a silently empty or transposed result when it is.
    bbox = (spec.get("region") or {}).get("bbox")
    if bbox:
        request["area"] = [
            float(bbox["north"]),
            float(bbox["west"]),
            float(bbox["south"]),
            float(bbox["east"]),
        ]

    return dataset, request


def estimate_units(spec: dict) -> int:
    """(variables × levels × timesteps) — the same arithmetic the UI shows."""
    start = _parse_date(spec.get("dateStart"), "dateStart")
    end = _parse_date(spec.get("dateEnd"), "dateEnd")
    days = (end - start).days + 1
    hours = len(spec.get("hours") or ALL_HOURS)
    levels = max(1, len(spec.get("levels") or []))
    return len(spec.get("variables") or []) * days * hours * levels


def _make_client(phase_callback):
    """
    Build a cdsapi.Client wired so CDS's own status messages drive our phases.

    cdsapi offers no progress hook, but it does log state transitions
    ("queued", "running", "downloading"). Mapping those is honest reporting of
    what CDS actually said, as opposed to a timer pretending to be progress.
    """
    try:
        import cdsapi  # imported lazily: the rest of this module is testable without it
    except ImportError as exc:
        raise Era5Error(
            "cdsapi is not installed in this environment. "
            "Add it to python/requirements.txt and rebuild the image."
        ) from exc

    token = os.environ.get("CDS_API_TOKEN", "").strip()
    if not token:
        raise Era5Error(
            "No Copernicus token available. Add your CDS personal access token "
            "in Settings before requesting ERA5 data."
        )
    url = os.environ.get("CDS_API_URL", "https://cds.climate.copernicus.eu/api").strip()

    def on_info(message, *_args, **_kwargs):
        text = str(message).lower()
        if "queue" in text:
            phase_callback("queued_at_cds", str(message))
        elif "running" in text or "in progress" in text:
            phase_callback("processing_at_cds", str(message))
        elif "download" in text:
            phase_callback("downloading", str(message))

    return cdsapi.Client(
        url=url,
        key=token,
        # progress=False: cdsapi's own bar writes to stdout, and stdout is the
        # newline-delimited JSON event channel. A stray bar corrupts the stream.
        progress=False,
        quiet=True,
        info_callback=on_info,
        warning_callback=lambda m, *a, **k: print(f"[cds] {m}", file=sys.stderr, flush=True),
        error_callback=lambda m, *a, **k: print(f"[cds] {m}", file=sys.stderr, flush=True),
    )


def _extract_downloads(downloaded: Path, workdir: Path) -> list[Path]:
    """Return the .nc files in the CDS response, unzipping it when needed."""
    if zipfile.is_zipfile(downloaded):
        out = []
        with zipfile.ZipFile(downloaded, "r") as zf:
            for name in zf.namelist():
                if not name.lower().endswith(".nc") or Path(name).name.startswith("._"):
                    continue
                target = workdir / Path(name).name
                with zf.open(name) as src, open(target, "wb") as dst:
                    dst.write(src.read())
                out.append(target)
        if not out:
            raise Era5Error("The CDS response archive contained no NetCDF files.")
        return out

    if downloaded.suffix.lower() in (".nc", ".nc4"):
        return [downloaded]

    raise Era5Error(
        f"Unexpected CDS response format '{downloaded.suffix}'. "
        "Expected NetCDF, or a ZIP containing NetCDF."
    )


def _repackage_to_archive(nc_files: list[Path], workdir: Path) -> Path:
    """
    Rewrite the CDS output as an IMDAA-shaped ZIP: one `<var>_<YYYYMMDD>.nc`
    member per variable per day.

    Splitting per day rather than per timestep keeps the file count sane for a
    multi-year request while still giving convert_imdaa a unit of work it can
    parallelise and report progress against — a single monolithic .nc would
    convert as one opaque step with no progress at all.
    """
    import numpy as np
    import xarray as xr

    workdir.mkdir(parents=True, exist_ok=True)
    archive = workdir / "era5_archive.zip"
    members = 0

    # ZIP_STORED, not DEFLATE: NetCDF4 payloads are already compressed
    # internally, so deflating again costs CPU for ~no size win.
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_STORED) as zf:
        for nc_path in nc_files:
            with xr.open_dataset(nc_path) as ds:
                time_name = next(
                    (n for n in ("valid_time", "time", "t") if n in ds.coords or n in ds.dims),
                    None,
                )
                data_vars = [str(v) for v in ds.data_vars]
                if not data_vars:
                    continue

                for var in data_vars:
                    # A var name ending in _<8+ digits> would be re-split by
                    # get_fname_var() and lose part of its name.
                    safe_var = re.sub(r"_(?=\d{8,}$)", "-", str(var))

                    if time_name is None:
                        member = f"{safe_var}_00000000.nc"
                        _write_member(zf, ds[[var]], workdir, member)
                        members += 1
                        continue

                    # All of a day's hours go into one member.
                    #
                    # np.unique, not sorted(set(days.tolist())): .tolist() on a
                    # datetime64 array yields Python datetimes, which then
                    # compare unequal to the datetime64 elements they came from
                    # — every member came out with zero timesteps.
                    days = ds[time_name].dt.floor("D").values
                    for day in np.unique(days):
                        indices = np.nonzero(days == day)[0].tolist()
                        subset = ds[[var]].isel({time_name: indices})
                        _write_member(zf, subset, workdir, f"{safe_var}_{_stamp(day)}.nc")
                        members += 1

    if not members:
        raise Era5Error("The downloaded ERA5 data contained no usable variables.")
    return archive


def _stamp(value) -> str:
    """YYYYMMDD for whatever numpy/pandas hands back from a time coordinate."""
    try:
        import pandas as pd

        return pd.Timestamp(value).strftime("%Y%m%d")
    except Exception:
        return datetime.fromtimestamp(int(value) / 1e9, tz=datetime.timezone.utc).strftime("%Y%m%d")


# Encoding keys that describe the SOURCE file's on-disk layout. They are copied
# onto any subset read from that file, and a slice of 3 timesteps carrying the
# original's 6-timestep `chunksizes` makes netCDF4 reject the write with a bare
# "NetCDF: Invalid argument". Compression and dtype/scale encoding are
# deliberately left alone, so int16-with-scale_factor ERA5 data stays compact
# instead of being inflated to float64 on the way through.
_LAYOUT_ENCODING_KEYS = ("chunksizes", "contiguous", "original_shape", "source", "preferred_chunks")


def _write_member(zf: zipfile.ZipFile, subset, workdir: Path, member_name: str) -> None:
    """Serialise one dataset slice straight into the archive, then drop it."""
    subset = subset.copy()
    for name in list(subset.variables):
        for key in _LAYOUT_ENCODING_KEYS:
            subset[name].encoding.pop(key, None)

    tmp = workdir / f".part_{member_name}"
    subset.to_netcdf(tmp)
    try:
        zf.write(tmp, arcname=member_name)
    finally:
        # Deleted immediately: a multi-year request would otherwise hold the
        # entire download on disk a second time.
        tmp.unlink(missing_ok=True)


def download_era5(spec: dict, output_csv: str, threads: int = 4,
                  job_id: str | None = None) -> dict:
    """
    Download an ERA5 request and convert it to CSV.

    Returns the same {"success": bool, ...} shape as convert_imdaa(), and emits
    the same start/progress/done/error events, so the queue, ETA, socket and
    persistence paths in server.js need no ERA5-specific handling.

    When *job_id* is provided, the work directory is deterministic and survives
    process death — a restart detects existing intermediate files and skips
    completed phases (CDS download, repackage) instead of re-running them.
    """
    dir_tag = f"era5_{job_id}" if job_id else f"era5_{os.getpid()}"
    workdir = Path(TEMP_DIR) / dir_tag
    workdir.mkdir(parents=True, exist_ok=True)

    result = {"success": False}

    def phase(name, message=None):
        emit("phase", phase=name, message=message)

    try:
        units = estimate_units(spec)
        if units > MAX_REQUEST_UNITS:
            raise Era5Error(
                f"Request is too large ({units:,} variable-timesteps; "
                f"limit {MAX_REQUEST_UNITS:,}). Narrow the date range, the "
                "hours, or the variable list."
            )

        dataset, request = build_cds_request(spec)

        target = workdir / "era5_download.nc"
        archive = workdir / "era5_archive.zip"

        # ── Checkpoint: skip CDS download if file exists from previous run ──
        if target.exists() and target.stat().st_size > 0:
            emit("info", message="Resuming: CDS download found from previous run, skipping re-download.")
        else:
            import cdsapi as _cdsapi_mod

            target_part = target.with_suffix(".nc.part")
            target_part.unlink(missing_ok=True)
            request_id_file = workdir / "cds_request_id.txt"

            client = _make_client(phase)

            if request_id_file.exists():
                saved_id = request_id_file.read_text().strip()
                emit("info", message=f"Resuming CDS request {saved_id}")
                phase("resuming_cds", f"Reconnecting to CDS request {saved_id}")
                result = _cdsapi_mod.api.Result(client, {"request_id": saved_id})
                result.update()
            else:
                phase("submitting", f"Submitting {len(request['variable'])} variable(s) to Copernicus.")
                client.wait_until_complete = False
                result = client.retrieve(dataset, request)
                request_id = result.reply.get("request_id", "")
                if not request_id:
                    raise Era5Error("CDS did not return a request ID.")
                request_id_file.write_text(request_id)
                emit("cds_request_id", requestId=request_id)
                emit("info", message=f"CDS request ID: {request_id}")

            _CDS_POLL_INTERVAL = 30
            _CDS_MAX_POLLS = 240

            for _poll in range(_CDS_MAX_POLLS):
                state = result.reply.get("state", "unknown")
                if state == "completed":
                    phase("downloading", "CDS request completed. Downloading data.")
                    break
                elif state == "failed":
                    reason = result.reply.get("error", {}).get("message", "Unknown CDS error")
                    request_id_file.unlink(missing_ok=True)
                    raise Era5Error(f"CDS request failed: {reason}")
                elif state in ("queued", "running"):
                    label = "Queued at CDS" if state == "queued" else "Processing at CDS"
                    phase_name = "queued_at_cds" if state == "queued" else "processing_at_cds"
                    phase(phase_name, f"{label} (poll {_poll + 1})")
                    time.sleep(_CDS_POLL_INTERVAL)
                    result.update()
                else:
                    raise Era5Error(f"Unknown CDS state: {state}")
            else:
                raise Era5Error("CDS request timed out after 2 hours of polling.")

            result.download(str(target_part))

            if not target_part.exists() or target_part.stat().st_size == 0:
                raise Era5Error("Copernicus returned an empty response.")
            target_part.rename(target)

        # ── Checkpoint: skip repackage if archive exists from previous run ──
        if archive.exists() and archive.stat().st_size > 0:
            emit("info", message="Resuming: repackaged archive found, skipping repackage.")
        else:
            phase("converting", "Repackaging the download for conversion.")
            nc_files = _extract_downloads(target, workdir)
            archive = _repackage_to_archive(nc_files, workdir)

        # From here the ERA5 path IS the upload path.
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

    except Era5Error as exc:
        emit("error", message=str(exc))
        return {"success": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001 — surface anything cdsapi raises
        emit("error", message=f"ERA5 download failed: {exc}")
        return {"success": False, "error": str(exc)}
    finally:
        if result.get("success"):
            _cleanup(workdir)
        elif job_id:
            emit("info", message="Checkpoint data preserved for resume on restart.")


# Used only when the worker is invoked directly; server.js passes the canonical
# wording in the request spec so there is one source of truth for it.
DEFAULT_ATTRIBUTION = (
    "Generated using Copernicus Climate Change Service information. "
    "Neither the European Commission nor ECMWF is responsible for any use of "
    "the Copernicus information or data it contains."
)


def _write_attribution(output_csv: str, attribution: str | None) -> None:
    """
    Write the Copernicus attribution to a sidecar next to the CSV.

    A sidecar rather than a comment row inside the CSV: Copernicus Licence v1.2
    requires the attribution to travel with redistributed data, but a leading
    `#` line silently breaks every naive `read_csv` — including the ones in
    researchers' existing scripts. A `.LICENSE.txt` beside the file is
    impossible to misparse and just as easy to keep alongside.
    """
    try:
        target = Path(output_csv).with_suffix(".LICENSE.txt")
        target.write_text((attribution or DEFAULT_ATTRIBUTION).strip() + "\n", encoding="utf-8")
        emit("attribution", path=str(target), text=(attribution or DEFAULT_ATTRIBUTION))
    except OSError as exc:
        # Not fatal: the CSV is already written and the attribution is also shown
        # in the UI. Losing the sidecar must not fail a completed job.
        print(f"[era5] could not write attribution sidecar: {exc}", file=sys.stderr, flush=True)


def _cleanup(workdir: Path) -> None:
    """Best effort: a failed cleanup must not turn a successful job into an error."""
    try:
        for child in sorted(workdir.rglob("*"), reverse=True):
            child.unlink() if child.is_file() else child.rmdir()
        workdir.rmdir()
    except OSError:
        pass
