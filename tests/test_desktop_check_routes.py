"""The route check for the packaged app (desktop/check_routes.py), against small stand-ins for the app.

A check that cannot fail proves nothing. Most cases here start an app with one defect and expect that exactly the
check that is about this defect fails. The real packaged app is checked in .github/workflows/desktop-build.yml.
"""

from __future__ import annotations

import importlib.util
import inspect
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from desktop import check_routes, config  # noqa: E402

# In a Windows venv, python.exe only starts the real one, which would be another process.
PYTHON = getattr(sys, "_base_executable", None) or sys.executable
Process = subprocess.Popen  # ``check`` replaces the name in the module, to record what the script starts
posix_only = pytest.mark.skipif(os.name == "nt", reason="uses a shell script or a signal")

DOCUMENTS = {
    "/gis-workspace/manifest": {
        "certification_state": "OPEN",
        "layers": [
            {
                "layer_id": "power_assets",
                "feature_count": 3,
                "last_refresh": "2026-12-01T08:00:00Z",
                "provenance": [{"path": "data/utility_assets.jsonl"}],
            },
            {"layer_id": "drought_footprint", "feature_count": None, "last_refresh": None, "provenance": []},
        ],
    },
    "/assets.geojson": {
        "type": "FeatureCollection",
        "features": [{"id": 1, "as_of": "2026-12-01"}, {"id": 2, "as_of": None}, {"id": 3, "as_of": None}],
    },
    "/alerts.geojson": {"type": "FeatureCollection", "features": []},
    "/hydro/stream-tiles": {"tiles": ["21010002"], "wetland_tiles": ["21010002", "21010007"]},
}
LAYERS, ASSETS, ALERTS, TILES = DOCUMENTS
DROUGHT = "/drought/footprint.geojson"  # not one of them: as in the repository, only the check adds data for it
MODULES = "desktop.config desktop.setup_actions"
INTERFACE = {"index.html": "<div id=root>", "assets/map.js": "draw()", "geo/municipios.json": "{}"}
START = "start as Operator"
LOOK, SAVE, REFUSE = "preferences, first look", "preferences, saved by the Operator", "preferences, refused to a Guest"
MAP, MAP_GUEST, BROWSER = "/map as Operator", "/map as Guest", "system browser"


