"""Launch the Microfinance Manager development server from VS Code."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path


PROJECT_DIR = Path(__file__).resolve().parent


def main() -> int:
    if shutil.which("node") is None or shutil.which("npm") is None:
        print("Node.js and npm are required. Install Node.js 22.5 or newer, then reopen VS Code.")
        return 1

    if os.name == "nt":
        command = [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/c", "npm", "run", "dev"]
    else:
        npm = shutil.which("npm")
        assert npm is not None
        command = [npm, "run", "dev"]

    print("Starting Microfinance Manager at http://localhost:3000")
    try:
        return subprocess.call(command, cwd=PROJECT_DIR)
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
