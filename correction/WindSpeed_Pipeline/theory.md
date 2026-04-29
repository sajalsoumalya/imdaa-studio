# Wind Speed Vectorization & Height Calibration

## Overview
This module transforms component wind vectors ($U$ and $V$) into scalar wind speed and applies atmospheric boundary layer scaling to estimate wind speed at research-standard heights (e.g., 2m for PET modeling).

## Required Inputs
- **U-component**: Zonal wind vector (east-west), typically in $m/s$.
- **V-component**: Meridional wind vector (north-south), typically in $m/s$.
> [!NOTE]
> Ensure both components use the same units (e.g., $m/s$) before mapping.

## Calculation Logic

### 1. Instantaneous Wind Speed ($WS_{10m}$)
The system first computes the magnitude of the wind vector at the source height (standard IMDAA height is 10 meters):
$$WS_{10m} = \sqrt{U^2 + V^2}$$

### 2. Height Conversion (10m to 2m)
For agricultural and hydrological modeling (like Penman-Monteith), wind speed is required at 2 meters ($u_2$). The module uses the logarithmic wind profile relationship:
$$u_2 = u_z \frac{4.87}{\ln(67.8z - 5.42)}$$
For a source height ($z$) of 10m, this simplifies to the standard FAO conversion factor:
$$u_2 = 0.748 \times WS_{10m}$$

## Expected Outputs
- **SubDaily_Wind_Speed_10m**: Instantaneous wind speed calculated at each source time step (e.g., hourly).
- **Daily_Wind_Speed_10m**: The daily average of the calculated instantaneous wind speed at 10m ($WS_{daily}$).
- **Corrected_Wind_Speed_2m**: The daily average wind speed scaled to a 2-meter height ($u_2$), ready for evapotranspiration modeling.

---
**Reference**: FAO Irrigation and Drainage Paper No. 56 (Crop Evapotranspiration).
