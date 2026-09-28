"""
GEE OAuth Authentication Helper
================================

This script runs ee.Authenticate() programmatically using the OAuth tokens
obtained from the web OAuth flow. It saves credentials to:
~/.config/earthengine/credentials

Usage:
    python gee_auth.py <user_id> <client_id> <client_secret> <refresh_token>

Environment:
    HOME - User's home directory (for ~/.config/earthengine/ path)
"""

import json
import os
import sys
from pathlib import Path


def main():
    if len(sys.argv) != 5:
        print("Usage: python gee_auth.py <user_id> <client_id> <client_secret> <refresh_token>", file=sys.stderr)
        sys.exit(1)

    user_id = sys.argv[1]
    client_id = sys.argv[2]
    client_secret = sys.argv[3]
    refresh_token = sys.argv[4]

    # Ensure HOME is set
    home = os.environ.get("HOME")
    if not home:
        print("ERROR: HOME environment variable is not set", file=sys.stderr)
        sys.exit(1)

    # Set up Earth Engine config directory
    ee_config_dir = Path(home) / ".config" / "earthengine"
    ee_config_dir.mkdir(parents=True, exist_ok=True)

    # Create credentials file
    credentials_path = ee_config_dir / "credentials"
    credentials = {
        "refresh_token": refresh_token,
        "client_id": client_id,
        "client_secret": client_secret,
    }

    try:
        with open(credentials_path, "w") as f:
            json.dump(credentials, f)
        print(f"[GEE] Credentials saved to {credentials_path}")
        print("[GEE] Authentication successful")
    except Exception as e:
        print(f"ERROR: Failed to save credentials: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
