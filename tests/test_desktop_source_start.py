"""A source checkout must start through the generated launchers.

``PRII-AGUAYLUZ.sh``, ``.bat``, ``.command`` and the ``.app`` all hand over to
``desktop/setup.py``, which installs the requirement files into a private
``.venv`` and then runs ``<venv python> desktop/launch.py`` from the repository
root. The ``aguayluz`` package itself is not installed into that ``.venv``, so
``desktop/launch.py`` has to make the checkout's ``src/`` folder importable
before the backend imports it (``server/backend/gis_wiring.py`` does
``from aguayluz import gis_network`` at module scope).

Each test starts ``desktop/launch.py`` in a fresh interpreter, the way
``desktop/setup.py`` does. ``-S`` leaves site-packages off the import path, so
an editable install of this project in the test environment cannot hide a
missing ``src/``; a small stand-in for the shared ``prii_desktop`` runtime
reports what the launched process can import.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
LAUNCH = REPO_ROOT / "desktop" / "launch.py"

# Stand-in for prii_desktop: instead of starting a server, launch() tries the
# import that the backend makes and prints where it resolved.
_RUNTIME_STAND_IN = '''
import json
import sys


class DesktopConfig:
    @classmethod
    def from_module(cls, module):
        return module


def launch(config):
    try:
        from aguayluz import gis_network
    except ModuleNotFoundError as exc:
        print(json.dumps({"error": str(exc), "path": sys.path}))
        raise SystemExit(1)
    import aguayluz

    print(json.dumps({
        "aguayluz": aguayluz.__file__,
        "gis_network": gis_network.__file__,
        "path": sys.path,
    }))
'''


def _run_launch(tmp_path: Path, *, frozen: bool = False, extra_path: Path | None = None):
    stand_in = tmp_path / "runtime" / "prii_desktop"
    stand_in.mkdir(parents=True)
    (stand_in / "__init__.py").write_text(_RUNTIME_STAND_IN, encoding="utf-8")
    search = [str(stand_in.parent)]
    if extra_path is not None:
        search.append(str(extra_path))
    env = dict(os.environ)
    env["PYTHONPATH"] = os.pathsep.join(search)
    env.pop("PYTHONHOME", None)
    if frozen:
        # A packaged app sets sys.frozen before the entry script runs.
        code = (
            "import runpy, sys; sys.frozen = True; "
            f"sys.argv = [{str(LAUNCH)!r}]; "
            f"runpy.run_path({str(LAUNCH)!r}, run_name='__main__')"
        )
        command = [sys.executable, "-S", "-c", code]
    else:
        command = [sys.executable, "-S", str(LAUNCH)]
    result = subprocess.run(
        command, cwd=REPO_ROOT, env=env, capture_output=True, text=True, timeout=120
    )
    report = json.loads(result.stdout.strip().splitlines()[-1]) if result.stdout.strip() else {}
    return result, report


def test_launch_makes_checkout_package_importable(tmp_path: Path) -> None:
    result, report = _run_launch(tmp_path)

    assert result.returncode == 0, f"{report.get('error')}\n{result.stderr}"
    package = REPO_ROOT / "src" / "aguayluz"
    assert Path(report["aguayluz"]) == package / "__init__.py"
    assert Path(report["gis_network"]) == package / "gis_network.py"


def test_checkout_package_wins_over_another_copy_on_the_path(tmp_path: Path) -> None:
    """server/ and desktop/ come from this checkout, so aguayluz must too."""
    other = tmp_path / "elsewhere"
    (other / "aguayluz").mkdir(parents=True)
    (other / "aguayluz" / "__init__.py").write_text("", encoding="utf-8")

    result, report = _run_launch(tmp_path, extra_path=other)

    assert result.returncode == 0, f"{report.get('error')}\n{result.stderr}"
    assert Path(report["aguayluz"]) == REPO_ROOT / "src" / "aguayluz" / "__init__.py"


def test_packaged_app_import_path_is_left_alone(tmp_path: Path) -> None:
    """The packaged app carries the package itself; src/ is not added for it."""
    _result, report = _run_launch(tmp_path, frozen=True)

    assert str(REPO_ROOT / "src") not in report["path"]
