# Soil Moisture Product Suite

## Input Parameters

| Parameter | Description | Unit | Mapping Order |
|-----------|-------------|------|---------------|
| **Soil Moisture Layer 1** | Volumetric soil moisture, 0–10 cm | m³/m³ | 1st |
| **Soil Moisture Layer 2** | Volumetric soil moisture, 10–35 cm | m³/m³ | 2nd |
| **Soil Moisture Layer 3** | Volumetric soil moisture, 35–100 cm | m³/m³ | 3rd |
| **Soil Moisture Layer 4** | Volumetric soil moisture, 100–300 cm | m³/m³ | 4th |

> [!TIP]
> IMDAA soil moisture variables are typically named `SOILW_0-10cm`, `SOILW_10-35cm`, `SOILW_35-100cm`, `SOILW_100-300cm` in the processed CSV. Map them in depth order — the module detects layers by position, so mapping order matters.

> [!NOTE]
> Input must be **volumetric soil moisture** ($\theta$) in units of **m³/m³** — the fraction of soil volume occupied by water. The module requires all 4 layers to be mapped.

---

## Theory & Calculation

### IMDAA Soil Layer Configuration

The IMDAA Noah Land Surface Model (LSM) divides the soil column into 4 layers:

| Layer | Depth Range | Thickness ($Z_i$) | Description |
|-------|-------------|--------------------|-------------|
| L1 | 0 – 0.1 m | 100 mm | Surface (top 10 cm) |
| L2 | 0.1 – 0.35 m | 250 mm | Shallow root zone |
| L3 | 0.35 – 1.0 m | 650 mm | Deep root zone |
| L4 | 1.0 – 3.0 m | 2000 mm | Deep soil / subsoil |

Data is typically updated every **6 hours** (4 timesteps per day).

### Step 1: Daily Mean Per Layer

For each layer, the daily mean volumetric soil moisture is computed from all available timesteps:

$$\bar{\theta}_{i,daily} = \frac{1}{n} \sum_{t=1}^{n} \theta_{i,t}$$

### Step 2: Total Soil Water Storage (SWS)

Converts volumetric moisture into actual water depth stored in the full 3-meter soil column:

$$\text{SWS} = \sum_{i=1}^{4} (\theta_i \times Z_i)$$

**Result unit: mm of water**

**Example:** If $\theta_1 = 0.30$, $\theta_2 = 0.28$, $\theta_3 = 0.25$, $\theta_4 = 0.20$:

$$\text{SWS} = (0.30 \times 100) + (0.28 \times 250) + (0.25 \times 650) + (0.20 \times 2000) = 30 + 70 + 162.5 + 400 = 662.5 \text{ mm}$$

### Step 3: Root Zone Soil Moisture

Depth-weighted average of layers 1–3 (0–1 m), relevant for vegetation and crop modeling:

$$\theta_{root} = \frac{\theta_1 \times Z_1 + \theta_2 \times Z_2 + \theta_3 \times Z_3}{Z_1 + Z_2 + Z_3}$$

**Result unit: m³/m³ (volumetric fraction)**

### Step 4: Surface Soil Moisture

Direct extraction of Layer 1 daily mean — the most responsive layer to precipitation events and evapotranspiration:

$$\theta_{surface} = \bar{\theta}_{1,daily}$$

### Step 5: Monthly Aggregation

Monthly products are computed as the mean of daily values within each calendar month for SWS, root zone, and per-layer moisture.

---

## Outputs

### Daily Products

| Output ID | Product | Filename Pattern | Unit | Description |
|-----------|---------|-------------------|------|-------------|
| `layer_mean` | Layer-wise Daily Mean | `{prefix}_LayerWise_Daily_Mean.csv` | m³/m³ | Daily mean θ for each layer (4 columns) |
| `sws` | Total Soil Water Storage | `{prefix}_SoilWaterStorage_Daily.csv` | mm | Total SWS across all 4 layers |
| `root_zone` | Root Zone Moisture | `{prefix}_RootZone_Daily.csv` | m³/m³ | Root zone weighted average (0–1 m) |
| `surface` | Surface Layer | `{prefix}_Surface_Daily.csv` | m³/m³ | Surface layer (0–10 cm) daily mean |

### Monthly Products

| Output ID | Product | Filename Pattern | Unit | Description |
|-----------|---------|-------------------|------|-------------|
| `sws_monthly` | Mean Total SWS | `{prefix}_SoilWaterStorage_Monthly.csv` | mm | Monthly mean total soil water storage |
| `root_zone_monthly` | Mean Root Zone | `{prefix}_RootZone_Monthly.csv` | m³/m³ | Monthly mean root zone moisture |
| `layer_mean_monthly` | Mean Layer-wise | `{prefix}_LayerWise_Monthly_Mean.csv` | m³/m³ | Monthly mean per layer |

> [!NOTE]
> Baseline option: **ORIGINAL (m³/m³)** — raw volumetric soil moisture data before processing.

**Reference**: Chen, F. & Dudhia, J. (2001). Coupling an Advanced Land Surface–Hydrology Model with the Penn State–NCAR MM5 Modeling System. *Monthly Weather Review*, 129, 569–585.
