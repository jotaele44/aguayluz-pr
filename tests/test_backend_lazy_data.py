"""The backend parses its data corpora after import, not during it.

server/backend/main.py used to parse about 31 MB of JSON at import time, so the
desktop window waited for it before the backend could answer its health check.
The corpora now load on first use (`_ensure_data()`), in the background once the
server starts. These tests pin that contract:

- importing the module loads nothing;
- GET /livez (the desktop launcher's HEALTH_PATH) answers without the data;
- every other request, GET /health included, sees fully loaded data;
- reading `main._assets` and friends as module attributes loads the data first.

The import checks run in a fresh interpreter, because other tests in the same
process have usually loaded the data already.
"""
from __future__ import annotations

import ast
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
pytest.importorskip("fastapi")

MAIN = ROOT / "server" / "backend" / "main.py"


def _run(code: str) -> None:
    result = subprocess.run(
        [sys.executable, "-c", textwrap.dedent(code)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_loader_global_statement_names_every_data_global() -> None:
    import server.backend.main as backend

    tree = ast.parse(MAIN.read_text(encoding="utf-8"))
    loader = next(
        node
        for node in tree.body
        if isinstance(node, ast.FunctionDef) and node.name == "_load_data"
    )
    declared = {
        name
        for node in loader.body
        if isinstance(node, ast.Global)
        for name in node.names
    }
    assert declared == backend._DATA_GLOBALS


def test_import_loads_nothing_and_livez_does_not_wait() -> None:
    _run(
        """
        from fastapi.testclient import TestClient

        import server.backend.app as app_module
        import server.backend.main as backend

        assert not backend._data_loaded.is_set()
        assert "_assets" not in vars(backend)

        # No `with`: the lifespan (and so the background load) does not run.
        client = TestClient(app_module.app)
        response = client.get("/livez")
        assert response.status_code == 200, response.text
        assert response.json() == {"status": "ok"}
        assert not backend._data_loaded.is_set()

        response = client.get("/health")
        assert response.status_code == 200, response.text
        assert backend._data_loaded.is_set()
        counts = response.json()["counts"]
        assert counts["assets"] == len(backend._assets)
        assert counts["events"] == len(backend._events)
        assert counts["alerts"] == len(backend._alerts)
        """
    )


def test_module_attribute_read_loads_the_data() -> None:
    _run(
        """
        import server.backend.main as backend

        assert not backend._data_loaded.is_set()
        assets = backend._assets
        assert backend._data_loaded.is_set()
        assert isinstance(assets, list)
        for name in backend._DATA_GLOBALS:
            getattr(backend, name)
        """
    )


def test_server_startup_starts_the_background_load() -> None:
    _run(
        """
        from fastapi.testclient import TestClient

        import server.backend.app as app_module
        import server.backend.main as backend

        with TestClient(app_module.app):
            assert backend._data_loaded.wait(timeout=120)
        """
    )


def test_desktop_health_path_is_the_liveness_route() -> None:
    from desktop import config

    assert config.HEALTH_PATH == "/livez"
