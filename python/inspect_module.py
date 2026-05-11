import argparse
import importlib.util
import json
import subprocess
import sys
import os


DEFAULT_SCHEMA = {
    "baseline": {
        "options": [
            {"id": "original", "label": "ORIGINAL", "default": True},
            {"id": "converted", "label": "UNIT CONVERTED", "default": False},
        ]
    },
    "correctionOutputs": {
        "note": "Module-defined correction outputs will appear here.",
        "aggregations": [
            {
                "temporal": "daily",
                "label": "DAILY",
                "defaultEnabled": True,
                "types": [
                    {"id": "max", "label": "Max", "default": True},
                    {"id": "min", "label": "Min", "default": True},
                    {"id": "avg", "label": "Avg", "default": True},
                ],
            },
            {
                "temporal": "monthly",
                "label": "MONTHLY",
                "defaultEnabled": False,
                "types": [
                    {"id": "max", "label": "Max", "default": True},
                    {"id": "avg", "label": "Avg", "default": True},
                ],
            },
        ],
    },
}

# Inline script run in a subprocess for safe module inspection
_INSPECT_SCRIPT = '''
import importlib.util
import json
import sys

module_path = sys.argv[1]
try:
    spec = importlib.util.spec_from_file_location("user_module_schema", module_path)
    user_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(user_module)
    schema = getattr(user_module, "AGGREGATION_SCHEMA", None)
    if callable(getattr(user_module, "get_aggregation_schema", None)):
        schema = user_module.get_aggregation_schema()
    required_variables = getattr(user_module, "REQUIRED_VARIABLES", ["Target Variable"])
    print(json.dumps({
        "ok": True,
        "aggregationSchema": schema or None,
        "requiredVariables": required_variables,
    }))
except Exception as exc:
    print(json.dumps({
        "ok": False,
        "error": str(exc),
    }))
'''


def inspect_module_sandboxed(module_path):
    """Inspect a user module in a subprocess with a timeout for safety."""
    try:
        result = subprocess.run(
            [sys.executable, "-c", _INSPECT_SCRIPT, module_path],
            capture_output=True, text=True, timeout=15,
            env={
            "PATH": os.environ.get("PATH", ""),
            "PYTHONPATH": os.environ.get("PYTHONPATH", ""),
            "PYTHONDONTWRITEBYTECODE": "1",
            "MODE": os.environ.get("MODE", ""),
            "HOME": os.environ.get("HOME", ""),
        },
        )
        if result.returncode == 0 and result.stdout.strip():
            return json.loads(result.stdout.strip())
        return {"ok": False, "error": result.stderr.strip() or "Subprocess failed"}
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "Module inspection timed out (15s)"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--module_path", required=True)
    args = parser.parse_args()

    result = inspect_module_sandboxed(args.module_path)
    output = {
        "ok": result.get("ok", False),
        "aggregationSchema": result.get("aggregationSchema") or DEFAULT_SCHEMA,
        "requiredVariables": result.get("requiredVariables", ["Target Variable"]),
    }
    if result.get("error"):
        output["error"] = result["error"]
    print(json.dumps(output))


if __name__ == "__main__":
    main()
