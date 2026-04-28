# 📚 IMDAA Correction Engine — Module Documentation

## What Is the Correction Engine?

The Correction Engine lets you upload **custom Python scripts** that process your converted IMDAA CSV data. These modules run server-side and can perform:

- **Temporal aggregation** (hourly → daily → monthly → yearly)
- **Statistical computation** (max, min, avg, sum)
- **Bias correction** (systematic error removal)
- **Unit conversion** (Kelvin → Celsius, etc.)
- **Any custom scientific processing** you need

---

## Quick Start: How It Works

```mermaid
graph LR
    A[1. Write Python Module] --> B[2. Upload via Settings]
    B --> C[3. Go to Corrections Page]
    C --> D[4. Load Your CSV]
    D --> E[5. Select Module + Config]
    E --> F[6. Get Individual CSVs]
```

### Step 1: Write a Python Module
Create a `.py` file with a function called `apply_correction()`.

### Step 2: Upload via Settings → Correction Engine
Go to **Settings** → **CORRECTION_ENGINE** tab → Fill in the label, upload your `.py` file, optionally upload a `.md` theory file, and click **UPLOAD**.

### Step 3: Use It in Corrections Page
Go to **Corrections** → Load a CSV → Select your module from the dropdown → Configure aggregation → Click **APPLY**.

---

## The Module Interface

### Required Function Signature

Every correction module **MUST** have this function:

```python
def apply_correction(df, **kwargs):
    """
    Parameters
    ----------
    df : pandas.DataFrame
        The input CSV data. Columns typically include:
        - time     (datetime string)
        - lat      (float)
        - lon      (float)
        - <variable> (float) — your data column(s)

    **kwargs may include:
        frequency : str
            Source data frequency. One of: "hourly", "6hourly", "daily"
        aggregations : list[dict] or None
            User-selected temporal aggregation config.
            Each dict: {"temporal": "daily"|"monthly"|"yearly", "types": ["max","min","avg"]}
        output_prefix : str
            Base name for output files (e.g., "Archive")
        transpose : bool
            If True, pivot output to station-per-column format (Time-Series Matrix).

    Returns
    -------
    dict : { "filename.csv": pandas.DataFrame }
        Keys = descriptive filenames
        Values = result DataFrames
    """
```

> [!IMPORTANT]
> The function **MUST** be named `apply_correction`. The engine will not find it otherwise.

> [!TIP]
> Use `**kwargs` to make your module forward-compatible. The engine may pass new parameters in the future.

---

## Return Format

### Option A: Multiple Named CSVs (Recommended)

```python
return {
    "Archive_Tmax_daily.csv": daily_max_df,
    "Archive_Tmin_daily.csv": daily_min_df,
    "Archive_Tavg_monthly.csv": monthly_avg_df,
}
```

Each key becomes the **download filename** shown to the user. Each value is a `pandas.DataFrame`.

### Option B: Simple Suffixes (Legacy)

```python
return {
    "TMAX": daily_max_df,
    "TMIN": daily_min_df,
}
```

The engine will auto-prefix these: `{output_prefix}_TMAX.csv`, `{output_prefix}_TMIN.csv`.

### Option C: Single DataFrame

```python
return corrected_df  # Just a DataFrame, not a dict
```

Saved as `{output_prefix}_Corrected.csv`.

---

## Input DataFrame Structure

When your module receives `df`, it looks like this:

| time | lat | lon | TMP_2maboveground (K) |
|---|---|---|---|
| 2020-01-01 00:00:00 | 23.47 | 86.00 | 295.32 |
| 2020-01-01 00:00:00 | 23.40 | 86.04 | 294.87 |
| 2020-01-01 01:00:00 | 23.47 | 86.00 | 294.15 |
| ... | ... | ... | ... |

### Column Types
| Column | Type | Description |
|---|---|---|
| `time` | string | Datetime in ISO format |
| `lat` | float | Latitude |
| `lon` | float | Longitude |
| `<variable>` | float | One or more data columns (temperature, wind, etc.) |

> [!NOTE]
> The variable column name comes from the original NetCDF file. It may include units in parentheses like `TMP_2maboveground (K)`.

---

## The `aggregations` Parameter

When the user selects temporal aggregation checkboxes in the UI, your module receives:

