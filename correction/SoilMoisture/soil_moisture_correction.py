"""
Soil Moisture Correction Module
====================================
IMDAA correction module for volumetric soil moisture variables.

Processes soil moisture data from the IMDAA Noah LSM 4-layer soil model:
  - Layer 1: 0–0.1 m   (Surface to 10 cm)    → Z₁ = 100 mm
  - Layer 2: 0.1–0.35 m (10 cm to 35 cm)     → Z₂ = 250 mm
  - Layer 3: 0.35–1.0 m (35 cm to 1 m)       → Z₃ = 650 mm
  - Layer 4: 1.0–3.0 m  (1 m to 3 m)         → Z₄ = 2000 mm

Scientific Products:
  1. Daily mean volumetric soil moisture per layer (m³/m³)
  2. Total Soil Water Storage: SWS = Σ(θᵢ × Zᵢ) in mm
  3. Root Zone Soil Moisture (weighted average of layers 1–3)
  4. Monthly summaries of all products
"""

import pandas as pd
import numpy as np

# ── Module Metadata ───────────────────────────────────────────────────────────
REQUIRED_VARIABLES = [
    "Soil Moisture Layer 1",
    "Soil Moisture Layer 2",
    "Soil Moisture Layer 3",
    "Soil Moisture Layer 4",
]

# IMDAA Noah LSM standard layer thicknesses (mm)
LAYER_THICKNESS_MM = [100, 250, 650, 2000]
# Total soil column depth = 3000 mm (3 m)

AGGREGATION_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL (m³/m³)", "default": True},
        ]
    },
    "correctionOutputs": {
        "note": "Soil Moisture Product Suite: Layer-wise daily means, Total Soil Water Storage (mm), and Root Zone averages.",
        "aggregations": [
            {
                "temporal": "daily",
                "label": "DAILY PRODUCTS",
                "defaultEnabled": True,
                "types": [
                    {"id": "layer_mean",    "label": "Layer-wise Daily Mean (m³/m³)", "default": True},
                    {"id": "sws",           "label": "Total Soil Water Storage (mm)", "default": True},
                    {"id": "root_zone",     "label": "Root Zone Moisture (0–1 m)",    "default": False},
                    {"id": "surface",       "label": "Surface Layer (0–10 cm)",       "default": False},
                ],
            },
            {
                "temporal": "monthly",
                "label": "MONTHLY SUMMARY",
                "defaultEnabled": False,
                "types": [
                    {"id": "sws_monthly",       "label": "Mean Total SWS (mm)",            "default": True},
                    {"id": "root_zone_monthly",  "label": "Mean Root Zone Moisture (m³/m³)", "default": True},
                    {"id": "layer_mean_monthly", "label": "Mean Layer-wise Moisture",        "default": False},
                ],
            },
        ],
    },
}


