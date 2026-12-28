"""aguayluz-pr — PR water/power/utility infrastructure intelligence producer."""

from __future__ import annotations

import os
import sys

__version__ = "0.1.0"
__module_id__ = "aguayluz-pr"

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
# The packaged app (desktop/pyinstaller.spec) holds this package at
# <bundle>/aguayluz with config/ and schemas/ beside it at <bundle>, which
# PyInstaller reports as sys._MEIPASS; REPO_ROOT is one folder above that there.
_RESOURCE_ROOT = Path(getattr(sys, "_MEIPASS", REPO_ROOT))
SCHEMAS_DIR = _RESOURCE_ROOT / "schemas"
CONFIG_DIR = _RESOURCE_ROOT / "config"
# OUTPUTS_DIR and DATA_DIR are written to, so they are not moved into the
# read-only bundle: the desktop runtime sets AGUAYLUZ_DATA_HOME to the user's
# workspace before the backend is imported.
_workspace = os.getenv("AGUAYLUZ_DATA_HOME", "").strip()
OUTPUTS_DIR = Path(_workspace) / "exports" if _workspace else REPO_ROOT / "outputs"
DATA_DIR = Path(_workspace) / "data" if _workspace else REPO_ROOT / "data"

__all__ = [
    "__version__",
    "__module_id__",
    "REPO_ROOT",
    "SCHEMAS_DIR",
    "CONFIG_DIR",
    "OUTPUTS_DIR",
    "DATA_DIR",
]
