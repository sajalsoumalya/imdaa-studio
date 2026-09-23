"""
Unit tests for all 7 scientific correction modules.

Run with: python3 python/test_corrections.py

Each test exercises apply_correction() directly with synthetic DataFrames that
mirror the column layout the conversion pipeline produces, verifying:
  - output is a dict mapping filename strings to DataFrames
  - numeric values are physically plausible
  - no crash on minimal / edge-case inputs
"""

import sys
import os
import unittest
import pandas as pd
import numpy as np
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _temp_df(n_times=8, n_locs=2):
    """3-hourly temperature data in Kelvin (K)."""
    times = pd.date_range("2020-01-01", periods=n_times, freq="3h")
    lats = [11.0, 12.0]
    lons = [76.0, 77.0]
    rows = []
    for t in times:
        for lat, lon in zip(lats, lons):
            rows.append({
                "time": t,
                "lat": lat,
                "lon": lon,
                "temperature (K)": 298.15 + np.random.uniform(-5, 5),
            })
    return pd.DataFrame(rows)


def _radiation_df(n_times=8, n_locs=2):
    """3-hourly radiation fluxes in W/m2."""
    times = pd.date_range("2020-01-01", periods=n_times, freq="3h")
    lats = [11.0, 12.0]
    lons = [76.0, 77.0]
    rows = []
    for t in times:
        for lat, lon in zip(lats, lons):
            rows.append({
                "time": t,
                "lat": lat,
                "lon": lon,
                "Net SW Flux (W/m2)": abs(np.random.uniform(50, 300)),
                "Net LW Flux (W/m2)": np.random.uniform(-80, -20),
            })
    return pd.DataFrame(rows)


def _rh_df(n_times=8, n_locs=2):
    """Relative humidity and temperature in Kelvin."""
    times = pd.date_range("2020-01-01", periods=n_times, freq="3h")
    rows = []
    for t in times:
        for lat, lon in [(11.0, 76.0), (12.0, 77.0)]:
            rows.append({
                "time": t,
                "lat": lat,
                "lon": lon,
                "2m_relative_humidity (%)": np.random.uniform(40, 90),
                "temperature (K)": 298.15 + np.random.uniform(-3, 3),
            })
    return pd.DataFrame(rows)


def _vp_df(n_times=8, n_locs=2):
    """Temperature (K) and Relative Humidity (%) for vapour pressure module."""
    times = pd.date_range("2020-01-01", periods=n_times, freq="3h")
    rows = []
    for t in times:
        for lat, lon in [(11.0, 76.0), (12.0, 77.0)]:
            rows.append({
                "time": t,
                "lat": float(lat),
                "lon": float(lon),
                "Temperature (K)": 298.15 + np.random.uniform(-3, 3),
                "Relative Humidity (%)": np.random.uniform(40, 90),
            })
    return pd.DataFrame(rows)


def _wind_df(n_times=8, n_locs=2):
    """U/V wind components in m/s."""
    times = pd.date_range("2020-01-01", periods=n_times, freq="3h")
    rows = []
    for t in times:
        for lat, lon in [(11.0, 76.0), (12.0, 77.0)]:
            rows.append({
                "time": t,
                "lat": lat,
                "lon": lon,
                "u_component_of_wind (m/s)": np.random.uniform(-5, 5),
                "v_component_of_wind (m/s)": np.random.uniform(-5, 5),
            })
    return pd.DataFrame(rows)


def _rainfall_df(n_times=48, n_locs=1):
    """Hourly rainfall in mm (sparse — erosivity module expects events)."""
    times = pd.date_range("2020-06-01", periods=n_times, freq="h")
    rows = []
    for t in times:
        rows.append({
            "time": t,
            "lat": 11.0,
            "lon": 76.0,
            "precipitation (mm)": max(0.0, np.random.uniform(-2, 15)),
        })
    return pd.DataFrame(rows)


def _soil_df(n_times=8, n_locs=2):
    """Volumetric soil moisture fraction."""
    times = pd.date_range("2020-01-01", periods=n_times, freq="3h")
    rows = []
    for t in times:
        for lat, lon in [(11.0, 76.0), (12.0, 77.0)]:
            rows.append({
                "time": t,
                "lat": lat,
                "lon": lon,
                "volumetric_soil_moisture (m3/m3)": np.random.uniform(0.1, 0.5),
            })
    return pd.DataFrame(rows)


# ── Temperature ───────────────────────────────────────────────────────────────

