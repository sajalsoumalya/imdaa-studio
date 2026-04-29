"""
🌬️ IMDAA V-Wind (10m) Processing Module
=======================================
Standard IMDAA correction module for V-component wind at 10m.
Handles temporal aggregation (Daily/Monthly/Yearly) and multi-location summary.
"""

import pandas as pd
import numpy as np

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL", "default": True},
            {"id": "converted", "label": "UNIT CONVERTED", "default": False},
        ]
    },
    "correctionOutputs": {
        "note": "Wind outputs can be generated for any module-declared temporal level.",
        "aggregations": [
            {
                "temporal": "daily",
                "label": "DAILY",
                "defaultEnabled": True,
                "types": [
                    {"id": "max", "label": "Max", "default": False},
                    {"id": "min", "label": "Min", "default": False},
                    {"id": "avg", "label": "Avg", "default": True},
                ],
            },
            {
                "temporal": "monthly",
                "label": "MONTHLY",
                "defaultEnabled": False,
                "types": [
                    {"id": "max", "label": "Max", "default": False},
                    {"id": "min", "label": "Min", "default": False},
                    {"id": "avg", "label": "Avg", "default": True},
                ],
            },
        ],
    },
}


def apply_correction(df, frequency="hourly", aggregations=None, output_prefix="Output", transpose=True):
    """
    IMDAA V-Wind Processing Pipeline.
    """
    if not aggregations:
        aggregations = [{"temporal": "daily", "types": ["avg"]}]

    RESAMPLE_MAP = {"daily": "D", "monthly": "ME", "yearly": "YE"}
    LABEL_MAP = {"max": "Vmax", "min": "Vmin", "avg": "Vavg"}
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
    for agg in aggregations:
        temporal = agg.get("temporal", "daily")
        if temporal == "none":
            continue
        rule = RESAMPLE_MAP.get(temporal, "D")
        for t in agg.get("types", ["avg"]):
            method = METHOD_MAP.get(t, "mean")
            label = LABEL_MAP.get(t, t.capitalize())
            resampled = getattr(ts_pivot.resample(rule), method)()

            if not transpose:
                resampled = resampled.reset_index().melt(id_vars="time", var_name="loc_id", value_name=target_var)
                try:
                    resampled[['lat', 'lon']] = resampled['loc_id'].str.split('_', expand=True).astype(float)
                    resampled = resampled.drop(columns=['loc_id'])
                except: pass

            results[f"{output_prefix}_{label}_{temporal}.csv"] = resampled

    return results
