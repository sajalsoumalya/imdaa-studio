# Vapor Pressure Product Suite

## Input Parameters

| Parameter | Description | Source Unit | Target Unit |
|-----------|-------------|-------------|-------------|
| **Temperature** | Air temperature | Kelvin (K) | Celsius (°C) |
| **Relative Humidity** | Atmospheric moisture percentage | % | % |

> [!NOTE]
> The engine auto-detects Kelvin values (> 100) and converts to Celsius before processing. RH should be in percentage (0–100%); if values are fractional (0–1), they are auto-converted.

---

## Theory & Calculation

### Step 1: Pre-processing

- Temperature values detected as Kelvin (> 100) are converted: $T(°C) = T(K) - 273.15$
- Daily temperature extremes ($T_{max}$, $T_{min}$) and RH extremes ($RH_{max}$, $RH_{min}$) are extracted from the 3-hourly timesteps.

### Step 2: Saturation Vapor Pressure ($e_s$)

The saturation vapor pressure at a given temperature is computed using the Magnus-Tetens formula:

$$e^0(T) = 0.6108 \times \exp\left(\frac{17.27 \times T}{T + 237.3}\right)$$

The daily saturation vapor pressure is the mean of the saturation values at the daily temperature extremes:

$$e_s = \frac{e^0(T_{max}) + e^0(T_{min})}{2}$$

### Step 3: Actual Vapor Pressure ($e_a$)

Using the **FAO-56 preferred method**, which accounts for the diurnal humidity cycle using both $RH_{max}$ and $RH_{min}$:

$$e_a = \frac{e^0(T_{min}) \times \dfrac{RH_{max}}{100} + e^0(T_{max}) \times \dfrac{RH_{min}}{100}}{2}$$

### Step 4: Vapor Pressure Deficit (VPD)

The daily mean vapor pressure deficit is:

$$VPD = e_s - e_a$$

> [!TIP]
> VPD is a key parameter for estimating evapotranspiration and stomatal conductance in crop models.

---

## Outputs

| Output ID | Product | Filename Pattern | Unit | Description |
|-----------|---------|-------------------|------|-------------|
| `es_daily` | Daily ES | `{prefix}_Daily_Saturation_Vapor_Pressure_ES.csv` | kPa | Daily saturation vapor pressure |
| `ea_daily` | Daily EA | `{prefix}_Daily_Actual_Vapor_Pressure_EA.csv` | kPa | Daily actual vapor pressure |
| `vpd_daily` | Daily Mean VPD | `{prefix}_Daily_Mean_Vapor_Pressure_Deficit.csv` | kPa | Daily vapor pressure deficit |

> [!NOTE]
> Baseline option: **ORIGINAL (T/RH)** — raw temperature and RH data before processing.

**Reference**: FAO Irrigation and Drainage Paper No. 56 — Crop Evapotranspiration, Chapter 3 (Allen et al., 1998).
