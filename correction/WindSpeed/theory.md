# Wind Speed Vectorization & Height Calibration

## Input Parameters

| Parameter | Description | Unit | Notes |
|-----------|-------------|------|-------|
| **U-component** | Zonal wind vector (east-west) | m/s | Must match V-component height |
| **V-component** | Meridional wind vector (north-south) | m/s | Must match U-component height |

> [!NOTE]
> Ensure both components use the same units (m/s) and correspond to the same measurement height (typically 10m for IMDAA). Map them in order: U first, V second.

---

## Theory & Calculation

### Step 1: Instantaneous Wind Speed at 10m

The wind speed magnitude is computed from the orthogonal vector components at each timestep:

$$WS_{10m} = \sqrt{U^2 + V^2}$$

This yields the scalar wind speed at the source observation height (10 meters for standard IMDAA data).

### Step 2: Daily Mean Wind Speed

The daily average is computed from all available instantaneous values within a 24-hour period:

$$WS_{daily} = \frac{1}{n} \sum_{i=1}^{n} WS_{10m,i}$$

### Step 3: Height Conversion (10m → 2m)

For agricultural and hydrological modeling (e.g., Penman-Monteith PET), wind speed is required at 2 meters. The module applies the FAO-56 logarithmic wind profile:

$$u_2 = u_z \times \frac{4.87}{\ln(67.8z - 5.42)}$$

Where $z$ is the source height in meters. For $z = 10m$, this simplifies to:

$$u_2 = 0.748 \times WS_{10m}$$

---

## Outputs

| Output ID | Product | Filename Pattern | Unit | Description |
|-----------|---------|-------------------|------|-------------|
| `ws_10m` | Wind Speed (10m) | `{prefix}_SubDaily_Wind_Speed_10m.csv` | m/s | Instantaneous wind speed at each source timestep |
| `ws_daily` | Mean Wind Speed (Daily) | `{prefix}_Daily_Wind_Speed_10m.csv` | m/s | Daily mean wind speed at 10m |
| `u2` | Wind Speed at 2m | `{prefix}_Corrected_Wind_Speed_2m.csv` | m/s | Daily mean wind speed scaled to 2m height |

> [!NOTE]
> Baseline option: **ORIGINAL (U/V)** — raw U and V component data before vectorization.

**Reference**: FAO Irrigation and Drainage Paper No. 56 — Crop Evapotranspiration (Allen et al., 1998).
