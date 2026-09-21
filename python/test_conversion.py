"""
Regression coverage for IMDAA NetCDF archive conversion.

Run with: python3 python/test_conversion.py

The production converter receives ZIP archives whose member names encode a
filename variant and timestep. These tests build a tiny archive at runtime,
then exercise both the library and worker CLI paths against it. No network
access or checked-in binary fixture is required.
"""

import gzip
import json
import os
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

# Keep these before the scientific imports. The sandbox shim below rewrites
# os.sysconf, and it must be in place before anything imports
# concurrent.futures (numpy/pandas/xarray all can) — the wrap applied later
# does not reach an already-imported module.

_wrapped_flag = "_IMDAA_TEST_SYSCONF_WRAPPED"


def _sysconf_is_denied():
    """True where the sandbox denies the semaphore-count sysconf the pool reads."""
    try:
        os.sysconf("SC_SEM_NSEMS_MAX")
        return False
    except (AttributeError, ValueError):
        return False
    except PermissionError:
        return True


SYSCONF_DENIED = _sysconf_is_denied()


def _install_sysconf_wrap():
    """
    macOS Seatbelt denies os.sysconf('SC_SEM_NSEMS_MAX').

    ProcessPoolExecutor's constructor reads it in _check_system_limits() and
    aborts — but the stdlib only expects AttributeError/ValueError, the
    documented meaning of "this sysconf setting is unavailable". A denial is
    neither: the pool works fine once construction is allowed to proceed.

    Translate the denial into that branch. This is a test-environment shim
    only — in production (Linux/Docker) sysconf is not denied, so it is a
    no-op. It must run before concurrent.futures is first imported.
    """
    if not SYSCONF_DENIED or os.environ.get(_wrapped_flag):
        return
    _orig = os.sysconf

    def _sysconf(name):
        try:
            return _orig(name)
        except PermissionError:
            raise ValueError(name) from None

    os.sysconf = _sysconf
    os.environ[_wrapped_flag] = "1"


_install_sysconf_wrap()


import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import xarray as xr  # noqa: E402

sys.path.insert(0, str(Path(__file__).parent))

from convert import convert_imdaa  # noqa: E402


PYTHON_DIR = Path(__file__).parent
WORKER = PYTHON_DIR / "worker_entry.py"
APP_ROOT = PYTHON_DIR.parent


def _process_pool_available():
    """
    Does this environment actually let a ProcessPoolExecutor be constructed?

    The production converter always uses a process pool, and these tests must
    exercise that path rather than a stub. Where the pool genuinely cannot run
    skip instead of reporting a product failure.
    """
    try:
        from concurrent.futures import ProcessPoolExecutor

        with ProcessPoolExecutor(max_workers=1):
            pass
        return True
    except Exception:
        return False


RUNS_PROCESS_POOL = _process_pool_available()


def _worker_command(*args):
    """
    The argv for worker_entry.py.

    Where the sandbox denies the semaphore sysconf, the worker has to be started
    with the same sysconf wrap the test module itself uses — its process-pool
    children hit the denial too. Otherwise the worker runs exactly as
    server.js launches it.
    """
    if not SYSCONF_DENIED:
        return [sys.executable, str(WORKER), *args]

    bootstrap = (
        "import os\n"
        "_o = os.sysconf\n"
        "def _s(name):\n"
        "    try:\n"
        "        return _o(name)\n"
        "    except PermissionError:\n"
        "        raise ValueError(name) from None\n"
        "os.sysconf = _s\n"
    )
    worker_call = (
        "import runpy, sys\n"
        "sys.argv = ['worker_entry.py', %s]\n"
        "runpy.run_path(%r, run_name='__main__')\n"
        % (", ".join(repr(a) for a in args), str(WORKER))
    )
    return [sys.executable, "-c", bootstrap + worker_call]


def make_variant_dataset(variable, units, day_offset):
    """Return one deterministic, single-timestep gridded IMDAA-like dataset."""
    times = pd.to_datetime([f"2020-01-0{day_offset + 1} 00:00"])
    lats = np.array([12.0, 11.0])
    lons = np.array([76.0, 77.0])
    values = (
        np.arange(4, dtype="float64").reshape(1, 2, 2)
        + day_offset * 100
        + (1000 if variable == "rainfall" else 0)
    )
    return xr.Dataset(
        {variable: (("time", "latitude", "longitude"), values, {"units": units})},
        coords={"time": times, "latitude": lats, "longitude": lons},
    )


def read_csv_gz(path):
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        return pd.read_csv(handle)


