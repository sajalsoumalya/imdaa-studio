import pandas as pd
import numpy as np

# ── Module Metadata ───────────────────────────────────────────────────────────
REQUIRED_VARIABLES = ["U-component", "V-component"]

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL (U/V)", "default": True},
        ]
    },
    "correctionOutputs": {
        "aggregations": [
            {
                "temporal": "sub-daily",
                "label": "Sub-Daily",
                "types": [
                    {"id": "ws_10m", "label": "Wind Speed (10m)", "default": True}
                ]
            },
            {
                "temporal": "daily",
                "label": "Daily",
                "types": [
                    {"id": "ws_daily", "label": "Mean Wind Speed (Daily)", "default": True},
                    {"id": "u2", "label": "Wind Speed at 2m (u2)", "default": False}
                ]
            }
        ]
    }
}

def apply_correction(df, frequency="hourly", aggregations=None, transpose=True):
    """
    Scientific Module for Wind Speed Calibration.
    Logic (per research spec):
    1. Compute instantaneous WS = sqrt(U^2 + V^2)
    2. Compute Daily Mean WS_daily = mean(WS)
    3. Convert 10m -> 2m: u2 = 0.748 * WS_daily
    """
    
    # Identify variable columns (excluding metadata)
    _META = {"lat", "lon", "time", "station", "height", "grid", "loc_id", "date"}
    var_cols = [c for c in df.columns if c.lower() not in _META]
    
    if len(var_cols) < 2:
        return {"error": "Wind Speed module requires both U and V components."}
    
    u_col = var_cols[0]
    v_col = var_cols[1]
    
    df = df.copy()
    df["time"] = pd.to_datetime(df["time"], errors="coerce", format="mixed")
    df["date"] = df["time"].dt.date

    # Ensure numeric and handle potential duplicate column names
    u_vals = pd.to_numeric(df[u_col].iloc[:, 0] if isinstance(df[u_col], pd.DataFrame) else df[u_col], errors="coerce").fillna(0)
    v_vals = pd.to_numeric(df[v_col].iloc[:, 0] if isinstance(df[v_col], pd.DataFrame) else df[v_col], errors="coerce").fillna(0)
    
    # 1. Compute Instantaneous Wind Speed
    df["ws_10m"] = np.sqrt(u_vals**2 + v_vals**2)
    
    def finalize(out_df, val_col):
        """transpose=True → wide (pivot); transpose=False → long (drop loc_id string col)"""
        if not transpose:
            # Drop redundant loc_id string column; lat/lon are already separate columns
            if "loc_id" in out_df.columns:
                out_df = out_df.drop(columns=["loc_id"])
            return out_df
        if "loc_id" not in out_df.columns:
            return out_df  # Can't pivot without loc_id
        return out_df.pivot_table(index="time", columns="loc_id", values=val_col)

    results = {}
    for agg in (aggregations or []):
        temp = agg.get("temporal")
        types = agg.get("types", [])
        
        if temp == "sub-daily":
            if "ws_10m" in types:
                cols = [c for c in df.columns if c.lower() in _META] + ["ws_10m"]
                out = df[cols].rename(columns={"ws_10m": "WindSpeed_10m"})
                results["SubDaily_Wind_Speed_10m"] = finalize(out, "WindSpeed_10m")
        
        if temp == "daily":
            # Defensive check for grouping columns
            group_cols = ["date"]
            for c in ["loc_id", "lat", "lon"]:
                if c in df.columns: group_cols.append(c)
                
            grouped = df.groupby(group_cols)
            daily_ws = grouped["ws_10m"].mean().reset_index()
            
            if "ws_daily" in types:
                out = daily_ws.rename(columns={"ws_10m": "WindSpeed_10m", "date": "time"})
                results["Daily_Wind_Speed_10m"] = finalize(out, "WindSpeed_10m")
            
            if "u2" in types:
                u2_df = daily_ws.copy()
                u2_df["u2"] = u2_df["ws_10m"] * 0.748
                out = u2_df.rename(columns={"u2": "WS_2m", "date": "time"}).drop(columns=["ws_10m"])
                results["Corrected_Wind_Speed_2m"] = finalize(out, "WS_2m")
                
    return results