def stand_in() -> None:
    """The packaged app in small, with the defect that its first argument names.

    It runs as a program of its own, so it imports what it needs itself.
    """
    import contextlib
    import http.server
    import json
    import os
    import signal
    import socketserver
    import sys
    import threading
    import time
    import urllib.request
    import webbrowser
    from pathlib import Path

    defect, mode = sys.argv[1], "guest" if "--guest" in sys.argv else "operator"
    print(f"stand-in started as {mode}", flush=True)
    if defect == "ends at once":
        sys.exit("stand-in: the backend cannot be imported")
    # Set it as the real server does. A shell lets the programs that it starts in the background ignore this request.
    signal.signal(signal.SIGINT, signal.default_int_handler)
    if defect == "ignores every request to end":
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
    state = Path(os.environ["XDG_CONFIG_HOME"], "AguaYLuz")
    workspace = Path(json.loads((state / "setup.json").read_text(encoding="utf-8"))["workspace"])
    documents = json.loads((workspace / "data" / "documents.json").read_text(encoding="utf-8"))
    file = workspace / "preferences" / "gis-workspace.json"
    memory: list[dict] = []
    asked: dict[str, int] = {}
    shown = "" if defect == "no mode in the page" else mode
    page = (
        '<div id="root"></div><script type="module" src="/assets/app.js"></script>'
        f'<script>window.__PRII_SESSION__ = Object.freeze({{ mode: "{shown}" || null }});</script>'
    )

    def drought() -> dict:
        name = "elsewhere.json" if defect == "drought data not found" else "drought_usdm_footprint.json"
        file = workspace / "data" / name
        nothing = {"footprint": {"type": "FeatureCollection", "features": []}}
        return (json.loads(file.read_text(encoding="utf-8")) if file.exists() else nothing)["footprint"]

    def document(path: str) -> dict:
        first = asked[path] == 1
        answer = drought() if path == "/drought/footprint.geojson" else documents[path]
        if defect == "empty lists" or (defect == "empty at first" and first):
            return {name: [] if isinstance(value, list) else value for name, value in answer.items()}
        if defect == "one record less" and path == "/assets.geojson":
            return {**answer, "features": answer["features"][1:]}
        if defect == "another time in a record" and path == "/assets.geojson":
            return {**answer, "features": [{"id": 1, "as_of": "2026-12-02"}, *answer["features"][1:]]}
        if path == "/gis-workspace/manifest":
            layer, *others = answer["layers"]
            if defect == "another value" or (defect == "another value at first" and first):
                layer = {**layer, "feature_count": 4}
            if defect == "another time and path":
                layer = {**layer, "last_refresh": "2026-12-23T00:00:00Z", "provenance": [{"path": "C:\\app\\a.jsonl"}]}
            if defect == "a time is missing":
                layer = {**layer, "last_refresh": None}
            return {**answer, "layers": [layer, *others]}
        return answer

    def saved() -> dict | None:
        if defect == "saves in memory only":
            return memory[-1] if memory else None
        if not file.exists() or (defect == "forgets at the restart" and mode == "guest"):
            return None
        return json.loads(file.read_text(encoding="utf-8"))["preferences"]

    def save(preferences: dict) -> None:
        memory.append(preferences)
        if defect == "saves only a part":
            preferences = {**preferences, "views": []}
        if defect not in ("saves nothing", "saves in memory only"):
            file.parent.mkdir(exist_ok=True)
            file.write_text(json.dumps({"preferences": preferences}), encoding="utf-8")

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_: object) -> None:
            pass

        def send(self, status: int, body: object, kind: str = "application/json", **headers: str) -> None:
            content = (body if isinstance(body, str) else json.dumps(body)).encode("utf-8")
            self.send_response(status)
            for name, value in {"Content-Type": kind, "Content-Length": str(len(content)), **headers}.items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(content)

        def do_GET(self) -> None:
            path = self.path
            asked[path] = asked.get(path, 0) + 1
            if path == "/livez":
                self.send(200, {})
            elif path == "/assets/app.js":
                self.send(200, *((page, "text/html") if defect == "no script" else ("run()", "text/javascript")))
            elif path == "/map" and self.headers["Accept"].startswith("text/html"):
                self.send(*((503, "Setup needed") if defect == "no page" else (200, page)), "text/html; charset=utf-8")
            elif path == "/gis-workspace/preferences":
                enabled = defect != "no workspace"
                self.send(200, {"enabled": enabled, "preferences": saved() if enabled else None})
            elif path == "/assets.geojson" and defect == "unknown route":
                self.send(200, page, "text/html; charset=utf-8")
            elif path == "/assets.geojson" and defect == "failing route":
                self.send(500, "Internal Server Error", "text/plain; charset=utf-8")
            elif path == "/assets.geojson" and defect == "redirected route":
                self.send(302, "", Location="/assets.geojson?again")
            elif path == "/assets.geojson" and defect == "damaged answer":
                self.send(200, '{"features": [')
            else:
                self.send(200, document(path.removesuffix("?again")))

        def do_POST(self) -> None:
            preferences = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["preferences"]
            if mode == "guest" and defect != "a Guest may save":
                if defect == "saves for a Guest after all":
                    save(preferences)
                self.send(403, {"detail": "read-only session"})
            elif defect == "no workspace":
                self.send(409, {"detail": "no user workspace"})
            else:
                save(preferences)
                self.send(200, {"enabled": True, "saved_at": "2026-12-23T00:00:00Z"})

    # Not http.server's own server: it asks the network for the name of this computer, which can take long.
    server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
    base = f"http://127.0.0.1:{server.server_address[1]}"
    record = {
        "pid": os.getpid() + (defect == "another process"),
        "base": "http://192.0.2.1:80" if defect == "another computer" else base,
        "mode": None if defect == "no mode" else mode,
    }
    (state / ".running").write_text(json.dumps(record), encoding="utf-8")
    if defect == "never answers":
        server.server_close()
        time.sleep(60)

    def open_browser() -> None:
        # As the pinned runtime does: only when it has reached itself, and through a proxy if the settings name one.
        with contextlib.suppress(OSError):
            urllib.request.urlopen(f"{base}/livez", timeout=5).close()
            webbrowser.open(base)

    if defect != "asks no browser":
        threading.Thread(target=open_browser, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("stand-in was asked to end", flush=True)


def write(folder: Path, files: dict[str, str]) -> None:
    for name, content in files.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        os.utime(path, (1, 1))  # a copy keeps the time of its original


class SmallTree:
    """The source tree's side in small: one file holds the documents, and both sides read it."""

    documents_now = DOCUMENTS

    def state_folder(self) -> Path:
        return Path(os.environ["XDG_CONFIG_HOME"], "AguaYLuz")

    def fill(self, workspace: Path) -> None:
        write(workspace, {"data/documents.json": json.dumps(self.documents_now)})
        write(self.state_folder(), {"setup.json": json.dumps({"workspace": str(workspace)})})
        self.built = workspace.parent / "built"
        write(self.built, INTERFACE)

    def interface(self) -> Path:
        return self.built

    def setup_module(self) -> str:
        return config.SETUP_ACTION.partition(":")[0]

    def documents(self) -> list[check_routes._Document]:
        return [document for document in check_routes._DOCUMENTS if document.path in {*DOCUMENTS, DROUGHT}]

    def client(self, workspace: Path):
        sample = json.loads((workspace / "data" / "drought_usdm_footprint.json").read_text(encoding="utf-8"))
        documents = {**self.documents_now, DROUGHT: sample["footprint"]}
        return lambda path: check_routes._Answer(200, "application/json", json.dumps(documents[path]).encode())


@pytest.fixture(scope="module")
def program(tmp_path_factory) -> Path:
    path = tmp_path_factory.mktemp("stand-in") / "app.py"
    path.write_text(f"{inspect.getsource(stand_in)}\n\nstand_in()\n", encoding="utf-8")
    return path


@pytest.fixture
def bundle(tmp_path) -> Path:
    """The packed files of a complete app, in the place where CI builds it. Its program lists the packed modules."""
    packed = tmp_path / "dist-desktop" / "PRII-AGUAYLUZ" / "_internal"
    write(packed, {"data/documents.json": json.dumps(DOCUMENTS)})
    write(packed / "dashboard" / "dist", INTERFACE)
    write(packed.parent, {"PRII-AGUAYLUZ": MODULES})
    return packed


@pytest.fixture
def temporary(tmp_path, monkeypatch) -> Iterator[Path]:
    """Where the check makes its folder. Every test that uses one also shows that it is gone afterwards."""
    folder = tmp_path / "temporary"
    folder.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(folder))
    yield folder
    assert list(folder.iterdir()) == [], "a temporary folder was left behind"


