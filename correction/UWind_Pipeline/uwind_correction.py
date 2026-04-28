"""
🌬️ IMDAA U-Wind (10m) Processing Module
=======================================
Standard IMDAA correction module for U-component wind at 10m.
Handles temporal aggregation (Daily/Monthly/Yearly) and multi-location summary.
"""

import pandas as pd
import numpy as np


def apply_correction(df, frequency="hourly", aggregations=None, output_prefix="Output"):
    """
    IMDAA Engine Entry Point.
    """
    # Default aggregations if none provided
    if not aggregations:
        aggregations = [{"temporal": "daily", "types": ["avg"]}]

    RESAMPLE_MAP = {"daily": "D", "monthly": "ME", "yearly": "YE"}
    LABEL_MAP = {"max": "Umax", "min": "Umin", "avg": "Uavg"}
    METHOD_MAP = {"max": "max", "min": "min", "avg": "mean"}

    meta_cols = ["lat", "lon", "time", "station", "height", "grid", "loc_id"]
    var_cols = [c for c in df.columns if c.lower() not in [m.lower() for m in meta_cols]]
    if not var_cols: return {"error": pd.DataFrame({"msg": ["No variable found"]})}
    target_var = var_cols[0]

    df = df.copy()
    df["time"] = pd.to_datetime(df["time"])
    df["loc_id"] = df["lat"].round(4).astype(str) + "_" + df["lon"].round(4).astype(str)
    ts_pivot = df.pivot_table(index="time", columns="loc_id", values=target_var)

    results = {}
            method = "mean" if agg_type == "avg" else agg_type
            label = "UWind_avg" if agg_type == "avg" else f"UWind_{agg_type}"
            
            try:
                resampled = getattr(ts_pivot.resample(resample_rule), method)()
                filename = f"{output_prefix}_{label}_{temporal}.csv"
                results[filename] = resampled
            except AttributeError:
                continue

    return results
