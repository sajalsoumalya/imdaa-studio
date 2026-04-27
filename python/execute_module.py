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
    parser.add_argument("--frequency", default="daily")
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

    # 3. Execute Correction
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