@dataclass
class Result:
    code: int
    failed: list[str]
    output: str
    starts: int


@pytest.fixture
def check(program, bundle, temporary, monkeypatch, capsys):
    """Run the check on a stand-in. Whatever happens, it leaves no process, no setting and no time limit behind."""
    started = []

    class Recorded(Process):
        def __init__(self, *arguments, **options):
            super().__init__(*arguments, **options)
            started.append(self)

    monkeypatch.setattr(subprocess, "Popen", Recorded)

    def run(defect: str = "none", *, tree: SmallTree | None = None, seconds: float = 30.0):
        command, environ, threads = [PYTHON, str(program), defect], dict(os.environ), set(threading.enumerate())
        code = check_routes._Run(command, bundle.parent / "PRII-AGUAYLUZ", tree or SmallTree(), seconds).run()
        output = capsys.readouterr().out
        assert all(process.poll() is not None for process in started), "an app was left running"
        assert dict(os.environ) == environ, "this process kept the settings of the app"
        timers = [thread for thread in set(threading.enumerate()) - threads if isinstance(thread, threading.Timer)]
        assert all(timer.finished.is_set() for timer in timers), "a time limit still runs and would end this process"
        apps = [process for process in started if str(program) in process.args]
        return Result(code, re.findall(r"^FAIL  (.*?): ", output, re.MULTILINE), output, len(apps))

    return run


# ── An app without a defect ───────────────────────────────────────────────────


def test_a_sound_app_passes(check):
    result = check()
    assert (result.code, result.failed, result.starts) == (0, [], 2), result.output
    for path in (*DOCUMENTS, DROUGHT):
        assert f"ok    {path}: " in result.output
    assert "/assets.geojson: 3 features, the same as in the source tree" in result.output
    assert "The end of the app's log" not in result.output


@pytest.mark.parametrize("defect, found", [
    ("another time and path", "2 layers, the same as in the source tree, apart from 2 times or paths"),
    ("another value at first", "2 layers, the same as in the source tree"),  # an outage passed its last hour in between
])
def test_a_difference_that_means_nothing_is_no_failure(check, defect, found):
    result = check(defect)
    assert (result.code, result.failed) == (0, []), result.output
    assert f"ok    {LAYERS}: {found}\n" in result.output


# ── An app with one defect ────────────────────────────────────────────────────


@pytest.mark.parametrize("defect, failed, reason", [
    ("empty lists", [LAYERS, ASSETS, DROUGHT, TILES], "no features, but the source tree has 3"),
    ("empty at first", [LAYERS, ASSETS, DROUGHT, TILES], "no features, but the source tree has 3"),
    ("drought data not found", [DROUGHT], "no features, but the source tree has 1"),
    ("one record less", [ASSETS], "2 features, but the source tree has 3"),
    ("another time in a record", [ASSETS], "features[0].as_of is '2026-12-02', but '2026-12-01' in the source tree"),
    ("another value", [LAYERS], "layers[0].feature_count is 4, but 3 in the source tree"),
    ("a time is missing", [LAYERS], "layers[0].last_refresh is None, but '2026-12-01T08:00:00Z' in the source tree"),
    ("unknown route", [ASSETS], "answers with text/html and not with JSON"),
    ("failing route", [ASSETS], "the packaged app answers 500: Internal Server Error"),
    ("redirected route", [ASSETS], "the packaged app answers 302"),
    ("damaged answer", [ASSETS], "damaged JSON"),
    ("no workspace", [LOOK, SAVE, REFUSE], "expected enabled and nothing saved yet"),
    ("saves nothing", [SAVE, REFUSE], "says it saved them, but the file in the workspace is not usable"),
    ("saves in memory only", [SAVE, REFUSE], "says it saved them, but the file in the workspace is not usable"),
    ("saves only a part", [SAVE, REFUSE], "the file in the workspace holds"),
    ("a Guest may save", [REFUSE], "saving answers 200, expected 403"),
    ("saves for a Guest after all", [REFUSE], "saving answers 403, but the file has changed"),
    ("forgets at the restart", [REFUSE], "the app reads back None"),
    ("no mode in the page", [MAP, MAP_GUEST], "the page says the mode is ''"),
    ("no page", [MAP, MAP_GUEST], "503 text/html is not the built page"),
    ("no script", [MAP, MAP_GUEST], "its script /assets/app.js answers 200 text/html"),
    ("asks no browser", [BROWSER], "the program in its place was given 'nothing'"),
])
def test_a_defect_fails_the_check_that_is_about_it(check, monkeypatch, defect, failed, reason):
    if defect == "asks no browser":
        monkeypatch.setattr(check_routes, "_BROWSER_SECONDS", 0.5)  # nothing will come
    result = check(defect)
    assert (result.code, result.failed) == (1, failed), result.output
    assert reason in result.output
    assert "stand-in started as operator" in result.output.partition("The end of the app's log:")[2]


@pytest.mark.parametrize("defect, reason", [
    ("another computer", "http://192.0.2.1:80, which is not a loopback address"),
    ("another process", "was started"),
    ("no mode", "the lock file says the mode is None"),
    ("never answers", "the time limit is over"),
])
def test_without_the_right_app_nothing_else_is_checked(check, defect, reason):
    result = check(defect, seconds=1.5 if defect == "never answers" else 30.0)
    assert (result.code, result.failed, result.starts) == (1, [START], 1), result.output
    assert reason in result.output