class TestImdaaConversion(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.workdir = Path(self.tmp.name)
        self.archive = self.workdir / "synthetic_imdaa.zip"
        self._create_archive()

    def tearDown(self):
        self.tmp.cleanup()

    def _create_archive(self):
        """Write two variants across two timesteps under real member names."""
        members = []
        for day_offset, timestep in enumerate(("20200101", "20200102")):
            for variant, variable, units in (
                ("temperature", "temperature", "K"),
                ("rainfall", "rainfall", "mm"),
            ):
                source = self.workdir / f"{variant}_{timestep}.nc"
                make_variant_dataset(variable, units, day_offset).to_netcdf(source)
                members.append(source)

        with zipfile.ZipFile(self.archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for source in members:
                zf.write(source, source.name)

    def assert_wide_output(self, output):
        frame = read_csv_gz(output)
        self.assertEqual(
            list(frame.columns),
            ["time", "lat", "lon", "rainfall (mm)", "temperature (K)"],
        )
        self.assertEqual(len(frame), 8)  # two timesteps × two latitudes × two longitudes
        self.assertEqual(set(pd.to_datetime(frame["time"]).dt.strftime("%Y-%m-%d")), {"2020-01-01", "2020-01-02"})
        self.assertEqual(set(frame["lat"]), {11.0, 12.0})
        self.assertEqual(set(frame["lon"]), {76.0, 77.0})

        # A value from each variant on the second timestep confirms wide merging
        # retains variant identity and values rather than simply writing columns.
        row = frame.loc[
            (pd.to_datetime(frame["time"]).dt.strftime("%Y-%m-%d") == "2020-01-02")
            & (frame["lat"] == 11.0)
            & (frame["lon"] == 77.0)
        ].iloc[0]
        self.assertEqual(row["temperature (K)"], 103.0)
        self.assertEqual(row["rainfall (mm)"], 1103.0)
        return frame

    @unittest.skipUnless(RUNS_PROCESS_POOL, "ProcessPoolExecutor is unavailable in this sandbox")
    def test_direct_conversion_merges_variants_and_timesteps_into_gzip_csv(self):
        requested_output = self.workdir / "direct_wide.csv"

        result = convert_imdaa([str(self.archive)], str(requested_output), threads=1)

        published = self.workdir / "direct_wide.csv.gz"
        self.assertTrue(result["success"])
        self.assertTrue(result["compressed"])
        self.assertEqual(Path(result["output"]), published)
        self.assertTrue(published.exists())
        self.assertFalse((self.workdir / "direct_wide.csv.gz.part").exists())
        self.assertEqual(
            result["columns"],
            ["time", "lat", "lon", "rainfall (mm)", "temperature (K)"],
        )
        self.assert_wide_output(published)

    @unittest.skipUnless(RUNS_PROCESS_POOL, "ProcessPoolExecutor is unavailable in this sandbox")
    def test_selected_variant_excludes_unselected_columns(self):
        requested_output = self.workdir / "temperature_only.csv"

        result = convert_imdaa(
            [str(self.archive)],
            str(requested_output),
            selected_fname_vars=["temperature"],
            threads=1,
        )

        self.assertTrue(result["success"])
        frame = read_csv_gz(self.workdir / "temperature_only.csv.gz")
        self.assertEqual(list(frame.columns), ["time", "lat", "lon", "temperature (K)"])
        self.assertNotIn("rainfall (mm)", frame.columns)
        self.assertEqual(len(frame), 8)

    def test_unmatched_selected_variant_fails_without_publishing_empty_output(self):
        requested_output = self.workdir / "no_match.csv"

        result = convert_imdaa(
            [str(self.archive)],
            str(requested_output),
            selected_fname_vars=["does_not_exist"],
            threads=1,
        )

        self.assertFalse(result["success"])
        self.assertEqual(result["error"], "No matching files.")
        self.assertFalse((self.workdir / "no_match.csv.gz").exists())
        self.assertFalse((self.workdir / "no_match.csv.gz.part").exists())

    @unittest.skipUnless(RUNS_PROCESS_POOL, "ProcessPoolExecutor is unavailable in this sandbox")
    def test_worker_cli_emits_lifecycle_events_and_publishes_valid_output(self):
        requested_output = self.workdir / "worker_wide.csv"
        completed = subprocess.run(
            _worker_command(
                "--mode", "convert",
                "--zip", str(self.archive),
                "--output", str(requested_output),
                "--threads", "1",
            ),
            cwd=APP_ROOT,
            text=True,
            capture_output=True,
            check=False,
        )

        self.assertEqual(completed.returncode, 0, completed.stderr)
        events = [json.loads(line) for line in completed.stdout.splitlines() if line.strip()]
        event_names = [event["event"] for event in events]
        for expected in ("start", "diagnostic", "progress", "done"):
            self.assertIn(expected, event_names, completed.stdout)
        self.assertEqual(event_names[-1], "done")
        self.assertEqual(event_names.count("progress"), 2)

        done = events[-1]
        published = self.workdir / "worker_wide.csv.gz"
        self.assertEqual(Path(done["output"]), published)
        self.assertTrue(done["compressed"])
        self.assert_wide_output(published)


if __name__ == "__main__":
    unittest.main(verbosity=2)
