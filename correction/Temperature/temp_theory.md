# Temperature Product Suite

## Input Parameters

| Parameter | Description | Source Unit | Target Unit |
|-----------|-------------|-------------|-------------|
| **Temperature** | Air temperature at the IMDAA model level | Kelvin (K) | Celsius (°C) |

> [!NOTE]
> The engine auto-detects Kelvin values (> 100) and converts to Celsius before processing. If your data is already in °C, no conversion is applied.

---

## Theory & Calculation

### Step 1: Unit Conversion (K → °C)

Every 3-hourly timestep ($T_1, T_2, \ldots, T_8$) is converted from Kelvin to Celsius:

$$T(°C) = T(K) - 273.15$$

This conversion is applied **before** any aggregation, following the WMO standard for temperature reporting.

### Step 2: Daily Aggregation

For each calendar day, the 8 available 3-hourly timesteps are aggregated:

- **Tmean** — Arithmetic mean of all timesteps:
$$T_{mean} = \frac{1}{n} \sum_{i=1}^{n} T_i$$

- **Tmax** — Maximum value among all timesteps:
$$T_{max} = \max(T_1, T_2, \ldots, T_n)$$

- **Tmin** — Minimum value among all timesteps:
$$T_{min} = \min(T_1, T_2, \ldots, T_n)$$

### Step 3: Monthly Aggregation

Monthly products are computed as the mean of the daily values within each calendar month:

$$T_{mean,monthly} = \frac{1}{D} \sum_{d=1}^{D} T_{mean,d}$$

The same applies for monthly mean Tmax and Tmin.

> [!TIP]
> For "Original Resolution" output (temporal = none), the module provides all timesteps in Celsius without aggregation — useful for sub-daily analysis.

---

## Outputs

| Output ID | Product | Filename Pattern | Unit | Description |
|-----------|---------|-------------------|------|-------------|
| `max` | Tmax | `{prefix}_Tmax_Daily.csv` | °C | Daily maximum temperature |
| `min` | Tmin | `{prefix}_Tmin_Daily.csv` | °C | Daily minimum temperature |
| `avg` | Tmean | `{prefix}_Tmean_Daily.csv` | °C | Daily mean temperature |
| `max` | Mean Tmax | `{prefix}_Tmax_Monthly.csv` | °C | Monthly mean of daily Tmax |
| `min` | Mean Tmin | `{prefix}_Tmin_Monthly.csv` | °C | Monthly mean of daily Tmin |
| `avg` | Mean Tmean | `{prefix}_Tmean_Monthly.csv` | °C | Monthly mean of daily Tmean |

> [!NOTE]
> Baseline options: **ORIGINAL (Kelvin)** — raw data before unit conversion.

**Reference**: WMO Guide to Meteorological Instruments and Methods of Observation (WMO-No. 8).
