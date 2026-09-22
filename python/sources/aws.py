"""
AWS Open Data downloads
=======================
Fetches public climate datasets from the AWS Open Data Registry and feeds
them into the existing convert_imdaa() pipeline.

Currently supported:
  era5-pds  — ECMWF ERA5 Reanalysis hosted on S3 by ECMWF/AWS.
              Bucket: s3://era5-pds/
              Path:   <YYYY>/<MM>/data/<var>.nc  (hourly per month)
              Access: anonymous (no AWS account required)

Credentials are NEVER required for the supported public datasets. This
module never reads AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY from the
environment; it explicitly requests unsigned (anonymous) S3 access so a
misconfigured credential environment cannot accidentally gate a download.
"""

from __future__ import annotations

import json
import os
import re
import sys
import zipfile
from pathlib import Path
from typing import Generator

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from convert import TEMP_DIR, convert_imdaa, emit  # noqa: E402


class AwsError(Exception):
    """A problem with the AWS Open Data request."""


ATTRIBUTION = (
    "ERA5 data obtained from the AWS Open Data Registry, hosted by ECMWF. "
    "Licensed under the Copernicus Licence to Use Copernicus Products v1.2. "
    "Neither the European Commission nor ECMWF is responsible for any use of "
    "the Copernicus information or data it contains."
)

# ── ERA5-on-AWS catalog ───────────────────────────────────────────────────────
# Variable names as they appear inside the S3 paths. These are the NetCDF
# variable names used in the era5-pds bucket; they differ from the CDS API
# short names used by the CDS ERA5 downloader in sources/era5.py.

ERA5_PDS_VARS = [
    {"id": "air_pressure_at_mean_sea_level",
     "label": "Mean Sea Level Pressure"},
    {"id": "air_temperature_at_2_metres",
     "label": "2m Temperature"},
    {"id": "dew_point_temperature_at_2_metres",
     "label": "2m Dewpoint Temperature"},
    {"id": "eastward_wind_at_10_metres",
     "label": "10m U Wind (Eastward)"},
    {"id": "northward_wind_at_10_metres",
     "label": "10m V Wind (Northward)"},
    {"id": "precipitation_amount_1hour_Accumulation",
     "label": "Total Precipitation"},
    {"id": "surface_air_pressure",
     "label": "Surface Air Pressure"},
    {"id": "sea_surface_temperature",
     "label": "Sea Surface Temperature"},
    {"id": "skin_temperature",
     "label": "Skin Temperature"},
    {"id": "air_temperature_at_2_metres_1hour_Maximum",
     "label": "2m Temperature (Max)"},
    {"id": "air_temperature_at_2_metres_1hour_Minimum",
     "label": "2m Temperature (Min)"},
    {
        "id": ("integral_wrt_time_of_surface_direct_downwelling_"
               "shortwave_flux_in_air_1hour_Accumulation"),
        "label": "Surface Solar Radiation",
    },
    {"id": "snow_density",
     "label": "Snow Density"},
    {"id": "snow_depth",
     "label": "Snow Depth"},
]

DATASETS = {
    "era5-pds": {
        "bucket": "era5-pds",
        "label": "ERA5 Reanalysis (ECMWF)",
        "path_template": "{year}/{month:02d}/data/{var_id}.nc",
        "vars": ERA5_PDS_VARS,
        "date_min": "1979-01",
        "date_max": "2024-12",
        "attribution": ATTRIBUTION,
    },
}

_LAYOUT_ENCODING_KEYS = (
    "chunksizes", "contiguous", "original_shape", "source", "preferred_chunks"
)


# ── Month iteration ───────────────────────────────────────────────────────────

def _iter_months(date_start: str, date_end: str) -> Generator[tuple[int, int], None, None]:
    """
    Yield (year, month) tuples for each month in [date_start, date_end].
    date_start / date_end are "YYYY-MM" strings.
    """
    try:
        sy, sm = (int(x) for x in date_start.split("-"))
        ey, em = (int(x) for x in date_end.split("-"))
    except ValueError as exc:
        raise AwsError(f"Invalid date format '{date_start}' or '{date_end}' — expected YYYY-MM.") from exc

    y, m = sy, sm
    while (y, m) <= (ey, em):
        yield y, m
        m += 1
        if m > 12:
            m = 1
            y += 1


# ── S3 download ───────────────────────────────────────────────────────────────

def _get_s3_client():
    try:
        import boto3
        from botocore import UNSIGNED
        from botocore.config import Config
    except ImportError as exc:
        raise AwsError(
            "boto3 is required for AWS Open Data downloads. "
            "Install it with: pip install boto3"
        ) from exc

    # Explicitly unsigned — never use any credential from the environment.
    return boto3.client("s3", config=Config(signature_version=UNSIGNED))


def _download_s3_object(client, bucket: str, key: str, dest: Path, phase_callback) -> None:
    try:
        obj = client.head_object(Bucket=bucket, Key=key)
        total = int(obj.get("ContentLength", 0))
    except Exception:
        total = 0

    downloaded = 0

    def _progress(chunk_bytes):
        nonlocal downloaded
        downloaded += chunk_bytes
        if total:
            pct = int(downloaded / total * 100)
            phase_callback("downloading", f"{pct}% — {dest.name}")

    try:
        client.download_file(
            bucket, key, str(dest),
            Callback=_progress,
        )
    except Exception as exc:
        err = str(exc)
        if "NoSuchKey" in err or "404" in err:
            raise AwsError(
                f"File not found on S3: s3://{bucket}/{key}. "
                "The variable may not be available for this month."
            ) from exc
        raise AwsError(f"Download failed for {dest.name}: {err}") from exc


# ── Repackage ─────────────────────────────────────────────────────────────────

