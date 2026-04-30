"""
🌫️ IMDAA Relative Humidity (RH) Processing Module
================================================
Generates Daily, Monthly, and Annual Mean Humidity from sub-daily data.
Follows: RH_mean = (1/n) * Σ RH_i
"""

import pandas as pd
import numpy as np

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL (%)", "default": True},
        ]
    },
    "correctionOutputs": {
        "note": "Humidity Product Suite: Generates RHmean across multiple temporal scales.",
        "aggregations": [
            {
                "temporal": "daily",
                "label": "DAILY",
                "defaultEnabled": True,
                "types": [
                    {"id": "avg", "label": "Daily RHmean", "default": True},
                    {"id": "max", "label": "Daily RHmax", "default": False},
                    {"id": "min", "label": "Daily RHmin", "default": False},
                ],
            },
            {
                "temporal": "monthly",
                "label": "MONTHLY",
                "defaultEnabled": True,
                "types": [
                    {"id": "avg", "label": "Monthly RHmean", "default": True},
                ],
            },
            {
                "temporal": "yearly",
                "label": "ANNUAL",
                "defaultEnabled": False,
                "types": [
                    {"id": "avg", "label": "Annual RHmean", "default": True},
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
        aggregations = [{"temporal": "daily", "types": ["avg"]}]
    
    # Resample rule mapping
    RESAMPLE_MAP = {
        "daily": "D",
        "monthly": "ME",
        "yearly": "YE"
    }
    
    # Aggregation type labels (Scientific Notation)
    LABEL_MAP = {
        "max": "RHmax",
        "min": "RHmin",
        "avg": "RHmean"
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
    
    # Pivot: rows=time, columns=locations, values=RH
    ts_pivot = df.pivot_table(index="time", columns="loc_id", values=target_var)
    ts_pivot.index = pd.to_datetime(ts_pivot.index)
    
    # ── Auto-detect Fraction → Percentage ──────────────────────────────────
    # If values are in 0-1 range, convert to 0-100
    if ts_pivot.max().max() <= 1.1 and ts_pivot.max().max() > 0:
        ts_pivot = ts_pivot * 100
    
    # ── Generate outputs ───────────────────────────────────────────────────
    results = {}
    
    for agg_config in aggregations:
        temporal = agg_config.get("temporal", "daily")
        types = agg_config.get("types", ["avg"])
        if temporal == "none":
            continue
        
        resample_rule = RESAMPLE_MAP.get(temporal, "D")
        
        for agg_type in types:
            method_name = METHOD_MAP.get(agg_type, "mean")
            label = LABEL_MAP.get(agg_type, agg_type.capitalize())
            
            # Apply resampling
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
