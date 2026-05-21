import pandas as pd
import numpy as np

REQUIRED_VARIABLES = ["Precipitation"]
import zipfile
import tempfile
import os
from pathlib import Path

# ── Aggregation Schema ────────────────────────────────────────────────────────
# This defines what the PWA UI shows in Step 2.
# 'temporal' maps to toggle rows.
# 'types' map to checkboxes within those rows.

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original",      "label": "ORIGINAL",           "default": True},
            {"id": "converted",     "label": "UNIT CONVERTED",      "default": False},
            {"id": "hourly_actual", "label": "HOURLY ACTUAL RAIN",  "default": True},
        ]
    },
    "correctionOutputs": {
        "note": "Rainfall Erosivity (EI30) module — Wischmeier & Smith (1978).",
        "aggregations": [
            {
                "temporal": "daily",
                "label": "DAILY",
                "defaultEnabled": True,
                "types": [
                    {"id": "rain", "label": "Rainfall",        "default": True},
                    {"id": "ei30", "label": "Erosivity (EI30)", "default": True},
                ],
            },
            {
                "temporal": "monthly",
                "label": "MONTHLY",
                "defaultEnabled": True,
                "types": [
                    {"id": "rain",       "label": "Rainfall",           "default": True},
                    {"id": "ei30",       "label": "Erosivity (EI30)",    "default": True},
                    {"id": "mean_ei30",  "label": "Mean Monthly EI30",   "default": False},
                ],
            },
            {
                "temporal": "yearly",
                "label": "YEARLY",
                "defaultEnabled": True,
                "types": [
                    {"id": "rain",            "label": "Rainfall",          "default": True},
                    {"id": "ei30",            "label": "Erosivity (EI30)",   "default": True},
                    {"id": "mean_annual_ei30","label": "Mean Annual EI30",   "default": False},
                ],
            },
        ],
    },
}

# ── Constants ──────────────────────────────────────────────────────────────────
_META_COLS = {"lat", "lon", "time", "station", "height", "grid", "loc_id", "date"}

_EI30_NOT_AVAILABLE_MSG = (
    "EI30 requires sub-daily (hourly/6-hourly) data. "
    "Not available when source frequency is daily."
)


# ── Core EI30 computation ──────────────────────────────────────────────────────

def compute_ei30_events(series: pd.Series, hr_interval: float = 1.0) -> pd.DataFrame:
    """
    Identify continuous rainfall events and compute EI30 for each.
    Returns a DataFrame with columns ['time', 'EI30'].
    """
    rainfall = series.fillna(0)
    is_rain  = rainfall > 0
    groups   = (is_rain != is_rain.shift()).cumsum()

    events = []
    for g, event in rainfall[is_rain].groupby(groups):
        if event.sum() == 0:
            continue
        
        depth = event.values                            # mm in interval
        intensity = depth / hr_interval                 # mm/hr intensity
        
        # e_r = 0.29 * [1 - 0.72 * exp(-0.05 * i)] (MJ / ha / mm)
        unit_energy = 0.29 * (1 - 0.72 * np.exp(-0.05 * intensity))
        
        # E = Σ (unit_energy * depth) (MJ / ha)
        E = np.sum(unit_energy * depth)
        
        # I30 proxy = max intensity during the storm (mm/hr)
        I30 = float(intensity.max())
        
        events.append({"time": event.index[0], "EI30": E * I30})

    return pd.DataFrame(events)


# ── Helpers ────────────────────────────────────────────────────────────────────

def _not_available_df(message: str) -> pd.DataFrame:
    """Return a single-row DataFrame explaining why output was not produced."""
    return pd.DataFrame({"message": [message]})


def _format_output(res_df: pd.DataFrame, var_name: str, transpose: bool) -> pd.DataFrame:
    """
    transpose=True  → WIDE format: rows=time, cols=location (station-per-column)
    transpose=False → LONG format: one row per (time × location), with lat/lon cols
    """
    if not transpose:
        res_df = res_df.reset_index().melt(
            id_vars="time", var_name="loc_id", value_name=var_name
        )
        try:
            res_df[["lat", "lon"]] = (
                res_df["loc_id"].str.split("_", expand=True).astype(float)
            )
            res_df = res_df.drop(columns=["loc_id"])
        except Exception:
            pass
        res_df = res_df.reset_index(drop=True)  # clean integer index for long form
    return res_df


