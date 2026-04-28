import pandas as pd
import importlib.util
import sys
import os
import json
import argparse

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--module_path", required=True)
    parser.add_argument("--input_csv", required=True)
    parser.add_argument("--output_dir", required=True)
    parser.add_argument("--unit_formula", help="JS-style formula for unit conversion")
    parser.add_argument("--target_col_idx", type=int, help="Index of the column to apply unit conversion to")
    parser.add_argument("--frequency", default="daily", help="Data frequency")
    parser.add_argument("--aggregations", default=None, help="JSON array of aggregation configs")
    parser.add_argument("--output_prefix", default="Output", help="Base name for output CSVs")
    parser.add_argument("--transpose", action="store_true", help="Transpose to station-per-column format")
    args = parser.parse_args()

    if not os.path.exists(args.output_dir):
        os.makedirs(args.output_dir)

    # 1. Load the User's Module
    module_name = "user_module"
    spec = importlib.util.spec_from_file_location(module_name, args.module_path)
    user_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(user_module)

    if not hasattr(user_module, "apply_correction"):
        print(json.dumps({"error": "Module does not have 'apply_correction' function."}))
        return

    # 2. Read Input Data
    try:
        df = pd.read_csv(args.input_csv)
    except Exception as e:
        print(json.dumps({"error": f"Failed to read CSV: {str(e)}"}))
        return

    # 3. Apply Unit Conversion FIRST (if requested)
    if args.unit_formula and args.target_col_idx is not None:
        try:
            col_name = df.columns[args.target_col_idx]
            formula = args.unit_formula.replace("x", f"df['{col_name}']")
            df[col_name] = eval(formula)
        except Exception as e:
            print(json.dumps({"error": f"Unit conversion failed: {str(e)}"}))
            return

    # 4. Parse aggregation config
    aggregations = None
    if args.aggregations:
        try:
            aggregations = json.loads(args.aggregations)
        except Exception as e:
            print(json.dumps({"error": f"Invalid aggregations JSON: {str(e)}"}))
            return

    # 5. Execute Correction Module
    try:
        # Build kwargs dynamically — modules may accept different args
        kwargs = {"frequency": args.frequency}
        
        # Pass aggregations if the module supports it
        import inspect
        sig = inspect.signature(user_module.apply_correction)
        if "aggregations" in sig.parameters:
            kwargs["aggregations"] = aggregations
        if "output_prefix" in sig.parameters:
            kwargs["output_prefix"] = args.output_prefix
        if "transpose" in sig.parameters:
            kwargs["transpose"] = args.transpose

        results = user_module.apply_correction(df, **kwargs)
        
        # 6. Save results with meaningful names
        generated_files = []

        if isinstance(results, dict):
            for name_or_suffix, result_df in results.items():
                # If the key already ends with .csv, use it as-is
                if name_or_suffix.lower().endswith(".csv"):
                    out_name = name_or_suffix
                else:
                    # Legacy suffix-style: prefix it
                    out_name = f"{args.output_prefix}_{name_or_suffix}.csv"
                
                out_path = os.path.join(args.output_dir, out_name)
                result_df.to_csv(out_path, index=True)
                
                generated_files.append({
                    "name": out_name,
                    "rows": len(result_df),
                    "columns": len(result_df.columns)
                })
        elif isinstance(results, pd.DataFrame):
            out_name = f"{args.output_prefix}_Corrected.csv"
            out_path = os.path.join(args.output_dir, out_name)
            results.to_csv(out_path, index=True)
            generated_files.append({
                "name": out_name,
                "rows": len(results),
                "columns": len(results.columns)
            })
        
        print(json.dumps({
            "success": True,
            "files": generated_files
        }))

    except Exception as e:
        import traceback
        print(json.dumps({
            "error": str(e),
            "traceback": traceback.format_exc()
        }))

if __name__ == "__main__":
    main()
