import argparse
import importlib.util
import inspect
import json
import os

import pandas as pd


META_COLUMNS = {"lat", "lon", "time", "station", "height", "grid", "loc_id", "date"}


def load_user_module(module_path):
    module_name = "user_module"
    spec = importlib.util.spec_from_file_location(module_name, module_path)
    user_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(user_module)
    return user_module


def select_target_dataframe(df, target_col_idx):
    if target_col_idx is None:
        return df.copy(), None

    if target_col_idx < 0 or target_col_idx >= len(df.columns):
        raise IndexError("Selected column index is outside the CSV header range.")

    target_col = df.columns[target_col_idx]
    keep_cols = [col for col in df.columns if col.lower() in META_COLUMNS or col == target_col]
    return df.loc[:, keep_cols].copy(), target_col


def find_target_variable(df, preferred_col=None):
    if preferred_col and preferred_col in df.columns and preferred_col.lower() not in META_COLUMNS:
        return preferred_col

    for column in df.columns:
        if column.lower() not in META_COLUMNS:
            return column
    return None


def format_baseline_output(df, target_var, transpose):
    formatted = df.copy()
    
    # Identify key columns case-insensitively
    col_map = {c.lower(): c for c in formatted.columns}
    time_col = col_map.get("time")
    lat_col = col_map.get("lat")
    lon_col = col_map.get("lon")

    if time_col:
        formatted[time_col] = pd.to_datetime(formatted[time_col], errors="coerce", format="mixed")

    if not transpose:
        return formatted

    if not all([time_col, lat_col, lon_col]) or not target_var:
        return formatted

    # Create location IDs for spatial grouping
    formatted["loc_id"] = (
        formatted[lat_col].astype(float).round(4).astype(str)
        + "_"
        + formatted[lon_col].astype(float).round(4).astype(str)
    )
    
    # Pivot: rows=time, columns=locations, values=variable
    pivot = formatted.pivot_table(index=time_col, columns="loc_id", values=target_var)
    
    # Ensure index is datetime for consistent sorting/formatting if needed
    pivot.index = pd.to_datetime(pivot.index, errors="coerce", format="mixed")
    
    return pivot


def build_baseline_results(original_df, converted_df, target_var, baseline_types, output_prefix, transpose):
    results = {}

    if "original" in baseline_types:
        results[f"{output_prefix}_Original.csv"] = format_baseline_output(
            original_df, target_var, transpose
        )

    if "converted" in baseline_types and converted_df is not None:
        results[f"{output_prefix}_UnitConverted.csv"] = format_baseline_output(
            converted_df, target_var, transpose
        )

    return results


def write_results(output_dir, output_prefix, results):
    generated_files = []

    if isinstance(results, dict):
        for name_or_suffix, result_df in results.items():
            out_name = (
                name_or_suffix
                if str(name_or_suffix).lower().endswith(".csv")
                else f"{output_prefix}_{name_or_suffix}.csv"
            )
            out_path = os.path.join(output_dir, out_name)
            result_df.to_csv(out_path, index=True)
            generated_files.append(
                {
                    "name": out_name,
                    "rows": len(result_df),
                    "columns": len(result_df.columns),
                }
            )
    elif isinstance(results, pd.DataFrame):
        out_name = f"{output_prefix}_Corrected.csv"
        out_path = os.path.join(output_dir, out_name)
        results.to_csv(out_path, index=True)
        generated_files.append(
            {
                "name": out_name,
                "rows": len(results),
                "columns": len(results.columns),
            }
        )

    return generated_files


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--module_path", required=True)
    parser.add_argument("--input_csv", required=True)
    parser.add_argument("--output_dir", required=True)
    parser.add_argument("--unit_formula", help="JS-style formula for unit conversion")
    parser.add_argument(
        "--target_col_idx",
        type=int,
        help="CSV column index for the variable selected in the Corrections UI",
    )
    parser.add_argument("--frequency", default="hourly", help="Data frequency")
    parser.add_argument("--aggregations", default=None, help="JSON array of aggregation configs")
    parser.add_argument("--output_prefix", default="Output", help="Base name for output CSVs")
    parser.add_argument("--transpose", action="store_true", help="Transpose to station-per-column format")
    args = parser.parse_args()

    os.makedirs(args.output_dir, exist_ok=True)

    user_module = load_user_module(args.module_path)
    if not hasattr(user_module, "apply_correction"):
        print(json.dumps({"error": "Module does not have 'apply_correction' function."}))
        return

    try:
        df_raw = pd.read_csv(args.input_csv)
    except Exception as exc:
        print(json.dumps({"error": f"Failed to read CSV: {str(exc)}"}))
        return

    try:
        df_selected, selected_col_name = select_target_dataframe(df_raw, args.target_col_idx)
    except Exception as exc:
        print(json.dumps({"error": f"Selected column is invalid: {str(exc)}"}))
        return

    target_var = find_target_variable(df_selected, selected_col_name)
    if not target_var:
        print(json.dumps({"error": "No variable columns found in the selected CSV slice."}))
        return

    aggregations = []
    if args.aggregations:
        try:
            aggregations = json.loads(args.aggregations)
        except Exception as exc:
            print(json.dumps({"error": f"Invalid aggregations JSON: {str(exc)}"}))
            return

    baseline_config = next(
        (agg for agg in aggregations if agg.get("temporal") == "none"),
        None,
    )
    baseline_types = list(dict.fromkeys((baseline_config or {}).get("types", [])))
    correction_aggregations = [
        agg for agg in aggregations if agg.get("temporal") not in (None, "", "none")
    ]

    df_original = df_selected.copy()
    df_converted = df_selected.copy()

    if args.unit_formula and target_var:
        try:
            formula = args.unit_formula.replace("x", f"df_converted[{target_var!r}]")
            df_converted[target_var] = eval(formula)
        except Exception as exc:
            print(json.dumps({"error": f"Unit conversion failed: {str(exc)}"}))
            return

    generated_results = build_baseline_results(
        df_original,
        df_converted if args.unit_formula else None,
        target_var,
        baseline_types,
        args.output_prefix,
        args.transpose,
    )

    if correction_aggregations:
        try:
            kwargs = {"frequency": args.frequency}
            sig = inspect.signature(user_module.apply_correction)
            if "aggregations" in sig.parameters:
                kwargs["aggregations"] = correction_aggregations
            if "output_prefix" in sig.parameters:
                kwargs["output_prefix"] = args.output_prefix
            if "transpose" in sig.parameters:
                kwargs["transpose"] = args.transpose

            correction_results = user_module.apply_correction(df_converted.copy(), **kwargs)
            if isinstance(correction_results, dict):
                generated_results.update(correction_results)
            elif isinstance(correction_results, pd.DataFrame):
                generated_results[f"{args.output_prefix}_Corrected.csv"] = correction_results
        except Exception as exc:
            import traceback

            print(
                json.dumps(
                    {
                        "error": str(exc),
                        "traceback": traceback.format_exc(),
                    }
                )
            )
            return

    if not generated_results:
        print(json.dumps({"error": "No outputs were generated. Select a baseline or correction output."}))
        return

    generated_files = write_results(args.output_dir, args.output_prefix, generated_results)
    print(json.dumps({"success": True, "files": generated_files}))


if __name__ == "__main__":
    main()
