from __future__ import annotations
"""
IMDAA Region Selection  |  Spatial subsetting library
=====================================================
One canonical `region` dict describes every way a user can restrict output:

    {"mode": "all"}
    {"mode": "points",  "points": [{"lat":.., "lon":..}], "thresholdKm": 50.0}
    {"mode": "bbox",    "bbox": {"north":.., "south":.., "east":.., "west":..}}
    {"mode": "geojson", "path": "/abs/path/to/region.geojson|.zip"}

plus an optional "gridStepDeg" on any mode to coarsen the output grid.

Pure library on purpose: nothing here prints or emits. Callers raise/report.
Progress events belong to convert.py so there is exactly one event contract.

WHY THIS EXISTS: the original spatial filter materialised the whole dataframe
and then dropped rows by haversine distance. That is fine for a handful of
points over India and hopeless for a global bounding box — you pay to build
every row you are about to throw away. For bbox and geojson we subset the
*dataset* with integer indexing before anything is materialised.

POINTS MODE IS DELIBERATELY UNCHANGED. It still runs the original
post-materialisation haversine filter in convert.py, so existing jobs produce
byte-identical CSVs. Do not "optimise" it into this path without a diff test.
"""

import json
import zipfile
import tempfile
import shutil
from pathlib import Path

import numpy as np

REGION_MODES = ("all", "points", "bbox", "geojson")

# Coordinate name aliases, lowercased. Mirrors the aliases convert.py accepts.
LAT_ALIASES = {"lat", "latitude", "latitudes", "nav_lat"}
LON_ALIASES = {"lon", "longitude", "longitudes", "nav_lon"}

# Members required inside a zipped ESRI shapefile. .prj is optional but its
# absence means we cannot know the CRS, which we surface as a warning.
SHAPEFILE_REQUIRED = (".shp", ".shx", ".dbf")


class RegionError(ValueError):
    """Raised for a malformed region or an unreadable geometry file."""


# ── Normalisation ────────────────────────────────────────────────────────────
def normalize_region(region=None, spatial_filters=None, threshold: float = 50.0) -> dict:
    """
    Coerce whatever the caller has into exactly one region shape.

    Legacy callers pass only spatial_filters/threshold; they become points mode
    so downstream code has a single branch to reason about.
    """
    if not region:
        if spatial_filters:
            return {
                "mode": "points",
                "points": list(spatial_filters),
                "thresholdKm": float(threshold),
                "gridStepDeg": None,
            }
        return {"mode": "all", "gridStepDeg": None}

    if isinstance(region, str):
        try:
            region = json.loads(region)
        except Exception as exc:
            raise RegionError(f"Region is not valid JSON: {exc}") from exc

    if not isinstance(region, dict):
        raise RegionError("Region must be a JSON object.")

    mode = str(region.get("mode") or "all").lower()
    if mode not in REGION_MODES:
        raise RegionError(f"Unknown region mode '{mode}'. Expected one of {list(REGION_MODES)}.")

    step = region.get("gridStepDeg")
    try:
        step = float(step) if step not in (None, "", 0) else None
    except (TypeError, ValueError):
        raise RegionError("gridStepDeg must be a number.")
    if step is not None and step <= 0:
        raise RegionError("gridStepDeg must be greater than 0.")

    out = {"mode": mode, "gridStepDeg": step}

    if mode == "points":
        pts = region.get("points") or spatial_filters or []
        if not pts:
            raise RegionError("Region mode 'points' requires at least one point.")
        out["points"] = [
            {"lat": float(p["lat"]), "lon": float(p["lon"])}
            for p in pts
            if p is not None and "lat" in p and "lon" in p
        ]
        if not out["points"]:
            raise RegionError("Region mode 'points' requires at least one valid {lat, lon} point.")
        out["thresholdKm"] = float(region.get("thresholdKm") or threshold or 50.0)

    elif mode == "bbox":
        bb = region.get("bbox") or {}
        try:
            north, south = float(bb["north"]), float(bb["south"])
            east, west = float(bb["east"]), float(bb["west"])
        except (KeyError, TypeError, ValueError) as exc:
            raise RegionError("Region mode 'bbox' requires numeric north, south, east and west.") from exc

        if not (-90.0 <= south <= 90.0 and -90.0 <= north <= 90.0):
            raise RegionError("Bounding box latitudes must be between -90 and 90.")
        if not (-180.0 <= west <= 180.0 and -180.0 <= east <= 180.0):
            raise RegionError("Bounding box longitudes must be between -180 and 180.")
        if south >= north:
            raise RegionError("Bounding box 'south' must be less than 'north'.")
        # east == west is rejected; east < west is legal and means the box
        # crosses the antimeridian (e.g. Pacific), handled in _lon_indices.
        if east == west:
            raise RegionError("Bounding box 'east' and 'west' must differ.")

        out["bbox"] = {"north": north, "south": south, "east": east, "west": west}

    elif mode == "geojson":
        path = region.get("path")
        if not path:
            raise RegionError("Region mode 'geojson' requires a resolved file path.")
        if not Path(path).exists():
            raise RegionError(f"Region file not found: {path}")
        out["path"] = str(path)

    return out


