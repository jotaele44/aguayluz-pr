"""In the packaged app the package sits beside ``config/`` and ``schemas/``.

``desktop/pyinstaller.spec`` puts ``src`` on ``pathex`` and bundles ``config/``
and ``schemas/`` at the bundle root. The build is a folder with the executable
and an ``_internal`` folder beside it, so the packaged layout is::

    <app>/PRII-AGUAYLUZ                    the executable
    <app>/_internal/aguayluz/__init__.py
    <app>/_internal/config/
    <app>/_internal/schemas/

A source checkout holds the package one folder deeper (``src/aguayluz``), which
is what ``REPO_ROOT`` in ``aguayluz/__init__.py`` counts from. PyInstaller
reports ``<app>/_internal`` as ``sys._MEIPASS``; the tests call it the bundle.

These tests build that layout in a temporary folder and import the package from
it in a fresh interpreter with ``sys._MEIPASS`` set, as the packaged app does.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]

_PROBE = """
import json
import sys

bundle = sys.argv[1]
sys._MEIPASS = bundle  # set by the PyInstaller bootloader in the packaged app
sys.path.insert(0, bundle)

import aguayluz
from aguayluz import cave_karst

report = {
    "package": aguayluz.__file__,
    "schemas_dir": str(aguayluz.SCHEMAS_DIR),
    "config_dir": str(aguayluz.CONFIG_DIR),
    "data_dir": str(aguayluz.DATA_DIR),
    "outputs_dir": str(aguayluz.OUTPUTS_DIR),
}
try:
    # An empty record breaks the schema's required fields, so a non-empty
    # answer shows the caves schema was read and applied.
    report["cave_schema_findings"] = cave_karst.validate_records([{}], cave_karst.ASSET_SCHEMA)
except OSError as exc:
    report["cave_schema_error"] = repr(exc)
print(json.dumps(report))
"""


@pytest.fixture
def bundle(tmp_path: Path) -> Path:
    root = tmp_path / "app" / "_internal"
    shutil.copytree(
        REPO_ROOT / "src" / "aguayluz",
        root / "aguayluz",
        ignore=shutil.ignore_patterns("__pycache__"),
    )
    shutil.copytree(REPO_ROOT / "config", root / "config")
    shutil.copytree(REPO_ROOT / "schemas", root / "schemas")
    return root.resolve()


def _probe(bundle: Path, *, workspace: Path | None = None) -> dict:
    env = dict(os.environ)
    env.pop("PYTHONPATH", None)
    env.pop("AGUAYLUZ_DATA_HOME", None)
    if workspace is not None:
        env["AGUAYLUZ_DATA_HOME"] = str(workspace)
    result = subprocess.run(
        [sys.executable, "-c", _PROBE, str(bundle)],
        cwd=bundle.parent,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stderr
    report = json.loads(result.stdout.strip().splitlines()[-1])
    # The probe must have imported the copy in the bundle, not the checkout.
    assert Path(report["package"]).resolve() == bundle / "aguayluz" / "__init__.py"
    return report


def test_packaged_layout_resolves_schemas_and_config(bundle: Path) -> None:
    report = _probe(bundle)

    assert Path(report["schemas_dir"]).resolve() == bundle / "schemas"
    assert Path(report["config_dir"]).resolve() == bundle / "config"
    assert Path(report["schemas_dir"]).is_dir()
    assert Path(report["config_dir"]).is_dir()


def test_packaged_layout_loads_the_caves_schema(bundle: Path) -> None:
    report = _probe(bundle)

    assert "cave_schema_error" not in report, report["cave_schema_error"]
    assert report["cave_schema_findings"], "the caves asset schema accepted an empty record"


def test_packaged_layout_keeps_written_folders_out_of_the_bundle(bundle: Path) -> None:
    """DATA_DIR and OUTPUTS_DIR are written to, so they stay out of ``sys._MEIPASS``.

    With no workspace set they fall back to ``<app>/data`` and ``<app>/outputs``,
    beside the executable, as before the roots were fixed. The desktop runtime
    sets ``AGUAYLUZ_DATA_HOME`` before the backend is imported, so the packaged
    app does not use that fallback; the next test covers the workspace.
    """
    report = _probe(bundle)

    for key in ("data_dir", "outputs_dir"):
        folder = Path(report[key]).resolve()
        assert bundle != folder and bundle not in folder.parents, f"{key} is inside the bundle"


def test_packaged_layout_uses_the_workspace_for_written_folders(
    bundle: Path, tmp_path: Path
) -> None:
    workspace = (tmp_path / "workspace").resolve()

    report = _probe(bundle, workspace=workspace)

    assert Path(report["data_dir"]) == workspace / "data"
    assert Path(report["outputs_dir"]) == workspace / "exports"
    assert Path(report["schemas_dir"]).resolve() == bundle / "schemas"
    assert Path(report["config_dir"]).resolve() == bundle / "config"
