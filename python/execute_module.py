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
            # Replace 'x' with the column reference
            # Simple Python eval (danger but standard for these scientific tools)
            # We replace 'x' with 'df[col_name]' in the formula
            formula = args.unit_formula.replace("x", f"df['{col_name}']")
            df[col_name] = eval(formula)
        except Exception as e:
            print(json.dumps({"error": f"Unit conversion failed: {str(e)}"}))
            return

    # 4. Execute Correction
    try:
        # We pass frequency as a kwarg
        results = user_module.apply_correction(df, frequency=args.frequency)
        
        # 4. Save results
        generated_files = []
        if isinstance(results, dict):
            for suffix, result_df in results.items():
                out_name = f"Result_{suffix}.csv"
                out_path = os.path.join(args.output_dir, out_name)
                result_df.to_csv(out_path)
                generated_files.append(out_name)
        elif isinstance(results, pd.DataFrame):
            out_name = "Result_Corrected.csv"
            out_path = os.path.join(args.output_dir, out_name)
            results.to_csv(out_path)
            generated_files.append(out_name)
        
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
