# 🌬️ V-Wind (10m) Processing Pipeline

## Overview
This module processes the **V-component (Northward)** of the wind vector at a 10-meter height from IMDAA regional reanalysis. It provides standardized temporal summaries across all researcher-defined locations.

---

## Scientific Methodology

### 1. Vector Component Context
The V-component represents the North-South movement of air:
- **Positive Values (+)**: Wind blowing from the South towards the North (Southerly wind).
- **Negative Values (-)**: Wind blowing from the North towards the South (Northerly wind).

### 2. Temporal Aggregation
The module aggregates hourly vector data into coarser resolutions to identify prevailing wind patterns:
- **Daily Mean**: Smoothes diurnal fluctuations to reveal daily synoptic flow.
- **Monthly Mean**: Useful for identifying seasonal monsoon strength and shifts.
- **Yearly Mean**: Captures long-term variations in regional atmospheric circulation.

**Aggregation Logic:**
Resampling is performed using the mean method to represent the net northward displacement of air over the selected period.

---

## Technical Specifications
- **Input Resolution**: Hourly (Source IMDAA).
- **Output Labels**: `VWind_avg_[temporal].csv`
- **Spatial Handling**: No filtering applied; processes all locations provided in the input CSV.

---
**Reference:**
*IMDAA Regional Reanalysis, National Centre for Medium Range Weather Forecasting (NCMRWF), Ministry of Earth Sciences, India.*
