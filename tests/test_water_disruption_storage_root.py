"""Where the shadow water-disruption store is created.

The desktop runtime exports its workspace as AGUAYLUZ_DATA_HOME (desktop/config.py).
The store must land there rather than in a .aguayluz directory beside whatever the
current directory happens to be, which in a packaged app is the bundle.
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from server.backend.water_disruption_api import _storage_root

REPO_ROOT = Path(__file__).resolve().parents[1]


def test_explicit_data_dir_is_used():
    assert _storage_root({"AGUAYLUZ_DATA_DIR": "/srv/agua"}) == Path("/srv/agua/water-disruption")


def test_desktop_workspace_is_used():
    assert _storage_root({"AGUAYLUZ_DATA_HOME": "/ws"}) == Path("/ws/water-disruption")


def test_explicit_data_dir_wins_over_workspace():
    env = {"AGUAYLUZ_DATA_DIR": "/srv/agua", "AGUAYLUZ_DATA_HOME": "/ws"}
    assert _storage_root(env) == Path("/srv/agua/water-disruption")


def test_default_is_unchanged_without_either_variable():
    assert _storage_root({}) == Path(".aguayluz/water-disruption")


def test_blank_values_count_as_unset():
    env = {"AGUAYLUZ_DATA_DIR": "  ", "AGUAYLUZ_DATA_HOME": ""}
    assert _storage_root(env) == Path(".aguayluz/water-disruption")


def test_import_under_desktop_workspace_writes_nothing_beside_cwd(tmp_path):
    workspace = tmp_path / "ws"
    cwd = tmp_path / "cwd"
    cwd.mkdir()
    env = {k: v for k, v in os.environ.items() if k not in ("AGUAYLUZ_DATA_DIR", "AGUAYLUZ_DATA_HOME")}
    env["AGUAYLUZ_DATA_HOME"] = str(workspace)
    env["PYTHONPATH"] = os.pathsep.join([str(REPO_ROOT), str(REPO_ROOT / "src")])
    subprocess.run(
        [sys.executable, "-c", "import server.backend.water_disruption_api"],
        cwd=cwd,
        env=env,
        check=True,
    )
    assert (workspace / "water-disruption").is_dir()
    assert not (cwd / ".aguayluz").exists()