def _stamp(value) -> str:
    try:
        import pandas as pd
        return pd.Timestamp(value).strftime("%Y%m%d")
    except Exception:
        from datetime import datetime, timezone
        return datetime.fromtimestamp(int(value) / 1e9, tz=timezone.utc).strftime("%Y%m%d")


def _write_member(zf: zipfile.ZipFile, subset, workdir: Path, member_name: str) -> None:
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
    Repackage downloaded ERA5 NetCDF files into an IMDAA-shaped ZIP so that
    convert_imdaa() can process them without modification.
    """
    import numpy as np
    import xarray as xr

    archive = workdir / "aws_archive.zip"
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
        raise AwsError("The downloaded AWS data contained no usable variables.")
    return archive


def _write_attribution(output_csv: str, attribution: str) -> None:
    try:
        target = Path(output_csv).with_suffix(".LICENSE.txt")
        target.write_text(attribution.strip() + "\n", encoding="utf-8")
        emit("attribution", path=str(target), text=attribution)
    except OSError as exc:
        print(f"[aws] could not write attribution sidecar: {exc}", file=sys.stderr, flush=True)


def _cleanup(workdir: Path) -> None:
    try:
        for child in sorted(workdir.rglob("*"), reverse=True):
            child.unlink() if child.is_file() else child.rmdir()
        workdir.rmdir()
    except OSError:
        pass


# ── Public API ────────────────────────────────────────────────────────────────

def get_catalog() -> dict:
    """Return the dataset catalog as a JSON-serialisable dict."""
    return {
        ds_id: {
            "id": ds_id,
            "label": ds["label"],
            "vars": ds["vars"],
            "date_min": ds["date_min"],
            "date_max": ds["date_max"],
        }
        for ds_id, ds in DATASETS.items()
    }


def download_aws(spec: dict, output_csv: str, threads: int = 2,
                 job_id: str | None = None) -> dict:
    """
    Download public AWS Open Data climate files and convert them to CSV.

    spec must contain:
      dataset    — one of the keys in DATASETS (e.g. "era5-pds")
      variables  — list of variable IDs from the dataset's vars catalog
      dateStart  — "YYYY-MM" first month (inclusive)
      dateEnd    — "YYYY-MM" last month (inclusive)

    Optional:
      region     — region dict passed through to convert_imdaa()

    Returns the same {"success": bool, ...} shape as convert_imdaa().
    """
    dir_tag = f"aws_{job_id}" if job_id else f"aws_{os.getpid()}"
    workdir = Path(TEMP_DIR) / dir_tag
    workdir.mkdir(parents=True, exist_ok=True)

    result: dict = {"success": False}

    def phase(name: str, message: str | None = None) -> None:
        emit("phase", phase=name, message=message)

    try:
        dataset_id = (spec.get("dataset") or "era5-pds").strip()
        if dataset_id not in DATASETS:
            raise AwsError(
                f"Unknown dataset '{dataset_id}'. "
                f"Supported: {', '.join(DATASETS)}"
            )
        ds_cfg = DATASETS[dataset_id]
        bucket = ds_cfg["bucket"]

        variables: list[str] = spec.get("variables") or []
        if not variables:
            raise AwsError("Provide at least one variable.")

        # Validate variable IDs against catalog.
        valid_ids = {v["id"] for v in ds_cfg["vars"]}
        bad = [v for v in variables if v not in valid_ids]
        if bad:
            raise AwsError(
                f"Unknown variable(s) for {dataset_id}: {', '.join(bad)}"
            )

        date_start = (spec.get("dateStart") or "").strip()
        date_end = (spec.get("dateEnd") or "").strip()
        if not date_start or not date_end:
            raise AwsError("dateStart and dateEnd are required (YYYY-MM).")

        months = list(_iter_months(date_start, date_end))
        if not months:
            raise AwsError("Date range is empty — dateStart must be before or equal to dateEnd.")

        archive = workdir / "aws_archive.zip"

        if archive.exists() and archive.stat().st_size > 0:
            emit("info", message="Resuming: AWS archive found from previous run, skipping re-download.")
        else:
            client = _get_s3_client()
            total_files = len(variables) * len(months)
            downloaded_files = 0

            nc_files: list[Path] = []
            phase("downloading", f"Downloading {total_files} file(s) from s3://{bucket}/")

            for var_id in variables:
                for year, month in months:
                    key = ds_cfg["path_template"].format(
                        year=year, month=month, var_id=var_id
                    )
                    dest_name = f"{var_id}_{year}{month:02d}.nc"
                    dest = workdir / dest_name

                    downloaded_files += 1
                    emit("phase", phase="downloading",
                         message=f"File {downloaded_files}/{total_files}: {dest_name}")

                    if dest.exists() and dest.stat().st_size > 0:
                        emit("info", message=f"Checkpoint: {dest_name} already downloaded, skipping.")
                        nc_files.append(dest)
                        continue

                    try:
                        _download_s3_object(client, bucket, key, dest, phase)
                        if dest.exists() and dest.stat().st_size > 0:
                            nc_files.append(dest)
                        else:
                            emit("info", message=f"Warning: {dest_name} appears empty, skipping.")
                    except AwsError as exc:
                        emit("info", message=f"Warning: {exc} (skipping)")

            if not nc_files:
                raise AwsError("No files were successfully downloaded.")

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
            _write_attribution(output_csv, ds_cfg["attribution"])

        return result

    except AwsError as exc:
        emit("error", message=str(exc))
        return {"success": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001
        emit("error", message=f"AWS download failed: {exc}")
        return {"success": False, "error": str(exc)}
    finally:
        if result.get("success"):
            _cleanup(workdir)
        elif job_id:
            emit("info", message="Checkpoint data preserved for resume on restart.")
