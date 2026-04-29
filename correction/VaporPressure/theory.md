# Vapor Pressure Deficit (VPD) & Actual Vapor Pressure

## Overview
This module calculates atmospheric moisture parameters derived from temperature and relative humidity. These values are critical for determining the drying power of the air in meteorological and agricultural studies.

## Required Inputs
- **Temperature ($T$)**: Air temperature in **Celsius** (°C).
- **Relative Humidity ($RH$)**: Relative humidity in **Percentage** (%).

## Calculation Logic

### 1. Saturation Vapor Pressure ($e_s$)
Saturation vapor pressure is the pressure exerted by water vapor when the air is saturated. It is calculated using the Tetens formula:
$$e_s(T) = 0.6108 \times \exp\left(\frac{17.27 \times T}{T + 237.3}\right)$$
*Result is in kiloPascals ($kPa$).*

### 2. Vapor Pressure Deficit ($VPD$)
VPD represents the difference between how much moisture the air *can* hold and how much it *actually* holds:
$$VPD = e_s(T) - e_a$$
Where $e_a$ is the actual vapor pressure, derived sub-daily as:
$$e_a = e_s(T) \times \frac{RH}{100}$$

### 3. Preferred Daily Actual Vapor Pressure ($e_{a, pref}$)
For daily datasets, the FAO recommends calculating mean actual vapor pressure using the maximum and minimum temperature/humidity values to account for non-linearities:
$$e_a = \frac{e_s(T_{min}) \times \frac{RH_{max}}{100} + e_s(T_{max}) \times \frac{RH_{min}}{100}}{200}$$
This method is more robust than using daily mean values, especially in arid climates.

## Expected Outputs
- **SubDaily_VPD**: Instantaneous VPD values for each time step.
- **Daily_Mean_VPD**: The arithmetic mean of VPD over a 24-hour period.
- **Daily_Actual_Vapor_Pressure_Pref**: High-fidelity daily $e_a$ calculated using the $T_{max}/T_{min}$ and $RH_{max}/RH_{min}$ method.

---
**Reference**: ASCE Standardized Reference Evapotranspiration Equation.
