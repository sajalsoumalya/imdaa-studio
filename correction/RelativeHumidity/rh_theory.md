# 🌫️ Relative Humidity Product Suite (IMDAA Engine)

## 📌 Overview

This module generates standardized Relative Humidity ($RH$) products from sub-daily IMDAA data following standard arithmetic aggregation:

1.  **Step 1: Unit Normalization**  
    The module automatically detects if input values are fractions (0 to 1) and converts them to percentages (0 to 100%) before processing.

2.  **Step 2: Product Generation**  
    The daily mean humidity is calculated as the arithmetic average of all available timesteps (e.g., 8 steps for 3-hourly data):
    $$RH_{mean} = \frac{1}{n} \sum_{i=1}^{n} RH_i$$

## 📋 Available Products

-   **Daily RHmean**: The average humidity over a 24-hour period.
-   **Monthly RHmean**: The average humidity across all days in a month.
-   **Annual RHmean**: The average humidity across all months in a year.
-   **Daily RHmax/RHmin**: Optional extremes for diurnal cycle analysis.

---

## ⚙️ Function Signature

```python
apply_correction(df: pd.DataFrame, frequency="hourly", aggregations=None, **kwargs) -> dict
```
