"""Launch the app as a local desktop window.

Thin shim: the launcher runtime (uvicorn + native window + single-instance lock
+ --smoke CI mode) now lives in the shared ``prii_desktop`` package
(thehub-pr/packages/prii_desktop), consumed as a local path dep so the code is
edited once for the whole federation. Only ``desktop/config.py`` and the import
path set up below are per-repo.

Flags (--no-window / --browser / --route PATH / --smoke) are handled by
``prii_desktop.launch``. See the package for details.
"""

from __future__ import annotations

import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_ROOT))
# desktop/setup.py installs the requirement files into the private .venv, not
# this project, so a source checkout has to put its own src/ on the import path
# for the backend's ``import aguayluz``. First on the path, like the repository
# root above: server/ and desktop/ come from this checkout, and the package
# they import has to be the same one. The packaged app carries the package
# itself (desktop/pyinstaller.spec ``pathex``) and is left alone.
if not getattr(sys, "frozen", False):
    sys.path.insert(0, str(_ROOT / "src"))

from prii_desktop import DesktopConfig, launch  # noqa: E402

from desktop import config  # noqa: E402


def main() -> None:
    launch(DesktopConfig.from_module(config))


if __name__ == "__main__":
    main()
