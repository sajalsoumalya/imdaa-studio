# Rainfall Erosivity Product Suite

## Input Parameters

| Parameter | Description | Source Unit | Target Unit |
|-----------|-------------|-------------|-------------|
| **Precipitation** | Accumulated or actual rainfall | kg/m²/s or m or mm | mm |

> [!NOTE]
> IMDAA/ERA5 precipitation is typically **accumulated** (running total). The module auto-detects this and performs differencing ($R_t = P_t - P_{t-1}$) for hourly/6-hourly data to derive actual rainfall. For daily source data, the input is assumed to be actual daily rainfall and differencing is skipped.

> [!WARNING]
> EI30 erosivity requires sub-daily data (hourly or 6-hourly). It cannot be computed from daily totals — daily source frequency will produce an informative "not available" file instead.

---

## Theory & Calculation

### Step 1: Accumulated → Actual Rainfall

For hourly/6-hourly IMDAA data, the accumulated precipitation is differenced to obtain actual rainfall per timestep:

$$R_t = P_t - P_{t-1}$$

Negative differences (from data resets) are clamped to zero. The first timestep uses the raw value.

### Step 2: Unit Conversion

IMDAA 'tp' variable is in meters. The module auto-detects small values (max < 5) and converts from meters to millimeters:

$$R(mm) = R(m) \times 1000$$

### Step 3: Storm Event Identification

Continuous rainfall periods (consecutive timesteps with $R > 0$) are identified as individual storm events. Dry periods between storms separate events.

### Step 4: Kinetic Energy (E)

For each storm event, the total kinetic energy is computed using the Wischmeier & Smith (1978) formula:

$$e_r = 0.29 \times [1 - 0.72 \times \exp(-0.05 \times i)]$$

$$E = \sum (e_r \times d)$$

Where:
- $i$ = rainfall intensity (mm/hr) = $d / \Delta t$
- $d$ = rainfall depth in the interval (mm)
- $\Delta t$ = timestep interval (1 hr or 6 hr)
- $E$ = total kinetic energy for the storm (MJ/ha)

### Step 5: Erosivity Index (EI30)

The erosivity of a single storm event is:

$$EI_{30} = E \times I_{30}$$

Where $I_{30}$ is the maximum 30-minute rainfall intensity within the storm. For hourly data, $I_{30}$ is approximated as the maximum hourly intensity.

### Step 6: Temporal Aggregation

- **Daily/Monthly/Yearly Rainfall** — Cumulative sum of actual rainfall within each period.
- **Daily/Monthly/Yearly Erosivity** — Sum of all storm $EI_{30}$ values occurring within the period.
- **Mean Monthly Erosivity** — Long-term average of monthly erosivity, computed across all years in the dataset.
- **Mean Annual Erosivity** — Long-term average of annual erosivity.

---

## Outputs

| Output ID | Product | Filename Pattern | Unit | Description |
|-----------|---------|-------------------|------|-------------|
| `hourly_actual` | Hourly Actual Rain | `{prefix}_Hourly_Actual_Rainfall.csv` | mm | Actual rainfall at source resolution (after de-accumulation) |
| `rain` | Rainfall (Daily) | `{prefix}_Rainfall_Daily.csv` | mm | Cumulative daily rainfall |
| `rain` | Rainfall (Monthly) | `{prefix}_Rainfall_Monthly.csv` | mm | Cumulative monthly rainfall |
| `rain` | Rainfall (Yearly) | `{prefix}_Rainfall_Yearly.csv` | mm | Cumulative annual rainfall |
| `ei30` | Erosivity EI30 (Daily) | `{prefix}_Erosivity_EI30_Daily.csv` | MJ·mm/ha/h | Daily sum of storm EI30 values |
| `ei30` | Erosivity EI30 (Monthly) | `{prefix}_Erosivity_EI30_Monthly.csv` | MJ·mm/ha/h | Monthly sum of storm EI30 values |
| `ei30` | Erosivity EI30 (Yearly) | `{prefix}_Erosivity_EI30_Yearly.csv` | MJ·mm/ha/h | Annual sum of storm EI30 values |
| `mean_ei30` | Mean Monthly EI30 | `{prefix}_Mean_Monthly_Erosivity.csv` | MJ·mm/ha/h | Long-term mean monthly erosivity |
| `mean_annual_ei30` | Mean Annual EI30 | `{prefix}_Mean_Annual_Erosivity.csv` | MJ·mm/ha/h | Long-term mean annual erosivity |

> [!NOTE]
> Baseline options: **ORIGINAL** — raw accumulated data, **UNIT CONVERTED** — after unit conversion, **HOURLY ACTUAL RAIN** — de-accumulated rainfall at source resolution.

**Reference**: Wischmeier, W.H. & Smith, D.D. (1978). Predicting Rainfall Erosion Losses — A Guide to Conservation Planning. USDA Agriculture Handbook No. 537.
