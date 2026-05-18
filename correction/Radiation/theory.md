# Radiation Energy Product Suite

## Input Parameters

| Parameter | Description | Source Unit | Target Unit |
|-----------|-------------|-------------|-------------|
| **Net SW Flux** | Net shortwave radiation flux | W/m² | MJ/m²/day |
| **Net LW Flux** | Net longwave radiation flux | W/m² | MJ/m²/day |

> [!NOTE]
> Map columns in order: Shortwave first, Longwave second. Both must be at the same temporal resolution (3-hourly for standard IMDAA data).

---

## Theory & Calculation

### Step 1: Flux Integration (W/m² → MJ/m²/day)

IMDAA provides instantaneous radiation flux at 3-hour intervals. The total daily energy is obtained by integrating the flux over time:

$$E = \int P \, dt$$

For discrete 3-hourly data with 8 timesteps per day:

$$R_{daily} \;(MJ/m^2) = \sum_{i=1}^{8} \left( R_i \times \frac{10800 \text{ s}}{10^6} \right)$$

Where:
- $R_i$ is the flux in $W/m^2$ at timestep $i$
- $10800$ = number of seconds in 3 hours
- $10^6$ converts Joules to MegaJoules

### Step 2: Simplified Conversion Factor

The integration factor is constant for 3-hourly data:

$$1 \; W/m^2 \text{ (over 3 hours)} = 0.03888 \; MJ/m^2$$

Therefore:

$$R_{daily} = \sum_{i=1}^{8} (R_i \times 0.03888)$$

### Step 3: Net Radiation

The total net radiation is the algebraic sum of net shortwave and net longwave components:

$$R_n = SW_{daily} + LW_{daily}$$

> [!TIP]
> Negative $LW_{daily}$ values are expected — the surface emits more longwave radiation than it receives, resulting in net longwave loss.

---

## Outputs

| Output ID | Product | Filename Pattern | Unit | Description |
|-----------|---------|-------------------|------|-------------|
| `sw_daily` | Daily Net SW | `{prefix}_NetSW_Daily_MJ.csv` | MJ/m²/day | Integrated daily net shortwave energy |
| `lw_daily` | Daily Net LW | `{prefix}_NetLW_Daily_MJ.csv` | MJ/m²/day | Integrated daily net longwave energy |
| `rn_daily` | Daily Net Rn | `{prefix}_NetRn_Daily_MJ.csv` | MJ/m²/day | Total net radiation (SW + LW) |

> [!NOTE]
> Baseline option: **ORIGINAL (W/m²)** — raw flux data before integration.

**Reference**: FAO Irrigation and Drainage Paper No. 56 — Crop Evapotranspiration, Chapter 3 (Allen et al., 1998).
