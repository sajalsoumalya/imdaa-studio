"""
Temperature Correction Module
====================================
Standard IMDAA correction module for temperature variables.
Generates Daily Tmax, Tmin, and Tmean from 3-hourly data.

As per Scientific Specification:
1. Apply K -> C conversion (T - 273.15) to every 3-hour timestep first.
2. Compute Daily Mean (Tmean), Max (Tmax), and Min (Tmin).
"""

import pandas as pd
import numpy as np

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL (Kelvin)", "default": True},
        ]
    },
    "correctionOutputs": {
        "note": "Temperature Product Suite: Generates Tmax, Tmin, and Tmean in Celsius.",
        "aggregations": [
            {
                "temporal": "daily",
                "label": "DAILY PRODUCTS",
                "defaultEnabled": True,
                "types": [
                    {"id": "max", "label": "Tmax (Max)", "default": True},
                    {"id": "min", "label": "Tmin (Min)", "default": True},
                    {"id": "avg", "label": "Tmean (Mean)", "default": True},
                ],
            },
            {
                "temporal": "monthly",
                "label": "MONTHLY SUMMARY",
                "defaultEnabled": False,
                "types": [
                    {"id": "max", "label": "Mean Tmax", "default": True},
                    {"id": "min", "label": "Mean Tmin", "default": True},
                    {"id": "avg", "label": "Mean Tmean", "default": True},
                ],
            },
        ],
    },
}


def apply_correction(df, frequency="hourly", aggregations=None, output_prefix="Output", transpose=True):
    """
    REQUIRED ENTRY POINT: Called by the IMDAA Correction Engine.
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
    
    # Aggregation type labels (Scientific Notation)
    LABEL_MAP = {
        "max": "Tmax",
        "min": "Tmin",
        "avg": "Tmean"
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
    
    # ── MANDATORY STEP 1: Kelvin → Celsius (Applied to every timestep) ──────
    # Logic: If values look like Kelvin (>100), perform the mandatory conversion.
    # This happens BEFORE any averaging as per the spec.
    if ts_pivot.max().max() > 100:
        ts_pivot = ts_pivot - 273.15
    
    # ── Generate outputs ───────────────────────────────────────────────────
    results = {}
    
    for agg_config in aggregations:
        temporal = agg_config.get("temporal", "daily")
        types = agg_config.get("types", ["max", "min", "avg"])
        
        if temporal == "none":
            filename = f"{output_prefix}_Original_Resolution_Celsius.csv"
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
            
            # ── MANDATORY STEP 2 & 3: Compute Mean and Extract Extremes ─────────
            resampled = getattr(ts_pivot.resample(resample_rule), method_name)()
            
            if not transpose:
                resampled = resampled.reset_index().melt(id_vars="time", var_name="loc_id", value_name=target_var)
                try:
                    resampled[['lat', 'lon']] = resampled['loc_id'].str.split('_', expand=True).astype(float)
                    resampled = resampled.drop(columns=['loc_id'])
                except: pass

            filename = f"{output_prefix}_{label}_{temporal.capitalize()}.csv"
            results[filename] = resampled
    
    return results
