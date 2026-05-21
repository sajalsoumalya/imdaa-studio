import pandas as pd
import numpy as np

# ── Module Metadata ───────────────────────────────────────────────────────────
REQUIRED_VARIABLES = ["Temperature (K)", "Relative Humidity (%)"]

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL (T/RH)", "default": True},
        ]
    },
    "correctionOutputs": {
        "note": "Atmospheric Moisture Products: Generates ES (Saturation) and EA (Actual) Vapor Pressure.",
        "aggregations": [
            {
                "temporal": "daily",
                "label": "DAILY PRODUCTS",
                "defaultEnabled": True,
                "types": [
                    {"id": "es_daily", "label": "Daily ES (Saturation)", "default": True},
                    {"id": "ea_daily", "label": "Daily EA (Actual)", "default": True},
                    {"id": "vpd_daily", "label": "Daily Mean VPD", "default": False},
                ]
            }
        ]
    }
}

def apply_correction(df, frequency="hourly", aggregations=None, transpose=True):
    """
    Scientific Module for Vapor Pressure Products.
    Implements FAO-56 recommended methodology.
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
    
    # ── MANDATORY STEP: Kelvin → Celsius ──────────────────────────────────
    # If values > 100, assume Kelvin and convert
    if df[t_col].max() > 100:
        df[t_col] = df[t_col] - 273.15
        
    # Helper for e0(T)
    def e0(t):
        return 0.6108 * np.exp((17.27 * t) / (t + 237.3))
    
    # Instantaneous ES and EA for sub-daily analysis
    df["es_inst"] = e0(df[t_col])
    df["ea_inst"] = df["es_inst"] * (df[rh_col] / 100.0)
    df["vpd_inst"] = df["es_inst"] - df["ea_inst"]
    
    def finalize(out_df, val_col):
        """transpose=True → wide (pivot); transpose=False → long (drop loc_id string col)"""
        if not transpose:
            if "loc_id" in out_df.columns:
                out_df = out_df.drop(columns=["loc_id"])
            return out_df
        if "loc_id" not in out_df.columns:
            return out_df
        return out_df.pivot_table(index="time", columns="loc_id", values=val_col)

    results = {}
    for agg in (aggregations or []):
        temp = agg.get("temporal")
        types = agg.get("types", [])
        
        if temp == "daily":
            # Grouping columns
            group_cols = ["date"]
            for c in ["loc_id", "lat", "lon"]:
                if c in df.columns: group_cols.append(c)
                
            grouped = df.groupby(group_cols)
            
            # Extract Extremes for FAO-56 formulas
            daily_stats = grouped.agg({
                t_col: ["min", "max"],
                rh_col: ["min", "max"],
                "vpd_inst": "mean"
            }).reset_index()
            
            daily_stats.columns = group_cols + ["t_min", "t_max", "rh_min", "rh_max", "vpd_mean"]
            
            # e0(Tmax) and e0(Tmin)
            e0_tmin = e0(daily_stats["t_min"])
            e0_tmax = e0(daily_stats["t_max"])
            
            # ── 1. Daily Saturation Vapor Pressure (ES) ───────────────────────
            if "es_daily" in types:
                daily_stats["es"] = (e0_tmax + e0_tmin) / 2.0
                out = daily_stats[group_cols + ["es"]].rename(columns={"es": "ES", "date": "time"})
                results["Daily_Saturation_Vapor_Pressure_ES"] = finalize(out, "ES")
            
            # ── 2. Daily Actual Vapor Pressure (EA) - Preferred ───────────────
            if "ea_daily" in types:
                # ea = [e0(Tmin) * (RHmax/100) + e0(Tmax) * (RHmin/100)] / 2
                daily_stats["ea"] = (e0_tmin * daily_stats["rh_max"] + e0_tmax * daily_stats["rh_min"]) / 200.0
                out = daily_stats[group_cols + ["ea"]].rename(columns={"ea": "EA", "date": "time"})
                results["Daily_Actual_Vapor_Pressure_EA"] = finalize(out, "EA")
            
            if "vpd_daily" in types:
                out = daily_stats[group_cols + ["vpd_mean"]].rename(columns={"vpd_mean": "VPD", "date": "time"})
                results["Daily_Mean_Vapor_Pressure_Deficit"] = finalize(out, "VPD")

    return results