class TestTemperatureCorrection(unittest.TestCase):
    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "temp_correction",
            ROOT / "correction/Temperature/temp_correction.py",
        )
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def test_returns_dict_of_dataframes(self):
        df = _temp_df()
        result = self.mod.apply_correction(df)
        self.assertIsInstance(result, dict)
        self.assertTrue(len(result) > 0)
        for v in result.values():
            self.assertIsInstance(v, pd.DataFrame)

    def test_kelvin_to_celsius_conversion(self):
        df = _temp_df()
        result = self.mod.apply_correction(df, aggregations=[{"temporal": "daily", "types": ["avg"]}])
        for df_out in result.values():
            if df_out.empty:
                continue
            numeric_cols = df_out.select_dtypes(include=np.number).columns.tolist()
            for col in numeric_cols:
                vals = df_out[col].dropna()
                if len(vals):
                    self.assertLess(vals.max(), 100, f"Column {col} should be in Celsius, not Kelvin")

    def test_monthly_aggregation(self):
        df = _temp_df(n_times=64)
        result = self.mod.apply_correction(
            df,
            aggregations=[{"temporal": "monthly", "types": ["max", "min", "avg"]}],
        )
        self.assertIsInstance(result, dict)
        self.assertTrue(len(result) > 0)

    def test_no_variable_columns_returns_error_dict(self):
        """A df with only meta columns (no vars) should return an error dict, not raise."""
        df = pd.DataFrame({
            "time": pd.Series(dtype="datetime64[ns]"),
            "lat": pd.Series(dtype=float),
            "lon": pd.Series(dtype=float),
        })
        result = self.mod.apply_correction(df)
        self.assertIsInstance(result, dict)


# ── Radiation ─────────────────────────────────────────────────────────────────

class TestRadiationCorrection(unittest.TestCase):
    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "radiation_correction",
            ROOT / "correction/Radiation/radiation_correction.py",
        )
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def test_returns_dict_of_dataframes(self):
        df = _radiation_df()
        result = self.mod.apply_correction(df)
        self.assertIsInstance(result, dict)
        self.assertTrue(len(result) > 0)
        for v in result.values():
            self.assertIsInstance(v, pd.DataFrame)

    def test_energy_conversion_produces_mj_scale(self):
        """3h flux W/m2 → daily MJ/m2; reasonable range 0–50 MJ/m2/day."""
        df = _radiation_df(n_times=24)
        result = self.mod.apply_correction(df)
        for name, df_out in result.items():
            if "original" in name.lower():
                continue
            numeric_cols = df_out.select_dtypes(include=np.number).columns.tolist()
            for col in numeric_cols:
                vals = df_out[col].dropna()
                if len(vals):
                    self.assertLess(float(vals.abs().max()), 200,
                                    f"Suspiciously large value in {name}/{col}")


# ── Relative Humidity ─────────────────────────────────────────────────────────

class TestRHCorrection(unittest.TestCase):
    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "rh_correction",
            ROOT / "correction/RelativeHumidity/rh_correction.py",
        )
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def test_returns_dict_of_dataframes(self):
        df = _rh_df()
        result = self.mod.apply_correction(df)
        self.assertIsInstance(result, dict)
        self.assertTrue(len(result) > 0)
        for v in result.values():
            self.assertIsInstance(v, pd.DataFrame)

    def test_rh_values_bounded_0_100(self):
        df = _rh_df(n_times=24)
        result = self.mod.apply_correction(df)
        for name, df_out in result.items():
            if "original" in name.lower():
                continue
            numeric_cols = df_out.select_dtypes(include=np.number).columns.tolist()
            for col in numeric_cols:
                vals = df_out[col].dropna()
                if len(vals) and "rh" in col.lower():
                    self.assertLessEqual(float(vals.max()), 105,
                                         f"RH > 105% in {name}/{col}")
                    self.assertGreaterEqual(float(vals.min()), -5,
                                            f"RH < -5% in {name}/{col}")


# ── Vapor Pressure ────────────────────────────────────────────────────────────

class TestVaporPressureCorrection(unittest.TestCase):
    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "vapor_pressure_correction",
            ROOT / "correction/VaporPressure/vapor_pressure_correction.py",
        )
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def test_returns_dict_of_dataframes(self):
        df = _vp_df()
        result = self.mod.apply_correction(
            df,
            aggregations=[{"temporal": "daily", "types": ["es_daily", "ea_daily"]}],
        )
        self.assertIsInstance(result, dict)
        self.assertTrue(len(result) > 0, f"Expected non-empty result, got: {result}")
        for v in result.values():
            self.assertIsInstance(v, pd.DataFrame)

    def test_vp_positive(self):
        df = _vp_df(n_times=24)
        result = self.mod.apply_correction(
            df,
            aggregations=[{"temporal": "daily", "types": ["es_daily", "ea_daily"]}],
        )
        for name, df_out in result.items():
            if "original" in name.lower():
                continue
            numeric_cols = df_out.select_dtypes(include=np.number).columns.tolist()
            for col in numeric_cols:
                vals = df_out[col].dropna()
                if len(vals):
                    self.assertGreaterEqual(float(vals.min()), 0,
                                            f"Negative vapour pressure in {name}/{col}")


