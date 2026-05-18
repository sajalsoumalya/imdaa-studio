# Relative Humidity Product Suite

## Input Parameters

| Parameter | Description | Source Format | Target Unit |
|-----------|-------------|---------------|-------------|
| **Relative Humidity** | Atmospheric moisture relative to saturation | Fraction (0–1) or Percentage (0–100%) | % |

> [!NOTE]
> The module auto-detects fractional input (values ≤ 1) and multiplies by 100 to convert to percentage. If your data is already in %, no conversion is applied.

---

## Theory & Calculation

### Step 1: Unit Normalization (Fraction → %)

If the input values are in the 0–1 range (fractional), they are converted to percentage:

$$RH(\%) = RH(fraction) \times 100$$

### Step 2: Daily Aggregation

For each calendar day, the available 3-hourly timesteps are aggregated:

- **RHmean** — Arithmetic mean of all timesteps:
$$RH_{mean} = \frac{1}{n} \sum_{i=1}^{n} RH_i$$

- **RHmax** — Maximum value among all timesteps:
$$RH_{max} = \max(RH_1, RH_2, \ldots, RH_n)$$

- **RHmin** — Minimum value among all timesteps:
$$RH_{min} = \min(RH_1, RH_2, \ldots, RH_n)$$

### Step 3: Monthly & Annual Aggregation

- **Monthly RHmean** — Mean of daily RHmean values within each calendar month.
- **Annual RHmean** — Mean of monthly RHmean values across all months in a year.

---

## Outputs

| Output ID | Product | Filename Pattern | Unit | Description |
|-----------|---------|-------------------|------|-------------|
| `avg` | Daily RHmean | `{prefix}_RHmean_Daily.csv` | % | Daily mean relative humidity |
| `max` | Daily RHmax | `{prefix}_RHmax_Daily.csv` | % | Daily maximum relative humidity |
| `min` | Daily RHmin | `{prefix}_RHmin_Daily.csv` | % | Daily minimum relative humidity |
| `avg` | Monthly RHmean | `{prefix}_RHmean_Monthly.csv` | % | Monthly mean relative humidity |
| `avg` | Annual RHmean | `{prefix}_RHmean_Yearly.csv` | % | Annual mean relative humidity |

> [!NOTE]
> Baseline option: **ORIGINAL (%)** — raw data before any processing.

**Reference**: WMO Guide to Meteorological Instruments and Methods of Observation (WMO-No. 8).
