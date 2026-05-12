# 🌱 Soil Moisture Product Suite (IMDAA Engine)

## 📌 Overview

This module processes **volumetric soil moisture** data from the IMDAA reanalysis, which uses the **Noah Land Surface Model (LSM)** with a 4-layer soil column extending to 3 meters depth. It generates daily and monthly products including layer-wise moisture, total soil water storage, and root zone averages.

---

## 🧱 IMDAA Soil Layer Configuration

The soil model divides the soil column into four distinct layers, each with a fixed thickness. Data is typically updated every **6 hours**.

| Layer | Depth Range       | Thickness (mm) | Description           |
|-------|------------------|-----------------|-----------------------|
| L1    | 0 – 0.1 m       | 100             | Surface (top 10 cm)   |
| L2    | 0.1 – 0.35 m    | 250             | Shallow root zone     |
| L3    | 0.35 – 1.0 m    | 650             | Deep root zone        |
| L4    | 1.0 – 3.0 m     | 2000            | Deep soil / subsoil   |

> [!NOTE]
> The input variable is **volumetric soil moisture** (θ) in units of **m³/m³** — the fraction of soil volume occupied by water.

---

## 🔬 Calculation Logic

### Total Soil Water Storage (SWS)

Converts volumetric moisture into actual water depth stored in the full soil column:

$$
\text{SWS} = \sum_{i=1}^{4} (\theta_i \times Z_i)
$$

Where:
- $\theta_i$ = volumetric soil moisture of layer $i$ (m³/m³)
- $Z_i$ = thickness of soil layer $i$ (mm)

**Result unit: mm of water storage**

**Example:** If θ₁ = 0.30, θ₂ = 0.28, θ₃ = 0.25, θ₄ = 0.20:

$$
\text{SWS} = (0.30 \times 100) + (0.28 \times 250) + (0.25 \times 650) + (0.20 \times 2000) = 30 + 70 + 162.5 + 400 = 662.5 \text{ mm}
$$

### Root Zone Soil Moisture

Depth-weighted average of layers 1–3 (0–1 m), relevant for vegetation and crop modeling:

$$
\theta_{\text{root}} = \frac{\theta_1 \times Z_1 + \theta_2 \times Z_2 + \theta_3 \times Z_3}{Z_1 + Z_2 + Z_3}
$$

**Result unit: m³/m³ (volumetric fraction)**

### Surface Soil Moisture

Direct extraction of Layer 1 daily mean — the most responsive layer to precipitation events and evapotranspiration.

---

## 📦 Expected Outputs

### Daily Products

| Output ID     | File Name                        | Description                                  |
|---------------|----------------------------------|----------------------------------------------|
| `layer_mean`  | `*_LayerWise_Daily_Mean.csv`     | Daily mean θ for each layer (4 columns)      |
| `sws`         | `*_SoilWaterStorage_Daily.csv`   | Total soil water storage (mm)                |
| `root_zone`   | `*_RootZone_Daily.csv`           | Root zone moisture average (m³/m³)           |
| `surface`     | `*_Surface_Daily.csv`            | Surface layer (0–10 cm) daily mean           |

### Monthly Products

| Output ID             | File Name                            | Description                              |
|-----------------------|--------------------------------------|------------------------------------------|
| `sws_monthly`         | `*_SoilWaterStorage_Monthly.csv`     | Monthly mean total SWS (mm)              |
| `root_zone_monthly`   | `*_RootZone_Monthly.csv`             | Monthly mean root zone moisture          |
| `layer_mean_monthly`  | `*_LayerWise_Monthly_Mean.csv`       | Monthly mean per layer                   |

---

## 🗂️ Input Mapping

When using this module, map 4 CSV columns in order:

1. **Soil Moisture Layer 1** → 0–10 cm column
2. **Soil Moisture Layer 2** → 10–35 cm column
3. **Soil Moisture Layer 3** → 35–100 cm column
4. **Soil Moisture Layer 4** → 100–300 cm column

> [!TIP]
> IMDAA soil moisture variables are typically named `SOILW_0-10cm`, `SOILW_10-35cm`, etc. in the processed CSV. The module detects them by position, so mapping order matters.

---

## ⚙️ Function Signature

```python
apply_correction(df: pd.DataFrame, frequency="hourly", aggregations=None, **kwargs) -> dict
```

Returns a dictionary of `{filename: pd.DataFrame}` pairs. The engine handles file storage and download links.