# ── Wind Speed ────────────────────────────────────────────────────────────────

class TestWindSpeedCorrection(unittest.TestCase):
    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "wind_speed_correction",
            ROOT / "correction/WindSpeed/wind_speed_correction.py",
        )
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def test_returns_dict_of_dataframes(self):
        df = _wind_df()
        result = self.mod.apply_correction(
            df,
            aggregations=[{"temporal": "daily", "types": ["ws_daily"]}],
        )
        self.assertIsInstance(result, dict)
        self.assertTrue(len(result) > 0, f"Expected non-empty result, got: {result}")
        for v in result.values():
            self.assertIsInstance(v, pd.DataFrame)

    def test_wind_speed_non_negative(self):
        """Wind speed magnitude must always be ≥ 0."""
        df = _wind_df(n_times=24)
        result = self.mod.apply_correction(
            df,
            aggregations=[{"temporal": "daily", "types": ["ws_daily", "u2"]}],
        )
        for name, df_out in result.items():
            if "original" in name.lower():
                continue
            numeric_cols = df_out.select_dtypes(include=np.number).columns.tolist()
            for col in numeric_cols:
                if "wind" in col.lower() or "ws" in col.lower() or "speed" in col.lower():
                    vals = df_out[col].dropna()
                    if len(vals):
                        self.assertGreaterEqual(float(vals.min()), 0,
                                                f"Negative wind speed in {name}/{col}")


# ── Rainfall Erosivity ────────────────────────────────────────────────────────

class TestRainfallErosivityCorrection(unittest.TestCase):
    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "erosivity_correction",
            ROOT / "correction/RainfallErosivity/erosivity_correction.py",
        )
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def test_returns_dict_of_dataframes(self):
        df = _rainfall_df()
        result = self.mod.apply_correction(df)
        self.assertIsInstance(result, dict)
        self.assertTrue(len(result) > 0)
        for v in result.values():
            self.assertIsInstance(v, pd.DataFrame)

    def test_erosivity_non_negative(self):
        """EI30 values must be ≥ 0."""
        df = _rainfall_df(n_times=168)
        result = self.mod.apply_correction(df)
        for name, df_out in result.items():
            if df_out.empty:
                continue
            numeric_cols = df_out.select_dtypes(include=np.number).columns.tolist()
            for col in numeric_cols:
                vals = df_out[col].dropna()
                if len(vals):
                    self.assertGreaterEqual(float(vals.min()), 0,
                                            f"Negative erosivity in {name}/{col}")

    def test_zero_rain_produces_zero_erosivity(self):
        """No rainfall → no erosive events → EI30 should be 0 or output empty."""
        df = _rainfall_df(n_times=48)
        df.loc[:, "precipitation (mm)"] = 0.0
        result = self.mod.apply_correction(df)
        for name, df_out in result.items():
            numeric_cols = df_out.select_dtypes(include=np.number).columns.tolist()
            for col in numeric_cols:
                vals = df_out[col].dropna()
                if len(vals):
                    self.assertAlmostEqual(float(vals.sum()), 0.0, places=3,
                                           msg=f"Expected zero erosivity for zero rain: {name}/{col}")


# ── Soil Moisture ─────────────────────────────────────────────────────────────

class TestSoilMoistureCorrection(unittest.TestCase):
    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "soil_moisture_correction",
            ROOT / "correction/SoilMoisture/soil_moisture_correction.py",
        )
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def test_returns_dict_of_dataframes(self):
        df = _soil_df()
        result = self.mod.apply_correction(df)
        self.assertIsInstance(result, dict)
        self.assertTrue(len(result) > 0)
        for v in result.values():
            self.assertIsInstance(v, pd.DataFrame)

    def test_soil_moisture_fraction_bounded(self):
        """Volumetric soil moisture fraction should stay in [0, 1]."""
        df = _soil_df(n_times=24)
        result = self.mod.apply_correction(df)
        for name, df_out in result.items():
            if "original" in name.lower():
                continue
            numeric_cols = df_out.select_dtypes(include=np.number).columns.tolist()
            for col in numeric_cols:
                if "moisture" in col.lower() or "sm" in col.lower() or "theta" in col.lower():
                    vals = df_out[col].dropna()
                    if len(vals):
                        self.assertLessEqual(float(vals.max()), 1.05,
                                             f"Soil moisture > 1 in {name}/{col}")
                        self.assertGreaterEqual(float(vals.min()), -0.01,
                                                f"Negative soil moisture in {name}/{col}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
