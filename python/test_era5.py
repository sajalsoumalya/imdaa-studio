"""
Tests for sources/era5.py  |  run with: python3 python/test_era5.py
====================================================================
Two things in the ERA5 path fail SILENTLY — they cost a researcher a slot in the
Copernicus queue (often tens of minutes) before revealing themselves:

  1. The date range. Expressed as year/month/day lists, CDS forms a CARTESIAN
     PRODUCT, so 28 Jan – 3 Feb also pulls 1–3 January and 28–31 February. The
     request looks reasonable and returns real data — just not the requested
     data. build_cds_request must emit the range form instead.
  2. The `area` order. CDS wants [North, West, South, East]. Any other order is
     accepted and returns an empty or transposed grid.

Both are asserted numerically below.

The other half of this module's job is repackaging the download into the IMDAA
filename convention so convert_imdaa() can consume it unchanged. That is
verified by parsing the emitted member names back with convert.py's OWN
get_fname_var/get_ts_key, rather than by asserting a string we hope matches.

NOT covered: the network call itself (cdsapi is not installed in CI and a live
CDS request is not a unit test), and the info_callback→phase mapping, which
depends on message strings CDS is free to reword.
"""

import sys
import tempfile
import unittest
import zipfile
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr

sys.path.insert(0, str(Path(__file__).parent))

from convert import get_fname_var, get_ts_key  # noqa: E402
from sources.era5 import (  # noqa: E402
    DATASET_PRESSURE,
    DATASET_SINGLE,
    Era5Error,
    _repackage_to_archive,
    build_cds_request,
    estimate_units,
)

BASE = {
    "variables": ["2m_temperature"],
    "dateStart": "2020-01-28",
    "dateEnd": "2020-02-03",
}


class TestBuildCdsRequest(unittest.TestCase):
    def test_date_range_is_a_range_not_a_cartesian_product(self):
        # THE regression this module exists for. year/month/day lists spanning a
        # month boundary silently over-select; the range form cannot.
        _, request = build_cds_request(BASE)
        self.assertEqual(request["date"], "2020-01-28/2020-02-03")
        for forbidden in ("year", "month", "day"):
            self.assertNotIn(forbidden, request)

    def test_area_is_north_west_south_east(self):
        # Any other order is accepted by CDS and returns the wrong cells.
        _, request = build_cds_request(
            {**BASE, "region": {"bbox": {"north": 37.0, "south": 8.0, "east": 98.0, "west": 68.0}}}
        )
        self.assertEqual(request["area"], [37.0, 68.0, 8.0, 98.0])

    def test_no_bbox_means_no_area_key(self):
        # An absent `area` is "whole globe" at CDS. Sending a null or a default
        # box would quietly change what the user asked for.
        _, request = build_cds_request(BASE)
        self.assertNotIn("area", request)

    def test_levels_switch_dataset_and_add_pressure_level(self):
        dataset, request = build_cds_request({**BASE, "levels": [850, 500]})
        self.assertEqual(dataset, DATASET_PRESSURE)
        self.assertEqual(request["pressure_level"], ["850", "500"])

    def test_no_levels_uses_single_level_dataset(self):
        dataset, request = build_cds_request(BASE)
        self.assertEqual(dataset, DATASET_SINGLE)
        self.assertNotIn("pressure_level", request)

    def test_all_24_hours_by_default(self):
        _, request = build_cds_request(BASE)
        self.assertEqual(len(request["time"]), 24)
        self.assertEqual(request["time"][0], "00:00")
        self.assertEqual(request["time"][-1], "23:00")

    def test_explicit_hours_are_honoured(self):
        _, request = build_cds_request({**BASE, "hours": ["00:00", "12:00"]})
        self.assertEqual(request["time"], ["00:00", "12:00"])

    def test_single_day_range_is_legal(self):
        _, request = build_cds_request({**BASE, "dateStart": "2020-01-28", "dateEnd": "2020-01-28"})
        self.assertEqual(request["date"], "2020-01-28/2020-01-28")

    def test_rejections(self):
        future = (date.today() + timedelta(days=30)).isoformat()
        cases = [
            ("at least one", {**BASE, "variables": []}),
            ("non-empty strings", {**BASE, "variables": ["  "]}),
            ("YYYY-MM-DD", {**BASE, "dateStart": "28-01-2020"}),
            ("real calendar date", {**BASE, "dateStart": "2020-02-31"}),
            ("not be before", {**BASE, "dateStart": "2020-03-01", "dateEnd": "2020-02-01"}),
            ("future", {**BASE, "dateStart": future, "dateEnd": future}),
            ("HH:MM", {**BASE, "hours": ["noon"]}),
            ("At least one hour", {**BASE, "hours": []}),
        ]
        for fragment, spec in cases:
            with self.subTest(fragment=fragment):
                with self.assertRaises(Era5Error) as ctx:
                    build_cds_request(spec)
                self.assertIn(fragment.lower(), str(ctx.exception).lower())


class TestEstimateUnits(unittest.TestCase):
    def test_counts_variables_days_and_hours(self):
        # 7 days inclusive x 24 hours x 1 variable.
        self.assertEqual(estimate_units(BASE), 168)

    def test_endpoints_are_inclusive(self):
        self.assertEqual(
            estimate_units({**BASE, "dateStart": "2020-01-01", "dateEnd": "2020-01-01", "hours": ["00:00"]}),
            1,
        )

    def test_levels_multiply(self):
        spec = {**BASE, "hours": ["00:00"], "levels": [850, 500, 250]}
        # 7 days x 1 hour x 1 variable x 3 levels.
        self.assertEqual(estimate_units(spec), 21)

    def test_variables_multiply(self):
        spec = {**BASE, "variables": ["2m_temperature", "total_precipitation"], "hours": ["00:00"]}
        self.assertEqual(estimate_units(spec), 14)