def test_when_the_app_ends_by_itself_its_last_words_are_shown(check):
    result = check("ends at once")
    assert (result.code, result.failed, result.starts) == (1, [START], 1), result.output
    assert "the app ended by itself with exit code 1" in result.output
    assert "stand-in: the backend cannot be imported" in result.output.partition("The end of the app's log:")[2]


# ── The packed files ──────────────────────────────────────────────────────────

# Every route still answers rightly in these cases, because the check fills the workspace from the source tree. But a
# new user would get an empty map, or one that cannot draw some layer, or no workspace at all.


@pytest.mark.parametrize("folder, failed, reason", [
    ("data", "packed data", "1 of 1 files are missing or different, the first is data/documents.json"),
    ("dashboard/dist/geo", "packed interface", "1 of 3 files are missing or different, the first is dashboard/dist/geo"),
    ("dashboard", "packed interface", "3 of 3 files are missing or different"),
])
def test_an_app_without_some_of_its_files_fails(check, bundle, folder, failed, reason):
    shutil.rmtree(bundle / folder)
    result = check()
    assert (result.code, result.failed) == (1, [failed]), result.output
    assert reason in result.output


@pytest.mark.parametrize("file, failed", [
    ("data/documents.json", "packed data"),
    ("dashboard/dist/assets/map.js", "packed interface"),
])
def test_an_app_with_other_content_in_a_file_fails(check, bundle, file, failed):
    """Its size and its time are the same, so only the content tells."""
    write(bundle, {file: (bundle / file).read_text(encoding="utf-8").swapcase()})
    assert check().failed == [failed]


def test_an_app_whose_files_are_not_found_fails(check, bundle):
    bundle.rename(bundle.parent / "elsewhere")
    assert check().failed == ["packed data", "packed interface"]


def test_an_app_without_the_code_of_the_setup_screen_fails(check, bundle):
    write(bundle.parent, {"PRII-AGUAYLUZ": MODULES.replace("desktop.setup_actions", "")})
    result = check()
    assert (result.code, result.failed) == (1, ["packed setup code"]), result.output
    assert "desktop.setup_actions is not in the program" in result.output


@pytest.mark.parametrize("program_path, files", [
    ("PRII-AGUAYLUZ/PRII-AGUAYLUZ", "PRII-AGUAYLUZ/_internal"),
    ("PRII-AGUAYLUZ/PRII-AGUAYLUZ.exe", "PRII-AGUAYLUZ/_internal"),
    ("PRII-AGUAYLUZ.app/Contents/MacOS/PRII-AGUAYLUZ", "PRII-AGUAYLUZ.app/Contents/Frameworks"),
])
def test_the_packed_files_are_found_on_each_system(tmp_path, program_path, files):
    (tmp_path / files).mkdir(parents=True)
    assert check_routes._packed_files(tmp_path / program_path) == tmp_path / files
    assert check_routes._packed_files(tmp_path / "elsewhere" / "deep" / "program") is None


# ── The source tree's side ────────────────────────────────────────────────────


def test_it_refuses_to_touch_a_settings_folder_outside_the_temporary_one(check, tmp_path):
    real = tmp_path / "the person's own"

    class RealFolder(SmallTree):
        def state_folder(self) -> Path:
            return real

    result = check(tree=RealFolder())
    assert (result.code, result.failed, result.starts) == (1, ["settings folder"], 0), result.output
    assert "refused" in result.output and "The app was not started." in result.output and not real.exists()


def test_a_source_tree_whose_interface_was_not_built_proves_nothing(check):
    class NotBuilt(SmallTree):
        def interface(self) -> Path:
            return self.built / "nowhere"

    result = check(tree=NotBuilt())
    assert (result.code, result.failed) == (1, ["packed interface"]), result.output
    assert "so nothing can be compared" in result.output


def test_a_source_tree_that_reads_other_data_proves_nothing(check):
    class OtherData(SmallTree):
        def client(self, workspace: Path):
            raise check_routes._Stop("the source tree reads something else")

    result = check(tree=OtherData())
    assert (result.code, result.failed, result.starts) == (1, ["source tree"], 0), result.output


def test_a_check_that_was_not_finished_is_a_failure(check):
    class Halts(SmallTree):
        def documents(self):
            raise check_routes._Stop("outside of any check")

    result = check(tree=Halts())
    assert (result.code, result.failed, result.starts) == (1, [], 1), result.output


def test_two_empty_answers_prove_nothing(check, bundle):
    class NoData(SmallTree):
        documents_now = {
            path: {name: [] if isinstance(value, list) else value for name, value in document.items()}
            for path, document in DOCUMENTS.items()
        }

    (bundle / "data" / "documents.json").write_text(json.dumps(NoData.documents_now), encoding="utf-8")
    result = check(tree=NoData())
    assert (result.code, result.failed) == (1, [LAYERS, ASSETS, TILES]), result.output
    assert "no features in the source tree either, so nothing was compared" in result.output
    # What is collected from outside every day may honestly be empty.
    assert f"ok    {ALERTS}: 0 features" in result.output


def test_the_real_source_tree_is_not_asked_about_another_workspace(tmp_path):
    pytest.importorskip("prii_desktop")
    with pytest.raises(check_routes._Stop, match="not the temporary workspace"):
        check_routes._Repository().client(tmp_path)


