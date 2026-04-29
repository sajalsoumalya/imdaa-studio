# Rainfall + EI30 Erosivity Theory

## Overview
This module calculates the rainfall erosivity index (EI30), which is a key factor in the Revised Universal Soil Loss Equation (RUSLE). It measures the potential of rainfall to cause soil erosion.

## Methodology
The module identifies individual storm events and computes the EI30 value for each based on the kinetic energy (E) and the maximum 30-minute intensity (I30).

### 1. Data Frequency & Pre-processing
The module adapts its logic based on the **Source Data Frequency** selected in the IMDAA Converter:

- **Hourly Source**: The module assumes the input is **Accumulated Precipitation** (standard for IMDAA/ERA5). It automatically performs a differencing operation ($R_t = P_t - P_{t-1}$) to derive actual hourly rainfall rates.
- **Daily Source**: The module assumes the input is already actual daily rainfall. It skips the differencing step and processes the data directly.

### 2. Kinetic Energy (E)
For each storm event (continuous rain periods), the kinetic energy is calculated using the Wischmeier and Smith (1978) formula:
$$E = \sum (0.29 \times [1 - 0.72 \times \exp(-0.05 \times i)] \times i)$$
Where:
- $i$ is the rainfall intensity (mm/hr).
- $E$ is the total kinetic energy for the storm (MJ/ha).

### 3. Storm Erosivity (EI30)
The erosivity of a single storm is:
$$EI_{30} = E \times I_{30}$$
Where:
- $I_{30}$ is the maximum 30-minute rainfall intensity. 
- **Note**: For Hourly data, $I_{30}$ is approximated as the maximum hourly intensity. For **Daily data**, EI30 calculation is disabled as peak intensities cannot be reliably estimated from daily totals.

## Aggregations
- **Daily/Monthly/Yearly Rainfall**: Cumulative rainfall totals for each period.
- **Daily/Monthly/Yearly Erosivity**: The sum of all storm EI30 values occurring within the period.
- **Mean Monthly/Annual Erosivity**: Long-term averages useful for calculating the R-factor in erosion modeling.
