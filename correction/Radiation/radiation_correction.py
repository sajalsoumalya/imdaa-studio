import pandas as pd
import numpy as np

# ── Module Metadata ───────────────────────────────────────────────────────────
REQUIRED_VARIABLES = ["Net SW Flux (W/m2)", "Net LW Flux (W/m2)"]

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL (W/m2)", "default": True},
        ]
    },
    "correctionOutputs": {
        "note": "Radiation Energy Suite: Converts 3-hourly flux (W/m2) to Daily Energy (MJ/m2/day).",
        "aggregations": [
            {
                "temporal": "daily",
                "label": "DAILY RADIATION",
                "defaultEnabled": True,
                "types": [
                    {"id": "sw_daily", "label": "Daily SW (MJ/m2)", "default": True},
                    {"id": "lw_daily", "label": "Daily LW (MJ/m2)", "default": True},
                    {"id": "rn_daily", "label": "Daily Rn (Total)", "default": True},
                ]
            }
        ]
    }
}

def apply_correction(df, frequency="hourly", aggregations=None, output_prefix="Output", transpose=True):
    """
    Radiation Module: Converts 3-hourly instantaneous flux to daily integrated energy.
    Formula: R_daily (MJ) = Σ (R_flux * 3 * 3600 / 10^6) = Σ (R_flux * 0.03888)
    """
    _META = {"lat", "lon", "time", "station", "height", "grid", "loc_id", "date"}
    var_cols = [c for c in df.columns if c.lower() not in _META]
    
    if len(var_cols) < 2:
        return {"error": pd.DataFrame({"message": ["Radiation module requires both SW and LW flux components mapped."]}) }

    # ── Preparation ───────────────────────────────────────────────────────────
    df = df.copy()
    df["time"] = pd.to_datetime(df["time"])
    df["loc_id"] = df["lat"].round(4).astype(str) + "_" + df["lon"].round(4).astype(str)
    
    sw_col = var_cols[0]
    lw_col = var_cols[1]
    
    # Unit conversion factor for 3-hourly data to MJ/m2
    # (Watts * 3 hours * 3600 seconds) / 1,000,000
    FACTOR = 0.03888
    
    # Pivot for resampling
    sw_ts = df.pivot_table(index="time", columns="loc_id", values=sw_col)
    lw_ts = df.pivot_table(index="time", columns="loc_id", values=lw_col)
    
    # ── Compute Integrals ─────────────────────────────────────────────────────
    # Integrate SW and LW over the day
    sw_integrated = (sw_ts * FACTOR).resample("D").sum()
    lw_integrated = (lw_ts * FACTOR).resample("D").sum()
    
    # Net Radiation (Rn)
    rn_integrated = sw_integrated + lw_integrated
    
    # ── Build Results ─────────────────────────────────────────────────────────
    results = {}
    
    # Helper to format output
    def format_df(res_df, label):
        if not transpose:
            res_df = res_df.reset_index().melt(id_vars="time", var_name="loc_id", value_name="value")
            try:
                res_df[['lat', 'lon']] = res_df['loc_id'].str.split('_', expand=True).astype(float)
                res_df = res_df.drop(columns=['loc_id'])
            except: pass
        return res_df

    # Default to all if none provided
    if not aggregations:
        aggregations = [{"temporal": "daily", "types": ["sw_daily", "lw_daily", "rn_daily"]}]
    
    for agg in aggregations:
        if agg.get("temporal") == "daily":
            types = agg.get("types", [])
            if "sw_daily" in types:
                results[f"{output_prefix}_NetSW_Daily_MJ.csv"] = format_df(sw_integrated, "SW")
            if "lw_daily" in types:
                results[f"{output_prefix}_NetLW_Daily_MJ.csv"] = format_df(lw_integrated, "LW")
            if "rn_daily" in types:
                results[f"{output_prefix}_NetRn_Daily_MJ.csv"] = format_df(rn_integrated, "Rn")
                
    return results