def test_the_table_leaves_out_nothing_and_excuses_only_what_it_must():
    """A document that is not asked for, or that may be empty or different without a reason, hides its defects."""
    table = {document.path: document for document in check_routes._Repository.documents()}
    assert table.keys() >= {
        LAYERS, "/gis/catalog", "/municipios.geojson", "/barrios.geojson", ASSETS, ALERTS, "/events",
        "/municipios/event_density", "/hydromet/gauges.geojson", "/hydromet/rainfall", "/drought/summary", DROUGHT,
        TILES, "/hydro/aquifers.geojson", "/hydro/geo/waterbodies.geojson", "/hydro/geo/watersheds.geojson",
    }
    assert table[TILES].lists == ("tiles", "wetland_tiles")
    assert {path for path, document in table.items() if document.refreshed} == {
        ALERTS, "/events", "/municipios/event_density", "/hydromet/gauges.geojson", "/hydromet/rainfall",
    }
    assert [path for path, document in table.items() if document.times_and_paths_may_differ] == [LAYERS]


def test_every_document_of_the_table_is_served_by_the_source_tree(tmp_path, monkeypatch):
    pytest.importorskip("fastapi.testclient")
    from server.backend import drought_ops_api, hydro_inventory_api
    from server.backend.app import app

    check_routes._write_samples(tmp_path)
    monkeypatch.setattr(drought_ops_api, "DATA_DIR", tmp_path)
    ask = check_routes._in_process(app)
    documents = check_routes._Repository.documents()
    paths = [document.path for document in documents]
    assert len(set(paths)) == len(paths)
    assert check_routes._POINT_TYPES == hydro_inventory_api._POINT_TYPES
    shapes = [*hydro_inventory_api._GEO_FILES]
    tiles = json.loads(ask(TILES).body)
    shapes += [f"streams-{tile}" for tile in tiles["tiles"]] + [f"wetlands-{tile}" for tile in tiles["wetland_tiles"]]
    assert {path for path in paths if path.startswith("/hydro/geo/")} == {f"/hydro/geo/{shape}.geojson" for shape in shapes}
    for document in documents:
        answer = ask(document.path)
        assert check_routes._compare(document, answer, answer)


def test_a_route_that_fails_in_the_source_tree_is_named_as_such():
    fastapi = pytest.importorskip("fastapi")
    pytest.importorskip("fastapi.testclient")
    app = fastapi.FastAPI()

    @app.get("/broken")
    def broken() -> None:
        raise KeyError("no such layer")

    with pytest.raises(check_routes._Wrong, match="the source tree fails .*no such layer"):
        check_routes._in_process(app)("/broken")


# ── Starting and stopping ─────────────────────────────────────────────────────


def test_the_app_that_the_person_has_open_is_left_alone(check, program, tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "own settings"))
    SmallTree().fill(tmp_path / "own workspace")
    lock = tmp_path / "own settings" / "AguaYLuz" / ".running"
    with Process([PYTHON, str(program), "asks no browser", "--operator"], stdout=subprocess.DEVNULL) as own:
        try:
            before = wait_for(lambda: lock.exists() and lock.read_bytes())
            assert check().code == 0
            assert own.poll() is None, "it was stopped"
            assert lock.read_bytes() == before
        finally:
            own.kill()


@posix_only
def test_the_app_is_asked_to_end_before_it_is_ended_by_force(check):
    # Otherwise it could be cut off while it writes a file. The log is shown only when a check has failed.
    assert "stand-in was asked to end" in check("one record less").output


@posix_only
def test_an_app_that_ignores_every_request_is_ended_all_the_same(check, monkeypatch):
    monkeypatch.setattr(check_routes, "_PATIENCE", 0.2)
    result = check("ignores every request to end")
    assert (result.code, result.starts) == (0, 2), result.output


def wait_for(look, seconds: float = 20.0):
    """What ``look`` finds, as soon as it finds something."""
    limit = time.monotonic() + seconds
    while not (found := look()):
        assert time.monotonic() < limit, "nothing came"
        time.sleep(0.05)
    return found


def as_program(code: str, temporary: Path, cwd: Path | None = None) -> subprocess.Popen:
    """Run the check in a process of its own, for the cases that end the whole process."""
    head = f"import sys, time; sys.path[:0] = [{str(ROOT)!r}, {str(ROOT / 'tests')!r}]\n"
    head += "import test_desktop_check_routes as this\nfrom desktop import check_routes\n"
    environ = {name: value for name, value in os.environ.items() if name.lower() != "no_proxy"}
    # The app is on this computer. A proxy that the person needs for the internet must not be asked for it.
    environ.update(TMPDIR=str(temporary), http_proxy="http://127.0.0.1:9")
    return Process(
        [sys.executable, "-c", head + code], env=environ, cwd=cwd, text=True,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )


