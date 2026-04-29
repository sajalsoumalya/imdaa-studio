import pandas as pd
import numpy as np

# ── Module Metadata ───────────────────────────────────────────────────────────
REQUIRED_VARIABLES = ["Temperature (Celsius)", "Relative Humidity (%)"]

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL (T/RH)", "default": True},
            {"id": "converted", "label": "UNIT CONVERTED", "default": False},
        ]
    },
    "correctionOutputs": {
        "aggregations": [
            {
                "temporal": "sub-daily",
                "label": "Sub-Daily",
                "types": [
                    {"id": "vpd", "label": "Vapor Pressure Deficit (VPD)", "default": True},
                ]
            },
            {
                "temporal": "daily",
                "label": "Daily",
                "types": [
                    {"id": "vpd_daily", "label": "Mean Daily VPD", "default": True},
                    {"id": "ea_preferred", "label": "Actual Vapor Pressure (ea - Preferred)", "default": False},
                ]
            }
        ]
    }
}

def apply_correction(df, frequency="hourly", aggregations=None, transpose=True):
    """
    Scientific Module for Vapor Pressure Deficit (VPD) Calibration.
    Required for Potential Evapotranspiration (PET) models.
    """
    _META = {"lat", "lon", "time", "station", "height", "grid", "loc_id", "date"}
    var_cols = [c for c in df.columns if c.lower() not in _META]
    
    if len(var_cols) < 2:
        return {"error": "VPD module requires both Temperature and RH components mapped."}
    
    t_col = var_cols[0]
    rh_col = var_cols[1]
    
    df = df.copy()
    df["time"] = pd.to_datetime(df["time"], errors="coerce", format="mixed")
    df["date"] = df["time"].dt.date
    
    # ── 1. Saturation Vapor Pressure es(T) ──────────────────────────────────
    df["es"] = 0.6108 * np.exp((17.27 * df[t_col]) / (df[t_col] + 237.3))
    
    # ── 2. Actual Vapor Pressure ea ─────────────────────────────────────────
    df["ea_simple"] = df["es"] * (df[rh_col] / 100.0)
    df["vpd"] = df["es"] - df["ea_simple"]
    
    def finalize(out_df, val_col):
        if not transpose or "loc_id" not in out_df.columns:
            return out_df
        return out_df.pivot_table(index="time", columns="loc_id", values=val_col)

    results = {}
    for agg in (aggregations or []):
        temp = agg.get("temporal")
        types = agg.get("types", [])
        
        if temp == "sub-daily":
            if "vpd" in types:
                cols = [c for c in df.columns if c.lower() in _META] + ["vpd"]
                out = df[cols].rename(columns={"vpd": "VPD"})
                results["SubDaily_VPD"] = finalize(out, "VPD")
        
        if temp == "daily":
            # Grouping columns
            group_cols = ["date"]
            for c in ["loc_id", "lat", "lon"]:
                if c in df.columns: group_cols.append(c)
                
            grouped = df.groupby(group_cols)
            
            if "vpd_daily" in types:
                daily_vpd = grouped["vpd"].mean().reset_index()
                out = daily_vpd.rename(columns={"vpd": "VPD", "date": "time"})
                results["Daily_Mean_VPD"] = finalize(out, "VPD")
            
            if "ea_preferred" in types:
                daily_stats = grouped.agg({
                    t_col: ["min", "max"],
                    rh_col: ["min", "max"]
                }).reset_index()
                
                daily_stats.columns = group_cols + ["t_min", "t_max", "rh_min", "rh_max"]
                
                es_tmin = 0.6108 * np.exp((17.27 * daily_stats["t_min"]) / (daily_stats["t_min"] + 237.3))
                es_tmax = 0.6108 * np.exp((17.27 * daily_stats["t_max"]) / (daily_stats["t_max"] + 237.3))
                
                daily_stats["ea"] = (es_tmin * daily_stats["rh_max"] + es_tmax * daily_stats["rh_min"]) / 200.0
                out = daily_stats[group_cols + ["ea"]].rename(columns={"ea": "ea_preferred", "date": "time"})
                results["Daily_Actual_Vapor_Pressure_Pref"] = finalize(out, "ea_preferred")

    return results
