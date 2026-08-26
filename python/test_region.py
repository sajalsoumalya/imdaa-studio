"""
Tests for region.py  |  run with: python3 python/test_region.py
=================================================================
These exist because two of the failure modes in here are SILENT — they produce
an empty or wrong CSV with no error at all, which a researcher would only catch
by noticing their data is missing:

  1. Descending latitude. Reanalysis grids are often stored north-to-south, and
     ds.sel(lat=slice(south, north)) against a descending axis returns NOTHING.
  2. Longitude convention. A dataset on 0..360 with a user bbox on -180..180
     selects the wrong cells, or none.

Both are asserted numerically below against synthetic datasets. If you touch
_lat_indices / _lon_indices / apply_region_to_dataset, run this first.

geojson/shapefile masking is NOT covered here: it needs shapely and pyogrio,
which are optional at runtime. What IS covered is that their absence raises a
RegionError instead of silently passing every row through.
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr

sys.path.insert(0, str(Path(__file__).parent))

from region import (  # noqa: E402
    RegionError,
    _lat_indices,
    _lon_indices,
    apply_region_to_dataset,
    bounds_of,
    describe_grid,
    find_coord_names,
    normalize_region,
)


def make_dataset(lats, lons, ntime=3, lat_name="lat", lon_name="lon"):
    """A minimal IMDAA-shaped dataset: one variable over (time, lat, lon)."""
    lats = np.asarray(lats, dtype="float64")
    lons = np.asarray(lons, dtype="float64")
    size = ntime * lats.size * lons.size
    data = np.arange(size, dtype="float64").reshape(ntime, lats.size, lons.size)
    return xr.Dataset(
        {"t2m": (("time", lat_name, lon_name), data)},
        coords={
            "time": pd.date_range("2020-01-01", periods=ntime, freq="D"),
            lat_name: lats,
            lon_name: lons,
        },
    )


BBOX_5_10_70_75 = {"mode": "bbox", "bbox": {"north": 10, "south": 5, "east": 75, "west": 70}}


class TestNormalizeRegion(unittest.TestCase):
    def test_no_arguments_means_whole_grid(self):
        self.assertEqual(normalize_region()["mode"], "all")

    def test_legacy_spatial_filters_become_points_mode(self):
        # The back-compat path: callers that predate `region` must keep working.
        region = normalize_region(None, [{"lat": 20.0, "lon": 77.0}], 25.0)
        self.assertEqual(region["mode"], "points")
        self.assertEqual(region["thresholdKm"], 25.0)
        self.assertEqual(region["points"], [{"lat": 20.0, "lon": 77.0}])

    def test_accepts_json_string(self):
        self.assertEqual(normalize_region('{"mode":"all"}')["mode"], "all")

    def test_grid_step_zero_is_treated_as_unset(self):
        self.assertIsNone(normalize_region({"mode": "all", "gridStepDeg": 0})["gridStepDeg"])

    def test_antimeridian_bbox_is_accepted(self):
        # east < west is legal and means "crosses the dateline", not "inverted".
        region = normalize_region({"mode": "bbox", "bbox": {"north": 20, "south": 10, "east": -170, "west": 170}})
        self.assertEqual(region["bbox"]["west"], 170.0)

    def test_rejections(self):
        cases = [
            ("not valid JSON", "{nope"),
            ("Unknown region mode", {"mode": "orbital"}),
            ("at least one point", {"mode": "points"}),
            ("requires numeric", {"mode": "bbox", "bbox": {"north": 10}}),
            ("less than", {"mode": "bbox", "bbox": {"north": 5, "south": 10, "east": 80, "west": 70}}),
            ("between -90", {"mode": "bbox", "bbox": {"north": 95, "south": 10, "east": 80, "west": 70}}),
            ("between -180", {"mode": "bbox", "bbox": {"north": 20, "south": 10, "east": 200, "west": 70}}),
            ("must differ", {"mode": "bbox", "bbox": {"north": 20, "south": 10, "east": 70, "west": 70}}),
            ("resolved file path", {"mode": "geojson"}),
            ("not found", {"mode": "geojson", "path": "/nonexistent/region.geojson"}),
            ("greater than 0", {"mode": "all", "gridStepDeg": -1}),
        ]
        for fragment, payload in cases:
            with self.subTest(fragment=fragment):
                with self.assertRaises(RegionError) as ctx:
                    normalize_region(payload)
                self.assertIn(fragment.lower(), str(ctx.exception).lower())


class TestIndexSelection(unittest.TestCase):
    def test_ascending_latitude(self):
        lat = np.arange(0.0, 6.0)
        self.assertEqual(list(_lat_indices(lat, 2, 4)), [2, 3, 4])

    def test_descending_latitude_still_selects(self):
        # THE regression this module exists for. A slice would return [].
        lat = np.arange(5.0, -1.0, -1.0)  # 5,4,3,2,1,0
        idx = _lat_indices(lat, 2, 4)
        self.assertEqual(list(idx), [1, 2, 3])
        self.assertEqual(sorted(lat[idx].tolist()), [2.0, 3.0, 4.0])

    def test_longitude_on_minus180_to_180_grid(self):
        lon = np.array([-180.0, -90.0, 0.0, 90.0, 170.0, 175.0])
        self.assertEqual(list(_lon_indices(lon, 0, 90)), [2, 3])

    def test_longitude_on_0_to_360_grid_with_negative_request(self):
        # A user asking for -90..0 must match 270..360 on a 0..360 dataset.
        # np.where returns ascending indices, so 0 sorts ahead of 270 even though
        # the box is walked west-to-east across the seam. Order is irrelevant to isel().
        lon = np.array([0.0, 90.0, 180.0, 270.0, 350.0, 355.0])
        self.assertEqual(sorted(_lon_indices(lon, -90, 0)), [0, 3, 4, 5])

    def test_antimeridian_crossing_uses_or_not_and(self):
        lon = np.array([-180.0, -90.0, 0.0, 90.0, 170.0, 175.0])
        self.assertEqual(set(_lon_indices(lon, 170, -170)), {0, 4, 5})


class TestApplyRegionToDataset(unittest.TestCase):
    def setUp(self):
        self.ds = make_dataset(np.arange(0.0, 20.1, 1.0), np.arange(60.0, 100.1, 1.0))
        self.bbox = normalize_region(BBOX_5_10_70_75)

    def test_mode_all_is_a_noop(self):
        self.assertIs(apply_region_to_dataset(self.ds, normalize_region()), self.ds)

    def test_points_mode_is_a_noop(self):
        # Points keep the original post-materialisation haversine filter so
        # existing jobs stay byte-identical. Nothing may subset the dataset here.
        region = normalize_region(None, [{"lat": 5.0, "lon": 70.0}], 50.0)
        self.assertIs(apply_region_to_dataset(self.ds, region), self.ds)

    def test_bbox_subsets_both_axes(self):
        sub = apply_region_to_dataset(self.ds, self.bbox)
        self.assertEqual(list(sub.lat.values), [5.0, 6.0, 7.0, 8.0, 9.0, 10.0])
        self.assertEqual(list(sub.lon.values), [70.0, 71.0, 72.0, 73.0, 74.0, 75.0])

    def test_bbox_actually_reduces_the_cell_count(self):
        # The whole point: fewer cells read, not just fewer rows written.
        sub = apply_region_to_dataset(self.ds, self.bbox)
        self.assertEqual(sub.t2m.size, 3 * 6 * 6)
        self.assertLess(sub.t2m.size, self.ds.t2m.size)

    def test_descending_latitude_dataset_is_not_empty(self):
        ds = make_dataset(np.arange(20.0, -0.1, -1.0), np.arange(60.0, 100.1, 1.0))
        sub = apply_region_to_dataset(ds, self.bbox)
        self.assertEqual(sub.lat.size, 6)
        self.assertEqual(sorted(sub.lat.values.tolist()), [5.0, 6.0, 7.0, 8.0, 9.0, 10.0])

    def test_0_to_360_dataset_with_antimeridian_bbox(self):
        ds = make_dataset(np.arange(0.0, 20.1, 1.0), np.arange(0.0, 359.1, 1.0))
        region = normalize_region({"mode": "bbox", "bbox": {"north": 10, "south": 5, "east": -170, "west": 170}})
        sub = apply_region_to_dataset(ds, region)
        self.assertEqual(sub.lon.size, 21)  # 170..180 plus 190..360

    def test_grid_step_coarsens(self):
        region = normalize_region({**BBOX_5_10_70_75, "bbox": {"north": 10, "south": 0, "east": 80, "west": 60}, "gridStepDeg": 5})
        sub = apply_region_to_dataset(self.ds, region)
        self.assertEqual(list(sub.lat.values), [0.0, 5.0, 10.0])

    def test_non_overlapping_region_explains_the_actual_coverage(self):
        # An empty CSV with no explanation is the worst outcome for a researcher.
        region = normalize_region({"mode": "bbox", "bbox": {"north": -40, "south": -50, "east": 20, "west": 10}})
        with self.assertRaises(RegionError) as ctx:
            apply_region_to_dataset(self.ds, region)
        message = str(ctx.exception)
        self.assertIn("does not overlap", message)
        self.assertIn("60.000", message)  # names where the data actually is

    def test_latitude_longitude_aliases(self):
        ds = make_dataset(
            np.arange(0.0, 20.1, 1.0), np.arange(60.0, 100.1, 1.0),
            lat_name="latitude", lon_name="longitude",
        )
        self.assertEqual(find_coord_names(ds), ("latitude", "longitude"))
        self.assertEqual(apply_region_to_dataset(ds, self.bbox).latitude.size, 6)

    def test_curvilinear_grid_passes_through_untouched(self):
        # 2-D coords are not index-subsettable; the row filter handles them later.
        ds = xr.Dataset(
            {"t2m": (("y", "x"), np.zeros((4, 4)))},
            coords={"lat": (("y", "x"), np.zeros((4, 4))), "lon": (("y", "x"), np.zeros((4, 4)))},
        )
        self.assertEqual(find_coord_names(ds), (None, None))
        self.assertIs(apply_region_to_dataset(ds, self.bbox), ds)


class TestGeometryDependencyIsLoud(unittest.TestCase):
    """
    shapely is optional, so a geojson region in an environment without it must
    raise — never quietly behave like mode 'all' and return the whole globe.
    """

    def setUp(self):
        try:
            import shapely  # noqa: F401
            self.skipTest("shapely is installed; this asserts the missing-dependency path")
        except ImportError:
            pass
        handle = tempfile.NamedTemporaryFile(suffix=".geojson", delete=False, mode="w")
        json.dump(
            {"type": "Polygon", "coordinates": [[[70, 5], [75, 5], [75, 10], [70, 10], [70, 5]]]},
            handle,
        )
        handle.close()
        self.path = handle.name

    def test_missing_shapely_raises_region_error(self):
        region = normalize_region({"mode": "geojson", "path": self.path})
        with self.assertRaises(RegionError) as ctx:
            bounds_of(region)
        self.assertIn("shapely", str(ctx.exception).lower())


class TestDescribeGrid(unittest.TestCase):
    """
    describe_grid feeds the dashboard's "≈ N grid cells" estimate. Wrong numbers
    here mean a user sizes a bounding box against a resolution the file does not
    have, so the awkward cases are asserted rather than assumed.
    """

    def test_reports_extent_as_a_map_reads_it(self):
        # Descending latitude is the common reanalysis storage order. south/north
        # must come out as min/max, NOT first/last, or the UI shows an inverted box.
        ds = make_dataset([30.0, 27.5, 25.0, 22.5, 20.0], [70.0, 71.0, 72.0])
        grid = describe_grid(ds)
        self.assertEqual((grid["south"], grid["north"]), (20.0, 30.0))
        self.assertEqual((grid["west"], grid["east"]), (70.0, 72.0))
        self.assertEqual((grid["nLat"], grid["nLon"]), (5, 3))

    def test_resolution_is_the_median_not_the_average_span(self):
        # One irregular gap must not distort the typical step: (50-0)/3 would be
        # 16.67, which would under-count cells by a factor of 16.
        ds = make_dataset([0.0, 1.0, 2.0, 50.0], [0.0, 1.0, 2.0])
        self.assertEqual(describe_grid(ds)["resLatDeg"], 1.0)

    def test_time_is_reported_because_rows_are_cells_times_timesteps(self):
        ds = make_dataset([0.0, 1.0], [0.0, 1.0], ntime=7)
        self.assertEqual(describe_grid(ds)["nTime"], 7)

    def test_longitude_convention_is_surfaced(self):
        zero_360 = make_dataset([0.0, 1.0], [0.0, 90.0, 350.0])
        self.assertEqual(describe_grid(zero_360)["lonConvention"], "0-360")
        signed = make_dataset([0.0, 1.0], [-20.0, 0.0, 20.0])
        self.assertEqual(describe_grid(signed)["lonConvention"], "-180-180")

    def test_coordinate_aliases_are_followed(self):
        ds = make_dataset([0.0, 1.0], [0.0, 1.0], lat_name="latitude", lon_name="longitude")
        grid = describe_grid(ds)
        self.assertEqual((grid["latName"], grid["lonName"]), ("latitude", "longitude"))

    def test_curvilinear_grid_is_not_described(self):
        # Matches find_coord_names(): if we cannot index the grid, we must not
        # pretend to describe it — the UI degrades to "estimate unavailable".
        ds = xr.Dataset(
            {"t2m": (("y", "x"), np.zeros((2, 2)))},
            coords={
                "lat": (("y", "x"), np.zeros((2, 2))),
                "lon": (("y", "x"), np.zeros((2, 2))),
            },
        )
        self.assertIsNone(describe_grid(ds))

    def test_single_cell_grid_has_no_resolution(self):
        ds = make_dataset([12.0], [77.0])
        grid = describe_grid(ds)
        self.assertIsNone(grid["resLatDeg"])
        self.assertIsNone(grid["resLonDeg"])
        self.assertEqual((grid["nLat"], grid["nLon"]), (1, 1))


if __name__ == "__main__":
    unittest.main(verbosity=2)