def is_running(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def test_it_takes_three_minutes_at_most():
    """The rest is for the clean-up, and a cancelled step of GitHub has 10 seconds for it."""
    assert check_routes._SECONDS + check_routes._RESERVE <= 180
    assert 2 * check_routes._PATIENCE < 10 < check_routes._RESERVE


@posix_only
def test_an_answer_of_the_source_tree_that_never_comes_ends_the_check(program, bundle, temporary):
    code = f"""
class Hangs(this.SmallTree):
    def client(self, workspace):
        return lambda path: time.sleep(60)

check_routes._RESERVE = 0.5
command, packed = [sys.executable, {str(program)!r}, "none"], this.Path({str(bundle.parent / "PRII-AGUAYLUZ")!r})
sys.exit(check_routes._Run(command, packed, Hangs(), seconds=3.0).run())
"""
    process = as_program(code, temporary)
    output, _ = process.communicate(timeout=30)
    assert process.returncode == 1
    assert "FAIL  time limit: not finished after" in output and "stand-in started as operator" in output
    assert not is_running(int(re.search(r"process (\d+)", output)[1]))


@pytest.fixture
def cancelled(program, bundle, temporary):
    """Run the workflow's own step on a stand-in, with the small tree as the source tree, and ask the step to end. Only
    the step, as GitHub does: whatever it has started is its own affair."""
    checks, apps = [], []

    def run(defect: str, name: str, after: str = "") -> tuple[int, str]:
        packaged(program, bundle, defect)
        dist = bundle.parents[1]
        if sys.platform == "darwin":  # there the step looks into the .app
            (dist / "PRII-AGUAYLUZ.app" / "Contents").mkdir(parents=True)
            (dist / "PRII-AGUAYLUZ.app" / "Contents" / "MacOS").symlink_to(bundle.parent)
        code = f"check_routes._Repository = this.SmallTree\n{step(CHECK)['run']}"
        process = as_program(code, temporary, cwd=dist.parent)
        checks.append(process)
        lock = wait_for(lambda: [*temporary.glob("*/settings/AguaYLuz/.running")])[0]
        apps.append(json.loads(wait_for(lambda: lock.read_text(encoding="utf-8")))["pid"])
        while after and after not in process.stdout.readline():
            assert process.poll() is None, f"it ended before it came to {after}"
        time.sleep(0.2)
        process.send_signal(getattr(signal, name))
        while process.poll() is None:
            process.terminate()  # GitHub's second request must not interrupt the clean-up
            time.sleep(0.01)
        return process.returncode, process.communicate()[1]

    yield run
    for process in checks:
        process.kill()  # does nothing unless the test has failed
    left = [app for app in apps if is_running(app)]
    for app in left:
        os.kill(app, signal.SIGKILL)
    assert not left, "the app was left running"


@posix_only
@pytest.mark.parametrize("name", ["SIGINT", "SIGTERM", "SIGHUP"])
def test_a_cancelled_step_stops_the_app_and_cleans_up(cancelled, name):
    code, problem = cancelled("never answers", name)
    assert code == 1 and "ended from outside" in problem, problem


@posix_only
def test_a_step_that_is_cancelled_while_it_waits_for_the_app_to_end_still_ends_it(cancelled):
    code, problem = cancelled("ignores every request to end", "SIGINT", after=f"{BROWSER}: ")
    assert code == 1 and "ended from outside" in problem, problem


@posix_only
def test_a_request_to_end_is_heard_while_the_source_tree_answers(program, bundle, temporary, tmp_path):
    """The test client can turn every exception into an answer, also the one that ends the program."""
    pytest.importorskip("fastapi.testclient")
    asked = tmp_path / "asked"
    process = as_program(f"""
from fastapi import FastAPI
app = FastAPI()

@app.get("/{{path:path}}")
def slow(path: str) -> dict:
    this.Path({str(asked)!r}).touch()
    time.sleep(2)
    return {{}}

class Slow(this.SmallTree):
    def client(self, workspace):
        return check_routes._in_process(app)

check_routes._Repository = Slow
sys.exit(check_routes.main(["--exe", {str(packaged(program, bundle, "none"))!r}]))
""", temporary)
    wait_for(asked.exists)
    process.terminate()
    output, problem = process.communicate(timeout=30)
    assert process.returncode == 1 and "ended from outside" in problem, output + problem


@pytest.mark.parametrize("number", check_routes._REQUESTS, ids=lambda number: number.name)
def test_a_request_to_end_waits_for_what_must_be_finished(handlers, number):
    check_routes._end_through_the_clean_up()
    finished = False
    with pytest.raises(SystemExit, match="ended from outside"), check_routes._undisturbed():
        signal.raise_signal(number)
        finished = True
    assert finished


@posix_only
def test_a_check_under_nohup_outlives_its_terminal(handlers):
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    check_routes._end_through_the_clean_up()
    assert signal.getsignal(signal.SIGHUP) is signal.SIG_IGN
    with check_routes._undisturbed():  # the app is started in such a block and takes it over
        assert signal.getsignal(signal.SIGHUP) is signal.SIG_IGN


# ── The command line, with an executable file laid out as PyInstaller does ────


def packaged(program: Path, bundle: Path, defect: str) -> Path:
    executable = bundle.parent / "PRII-AGUAYLUZ"
    executable.write_text(f'#!/bin/sh\n# {MODULES}\nexec "{PYTHON}" "{program}" "{defect}" "$@"\n', encoding="utf-8")
    executable.chmod(0o755)
    return executable


@pytest.fixture
def handlers() -> Iterator[None]:
    """The check decides how its process ends. Here that is the process of the tests, which gets its own way back."""
    signals = [getattr(signal, name) for name in ("SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK") if hasattr(signal, name)]
    before = [(number, signal.getsignal(number)) for number in signals]
    yield
    for number, handler in before:
        signal.signal(number, handler)


@pytest.fixture
def main(temporary, handlers, monkeypatch, capsys):
    monkeypatch.setattr(check_routes, "_Repository", SmallTree)
    return lambda *arguments: (check_routes.main(arguments), capsys.readouterr().out)


@posix_only
def test_the_command_checks_an_executable_file(main, program, bundle):
    executable = packaged(program, bundle, "none")
    code, output = main("--exe", str(executable))
    assert code == 0 and "0 failed" in output, output
    shutil.rmtree(bundle / "data")
    code, output = main("--exe", str(executable))
    assert code == 1 and "FAIL  packed data: 1 of 1 files" in output, output


@posix_only
def test_a_file_that_cannot_be_started_is_a_failure(main, bundle):
    executable = bundle.parent / "PRII-AGUAYLUZ"
    executable.write_text("not a program", encoding="utf-8")
    code, output = main("--exe", str(executable))
    assert code == 1 and f"FAIL  {START}: the program cannot be started" in output, output


def test_a_missing_file_is_a_wrong_call(main, tmp_path):
    with pytest.raises(SystemExit) as end:
        main("--exe", str(tmp_path / "nothing"))
    assert end.value.code == 2


@posix_only
def test_an_app_that_was_just_started_is_not_forgotten(main, program, bundle, monkeypatch):
    """A request to end can come when the app runs already, but its process is not noted yet."""
    apps = []

    class Interrupted(Process):
        def __init__(self, command, **options):
            super().__init__(command, **options)
            if "--operator" in command:
                apps.append(self.pid)
                os.kill(os.getpid(), signal.SIGTERM)
                time.sleep(0.1)

    monkeypatch.setattr(subprocess, "Popen", Interrupted)
    with pytest.raises(SystemExit, match="ended from outside"):
        main("--exe", str(packaged(program, bundle, "none")))
    (app,) = apps
    if is_running(app):
        os.kill(app, signal.SIGKILL)
        pytest.fail("the app was left running")


@posix_only
def test_a_request_to_end_does_not_interrupt_the_clean_up(main, program, bundle, monkeypatch):
    def interrupted(folder: Path, remove=shutil.rmtree) -> None:
        os.kill(os.getpid(), signal.SIGTERM)
        time.sleep(0.1)
        remove(folder)

    monkeypatch.setattr(shutil, "rmtree", interrupted)
    with pytest.raises(SystemExit, match="ended from outside"):
        main("--exe", str(packaged(program, bundle, "none")))


# ── The two steps of the workflow ─────────────────────────────────────────────

WORKFLOW = ROOT / ".github" / "workflows" / "desktop-build.yml"
DEFECTS, CHECK = "The route check finds a defective app", "Check the data routes of the packaged app"


def steps() -> list[dict]:
    (job,) = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))["jobs"].values()
    return job["steps"]


