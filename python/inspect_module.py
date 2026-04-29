import argparse
import importlib.util
import json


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


def load_module(module_path):
    spec = importlib.util.spec_from_file_location("user_module_schema", module_path)
    user_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(user_module)
    return user_module


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--module_path", required=True)
    args = parser.parse_args()

    try:
        user_module = load_module(args.module_path)
        schema = getattr(user_module, "AGGREGATION_SCHEMA", None)
        if callable(getattr(user_module, "get_aggregation_schema", None)):
            schema = user_module.get_aggregation_schema()

        required_variables = getattr(user_module, "REQUIRED_VARIABLES", ["Target Variable"])

        print(
            json.dumps(
                {
                    "ok": True,
                    "aggregationSchema": schema or DEFAULT_SCHEMA,
                    "requiredVariables": required_variables,
                }
            )
        )
    except Exception as exc:
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": str(exc),
                    "aggregationSchema": DEFAULT_SCHEMA,
                }
            )
        )


if __name__ == "__main__":
    main()