# ── Coordinate discovery ─────────────────────────────────────────────────────
def find_coord_names(ds):
    """
    Return (lat_name, lon_name) as they appear in the dataset, or (None, None).

    Only 1-D dimension coordinates are usable for index-based subsetting. A
    curvilinear (2-D) grid returns None so callers fall back to row filtering
    instead of silently selecting the wrong cells.
    """
    lat_name = lon_name = None
    for name in list(ds.coords) + list(ds.dims):
        key = str(name).lower()
        if lat_name is None and key in LAT_ALIASES:
            lat_name = name
        elif lon_name is None and key in LON_ALIASES:
            lon_name = name

    for name in (lat_name, lon_name):
        if name is None:
            return (None, None)
        coord = ds.coords.get(name)
        if coord is None or coord.ndim != 1:
            return (None, None)  # 2-D / curvilinear — not index-subsettable

    return (lat_name, lon_name)


# ── Index selection ──────────────────────────────────────────────────────────
def _lat_indices(lat_values, south: float, north: float) -> np.ndarray:
    """
    Indices of latitudes inside [south, north].

    A boolean test rather than slice(south, north) on purpose: reanalysis grids
    are frequently stored north-to-south, and a slice against a descending axis
    silently returns nothing at all.
    """
    lat = np.asarray(lat_values, dtype="float64")
    return np.where((lat >= south) & (lat <= north))[0]


def _lon_indices(lon_values, west: float, east: float) -> np.ndarray:
    """
    Indices of longitudes inside [west, east], handling both storage
    conventions (-180..180 and 0..360) and antimeridian-crossing boxes.
    """
    lon = np.asarray(lon_values, dtype="float64")

    # Compare in a single convention: wrap everything into [0, 360).
    lon360 = np.mod(lon, 360.0)
    west360 = west % 360.0
    east360 = east % 360.0

    if west360 <= east360:
        mask = (lon360 >= west360) & (lon360 <= east360)
    else:
        # Box spans the 0/360 seam, e.g. west=170, east=-170.
        mask = (lon360 >= west360) | (lon360 <= east360)

    return np.where(mask)[0]


def _thin(indices: np.ndarray, coord_values, step_deg) -> np.ndarray:
    """Coarsen a selection to roughly `step_deg` spacing."""
    if step_deg is None or indices.size < 2:
        return indices

    values = np.asarray(coord_values, dtype="float64")[indices]
    native = float(np.abs(np.diff(values)).min()) if values.size > 1 else 0.0
    if native <= 0:
        return indices

    stride = max(1, int(round(step_deg / native)))
    return indices[::stride] if stride > 1 else indices