# ── Entry point ────────────────────────────────────────────────────────────────

def apply_correction(
    df,
    frequency="hourly",
    aggregations=None,
    output_prefix="Output",
    transpose=True,
):
    """
    REQUIRED ENTRY POINT — Called by the IMDAA Correction Engine.

    Parameters
    ----------
    df            : DataFrame with metadata cols + one selected variable column.
    frequency     : Source timestep — 'hourly', '6hourly', or 'daily'.
    aggregations  : List of dicts e.g. [{'temporal': 'daily', 'types': ['rain','ei30']}]
    output_prefix : Filename prefix chosen in the UI.
    transpose     : True  → station-per-column (wide)
                    False → long form rows
    """

    # ── Default aggregations ───────────────────────────────────────────────
    if not aggregations:
        aggregations = [
            {"temporal": "daily",   "types": ["rain", "ei30"]},
            {"temporal": "monthly", "types": ["rain", "ei30"]},
        ]

    # ── Identify the single variable column ───────────────────────────────
    var_cols = [c for c in df.columns if c.lower() not in _META_COLS]
    if not var_cols:
        return {"error": _not_available_df("No variable columns found.")}
    target_var = var_cols[0]

    # ── Prepare time series ────────────────────────────────────────────────
    df = df.copy()
    df["time"]   = pd.to_datetime(df["time"], errors="coerce", format="mixed")
    df["loc_id"] = (
        df["lat"].round(4).astype(str) + "_" + df["lon"].round(4).astype(str)
    )

    ts_pivot = df.pivot_table(index="time", columns="loc_id", values=target_var)
    ts_pivot.index = pd.to_datetime(ts_pivot.index)
    ts_pivot = ts_pivot.sort_index()

    # ── Convert accumulated → actual rainfall (hourly/6-hourly IMDAA/ERA5) ──
    # Standard IMDAA/ERA5 precipitation is usually accumulated.
    if frequency in ["hourly", "6hourly"]:
        ts_actual = ts_pivot.diff()
        ts_actual[ts_actual < 0] = 0
        ts_actual.iloc[0] = ts_pivot.iloc[0]
    else:
        ts_actual = ts_pivot.copy()

    # ── Smart Unit Detection ───────────────────────────────────────────────
    # The EI30 formula requires values in mm. 
    # IMDAA 'tp' is in meters. If max value is small, assume meters and convert.
    max_val = ts_actual.max().max()
    if max_val < 5.0:  # Threshold: >5m in one interval is unlikely for rain
        ts_actual = ts_actual * 1000.0

    # ── Compute EI30 events (only valid for sub-daily frequencies) ─────────
    ei30_available = frequency != "daily"
    events_df = pd.DataFrame(columns=["EI30", "loc_id"])

    # Interval in hours for intensity calculation
    hr_interval = 1.0 if frequency == "hourly" else 6.0 if frequency == "6hourly" else 1.0

    if ei30_available:
        all_events = []
        for col in ts_actual.columns:
            # We pass the depth; compute_ei30_events handles intensity
            ev = compute_ei30_events(ts_actual[col], hr_interval)
            if not ev.empty:
                ev["loc_id"] = col
                all_events.append(ev)
        if all_events:
            events_df = pd.concat(all_events).set_index("time")

    # ── Resample rule lookup ───────────────────────────────────────────────
    _resample_map = {"daily": "D", "monthly": "ME", "yearly": "YE"}

    # ── Build outputs ──────────────────────────────────────────────────────
    results = {}

    for agg_config in aggregations:
        temporal = agg_config.get("temporal", "daily")
        types    = agg_config.get("types", [])

        # ── Special case: source-resolution hourly actual output ──────────
        if temporal == "none":
            if "hourly_actual" in types:
                results[f"{output_prefix}_Hourly_Actual_Rainfall.csv"] = (
                    _format_output(ts_actual, "precipitation", transpose)
                )
            continue

        resample_rule = _resample_map.get(temporal, "D")
        # Ensure a consistent index for all outputs at this temporal scale
        full_index = ts_actual.resample(resample_rule).sum().index

        # ── 1. Rainfall ────────────────────────────────────────────────────
        if "rain" in types:
            if frequency == "daily" and temporal == "daily":
                resampled_rain = ts_actual.copy()   # already daily
            else:
                resampled_rain = ts_actual.resample(resample_rule).sum()
            
            # Ensure it matches the full range
            resampled_rain = resampled_rain.reindex(full_index).fillna(0)

            results[f"{output_prefix}_Rainfall_{temporal.capitalize()}.csv"] = (
                _format_output(resampled_rain, "rainfall_mm", transpose)
            )

        # ── 2. EI30 ────────────────────────────────────────────────────────
        #    FIX: removed `continue` — was jumping over mean_ei30 /
        #    mean_annual_ei30 blocks for the same agg_config iteration.
        if "ei30" in types:
            if not ei30_available:
                # Emit an informative file so the UI shows something
                results[f"{output_prefix}_Erosivity_EI30_{temporal.capitalize()}.csv"] = (
                    _not_available_df(_EI30_NOT_AVAILABLE_MSG)
                )
            elif events_df.empty:
                results[f"{output_prefix}_Erosivity_EI30_{temporal.capitalize()}.csv"] = (
                    _not_available_df("No erosivity events found in the dataset.")
                )
            else:
                resampled_ei30 = (
                    events_df
                    .groupby("loc_id")
                    .resample(resample_rule)["EI30"]
                    .sum()
                    .unstack(0)
                    .reindex(full_index) # Force consistent row count
                    .fillna(0)
                )
                results[f"{output_prefix}_Erosivity_EI30_{temporal.capitalize()}.csv"] = (
                    _format_output(resampled_ei30, "EI30", transpose)
                )

        # ── 3. Mean Monthly EI30 ───────────────────────────────────────────
        #    FIX: now always reached because we no longer `continue` above.
        if "mean_ei30" in types and temporal == "monthly":
            if not ei30_available:
                results[f"{output_prefix}_Mean_Monthly_Erosivity.csv"] = (
                    _not_available_df(_EI30_NOT_AVAILABLE_MSG)
                )
            elif events_df.empty:
                results[f"{output_prefix}_Mean_Monthly_Erosivity.csv"] = (
                    _not_available_df("No erosivity events found in the dataset.")
                )
            else:
                monthly_total = (
                    events_df
                    .groupby("loc_id")
                    .resample("ME")["EI30"]
                    .sum()
                    .unstack(0)
                )
                mean_monthly = monthly_total.groupby(monthly_total.index.month).mean()
                
                # Convert month numbers (1-12) to last-day-of-month dates using the last year in dataset
                last_year = monthly_total.index.year.max()
                mean_monthly.index = [pd.Timestamp(year=last_year, month=m, day=1) + pd.offsets.MonthEnd(0) for m in mean_monthly.index]
                mean_monthly.index.name = "time"

                results[f"{output_prefix}_Mean_Monthly_Erosivity.csv"] = (
                    _format_output(mean_monthly, "Mean_EI30", transpose)
                )

        # ── 4. Mean Annual EI30 ────────────────────────────────────────────
        #    FIX: now always reached because we no longer `continue` above.
        if "mean_annual_ei30" in types and temporal == "yearly":
            if not ei30_available:
                results[f"{output_prefix}_Mean_Annual_Erosivity.csv"] = (
                    _not_available_df(_EI30_NOT_AVAILABLE_MSG)
                )
            elif events_df.empty:
                results[f"{output_prefix}_Mean_Annual_Erosivity.csv"] = (
                    _not_available_df("No erosivity events found in the dataset.")
                )
            else:
                yearly_total = (
                    events_df
                    .groupby("loc_id")
                    .resample("YE")["EI30"]
                    .sum()
                    .unstack(0)
                )
                last_date = yearly_total.index.max()
                # Mean across years for each location (Series → 1-row DataFrame)
                mean_annual = yearly_total.mean(axis=0).to_frame("Mean_Annual_EI30").T
                mean_annual.index = pd.DatetimeIndex([last_date])
                mean_annual.index.name = "time"
                # Apply format/transpose like all other outputs
                results[f"{output_prefix}_Mean_Annual_Erosivity.csv"] = (
                    _format_output(mean_annual, "Mean_Annual_EI30", transpose)
                )

    return results