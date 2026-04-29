"""
🛠️ IMDAA Spatial Rounding & Formatting Module
=============================================
Utility module for standardizing lat/lon precision and temporal formatting.
Inspired by the Colab IMDAA conversion pipeline.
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
        "note": "This utility module emits source-resolution standardized output instead of temporal aggregates.",
        "aggregations": [
            {
                "temporal": "source",
                "label": "SOURCE",
                "defaultEnabled": True,
                "types": [
                    {"id": "standardized", "label": "Standardized", "default": True},
                ],
            },
        ],
    },
}


def apply_correction(df, frequency="hourly", aggregations=None, output_prefix="Output", transpose=False):
    """
    IMDAA Spatial Rounding & Formatting utility.
    """
    df = df.copy()
    
    # 1. Standardize Lat/Lon Precision
    if 'lat' in df.columns: df['lat'] = df['lat'].round(4)
    if 'lon' in df.columns: df['lon'] = df['lon'].round(4)
    if 'time' in df.columns: df['time'] = pd.to_datetime(df["time"])

    meta_cols = ["lat", "lon", "time", "station", "height", "grid", "loc_id"]
    var_cols = [c for c in df.columns if c.lower() not in [m.lower() for m in meta_cols]]
    if not var_cols: return df
    target_var = var_cols[0]

    requested = aggregations or [{"temporal": "source", "types": ["standardized"]}]
    enabled_types = {
        type_id
        for agg in requested
        if agg.get("temporal") != "none"
        for type_id in agg.get("types", [])
    }
    if "standardized" not in enabled_types:
        return {}

    if transpose:
        df["loc_id"] = df["lat"].astype(str) + "_" + df["lon"].astype(str)
        df = df.pivot_table(index="time", columns="loc_id", values=target_var)
    
    return {f"{output_prefix}_Standardized.csv": df}