def describe_grid(ds) -> dict | None:
    """
    Summarise a dataset's horizontal grid so the UI can size a bbox selection
    against the REAL resolution instead of assuming one.

    Returns None for curvilinear grids, matching find_coord_names(): if we
    cannot index the grid we should not pretend to describe it either.

    resLatDeg/resLonDeg are the median absolute spacing, not (max-min)/(n-1),
    so a grid with one irregular gap is still described by its typical step.
    """
    lat_name, lon_name = find_coord_names(ds)
    if lat_name is None or lon_name is None:
        return None

    lat = np.asarray(ds.coords[lat_name].values, dtype="float64")
    lon = np.asarray(ds.coords[lon_name].values, dtype="float64")
    if lat.size == 0 or lon.size == 0:
        return None

    def _res(values):
        if values.size < 2:
            return None
        return round(float(np.median(np.abs(np.diff(values)))), 6)

    # Time is reported because rows = cells x timesteps: without it the UI can
    # only estimate cells, which is the smaller half of the row count.
    n_time = None
    for name in ds.dims:
        if str(name).lower() in ("time", "times", "t"):
            n_time = int(ds.sizes[name])
            break

    return {
        "latName": str(lat_name),
        "lonName": str(lon_name),
        "nLat": int(lat.size),
        "nLon": int(lon.size),
        "resLatDeg": _res(lat),
        "resLonDeg": _res(lon),
        # Extent as the user reads a map, regardless of storage order.
        "south": round(float(lat.min()), 6),
        "north": round(float(lat.max()), 6),
        "west": round(float(lon.min()), 6),
        "east": round(float(lon.max()), 6),
        # Surfaced so the UI can warn that a -180..180 request still works but
        # the numbers it echoes back will look unfamiliar.
        "lonConvention": "0-360" if float(lon.max()) > 180.0 else "-180-180",
        "nTime": n_time,
    }


def bounds_of(region: dict):
    """
    (south, north, west, east) the region needs, or None when it needs the whole
    grid. For geojson this is the geometry's own envelope, which is what makes
    polygon masking affordable: cheap index subset first, point-in-polygon only
    on what survives.
    """
    mode = region.get("mode")

    if mode == "bbox":
        bb = region["bbox"]
        return (bb["south"], bb["north"], bb["west"], bb["east"])

    if mode == "geojson":
        geom = load_geometry(region["path"])
        minx, miny, maxx, maxy = geom.bounds  # (west, south, east, north)
        return (miny, maxy, minx, maxx)

    return None


def apply_region_to_dataset(ds, region: dict):
    """
    Subset a dataset to the region's bounds using integer indexing, before any
    dataframe is built. Returns the dataset unchanged when the region does not
    constrain space (mode 'all'/'points') or when the grid is not 1-D.

    Raises RegionError if the region selects no grid cells at all — an empty CSV
    with no explanation is the worst possible outcome for a researcher.
    """
    mode = region.get("mode")
    step = region.get("gridStepDeg")

    bounds = bounds_of(region)
    if bounds is None and step is None:
        return ds

    lat_name, lon_name = find_coord_names(ds)
    if lat_name is None or lon_name is None:
        # Curvilinear or unnamed grid: leave it alone. filter_dataframe() still
        # applies the mask after materialisation, so output stays correct.
        return ds

    lat_vals = ds.coords[lat_name].values
    lon_vals = ds.coords[lon_name].values

    if bounds is not None:
        south, north, west, east = bounds
        lat_idx = _lat_indices(lat_vals, south, north)
        lon_idx = _lon_indices(lon_vals, west, east)

        if lat_idx.size == 0 or lon_idx.size == 0:
            raise RegionError(
                "The selected region does not overlap this dataset's grid "
                f"(data covers lat {float(np.min(lat_vals)):.3f}..{float(np.max(lat_vals)):.3f}, "
                f"lon {float(np.min(lon_vals)):.3f}..{float(np.max(lon_vals)):.3f})."
            )
    else:
        lat_idx = np.arange(lat_vals.size)
        lon_idx = np.arange(lon_vals.size)

    lat_idx = _thin(lat_idx, lat_vals, step)
    lon_idx = _thin(lon_idx, lon_vals, step)

    return ds.isel({lat_name: lat_idx, lon_name: lon_idx})


# ── Geometry loading ─────────────────────────────────────────────────────────
# Cached per process: with a ProcessPoolExecutor each worker loads the geometry
# once instead of once per time-step.
_geometry_cache: dict = {}


