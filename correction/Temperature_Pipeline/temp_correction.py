"""
IMDAA Temperature Correction Module
====================================
Standard IMDAA correction module for temperature variables.
Supports configurable temporal aggregation (daily/monthly/yearly)
and aggregation types (max/min/avg).

Upload this via Settings → Correction Engine → UPLOAD_SCIENTIFIC_MODULE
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
        "note": "Temperature correction outputs can be generated at multiple temporal levels.",
        "aggregations": [
            {
                "temporal": "daily",
                "label": "DAILY",
                "defaultEnabled": True,
                "types": [
                    {"id": "max", "label": "Max", "default": True},
                    {"id": "min", "label": "Min", "default": True},
                    {"id": "avg", "label": "Avg", "default": True},
                ],
            },
            {
                "temporal": "monthly",
                "label": "MONTHLY",
                "defaultEnabled": False,
                "types": [
                    {"id": "max", "label": "Max", "default": True},
                    {"id": "min", "label": "Min", "default": True},
                    {"id": "avg", "label": "Avg", "default": True},
                ],
            },
        ],
    },
}


def apply_correction(df, frequency="hourly", aggregations=None, output_prefix="Output", transpose=True):
    """
    REQUIRED ENTRY POINT: Called by the IMDAA Correction Engine.
    
    Parameters:
    -----------
    df : pd.DataFrame
        Input DataFrame with columns: time, lat, lon, and data column(s)
    frequency : str
        Source data frequency: "hourly", "6hourly", "daily"
    aggregations : list of dict, optional
        Each dict has {"temporal": "daily"|"monthly"|"yearly", "types": ["max","min","avg"]}
        If None, defaults to daily max/min/avg.
    output_prefix : str
        Base name for output files (e.g., "Archive")
    transpose : bool, optional (default: True)
        If True, returns data in station-per-column format (Time-Series Matrix).
        If False, returns data in long-form (standard CSV rows).
    
    Returns:
    --------
    dict : { "filename.csv": pd.DataFrame }
        Keys are descriptive filenames, values are result DataFrames
    """
    
    # Default aggregations if none provided
    if not aggregations:
        aggregations = [{"temporal": "daily", "types": ["max", "min", "avg"]}]
    
    # Resample rule mapping
    RESAMPLE_MAP = {
        "daily": "D",
        "monthly": "ME",
        "yearly": "YE"
    }
    
    # Aggregation type labels
    LABEL_MAP = {
        "max": "Tmax",
        "min": "Tmin",
        "avg": "Tavg"
    }
    
    # Method mapping
    METHOD_MAP = {
        "max": "max",
        "min": "min",
        "avg": "mean"
    }
    
    # ── Identify variable columns ──────────────────────────────────────────
    meta_cols = ["lat", "lon", "time", "station", "height", "grid", "loc_id"]
    var_cols = [c for c in df.columns if c.lower() not in [m.lower() for m in meta_cols]]
    
    if not var_cols:
        return {"error": pd.DataFrame({"message": ["No variable columns found"]})}
    
    target_var = var_cols[0]
    
    # ── Prepare time series ────────────────────────────────────────────────
    df = df.copy()
    df["time"] = pd.to_datetime(df["time"])
    
    # Create location IDs for spatial grouping
    df["loc_id"] = df["lat"].round(4).astype(str) + "_" + df["lon"].round(4).astype(str)
    
    # Pivot: rows=time, columns=locations, values=temperature
    ts_pivot = df.pivot_table(index="time", columns="loc_id", values=target_var)
    ts_pivot.index = pd.to_datetime(ts_pivot.index)
    
    # ── Auto-detect Kelvin → Celsius ───────────────────────────────────────
    if ts_pivot.max().max() > 200:
        ts_pivot = ts_pivot - 273.15
    
    # ── Generate outputs ───────────────────────────────────────────────────
    results = {}
    
    for agg_config in aggregations:
        temporal = agg_config.get("temporal", "daily")
        types = agg_config.get("types", ["max", "min", "avg"])
        
        if temporal == "none":
            # Just return the pivoted data as-is (Original resolution)
            filename = f"{output_prefix}_Original.csv"
            resampled = ts_pivot.copy()
            
            if not transpose:
                resampled = resampled.reset_index().melt(id_vars="time", var_name="loc_id", value_name=target_var)
                try:
                    resampled[['lat', 'lon']] = resampled['loc_id'].str.split('_', expand=True).astype(float)
                    resampled = resampled.drop(columns=['loc_id'])
                except: pass
            
            results[filename] = resampled
            continue

        resample_rule = RESAMPLE_MAP.get(temporal, "D")
        
        for agg_type in types:
            method_name = METHOD_MAP.get(agg_type, "mean")
            label = LABEL_MAP.get(agg_type, agg_type.capitalize())
            
            # Apply resampling
            resampled = getattr(ts_pivot.resample(resample_rule), method_name)()
            
            # If user UNCHECKED transpose, melt it back to long form
            if not transpose:
                resampled = resampled.reset_index().melt(id_vars="time", var_name="loc_id", value_name=target_var)
                # Split loc_id back to lat/lon if possible
                try:
                    resampled[['lat', 'lon']] = resampled['loc_id'].str.split('_', expand=True).astype(float)
                    resampled = resampled.drop(columns=['loc_id'])
                except: pass

            # Build descriptive filename
            filename = f"{output_prefix}_{label}_{temporal}.csv"
            results[filename] = resampled
    
    return results