```python
aggregations = [
    {"temporal": "daily",   "types": ["max", "min", "avg"]},
    {"temporal": "monthly", "types": ["max", "avg"]},
    {"temporal": "yearly",  "types": ["max"]}
]
```

### Temporal Values
| Value | Pandas Resample Rule | Description |
|---|---|---|
| `"daily"` | `"D"` | Aggregate to 1 day |
| `"monthly"` | `"ME"` | Aggregate to month-end |
| `"yearly"` | `"YE"` | Aggregate to year-end |

### Type Values
| Value | Pandas Method | Output Label |
|---|---|---|
| `"max"` | `.max()` | Tmax, WindMax, etc. |
| `"min"` | `.min()` | Tmin, WindMin, etc. |
| `"avg"` | `.mean()` | Tavg, WindAvg, etc. |

---

## The `transpose` Parameter

When the user checks **🔄 TRANSPOSE_FORMAT** in the UI, your module receives `transpose=True`.

### Implementation Tip
If `transpose` is enabled, you should pivot your DataFrame so that each station/location becomes a column.

```python
if kwargs.get("transpose", False):
    # Create unique location ID
    df["loc"] = df["lat"].astype(str) + "_" + df["lon"].astype(str)
    # Pivot: rows=time, columns=locations, values=variable
    df = df.pivot_table(index="time", columns="loc", values=target_var)
```

---

## Example Modules

### 1. Temperature Pipeline (Complete)

```python
"""
IMDAA Temperature Module
Produces Tmax, Tmin, Tavg at daily/monthly/yearly resolution.
"""
import pandas as pd
import numpy as np


def apply_correction(df, frequency="hourly", aggregations=None, output_prefix="Output"):
    
    # Default: daily max/min/avg
    if not aggregations:
        aggregations = [{"temporal": "daily", "types": ["max", "min", "avg"]}]
    
    RESAMPLE = {"daily": "D", "monthly": "ME", "yearly": "YE"}
    LABELS   = {"max": "Tmax", "min": "Tmin", "avg": "Tavg"}
    METHODS  = {"max": "max", "min": "min", "avg": "mean"}
    
    # Find the data column (skip metadata)
    skip = ["lat", "lon", "time", "station", "height"]
    var_cols = [c for c in df.columns if c.lower() not in skip]
    if not var_cols:
        return {}
    
    target = var_cols[0]
    df = df.copy()
    df["time"] = pd.to_datetime(df["time"])
    
    # Create location groups
    df["loc"] = df["lat"].round(4).astype(str) + "_" + df["lon"].round(4).astype(str)
    pivot = df.pivot_table(index="time", columns="loc", values=target)
    
    # Auto Kelvin → Celsius
    if pivot.max().max() > 200:
        pivot = pivot - 273.15
    
    # Build outputs
    results = {}
    for agg in aggregations:
        rule = RESAMPLE.get(agg["temporal"], "D")
        for t in agg["types"]:
            data = getattr(pivot.resample(rule), METHODS[t])()
            name = f"{output_prefix}_{LABELS[t]}_{agg['temporal']}.csv"
            results[name] = data
    
    return results
```

**What this produces** (if user selects Daily + Monthly with all types):
```
Archive_Tmax_daily.csv     (365 rows × N locations)
Archive_Tmin_daily.csv     (365 rows × N locations)
Archive_Tavg_daily.csv     (365 rows × N locations)
Archive_Tmax_monthly.csv   (12 rows × N locations)
Archive_Tmin_monthly.csv   (12 rows × N locations)
Archive_Tavg_monthly.csv   (12 rows × N locations)
```

---

### 2. Precipitation Pipeline (Simple)

