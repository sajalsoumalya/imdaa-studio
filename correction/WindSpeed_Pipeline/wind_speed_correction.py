import pandas as pd
import numpy as np

# ── Module Metadata ───────────────────────────────────────────────────────────
REQUIRED_VARIABLES = ["U-component", "V-component"]

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL (U/V)", "default": True},
            {"id": "converted", "label": "UNIT CONVERTED", "default": False},
        ]
    },
    "correctionOutputs": {
        "aggregations": [
            {
                "temporal": "daily",
                "label": "Daily",
                "types": [
                    {"id": "ws_daily", "label": "Mean Wind Speed (10m)", "default": True},
                    {"id": "u2", "label": "Corrected Wind Speed (2m)", "default": True},
                ]
            }
        ]
    }
}

def apply_correction(df, frequency="hourly", aggregations=None):
    """
    Scientific Module for Wind Speed Calibration.
    Logic:
    1. WS = sqrt(U^2 + V^2)
    2. Daily Mean WS_10m
    3. u2 = 0.748 * WS_10m (Height conversion 10m -> 2m)
    """
    
    # ── Identify mapped variables ─────────────────────────────────────────────
    # Metadata columns to exclude
    _META = {"lat", "lon", "time", "station", "height", "grid", "loc_id", "date"}
    var_cols = [c for c in df.columns if c.lower() not in _META]
    
    if len(var_cols) < 2:
        return {"error": "Wind Speed module requires both U and V components mapped."}
    
    u_col = var_cols[0]
    v_col = var_cols[1]
    
    df = df.copy()
    df["time"] = pd.to_datetime(df["time"], errors="coerce", format="mixed")
    df["date"] = df["time"].dt.date
    
    # ── Compute Instantaneous Wind Speed (10m) ───────────────────────────────
    df["ws_10m"] = np.sqrt(df[u_col]**2 + df[v_col]**2)
    
    results = {}
    
    # ── Process Aggregations ──────────────────────────────────────────────────
    for agg in (aggregations or []):
        temp = agg.get("temporal")
        types = agg.get("types", [])
        
        if temp == "daily":
            # Group by loc_id and date
            # We keep lat/lon for identification
            grouped = df.groupby(["loc_id", "date", "lat", "lon"])
            daily_ws = grouped["ws_10m"].mean().reset_index()
            
            if "ws_daily" in types:
                results["Daily_Wind_Speed_10m"] = daily_ws.rename(columns={"ws_10m": "WindSpeed_10m", "date": "time"})
            
            if "u2" in types:
                # u2 = 0.748 * WS_10m
                u2_df = daily_ws.copy()
                u2_df["u2"] = u2_df["ws_10m"] * 0.748
                results["Corrected_Wind_Speed_2m"] = u2_df.rename(columns={"u2": "WS_2m", "date": "time"}).drop(columns=["ws_10m"])
                
    return results