def load_geometry(path: str):
    """
    Load a .geojson/.json or a zipped ESRI shapefile as one unioned geometry.

    shapely is imported lazily so the rest of the pipeline keeps working when it
    is not installed — but a geojson region without shapely must FAIL, never
    silently pass every row through.
    """
    path = str(path)
    key = (path, Path(path).stat().st_mtime_ns if Path(path).exists() else 0)
    if key in _geometry_cache:
        return _geometry_cache[key]

    try:
        from shapely.geometry import shape as shapely_shape
        from shapely.ops import unary_union
    except ImportError as exc:
        raise RegionError(
            "Region masking needs the 'shapely' package, which is not installed "
            "in this environment. Install python/requirements.txt, or use bbox "
            "or point mode instead."
        ) from exc

    suffix = Path(path).suffix.lower()

    if suffix == ".zip":
        geoms = _read_shapefile_geometries(path)
    else:
        geoms = _read_geojson_geometries(path, shapely_shape)

    if not geoms:
        raise RegionError("No geometries found in the uploaded region file.")

    geom = unary_union(geoms) if len(geoms) > 1 else geoms[0]
    if geom.is_empty:
        raise RegionError("The uploaded region geometry is empty.")

    _geometry_cache[key] = geom
    return geom


def _read_geojson_geometries(path: str, shapely_shape) -> list:
    with open(path, "r", encoding="utf-8") as fh:
        try:
            data = json.load(fh)
        except json.JSONDecodeError as exc:
            raise RegionError(f"Region file is not valid GeoJSON: {exc}") from exc

    if not isinstance(data, dict):
        raise RegionError("GeoJSON root must be an object.")

    kind = str(data.get("type") or "").lower()
    raw = []
    if kind == "featurecollection":
        for feature in data.get("features") or []:
            if isinstance(feature, dict) and feature.get("geometry"):
                raw.append(feature["geometry"])
    elif kind == "feature":
        if data.get("geometry"):
            raw.append(data["geometry"])
    elif kind == "geometrycollection":
        raw.extend(data.get("geometries") or [])
    elif kind:
        raw.append(data)

    if not raw:
        raise RegionError("GeoJSON contains no usable geometry.")

    out = []
    for entry in raw:
        try:
            out.append(shapely_shape(entry))
        except Exception as exc:
            raise RegionError(f"Unsupported GeoJSON geometry: {exc}") from exc
    return out


def _read_shapefile_geometries(zip_path: str) -> list:
    """
    Read geometries from a zipped shapefile. Extracted to a temp dir because
    both readers want real sibling files (.shp needs .shx and .dbf next to it).
    """
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = [n for n in zf.namelist() if not Path(n).name.startswith("._")]
        present = {Path(n).suffix.lower() for n in names}
        missing = [ext for ext in SHAPEFILE_REQUIRED if ext not in present]
        if missing:
            raise RegionError(
                "Zipped shapefile is incomplete — missing "
                f"{', '.join(missing)}. Include the .shp, .shx and .dbf together."
            )

        workdir = Path(tempfile.mkdtemp(prefix="region_shp_"))
        try:
            for name in names:
                if Path(name).suffix.lower() in {".shp", ".shx", ".dbf", ".prj", ".cpg"}:
                    # Flatten: ignore any directory structure inside the zip.
                    target = workdir / Path(name).name
                    with zf.open(name) as src, open(target, "wb") as dst:
                        shutil.copyfileobj(src, dst)

            shp = next(iter(sorted(workdir.glob("*.shp"))), None)
            if shp is None:
                raise RegionError("No .shp file found inside the archive.")

            return _shapefile_to_geometries(str(shp))
        finally:
            shutil.rmtree(workdir, ignore_errors=True)


def _shapefile_to_geometries(shp_path: str) -> list:
    """Read a .shp via pyogrio.read_wkb (no geopandas), falling back to geopandas."""
    try:
        import pyogrio
    except ImportError:
        pyogrio = None

    if pyogrio is not None:
        try:
            from shapely import from_wkb as _from_wkb
            meta, wkb_arr = pyogrio.read_wkb(shp_path)
            geoms = [_from_wkb(b) for b in wkb_arr if b is not None]
            # Best-effort reproject to EPSG:4326 when pyproj is available
            src_crs = (meta or {}).get("crs")
            if src_crs:
                try:
                    from pyproj import Transformer
                    import shapely.ops
                    xfm = Transformer.from_crs(src_crs, "EPSG:4326", always_xy=True)
                    geoms = [shapely.ops.transform(xfm.transform, g) for g in geoms]
                except Exception:
                    pass  # already lat/lon or pyproj not available — proceed as-is
            return [g for g in geoms if g is not None and not g.is_empty]
        except (AttributeError, ImportError):
            pass  # read_wkb or from_wkb not available — fall through to geopandas
        except Exception as exc:
            raise RegionError(f"Could not read shapefile: {exc}") from exc

    try:
        import geopandas
    except ImportError as exc:
        raise RegionError(
            "Reading shapefiles needs 'pyogrio' (or 'geopandas'), which is not "
            "installed. Upload GeoJSON instead, or install python/requirements.txt."
        ) from exc

    frame = geopandas.read_file(shp_path)
    if frame.crs is not None:
        try:
            frame = frame.to_crs("EPSG:4326")
        except Exception:
            pass
    return [g for g in frame.geometry if g is not None and not g.is_empty]


