# 🌡️ Temperature Product Suite (IMDAA Engine)

## 📌 Overview

This module generates standardized Daily Temperature products from 3-hourly IMDAA data following strict scientific methodology:

1.  **Step 1: Unit Standardization**  
    Every 3-hourly timestep ($T_1, T_2, ..., T_8$) is converted from Kelvin to Celsius:  
    $T(°C) = T(K) - 273.15$

2.  **Step 2: Product Generation**  
    - **Tmean** → Arithmetic mean of the 8 daily timesteps.  
    - **Tmax** → Maximum value among the 8 daily timesteps.  
    - **Tmin** → Minimum value among the 8 daily timesteps.

The resulting outputs are provided in standard CSV format, either as a Time-Series Matrix (wide) or Long-form (lat/lon rows).

---

## ⚙️ Function Signature

```python
apply_correction(df: pd.DataFrame, frequency="hourly", aggregations=None, **kwargs) -> dict
```