def step(name: str) -> dict:
    (found,) = [step for step in steps() if step.get("name") == name]
    return found


def test_every_uploaded_app_was_checked_after_it_was_built():
    order = steps()
    (build,) = [index for index, step in enumerate(order) if "--distpath dist-desktop" in step.get("run", "")]
    (upload,) = [index for index, step in enumerate(order) if "dist-desktop" in step.get("with", {}).get("path", "")]
    assert build < order.index(step(CHECK)) < upload
    for name in (DEFECTS, CHECK):
        assert not {"if", "continue-on-error"} & step(name).keys(), f"{name!r} can be left out, or fail without effect"


def test_these_tests_leave_nothing_in_the_checkout_that_would_be_packed():
    """The app is built from it afterwards, with all of src/. Python would write its bytecode there."""
    assert step(DEFECTS)["env"]["PYTHONDONTWRITEBYTECODE"] == "1"


@pytest.mark.parametrize("system, program_path", [
    ("linux", "dist-desktop/PRII-AGUAYLUZ/PRII-AGUAYLUZ"),
    ("darwin", "dist-desktop/PRII-AGUAYLUZ.app/Contents/MacOS/PRII-AGUAYLUZ"),
    ("win32", "dist-desktop/PRII-AGUAYLUZ/PRII-AGUAYLUZ.exe"),
])
def test_the_step_checks_the_program_of_its_system_and_passes_the_result_on(
    monkeypatch, tmp_path, system, program_path
):
    calls = []
    monkeypatch.setattr(check_routes, "main", lambda arguments: calls.append(arguments) or 3)
    monkeypatch.setattr(sys, "platform", system)
    monkeypatch.setattr(sys, "path", [*sys.path])
    monkeypatch.chdir(tmp_path)
    with pytest.raises(SystemExit) as end:
        exec(step(CHECK)["run"], {})
    assert end.value.code == 3
    ((option, path),) = calls
    assert (option, Path(path).as_posix()) == ("--exe", program_path)
    assert sys.path[0] == os.getcwd(), "GitHub keeps the text of a step outside of the checkout, and Python looks there"


# ── Nothing of the person's own is used ───────────────────────────────────────


@pytest.fixture
def folder(temporary):
    folder = check_routes._Folder()
    yield folder
    folder.remove()


def test_the_settings_of_the_person_do_not_reach_the_app(temporary, monkeypatch):
    secrets = [option["env"] for option in config.LAUNCHPAD["options"]]
    names = ["API_SECRET_KEY", "PRII_ACCESS_MODE", "PRII_LAUNCHPAD_MANAGED", config.DATA_ENV_VAR, "XDG_DATA_HOME", *secrets]
    for name in (*names, "SENTRY_DSN", "NO_PROXY", "no_proxy"):
        monkeypatch.setenv(name, "mine")
    folder = check_routes._Folder()
    try:
        assert "mine" not in folder.environ.values()
        for name in ("XDG_CONFIG_HOME", "LOCALAPPDATA", "HOME", "USERPROFILE", "BROWSER"):
            assert Path(folder.environ[name]).is_relative_to(folder.root)
    finally:
        folder.remove()