```python
"""
IMDAA Precipitation Module
Computes cumulative and average precipitation.
"""
import pandas as pd


def apply_correction(df, frequency="hourly", aggregations=None, output_prefix="Output"):
    
    if not aggregations:
        aggregations = [{"temporal": "daily", "types": ["max", "avg"]}]
    
    RESAMPLE = {"daily": "D", "monthly": "ME", "yearly": "YE"}
    
    skip = ["lat", "lon", "time", "station", "height"]
    var_cols = [c for c in df.columns if c.lower() not in skip]
    if not var_cols:
        return {}
    
    target = var_cols[0]
    df = df.copy()
    df["time"] = pd.to_datetime(df["time"])
    df["loc"] = df["lat"].round(4).astype(str) + "_" + df["lon"].round(4).astype(str)
    pivot = df.pivot_table(index="time", columns="loc", values=target)
    
    results = {}
    for agg in aggregations:
        rule = RESAMPLE.get(agg["temporal"], "D")
        for t in agg["types"]:
            if t == "max":
                data = pivot.resample(rule).sum()  # Total precipitation
                label = "Ptotal"
            elif t == "avg":
                data = pivot.resample(rule).mean()  # Average intensity
                label = "Pavg"
            else:
                data = pivot.resample(rule).min()
                label = "Pmin"
            
            name = f"{output_prefix}_{label}_{agg['temporal']}.csv"
            results[name] = data
    
    return results
```

---

### 3. Minimal Module (Simplest Possible)

```python
"""Simplest possible correction module — just pass through data."""
import pandas as pd


def apply_correction(df, **kwargs):
    # Just return the data as-is
    return df
```

This will produce a single file: `Output_Corrected.csv`

---

## File Upload Requirements

### Python Script (`.py`)

| Requirement | Details |
|---|---|
| **Extension** | `.py` |
| **Required function** | `apply_correction(df, **kwargs)` |
| **Libraries available** | `pandas`, `numpy`, `scipy`, `scikit-learn` (pre-installed) |
| **Max size** | 10 MB |
| **Security** | No file system access outside the sandbox; no network calls |

### Theory Document (`.md`) — Optional

A markdown file explaining the scientific theory behind your correction method. This is shown to users in a collapsible panel when they select your module.

| Requirement | Details |
|---|---|
| **Extension** | `.md` |
| **Content** | Scientific explanation, formulas, references |
| **Max size** | 2 MB |

**Example theory.md:**
```markdown
# Temperature Bias Correction

## Method
This module applies temporal aggregation to IMDAA reanalysis temperature data.

## Formula
- **Tmax** = max(T) per time window
- **Tmin** = min(T) per time window  
- **Tavg** = mean(T) per time window

## Unit Conversion
Kelvin → Celsius: `T(°C) = T(K) - 273.15`

## Reference
NCMRWF IMDAA Regional Reanalysis Documentation, 2023
```

---

## Settings Page Upload Walkthrough

````carousel
### Step 1: Navigate to Settings
Go to **Settings** → Click **CORRECTION_ENGINE** tab

- Fill in **MODULE LABEL** (e.g., "Temperature Pipeline v1")
- Choose your `.py` file under **PYTHON SCRIPT**
- Optionally choose a `.md` file under **THEORY DOCUMENT**
- Check **SHARE_WITH_COMMUNITY** if you want other researchers to use it
- Click **🚀 UPLOAD_SCIENTIFIC_MODULE**
<!-- slide -->
### Step 2: Use in Corrections Page
Go to **Corrections** page → Load a CSV (upload or select from My Requests)

- Click **PROCEED TO CONFIGURATION**
- Select your module from the **CORRECTION MODULE** dropdown on any variable
- Set the **OUTPUT NAME PREFIX** (e.g., "Kangsabati_2020")
- Check the temporal aggregation boxes you want
- Click **🚀 APPLY** on the variable card
<!-- slide -->
### Step 3: View Results
After processing, you'll see the **Results Dashboard**:

- Each generated CSV is shown as a card
- Click **💾 Download** on each one individually
- Files are also permanently saved to your `corrected/` directory
- Click **🔄 NEW_PIPELINE** to start over
````

---

## FAQ

**Q: Can I use external Python libraries?**
A: `pandas`, `numpy`, `scipy`, and `scikit-learn` are available. If you need others, contact the admin.

**Q: What if my module crashes?**
A: The error traceback is returned to the UI as a toast notification. Check the console for details.

**Q: Can I return more than 3 files?**
A: Yes, there's no limit. Each aggregation combination generates one file.

**Q: What happens to old results?**
A: Results are permanently copied to your `corrected/` directory. Temp run data is cleaned after 2 hours.

**Q: Can other researchers use my module?**
A: Only if you check **SHARE_WITH_COMMUNITY** during upload. Shared modules are stored in the global library and visible to everyone, but only you can delete them.
