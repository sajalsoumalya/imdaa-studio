# 🌫️ Relative Humidity (RH) Processing Pipeline

## Overview
This module processes Relative Humidity data from IMDAA regional reanalysis. It performs three critical operations:
1. **Spatial Mapping**: Re-grids data from the IMDAA grid to specific research target coordinates.
2. **Unit Normalization**: Automatically detects if data is in fraction (0-1) and scales it to percentage (0-100%).
3. **Temporal Aggregation**: Generates multi-scale summaries (Hourly, Daily, Monthly, Yearly).

---

## Scientific Methodology

### 1. Spatial Nearest-Neighbor Mapping
The module uses the **Haversine Formula** to calculate the great-circle distance between IMDAA grid points and your specific research locations.

**Formula:**
$$d = 2R \arcsin\left(\sqrt{\sin^2\left(\frac{\Delta\phi}{2}\right) + \cos\phi_1\cos\phi_2\sin^2\left(\frac{\Delta\lambda}{2}\right)}\right)$$

Where:
- $\phi$ = Latitude, $\lambda$ = Longitude
- $R$ = Earth Radius (6371 km)

**Constraint:** A distance threshold of **8.0 km** is enforced. If no IMDAA grid point is found within this radius, the target location is excluded to ensure data representativeness.

### 2. Unit Conversion
IMDAA data often fluctuates between fractional representation and percentage. The engine checks the maximum value in the dataset:
- If $Max \le 1.0$: Data is treated as fraction and multiplied by 100.
- If $Max > 1.0$: Data is treated as percentage and left unchanged.

### 3. Temporal Aggregation
Aggregation is performed using a time-series resampling approach:
- **Daily Mean**: Captures day-to-day humidity fluctuations.
- **Monthly Mean**: Useful for seasonal climatology.
- **Yearly Mean**: Identifies long-term trends in moisture content.

---

## Module Parameters
- **Target Coordinates**: 22 stations (Kangsabati region defaults).
- **Grid Rounding**: 2 decimal places.
- **Threshold**: 8.0 km.

---
**Reference:**
*National Centre for Medium Range Weather Forecasting (NCMRWF), India.*
