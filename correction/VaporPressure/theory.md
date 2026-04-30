# ☁️ Vapor Pressure Product Suite (IMDAA Engine)

## 📌 Overview
This module calculates critical atmospheric moisture parameters (ES and EA) derived from Temperature ($T$) and Relative Humidity ($RH$) using the FAO-56 (Food and Agriculture Organization) standard methodology. These values are essential for agricultural modeling and Evapotranspiration (PET) studies.

## ⚙️ Scientific Methodology

### 1. Timestep Pre-Processing
Before any daily aggregation, every sub-daily (e.g., 3-hourly) temperature value is converted to Celsius if it is detected as Kelvin:
$$T(°C) = T(K) - 273.15$$

### 2. Daily Saturation Vapor Pressure ($e_s$)
Derived from daily extremes extracted from the 3-hour data:
$$e^0(T) = 0.6108 \exp\left(\frac{17.27T}{T + 237.3}\right)$$
Then:
$$e_s = \frac{e^0(T_{max}) + e^0(T_{min})}{2}$$

### 3. Daily Actual Vapor Pressure ($e_a$)
Using the **Preferred (FAO-56 recommended)** method, which accounts for the diurnal humidity cycle using both $RH_{max}$ and $RH_{min}$:
$$e_a = \frac{e^0(T_{min}) \cdot \frac{RH_{max}}{100} + e^0(T_{max}) \cdot \frac{RH_{min}}{100}}{2}$$

---

## ⚙️ Function Signature
```python
apply_correction(df: pd.DataFrame, frequency="hourly", aggregations=None, **kwargs) -> dict
```

## 📋 Outputs
- **Daily_Saturation_Vapor_Pressure_ES**: $e_s$ calculated from daily $T$ extremes.
- **Daily_Actual_Vapor_Pressure_EA**: $e_a$ calculated from daily $T$ and $RH$ extremes.
- **Daily_Mean_Vapor_Pressure_Deficit**: Mean daily VPD ($e_s - e_a$).
