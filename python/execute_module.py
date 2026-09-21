import argparse
import ast
import importlib.util
import inspect
import json
import math
import operator
import os

import pandas as pd


META_COLUMNS = {"lat", "lon", "time", "station", "height", "grid", "loc_id", "date"}

_SAFE_BINOPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
    ast.Mod: operator.mod,
    ast.FloorDiv: operator.floordiv,
}
_SAFE_UNARYOPS = {
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}
_SAFE_FUNCS = {"abs": abs, "round": round, "min": min, "max": max,
               "sqrt": math.sqrt, "log": math.log, "log10": math.log10,
               "exp": math.exp, "ceil": math.ceil, "floor": math.floor}


def _safe_eval_node(node, val):
    if isinstance(node, ast.Expression):
        return _safe_eval_node(node.body, val)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.Name) and node.id in ("val", "x"):
        return val
    if isinstance(node, ast.BinOp) and type(node.op) in _SAFE_BINOPS:
        left = _safe_eval_node(node.left, val)
        right = _safe_eval_node(node.right, val)
        return _SAFE_BINOPS[type(node.op)](left, right)
    if isinstance(node, ast.UnaryOp) and type(node.op) in _SAFE_UNARYOPS:
        return _SAFE_UNARYOPS[type(node.op)](_safe_eval_node(node.operand, val))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
        fname = node.func.id
        if fname in _SAFE_FUNCS:
            args = [_safe_eval_node(a, val) for a in node.args]
            return _SAFE_FUNCS[fname](*args)
    raise ValueError(f"Unsafe expression node: {ast.dump(node)}")


def safe_formula_eval(formula_str, val):
    tree = ast.parse(formula_str, mode="eval")
    return _safe_eval_node(tree, val)


def load_user_module(module_path):
    module_name = "user_module"
    spec = importlib.util.spec_from_file_location(module_name, module_path)
    user_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(user_module)
    return user_module


def select_inputs_dataframe(df, indices, unit_formulas=None):
    """
    Selects the metadata columns plus all requested variable indices.
    Applies unit formulas if provided.
    """
    if not indices:
        return df.copy(), []

    target_cols = []
    for idx in indices:
        if idx < 0 or idx >= len(df.columns):
            raise IndexError(f"Column index {idx} is outside the CSV header range.")
        target_cols.append(df.columns[idx])

    # Apply formulas
    if unit_formulas:
        for i, formula in enumerate(unit_formulas):
            if not formula or formula == "x" or i >= len(target_cols):
                continue
            col = target_cols[i]
            try:
                f_safe = formula.replace("x", "val")
                df[col] = df[col].apply(lambda val, expr=f_safe: safe_formula_eval(expr, val))
            except Exception as e:
                print(f"Warning: Failed to apply formula '{formula}' to {col}: {e}")

    keep_cols = [col for col in df.columns if col.lower() in META_COLUMNS or col in target_cols]
    
    # Ensure loc_id exists if lat/lon are present for grouping
    col_map = {c.lower(): c for c in df.columns}
    if "lat" in col_map and "lon" in col_map and "loc_id" not in col_map:
        df["loc_id"] = (
            df[col_map["lat"]].astype(float).round(4).astype(str)
            + "_"
            + df[col_map["lon"]].astype(float).round(4).astype(str)
        )
        if "loc_id" not in keep_cols:
            keep_cols.append("loc_id")

    # Ensure columns are in the order requested if possible, but keep metadata first
    meta = [c for c in df.columns if c.lower() in META_COLUMNS or c == "loc_id"]
    final_cols = []
    seen = set()
    for c in meta + target_cols:
        if c in df.columns and c not in seen:
            final_cols.append(c)
            seen.add(c)
            
    return df.loc[:, final_cols].copy(), target_cols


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
    
    # Pivot: rows=time, columns=locations, values=variable(s)
    # If target_var is a list, pivot_table will produce a MultiIndex column set.
    pivot = formatted.pivot_table(index=time_col, columns="loc_id", values=target_var)
    
    # Flatten MultiIndex if it exists (e.g. if target_var was a list)
    if isinstance(pivot.columns, pd.MultiIndex):
        pivot.columns = [f"{v}_{loc}" for v, loc in pivot.columns]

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
    # Sanitize output filenames to prevent path traversal
    def _safe_name(name):
        base = os.path.basename(str(name)).strip()
        if not base or base.startswith(".") or "/" in base or "\\" in base:
            return "output_safe"
        return base

    generated_files = []

    if isinstance(results, dict):
        for name_or_suffix, result_df in results.items():
            out_name = (
                name_or_suffix
                if str(name_or_suffix).lower().endswith(".csv")
                else f"{output_prefix}_{name_or_suffix}.csv"
            )
            out_name = _safe_name(out_name)
            out_path = os.path.join(output_dir, out_name)
            result_df.to_csv(out_path, index=True)
            # Count actual rows/cols in the written CSV (index=True adds 1 extra col)
            actual_rows = len(result_df)
            actual_cols = len(result_df.columns) + 1  # +1 for the index column written to disk
            generated_files.append(
                {
                    "name": out_name,
                    "rows": actual_rows,
                    "columns": actual_cols,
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
                "columns": len(results.columns) + 1,
            }
        )

    return generated_files


def main():
    import os  # Ensure os is available in main scope
    parser = argparse.ArgumentParser()
    parser.add_argument("--module_path", required=True)
    parser.add_argument("--input_csv", required=True)
    parser.add_argument("--output_dir", required=True)
    parser.add_argument("--unit_formula", help="JS-style formula for unit conversion")
    parser.add_argument("--input_indices", help="Comma-separated CSV column indices")
    parser.add_argument("--unit_formulas", help="Comma-separated JS-style formulas")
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
        indices = [int(i.strip()) for i in args.input_indices.split(",")] if args.input_indices else []
        formulas = args.unit_formulas.split("\x1f") if args.unit_formulas else []
        df_selected, selected_col_names = select_inputs_dataframe(df_raw, indices, formulas)
    except Exception as exc:
        print(json.dumps({"error": f"Selected columns are invalid: {str(exc)}"}))
        return

    # Primary variable for naming (usually the first one mapped)
    target_var = selected_col_names[0] if selected_col_names else "Variable"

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

    # For baseline: Original is before formulas, Converted is after formulas
    meta_cols = [c for c in df_raw.columns if c.lower() in META_COLUMNS]
    df_original = df_raw[meta_cols + selected_col_names].copy()
    df_converted = df_selected.copy() 


    generated_results = build_baseline_results(
        df_original,
        df_converted if args.unit_formulas else None,
        selected_col_names,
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
            import os

            # Only include full traceback in offline/dev mode
            tb = traceback.format_exc() if os.environ.get("MODE", "online") == "offline" else None
            print(
                json.dumps(
                    {
                        "error": str(exc),
                        **({"traceback": tb} if tb else {}),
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
