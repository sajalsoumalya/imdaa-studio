from __future__ import annotations
"""
IMDAA Worker Entry Point
========================
CLI interface called by the Node.js worker subprocess.

Usage:
  python worker_entry.py --mode peek   --zip /path/to.zip
  python worker_entry.py --mode convert --zip /path/to.zip \
      --variants APCP_sfc,2t,10u --output /path/to_output.csv
  python worker_entry.py --mode region-inspect --region-file /path/to/region.geojson
  python worker_entry.py --mode era5-download --source '<json>' --output /path/to.csv
  python worker_entry.py --mode cmip6-download --source '<json>' --output /path/to.csv

All progress/results are written as JSON lines to stdout.
Errors are written to stderr.

Credentials are NEVER passed as arguments. era5-download reads CDS_API_TOKEN
from the environment, because argv is world-readable via /proc and the
environment is not.
"""

import argparse
import sys
import json
import os
from pathlib import Path

# Ensure the python/ directory is on sys.path
sys.path.insert(0, str(Path(__file__).parent))

from convert import peek_components, convert_imdaa, emit
from region import RegionError, inspect_region


def main():
    parser = argparse.ArgumentParser(description="IMDAA NetCDF → CSV Worker")
    parser.add_argument("--mode",     required=True,
                        choices=["peek", "convert", "region-inspect", "era5-download", "cmip6-download", "cmip6-gee-download", "aws-download"])
    parser.add_argument("--zip",      nargs="+", default=None,
                        help="Path to one or more ZIP files (peek/convert modes)")
    parser.add_argument("--variants", default=None,
                        help="Comma-separated filename variants (convert mode)")
    parser.add_argument("--output",   default=None,
                        help="Output CSV path (convert mode, default: <zip_stem>_wide.csv)")
    parser.add_argument("--threads",  type=int, default=4)
    parser.add_argument("--filters",  default=None, help="JSON string of spatial filter points")
    parser.add_argument("--threshold", type=float, default=50.0)
    parser.add_argument("--region",   default=None,
                        help="JSON region object. Supersedes --filters/--threshold; "
                             "when omitted a points region is built from them.")
    parser.add_argument("--region-file", default=None,
                        help="Path to a .geojson/.json or zipped shapefile (region-inspect mode)")
    parser.add_argument("--source",   default=None,
                        help="JSON source spec (era5-download mode): variables, "
                             "dateStart, dateEnd, hours, levels, region")
    parser.add_argument("--job-id",  default=None,
                        help="Stable job identifier for checkpoint/resume. "
                             "When set, work directories use this instead of PID, "
                             "enabling restart without re-doing completed phases.")
    args = parser.parse_args()

    # region-inspect needs no ZIP, so validate inputs per mode rather than
    # forcing --zip to be required for every mode.
    if args.mode == "region-inspect":
        if not args.region_file:
            emit("error", message="--region-file is required for region-inspect mode.")
            sys.exit(1)
        if not Path(args.region_file).exists():
            emit("error", message=f"Region file not found: {args.region_file}")
            sys.exit(1)
        try:
            emit("region_info", **inspect_region(args.region_file))
        except RegionError as exc:
            emit("error", message=str(exc))
            sys.exit(1)
        except Exception as exc:
            emit("error", message=f"Could not read region file: {exc}")
            sys.exit(1)
        return

    # era5-download has no ZIP either: it produces one. Handled before the --zip
    # check for the same reason as region-inspect.
    if args.mode == "era5-download":
        if not args.source:
            emit("error", message="--source is required for era5-download mode.")
            sys.exit(1)
        if not args.output:
            emit("error", message="--output is required for era5-download mode.")
            sys.exit(1)
        try:
            spec = json.loads(args.source)
        except Exception as e:
            emit("error", message=f"Invalid source JSON: {e}")
            sys.exit(1)

        # Imported here, not at module scope: era5.py pulls in cdsapi, and a
        # peek or convert run must not fail because an ERA5-only dependency is
        # missing from an older image.
        try:
            from sources.era5 import download_era5
        except ImportError as e:
            emit("error", message=f"ERA5 support is unavailable in this worker: {e}")
            sys.exit(1)

        result = download_era5(spec, args.output, threads=args.threads, job_id=args.job_id)
        if not result["success"]:
            sys.exit(1)
        return

    if args.mode == "cmip6-download":
        if not args.source:
            emit("error", message="--source is required for cmip6-download mode.")
            sys.exit(1)
        if not args.output:
            emit("error", message="--output is required for cmip6-download mode.")
            sys.exit(1)
        try:
            spec = json.loads(args.source)
        except Exception as e:
            emit("error", message=f"Invalid source JSON: {e}")
            sys.exit(1)

        try:
            from sources.cmip6 import download_cmip6
        except ImportError as e:
            emit("error", message=f"CMIP6 support is unavailable in this worker: {e}")
            sys.exit(1)

        result = download_cmip6(spec, args.output, threads=args.threads, job_id=args.job_id)
        if not result["success"]:
            sys.exit(1)
        return

    if args.mode == "aws-download":
        if not args.source:
            emit("error", message="--source is required for aws-download mode.")
            sys.exit(1)
        if not args.output:
            emit("error", message="--output is required for aws-download mode.")
            sys.exit(1)
        try:
            spec = json.loads(args.source)
        except Exception as e:
            emit("error", message=f"Invalid source JSON: {e}")
            sys.exit(1)

        try:
            from sources.aws import download_aws
        except ImportError as e:
            emit("error", message=f"AWS Open Data support is unavailable in this worker: {e}")
            sys.exit(1)

        result = download_aws(spec, args.output, threads=args.threads, job_id=args.job_id)
        if not result["success"]:
            sys.exit(1)
        return

    if args.mode == "cmip6-gee-download":
        if not args.source:
            emit("error", message="--source is required for cmip6-gee-download mode.")
            sys.exit(1)
        if not args.output:
            emit("error", message="--output is required for cmip6-gee-download mode.")
            sys.exit(1)
        try:
            spec = json.loads(args.source)
        except Exception as e:
            emit("error", message=f"Invalid source JSON: {e}")
            sys.exit(1)

        try:
            from sources.cmip6_gee import download_cmip6_gee
        except ImportError as e:
            emit("error", message=f"GEE CMIP6 support is unavailable in this worker: {e}")
            sys.exit(1)

        result = download_cmip6_gee(spec, args.output, threads=args.threads, job_id=args.job_id)
        if not result["success"]:
            sys.exit(1)
        return

    if not args.zip:
        emit("error", message=f"--zip is required for {args.mode} mode.")
        sys.exit(1)

    zip_paths = [Path(z) for z in args.zip]
    for zp in zip_paths:
        if not zp.exists():
            emit("error", message=f"ZIP file not found: {zp}")
            sys.exit(1)

    if args.mode == "peek":
        rows, grid = peek_components([str(z) for z in zip_paths])
        # grid is the dataset's real horizontal resolution and extent; the
        # dashboard uses it to size a bounding-box selection. Always present as a
        # key so the client can distinguish "not sent" from "not readable".
        emit("peek_result", rows=rows, grid=grid)

    elif args.mode == "convert":
        selected = None
        if args.variants:
            selected = [v.strip() for v in args.variants.split(",") if v.strip()]

        output = args.output
        if not output:
            first_zip = zip_paths[0]
            output = str(first_zip.parent / (first_zip.stem + "_wide.csv"))

        spatial_filters = None
        if args.filters:
            try:
                spatial_filters = json.loads(args.filters)
            except Exception as e:
                emit("error", message=f"Invalid spatial filters JSON: {e}")
                sys.exit(1)

        region = None
        if args.region:
            try:
                region = json.loads(args.region)
            except Exception as e:
                emit("error", message=f"Invalid region JSON: {e}")
                sys.exit(1)

        result = convert_imdaa(
            [str(z) for z in zip_paths],
            output,
            selected,
            threads=args.threads,
            spatial_filters=spatial_filters,
            threshold=args.threshold,
            region=region,
            job_id=args.job_id,
        )
        if not result["success"]:
            sys.exit(1)


if __name__ == "__main__":
    main()
