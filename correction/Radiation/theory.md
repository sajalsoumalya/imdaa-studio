# ☀️ Radiation Product Suite (IMDAA Engine)

## 📌 Overview
This module converts instantaneous 3-hourly radiation fluxes ($W/m^2$) into integrated daily energy totals ($MJ/m^2/day$). This conversion is critical for agricultural modeling, PET (Evapotranspiration) calculations, and energy balance studies.

## ⚙️ Scientific Methodology

### 1. Integration Logic
IMDAA provides flux data at 3-hour intervals. To find the total energy received over a day, we integrate the flux over time:
$$E = \int P \, dt$$

For discrete 3-hourly data, the total daily energy $R_{daily}$ is:
$$R_{daily} (MJ/m^2) = \sum_{i=1}^{8} \left( R_i \times \frac{10800 \text{ seconds}}{10^6} \right)$$
Where:
- $R_i$ is the flux in $W/m^2$ at timestep $i$.
- $10800$ is the number of seconds in 3 hours.
- $10^6$ converts Joules to MegaJoules.

### 2. Simplified Conversion
The integration factor is constant:
$$1 W/m^2 \text{ (over 3 hours)} \approx 0.03888 MJ/m^2$$
Thus:
$$R_{daily} = \sum_{i=1}^{8} (R_i \times 0.03888)$$

## 📋 Outputs
- **Daily Net Shortwave Radiation ($SW_{daily}$)**: Total shortwave energy in $MJ/m^2/day$.
- **Daily Net Longwave Radiation ($LW_{daily}$)**: Total longwave energy in $MJ/m^2/day$.
- **Daily Net Radiation ($R_{n}$)**: The sum of net SW and net LW energy ($SW + LW$).

---

## ⚙️ Function Signature
```python
apply_correction(df: pd.DataFrame, frequency="hourly", aggregations=None, **kwargs) -> dict
```
