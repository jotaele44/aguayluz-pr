"""Tests for scripts/ci_locked_install.sh and the workflows that must use it.

CI used to install floor specs (`ruff>=0.5`, `fastapi>=0.111.0`) unpinned, so a
new upstream release could break every pull request at once. The helper
installs under the versions recorded in uv.lock instead. These tests pin both
halves: the helper's behaviour (with `uv` replaced by a stub on PATH that
records its arguments), and a policy that no workflow installs the project or
the backend requirements without it.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

_ROOT = Path(__file__).resolve().parents[1]
_SCRIPT = _ROOT / "scripts" / "ci_locked_install.sh"
_WORKFLOWS = _ROOT / ".github" / "workflows"

# desktop-build.yml is out of scope: it builds on Windows and macOS runners
# with plain pip, and the desktop wrapper keeps its own pin set
# (constraints-desktop.txt, applied by desktop/setup.py).
_EXEMPT_WORKFLOWS = {"desktop-build.yml"}

_needs_bash = pytest.mark.skipif(shutil.which("bash") is None, reason="needs bash")

_EXPORT = """\
fastapi==0.162.5
prii-doctor @ git+https://github.com/jotaele44/thehub-pr.git@f2d5a0a7#subdirectory=packages/prii_doctor
colorama==0.4.6 ; sys_platform == 'win32'
ruff==0.17.6
"""


# --- policy: workflows install through the helper -------------------------

_SPLIT = re.compile(r"\n|&&|\|\||;")
_EDITABLE = re.compile(r"(?:^|\s)(?:-e|--editable)(?:\s|=)")
_PROJECT_TARGET = re.compile(r"""(?:^|\s)["']?\.(?:\[[^\]\s]*\])?["']?(?:\s|$)""")
_BACKEND_REQS = re.compile(r"(?:-r|--requirement)[\s=]+\S*server/backend/requirements\.txt")


def _unlocked_install(command: str) -> bool:
    """True for a pip/uv install of the project or the backend requirements."""
    if not re.search(r"\bpip\s+install\b", command):
        return False
    return bool(
        _EDITABLE.search(command)
        or _PROJECT_TARGET.search(command)
        or _BACKEND_REQS.search(command)
    )


def _run_commands(workflow: Path) -> list[str]:
    data = yaml.safe_load(workflow.read_text(encoding="utf-8")) or {}
    commands: list[str] = []
    for job in (data.get("jobs") or {}).values():
        for step in job.get("steps") or []:
            commands.extend(part.strip() for part in _SPLIT.split(step.get("run") or ""))
    return [c for c in commands if c]


@pytest.mark.parametrize(
    "command",
    [
        "uv pip install --system -e .[dev] -r server/backend/requirements.txt",
        "uv pip install --system -e '.[dev]'",
        'uv pip install --system -e ".[dev]"',
        "python -m pip install -r server/backend/requirements.txt",
        'python -m pip install -e ".[server]"',
        "pip install .[geo]",
    ],
)
def test_policy_flags_the_unlocked_install_patterns(command):
    assert _unlocked_install(command)


@pytest.mark.parametrize(
    "command",
    [
        "python -m pip install uv",
        "scripts/ci_locked_install.sh -e .[dev] -r server/backend/requirements.txt",
        "python -m pip install 'shapely>=2.0,<3'",
        "python -m pip install --disable-pip-version-check pytest==9.2.0 ruff==0.17.3",
        'python -m pip install "httpx>=0.27" "pydantic>=2"',
    ],
)
def test_policy_allows_the_helper_and_standalone_tools(command):
    assert not _unlocked_install(command)


def test_no_workflow_installs_the_project_without_the_lock():
    offenders = [
        f"{workflow.name}: {command}"
        for workflow in sorted(_WORKFLOWS.glob("*.yml"))
        if workflow.name not in _EXEMPT_WORKFLOWS
        for command in _run_commands(workflow)
        if _unlocked_install(command)
    ]
    assert offenders == [], (
        "Install the project and server/backend/requirements.txt through "
        "scripts/ci_locked_install.sh so CI uses the versions in uv.lock:\n"
        + "\n".join(offenders)
    )


def test_the_main_gates_use_the_helper():
    users = {
        workflow.name
        for workflow in _WORKFLOWS.glob("*.yml")
        if any("scripts/ci_locked_install.sh" in c for c in _run_commands(workflow))
    }
    assert {"validate.yml", "gui-capability-parity.yml", "refresh.yml"} <= users


def test_exempt_workflows_still_exist():
    for name in _EXEMPT_WORKFLOWS:
        assert (_WORKFLOWS / name).is_file(), f"drop {name} from _EXEMPT_WORKFLOWS"


# --- behaviour: the helper, with a stub uv --------------------------------


@pytest.fixture()
def stub(tmp_path: Path) -> dict:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log = tmp_path / "uv.log"
    captured = tmp_path / "constraints.captured"
    export_file = tmp_path / "export.txt"
    export_file.write_text(_EXPORT, encoding="utf-8")
    # `uv pip install --system --constraint FILE ...`: FILE is $5. The helper
    # deletes it on exit, so the stub keeps a copy.
    uv = bin_dir / "uv"
    uv.write_text(
        "#!/bin/sh\n"
        f'echo "$*" >> "{log}"\n'
        'if [ "$1" = export ]; then\n'
        '  [ "${EXPORT_EXIT:-0}" = 0 ] || exit "$EXPORT_EXIT"\n'
        f'  cat "{export_file}"\n'
        "  exit 0\n"
        "fi\n"
        f'cp "$5" "{captured}"\n'
        'exit "${INSTALL_EXIT:-0}"\n',
        encoding="utf-8",
    )
    uv.chmod(0o755)
    runner_temp = tmp_path / "runner-temp"
    runner_temp.mkdir()
    env = {
        **os.environ,
        "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
        "RUNNER_TEMP": str(runner_temp),
    }
    return {
        "env": env,
        "log": log,
        "captured": captured,
        "export_file": export_file,
        "runner_temp": runner_temp,
    }


def _run(stub: dict, *args: str, **extra: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["bash", str(_SCRIPT), *args],
        cwd=_ROOT,
        env={**stub["env"], **extra},
        capture_output=True,
        text=True,
    )


def _calls(stub: dict) -> list[list[str]]:
    log = stub["log"]
    lines = log.read_text(encoding="utf-8").splitlines() if log.exists() else []
    return [line.split() for line in lines]


@_needs_bash
def test_installs_the_given_packages_under_the_locked_versions(stub):
    result = _run(stub, "-e", ".[dev]", "-r", "server/backend/requirements.txt")
    assert result.returncode == 0, result.stderr
    export, install = _calls(stub)

    assert export[0] == "export"
    assert export[export.index("--project") + 1] == str(_ROOT)
    for flag in ("--frozen", "--all-extras", "--no-emit-project", "--no-hashes"):
        assert flag in export

    assert install[:4] == ["pip", "install", "--system", "--constraint"]
    assert install[5:] == ["-e", ".[dev]", "-r", "server/backend/requirements.txt"]

    constraints = stub["captured"].read_text(encoding="utf-8").splitlines()
    assert "fastapi==0.162.5" in constraints
    assert "ruff==0.17.6" in constraints
    assert "colorama==0.4.6 ; sys_platform == 'win32'" in constraints
    assert not [line for line in constraints if " @ " in line]
    assert "3 version pins" in result.stdout
    assert list(stub["runner_temp"].iterdir()) == []


@_needs_bash
def test_failing_export_fails_without_installing(stub):
    result = _run(stub, "-e", ".[dev]", EXPORT_EXIT="2")
    assert result.returncode != 0
    assert [call[0] for call in _calls(stub)] == ["export"]
    assert list(stub["runner_temp"].iterdir()) == []


@_needs_bash
def test_export_without_pins_fails_without_installing(stub):
    stub["export_file"].write_text(
        "prii-doctor @ git+https://example.invalid/x.git@abc\n", encoding="utf-8"
    )
    result = _run(stub, "-e", ".[dev]")
    assert result.returncode == 1
    assert "no pinned versions" in result.stderr
    assert [call[0] for call in _calls(stub)] == ["export"]


@_needs_bash
def test_install_failure_is_the_exit_status(stub):
    result = _run(stub, "-e", ".[dev]", INSTALL_EXIT="1")
    assert result.returncode == 1
    assert [call[0] for call in _calls(stub)] == ["export", "pip"]


@_needs_bash
def test_no_arguments_is_a_usage_error(stub):
    result = _run(stub)
    assert result.returncode == 2
    assert "usage" in result.stderr
    assert _calls(stub) == []


# --- the real lock ---------------------------------------------------------


@pytest.mark.skipif(shutil.which("uv") is None, reason="needs uv")
def test_the_real_lock_exports_pins_for_the_ci_toolchain():
    exported = subprocess.run(
        [
            "uv", "export", "--project", str(_ROOT), "--frozen", "--all-extras",
            "--no-emit-project", "--no-hashes", "--no-header", "--no-annotate",
            "--format", "requirements-txt",
        ],
        check=True, capture_output=True, text=True,
    ).stdout.splitlines()
    pinned = {line.split("==")[0] for line in exported if "==" in line}
    assert {"ruff", "fastapi", "pytest", "starlette", "httpx", "jsonschema"} <= pinned
