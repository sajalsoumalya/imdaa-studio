# 🌡️ Temperature Aggregation Module (IMDAA Engine)

## 📌 Overview

This module defines a standardized function `apply_correction()` used by the IMDAA processing engine to compute:

- **TMAX** → Maximum Temperature  
- **TMIN** → Minimum Temperature  
- **TAVG** → Average Temperature  

The function transforms raw spatio-temporal data into structured time-series outputs at a specified temporal frequency.

---

## ⚙️ Function Signature

```python
apply_correction(df: pd.DataFrame, **kwargs) -> dict