# ── DataFrame masking ────────────────────────────────────────────────────────
# Point-in-polygon results keyed by (geometry id, rounded coordinate pairs) so
# the polygon test runs once per unique grid cell per process, not once per row.
# Time is the repeated dimension, so this is typically a 100x-plus reduction.
_mask_cache: dict = {}


def filter_dataframe_geojson(frame, region: dict):
    """
    Drop rows whose (lat, lon) centre falls outside the region polygon.
    Returns the frame unchanged when it has no lat/lon columns.
    """
    if frame is None or "lat" not in frame.columns or "lon" not in frame.columns:
        return frame

    geom = load_geometry(region["path"])

    pairs = np.column_stack(
        [frame["lat"].to_numpy(dtype="float64"), frame["lon"].to_numpy(dtype="float64")]
    )
    unique_pairs, inverse = np.unique(pairs, axis=0, return_inverse=True)

    cache_key = (id(geom), unique_pairs.shape, float(unique_pairs[0][0]), float(unique_pairs[-1][-1]))
    inside = _mask_cache.get(cache_key)

    if inside is None:
        inside = _contains_points(geom, unique_pairs[:, 1], unique_pairs[:, 0])
        _mask_cache[cache_key] = inside

    return frame[inside[inverse]].copy()


def _contains_points(geom, lons: np.ndarray, lats: np.ndarray) -> np.ndarray:
    """Vectorised point-in-polygon, with a prepared-geometry fallback."""
    try:
        import shapely
        # shapely 2.x: fully vectorised, the fast path.
        points = shapely.points(lons, lats)
        return shapely.contains(geom, points)
    except (ImportError, AttributeError):
        pass

    from shapely.geometry import Point
    from shapely.prepared import prep

    prepared = prep(geom)
    return np.fromiter(
        (prepared.contains(Point(float(x), float(y))) for x, y in zip(lons, lats)),
        dtype=bool,
        count=lons.size,
    )


# ── Inspection (for the upload preview) ──────────────────────────────────────
def inspect_region(path: str, max_outline_points: int = 400) -> dict:
    """
    Summarise an uploaded region file for the UI: extent, feature count,
    geometry type, and a simplified outline so the dashboard can describe what
    was uploaded without shipping a full geometry to the browser.
    """
    geom = load_geometry(path)
    minx, miny, maxx, maxy = geom.bounds

    try:
        feature_count = len(geom.geoms)  # multi-part
    except AttributeError:
        feature_count = 1

    outline = _simplified_outline(geom, max_outline_points)

    return {
        "bbox": {
            "west": round(float(minx), 6),
            "south": round(float(miny), 6),
            "east": round(float(maxx), 6),
            "north": round(float(maxy), 6),
        },
        "featureCount": int(feature_count),
        "geometryType": geom.geom_type,
        "areaDeg2": round(float(geom.area), 6),
        "outline": outline,
    }


def _simplified_outline(geom, max_points: int) -> list:
    """
    Exterior ring of the largest part, thinned to at most max_points vertices.
    Indicative only — never used for masking, which always uses full geometry.
    """
    try:
        parts = list(geom.geoms)
    except AttributeError:
        parts = [geom]

    largest = max(parts, key=lambda g: getattr(g, "area", 0.0) or 0.0)
    ring = getattr(largest, "exterior", None)
    coords = list(ring.coords) if ring is not None else list(getattr(largest, "coords", []))
    if not coords:
        return []

    if len(coords) > max_points:
        stride = int(np.ceil(len(coords) / max_points))
        coords = coords[::stride]

    return [[round(float(x), 5), round(float(y), 5)] for x, y in coords]
