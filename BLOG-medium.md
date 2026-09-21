# From Raw Climate Archives to Research-Ready CSV — No Code Required

## How NetCDF Studio solves the most tedious step in climate data analysis

---

If you have ever worked with IMDAA or ERA5 reanalysis data, you know the pain before the work even starts.

You download a ZIP of `.nc` files from NCMRWF or the Copernicus Climate Data Store. You open one in Python. You spend twenty minutes figuring out the variable names, coordinate systems, and time encoding. Then you realize the temperature is in Kelvin, the radiation is in joules-per-second that need daily integration, and the wind speed is at 10 m but your crop model wants 2 m. You write a conversion script. You run it. The memory explodes on a large grid. You subset the region. You re-run. A week later, you have a CSV — and you have not done any science yet.

**NetCDF Studio was built for this exact moment.**

---

### What it does

NetCDF Studio is a cloud tool that takes an IMDAA or ERA5 archive — uploaded as a ZIP of NetCDF files — and returns a clean, structured CSV where every grid cell and time step is a row.

That alone is useful. But the part that matters is what happens in between.

**Scientific corrections are built in.** You do not get raw values with a note in the README. You get:

- **Temperature** — Kelvin → Celsius, with daily min/max/mean
- **Solar radiation** — W/m² instantaneous → MJ/m²/day integrated (the unit FAO-56 and crop models expect)
- **Humidity** — relative humidity, actual vapour pressure, saturation deficit
- **Wind speed** — height correction from 10 m to 2 m using the standard logarithmic profile
- **Rainfall erosivity** — USLE/RUSLE R-factor computed from precipitation intensity
- **Soil moisture** — multi-depth extraction across the model levels

These are not approximations. They are the same equations that climate scientists use in peer-reviewed work, implemented once and shared across every conversion.

---

### Who it is for

NetCDF Studio is built specifically for **researchers who are not programmers first** — agronomists, hydrologists, geographers, urban planners — who need analysis-ready climate data but whose time is better spent doing science than writing conversion scripts.

It is equally useful for programmers who are tired of writing the same correction pipeline for the third project in a row.

---

### Regional subsetting

Indian climate research rarely needs the full IMDAA domain. You can give NetCDF Studio a bounding box (lat/lon), a list of specific station coordinates, or a Shapefile / GeoJSON boundary — and only the cells inside that region are written to CSV. A district-level extraction that would otherwise require Geopandas and a spatial join happens in the conversion step.

---

### The pipeline model

Every conversion in NetCDF Studio is a **reproducible pipeline**. The variable selection, the correction modules you applied, the region, the date range — all of it is recorded. When a reviewer asks "exactly how did you derive the ET₀ inputs?", the answer is a link, not a notebook you hope still runs.

---

### A note on the design

The brand mark for NetCDF Studio is called **The Oscilloscope**. On the left side of the mark, a continuous angular waveform — raw climate signal. On the right, six discrete rectangular bars — a CSV column. A green vertical line divides them: the conversion moment.

It is not metaphor for metaphor's sake. It is the exact thing the tool does, rendered as geometry.

---

### How to get started

NetCDF Studio is available at **[netcdfstudio.soumalya.in](https://netcdfstudio.soumalya.in)**. The free tier includes 1.5 GB of storage and access to all correction modules.

1. Create a free account
2. Upload your IMDAA or ERA5 ZIP archive
3. Select variables and correction modules
4. Set your region (optional)
5. Download your CSV

No installation. No Python environment. No memory errors at 3 AM.

---

### What's coming

ERA5 downloads directly from Copernicus CDS are already supported. CMIP6 scenario data — for future climate projections — is in development. A command-line tool and a Python package for fully-local processing are planned for researchers who cannot send data to a cloud service.

---

Climate data is already hard. Getting it into a usable shape should not be.

**[Try NetCDF Studio →](https://netcdfstudio.soumalya.in)**

---

*NetCDF Studio processes IMDAA, ERA5, and CMIP6 archives. Built for researchers working in drought analysis, crop modelling, hydrology, and regional climate studies.*
