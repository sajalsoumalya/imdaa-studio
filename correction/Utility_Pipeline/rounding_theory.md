# 🛠️ Spatial Rounding & Formatting Utility

## Overview
This utility module standardizes the spatial and temporal formatting of IMDAA CSV datasets. It is based on the core logic used in the IMDAA-to-CSV Colab conversion pipeline to ensure data consistency across different research environments.

---

## Processing Logic

### 1. Coordinate Precision Standardizing
To facilitate easier spatial grouping and cross-referencing between datasets, the module rounds all Latitude and Longitude values to **2 decimal places**.
- **Input**: High-precision grid coordinates (e.g., 23.46651)
- **Output**: Standardized grid coordinates (e.g., 23.47)

### 2. Temporal Formatting
Ensures the `time` column is correctly parsed as a standard datetime object, preventing issues during subsequent time-series analysis in Python or R.

---

## Technical Specifications
- **Rounding Logic**: `round(2)` for `lat` and `lon` columns.
- **Output Label**: `[Prefix]_Standardized.csv`
- **Use Case**: Best used as a pre-processing step before running complex bias correction or multi-year trend analysis.

---
**Reference:**
*IMDAA Colab Conversion Pipeline logic.*