def apply_correction(df, frequency="hourly", aggregations=None, output_prefix="Output", transpose=True):
    """
    REQUIRED ENTRY POINT: Called by the IMDAA Correction Engine.

    Parameters
    ----------
    df : pd.DataFrame
        DataFrame with metadata columns (lat, lon, time) and 4 soil moisture
        variable columns mapped by the user (one per layer, in order L1–L4).
    frequency : str
        Input data frequency (e.g., "6hourly" for IMDAA soil data).
    aggregations : list[dict]
        User-selected output configurations from AGGREGATION_SCHEMA.
    output_prefix : str
        Prefix for generated output filenames.
    transpose : bool
        If True, output as time-series matrix (wide format).
    """

    if not aggregations:
        aggregations = [{"temporal": "daily", "types": ["layer_mean", "sws"]}]

    # ── Identify variable columns ──────────────────────────────────────────
    _META = {"lat", "lon", "time", "station", "height", "grid", "loc_id", "date"}
    var_cols = [c for c in df.columns if c.lower() not in _META]

    if len(var_cols) < 4:
        return {"error": pd.DataFrame({
            "message": [
                f"Soil Moisture module requires 4 layer columns (got {len(var_cols)}). "
                "Map columns in order: Layer 1 (0–10cm), Layer 2 (10–35cm), "
                "Layer 3 (35–100cm), Layer 4 (100–300cm)."
            ]
        })}

    # Assign layer names
    l1_col, l2_col, l3_col, l4_col = var_cols[0], var_cols[1], var_cols[2], var_cols[3]

    # ── Prepare data ───────────────────────────────────────────────────────
    df = df.copy()
    df["time"] = pd.to_datetime(df["time"], errors="coerce", format="mixed")
    df["date"] = df["time"].dt.date

    # Ensure numeric
    for col in [l1_col, l2_col, l3_col, l4_col]:
        vals = df[col]
        if isinstance(vals, pd.DataFrame):
            vals = vals.iloc[:, 0]
        df[col] = pd.to_numeric(vals, errors="coerce")

    # Create location ID for spatial grouping
    if "loc_id" not in df.columns:
        df["loc_id"] = df["lat"].round(4).astype(str) + "_" + df["lon"].round(4).astype(str)

    # ── Compute derived fields ─────────────────────────────────────────────

    # Total Soil Water Storage: SWS = Σ(θᵢ × Zᵢ)  [mm]
    df["sws_mm"] = (
        df[l1_col] * LAYER_THICKNESS_MM[0] +
        df[l2_col] * LAYER_THICKNESS_MM[1] +
        df[l3_col] * LAYER_THICKNESS_MM[2] +
        df[l4_col] * LAYER_THICKNESS_MM[3]
    )

    # Root Zone Moisture (layers 1–3, depth-weighted average, 0–1 m)
    rz_depth = LAYER_THICKNESS_MM[0] + LAYER_THICKNESS_MM[1] + LAYER_THICKNESS_MM[2]  # 1000 mm
    df["root_zone"] = (
        df[l1_col] * LAYER_THICKNESS_MM[0] +
        df[l2_col] * LAYER_THICKNESS_MM[1] +
        df[l3_col] * LAYER_THICKNESS_MM[2]
    ) / rz_depth

    # Surface moisture (just layer 1)
    df["surface_sm"] = df[l1_col]

    # ── Grouping columns ──────────────────────────────────────────────────
    group_cols = ["date"]
    for c in ["loc_id", "lat", "lon"]:
        if c in df.columns:
            group_cols.append(c)

    def finalize(out_df, val_col):
        """transpose=True → wide (pivot); transpose=False → long (drop loc_id string col)"""
        if not transpose:
            if "loc_id" in out_df.columns:
                out_df = out_df.drop(columns=["loc_id"])
            return out_df
        if "loc_id" not in out_df.columns:
            return out_df
        return out_df.pivot_table(index="time", columns="loc_id", values=val_col)

    # ── Generate outputs ───────────────────────────────────────────────────
    results = {}

    for agg_config in (aggregations or []):
        temporal = agg_config.get("temporal", "daily")
        types = agg_config.get("types", [])

        if temporal == "daily":
            grouped = df.groupby(group_cols)

            if "layer_mean" in types:
                # Daily mean per layer
                daily_layers = grouped[[l1_col, l2_col, l3_col, l4_col]].mean().reset_index()
                daily_layers = daily_layers.rename(columns={
                    l1_col: "SM_L1_0-10cm",
                    l2_col: "SM_L2_10-35cm",
                    l3_col: "SM_L3_35-100cm",
                    l4_col: "SM_L4_100-300cm",
                    "date": "time"
                })
                results[f"{output_prefix}_LayerWise_Daily_Mean"] = daily_layers

            if "sws" in types:
                # Total Soil Water Storage (mm)
                daily_sws = grouped["sws_mm"].mean().reset_index()
                daily_sws = daily_sws.rename(columns={"sws_mm": "SWS_mm", "date": "time"})
                results[f"{output_prefix}_SoilWaterStorage_Daily"] = finalize(daily_sws, "SWS_mm")

            if "root_zone" in types:
                # Root zone moisture (m³/m³)
                daily_rz = grouped["root_zone"].mean().reset_index()
                daily_rz = daily_rz.rename(columns={"root_zone": "RootZone_SM", "date": "time"})
                results[f"{output_prefix}_RootZone_Daily"] = finalize(daily_rz, "RootZone_SM")

            if "surface" in types:
                # Surface layer moisture
                daily_sf = grouped["surface_sm"].mean().reset_index()
                daily_sf = daily_sf.rename(columns={"surface_sm": "Surface_SM_0-10cm", "date": "time"})
                results[f"{output_prefix}_Surface_Daily"] = finalize(daily_sf, "Surface_SM_0-10cm")

        elif temporal == "monthly":
            # Monthly aggregation from daily values
            df["month"] = df["time"].dt.to_period("M")
            month_group = ["month"]
            for c in ["loc_id", "lat", "lon"]:
                if c in df.columns:
                    month_group.append(c)

            monthly = df.groupby(month_group)

            if "sws_monthly" in types:
                m_sws = monthly["sws_mm"].mean().reset_index()
                m_sws["month"] = m_sws["month"].dt.to_timestamp()
                m_sws = m_sws.rename(columns={"sws_mm": "SWS_mm", "month": "time"})
                results[f"{output_prefix}_SoilWaterStorage_Monthly"] = finalize(m_sws, "SWS_mm")

            if "root_zone_monthly" in types:
                m_rz = monthly["root_zone"].mean().reset_index()
                m_rz["month"] = m_rz["month"].dt.to_timestamp()
                m_rz = m_rz.rename(columns={"root_zone": "RootZone_SM", "month": "time"})
                results[f"{output_prefix}_RootZone_Monthly"] = finalize(m_rz, "RootZone_SM")

            if "layer_mean_monthly" in types:
                m_layers = monthly[[l1_col, l2_col, l3_col, l4_col]].mean().reset_index()
                m_layers["month"] = m_layers["month"].dt.to_timestamp()
                m_layers = m_layers.rename(columns={
                    l1_col: "SM_L1_0-10cm",
                    l2_col: "SM_L2_10-35cm",
                    l3_col: "SM_L3_35-100cm",
                    l4_col: "SM_L4_100-300cm",
                    "month": "time"
                })
                results[f"{output_prefix}_LayerWise_Monthly_Mean"] = m_layers

    return results