def test_an_app_behind_a_proxy_reaches_itself(check, monkeypatch):
    for name in ("no_proxy", "NO_PROXY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("http_proxy", "http://127.0.0.1:9")  # nobody answers there
    result = check()
    assert (result.code, result.failed) == (0, []), result.output


@posix_only
@pytest.mark.parametrize("content, mode", [
    ('#!/bin/sh\necho "$1" > "${0%/*}/opened.txt"\n', 0o644),
    ('#!/bin/sh\necho "$1" > "${0%/*}/opened.txt"\nexit 1\n', 0o755),
    ("#!/bin/sh\n", 0o755),
], ids=["not executable", "fails", "writes nothing"])
def test_no_app_is_started_when_it_would_open_the_real_browser(check, monkeypatch, content, mode):
    """The first case is also what happens in a temporary folder that is mounted noexec."""

    def browser(folder: check_routes._Folder) -> Path:
        write(folder.root, {"browser": content})
        (folder.root / "browser").chmod(mode)
        return folder.root / "browser"

    monkeypatch.setattr(check_routes._Folder, "_browser", browser)
    result = check()
    assert (result.code, result.failed, result.starts) == (1, ["browser in place of the real one"], 0), result.output
    assert "refused" in result.output


@pytest.mark.parametrize("system", ["linux", "darwin", "win32"])
def test_the_pinned_runtime_keeps_its_settings_in_the_temporary_folder(folder, system):
    setup_center = pytest.importorskip("prii_desktop.setup_center")
    with check_routes._environment(folder.environ):
        repository = check_routes._Repository()
        assert repository.state_folder().resolve().is_relative_to(folder.root)
        assert setup_center.application_support_dir(repository.config, platform=system).is_relative_to(folder.root)


@pytest.mark.parametrize("system, separator, browser", [
    ("linux", ":", "/tmp/routes/browser"),
    ("darwin", ":", "/private/var/folders/x/routes/browser"),
    ("win32", ";", "C:\\Users\\Some One\\Temp\\routes\\browser.cmd"),
])
def test_python_tries_the_program_named_by_browser_first(monkeypatch, system, separator, browser):
    """Read from Python's own module: the packaged app opens the browser with it on every system."""
    monkeypatch.setattr(sys, "platform", system)
    monkeypatch.setattr(os, "pathsep", separator)
    monkeypatch.setattr(shutil, "which", lambda name, **_: name)
    monkeypatch.setenv("BROWSER", browser)
    monkeypatch.setenv("TERM", "xterm")  # so that Linux knows other browsers, too: the ones for a terminal
    monkeypatch.delenv("DISPLAY", raising=False)
    monkeypatch.delenv("WAYLAND_DISPLAY", raising=False)
    spec = importlib.util.spec_from_file_location("webbrowser_of_another_system", webbrowser.__file__)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.register_standard_browsers()
    first = module.get(module._tryorder[0])
    assert len(module._tryorder) > 1, "no other browser is known, so the order says nothing"
    assert (type(first).__name__, first.name, first.args) == ("GenericBrowser", browser, ["%s"])


# ── Small rules ───────────────────────────────────────────────────────────────


@pytest.mark.parametrize("address, own", [
    ("http://127.0.0.1:5000", True),
    ("http://[::1]:5000", True),
    ("http://127.0.0.1", False),
    ("http://127.0.0.1:port", False),
    ("https://127.0.0.1:5000", False),
    ("http://192.168.1.5:5000", False),
    ("http://localhost:5000", False),  # a name can lead anywhere
    ("http://127.0.0.1:5000@192.0.2.1:80", False),
    (None, False),
])
def test_only_a_loopback_address_with_a_port_is_asked(address, own):
    assert check_routes._on_this_computer(address) is own


@pytest.mark.parametrize("ours, theirs, wrong", [
    ({"at": "2026-12-01"}, {"at": "2026-12-02"}, []),
    ({"at": "2026-12-01T08:00:00+00:00"}, {"at": "2026-12-01T08:00:01Z"}, []),
    ({"at": "2026-12-01"}, {"at": "yesterday"}, ["at"]),
    ({"at": "2026-12-01"}, {}, ["at"]),
    ({"path": "a/b"}, {"path": "/x/a/b"}, []),
    ({"path": "a/b"}, {"path": None}, ["path"]),
    ({"list": [{"path": "a"}, {"title": "a"}]}, {"list": [{"path": "b"}, {"title": "b"}]}, ["list[1].title"]),
    ({"age_days": 3, "max_age_days": 10}, {"age_days": 4, "max_age_days": 7}, ["age_days", "max_age_days"]),
    ({"age_days": 3}, {"age_days": None}, ["age_days"]),
    ({"count": 1}, {"count": True}, ["count"]),
    ({"list": [1, 2]}, {"list": [1]}, ["list"]),
])
def test_only_times_and_paths_may_differ(ours, theirs, wrong):
    differences = check_routes._differences(ours, theirs)
    assert [entry[0] for entry in differences if not check_routes._time_or_path(*entry)] == wrong