def make_era5_like(days=2, hours_per_day=3, variables=("t2m", "tp")):
    """
    A dataset shaped the way CDS returns ERA5: `valid_time`, `latitude`,
    `longitude`, and latitude stored north-to-south.
    """
    # Built date-by-date rather than with a flat hourly date_range: 6 hourly
    # steps from midnight all land on ONE day, which would not exercise the
    # per-day split at all.
    times = pd.to_datetime(
        [
            f"2020-01-{28 + d:02d} {h:02d}:00"
            for d in range(days)
            for h in range(hours_per_day)
        ]
    )
    lats = np.array([12.0, 11.0, 10.0])   # descending, as ERA5 ships it
    lons = np.array([76.0, 77.0])
    data_vars = {}
    for i, name in enumerate(variables):
        values = np.arange(times.size * lats.size * lons.size, dtype="float64")
        values = values.reshape(times.size, lats.size, lons.size) + i * 1000
        data_vars[name] = (("valid_time", "latitude", "longitude"), values)
    return xr.Dataset(
        data_vars,
        coords={"valid_time": times, "latitude": lats, "longitude": lons},
    )


class TestRepackageToArchive(unittest.TestCase):
    """
    The repackaged ZIP is the handoff to convert_imdaa(). If the member names do
    not parse under convert.py's own conventions, the conversion reports
    "No matching files for selected variants" and the download is wasted.
    """

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.workdir = Path(self.tmp.name)
        source = self.workdir / "download.nc"
        # 2 days x 3 hourly steps, 2 variables.
        make_era5_like().to_netcdf(source)
        self.archive = _repackage_to_archive([source], self.workdir)

    def tearDown(self):
        self.tmp.cleanup()

    def members(self):
        with zipfile.ZipFile(self.archive) as zf:
            return sorted(zf.namelist())

    def test_one_member_per_variable_per_day(self):
        self.assertEqual(len(self.members()), 4)  # 2 variables x 2 days

    def test_member_names_parse_under_convert_pys_own_conventions(self):
        # Asserted with the real parsers, not a regex copy that could drift.
        parsed = {(get_fname_var(m), get_ts_key(m)) for m in self.members()}
        self.assertEqual(
            parsed,
            {
                ("t2m", "20200128"), ("t2m", "20200129"),
                ("tp", "20200128"), ("tp", "20200129"),
            },
        )

    def test_each_member_keeps_that_days_timesteps_only(self):
        with zipfile.ZipFile(self.archive) as zf:
            for name in self.members():
                extracted = self.workdir / f"check_{name}"
                extracted.write_bytes(zf.read(name))
                with xr.open_dataset(extracted) as ds:
                    stamps = {pd.Timestamp(t).strftime("%Y%m%d") for t in ds.valid_time.values}
                    self.assertEqual(stamps, {get_ts_key(name)})
                    self.assertEqual(ds.valid_time.size, 3)

    def test_a_member_holds_exactly_one_variable(self):
        with zipfile.ZipFile(self.archive) as zf:
            for name in self.members():
                extracted = self.workdir / f"one_{name}"
                extracted.write_bytes(zf.read(name))
                with xr.open_dataset(extracted) as ds:
                    self.assertEqual(list(ds.data_vars), [get_fname_var(name)])

    def test_values_survive_the_round_trip(self):
        # Repackaging must not silently reorder or truncate the grid.
        original = make_era5_like()
        with zipfile.ZipFile(self.archive) as zf:
            extracted = self.workdir / "roundtrip.nc"
            extracted.write_bytes(zf.read("t2m_20200128.nc"))
            with xr.open_dataset(extracted) as ds:
                expected = original["t2m"].isel(valid_time=slice(0, 3))
                np.testing.assert_array_equal(ds["t2m"].values, expected.values)
                np.testing.assert_array_equal(ds.latitude.values, original.latitude.values)

    def test_no_intermediate_part_files_are_left_behind(self):
        # Each member is written to disk then deleted; a multi-year request would
        # otherwise hold the whole download twice.
        self.assertEqual(list(self.workdir.glob(".part_*")), [])

    def test_dataset_without_a_time_coordinate_still_packages(self):
        ds = xr.Dataset(
            {"lsm": (("latitude", "longitude"), np.zeros((3, 2)))},
            coords={"latitude": [12.0, 11.0, 10.0], "longitude": [76.0, 77.0]},
        )
        source = self.workdir / "static.nc"
        ds.to_netcdf(source)
        archive = _repackage_to_archive([source], self.workdir / "static_out")
        with zipfile.ZipFile(archive) as zf:
            self.assertEqual(zf.namelist(), ["lsm_00000000.nc"])

    def test_empty_dataset_is_an_error_not_an_empty_archive(self):
        source = self.workdir / "empty.nc"
        xr.Dataset(coords={"latitude": [1.0]}).to_netcdf(source)
        with self.assertRaises(Era5Error):
            _repackage_to_archive([source], self.workdir / "empty_out")


if __name__ == "__main__":
    unittest.main(verbosity=2)
