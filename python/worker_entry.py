from __future__ import annotations
"""
IMDAA Worker Entry Point
========================
CLI interface called by the Node.js worker subprocess.

Usage:
  python worker_entry.py --mode peek   --zip /path/to.zip
  python worker_entry.py --mode convert --zip /path/to.zip \
      --variants APCP_sfc,2t,10u --output /path/to_output.csv

All progress/results are written as JSON lines to stdout.
Errors are written to stderr.
"""

import argparse
import sys
import json
import os
from pathlib import Path

# Ensure the python/ directory is on sys.path
sys.path.insert(0, str(Path(__file__).parent))

from convert import peek_components, convert_imdaa, emit


def main():
    parser = argparse.ArgumentParser(description="IMDAA NetCDF → CSV Worker")
    parser.add_argument("--mode",     required=True, choices=["peek", "convert"])
    parser.add_argument("--zip",      required=True, help="Path to the ZIP file")
    parser.add_argument("--variants", default=None,
                        help="Comma-separated filename variants (convert mode)")
    parser.add_argument("--output",   default=None,
                        help="Output CSV path (convert mode, default: <zip_stem>_wide.csv)")
    parser.add_argument("--threads",  type=int, default=4)
    parser.add_argument("--filters",  default=None, help="JSON string of spatial filter points")
    parser.add_argument("--threshold", type=float, default=50.0)
    args = parser.parse_args()

    zip_path = Path(args.zip)
    if not zip_path.exists():
        emit("error", message=f"ZIP file not found: {zip_path}")
        sys.exit(1)

    if args.mode == "peek":
        rows = peek_components(str(zip_path))
        emit("peek_result", rows=rows)

    elif args.mode == "convert":
        selected = None
        if args.variants:
            selected = [v.strip() for v in args.variants.split(",") if v.strip()]

        output = args.output
        if not output:
            output = str(zip_path.parent / (zip_path.stem + "_wide.csv"))

        spatial_filters = None
        if args.filters:
            try:
                spatial_filters = json.loads(args.filters)
            except Exception as e:
                emit("error", message=f"Invalid spatial filters JSON: {e}")
                sys.exit(1)

        result = convert_imdaa(
            str(zip_path), 
            output, 
            selected, 
            threads=args.threads,
            spatial_filters=spatial_filters,
            threshold=args.threshold
        )
        if not result["success"]:
            sys.exit(1)


if __name__ == "__main__":
    main()
