#!/usr/bin/env python3
"""Rebuild catalog, bird spectra and validation report in one run."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path


if __name__ == "__main__":
    tools = Path(__file__).resolve().parent
    for script in ("build-species-catalog.py", "build-bird-spectrograms.py", "audit-generated-data.py"):
        subprocess.run([sys.executable, str(tools / script)], check=True, cwd=tools.parent)
