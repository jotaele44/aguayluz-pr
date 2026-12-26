"""Compare a packaged app with the source tree.

    python desktop/check_routes.py --exe dist-desktop/PRII-AGUAYLUZ/PRII-AGUAYLUZ

``--smoke`` asks a packaged app for ``/livez`` only. A data route that fails once the app is frozen, or that
answers 200 with an empty list, went unnoticed. This check starts the app on a user folder of its own and asks the
app and the source tree for every document that the map draws from. It also compares the packed data and the packed
interface file by file, saves a map layout as the Operator and tries the same as a Guest.

It needs the checkout that the app was built from, with the built dashboard, the pinned ``prii-desktop``, the
backend's requirements and ``httpx``. CI runs it on all three systems against the bundle that is uploaded
(``.github/workflows/desktop-build.yml``).

The setup screen is not opened. The code with which it fills a new user's workspace runs here from the source tree;
of the packed copy only its presence is checked.

Known to be wrong in a packaged app and not asked here, because the map does not use them: ``summary``, ``sources``
and ``river-rise`` of ``/hydromet``, ``summary``, ``entities`` and ``integrity`` of ``/environmental-exposure``,
``/cave-karst/summary`` and ``/water-use/estimates``. They look for ``config/`` and ``schemas/`` below
``aguayluz.REPO_ROOT``, which is one folder too high there.
"""

from __future__ import annotations

import argparse
import contextlib
import filecmp
import http.client
import ipaddress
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
import urllib.error
import urllib.parse
import urllib.request
import warnings
import webbrowser
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]

# 180 seconds in all: the checks may use the first part, stopping the app and removing the folder the rest.
_SECONDS = 160.0
_RESERVE = 20.0
# With an app that was asked to end, twice, before it is ended by force. GitHub gives a cancelled step 10 seconds.
_PATIENCE = 4.0
_BROWSER_SECONDS = 10.0  # for the app to open it, counted from the check

# Settings of the person who runs this. They would change the answers (a key) or call somebody (a webhook).
_KEPT_OUT = (
    "PRII_", "AGUAYLUZ_", "XDG_", "API_SECRET_KEY", "ANTHROPIC_API_KEY", "SLACK_WEBHOOK_URL", "NTFY_TOPIC",
    "SENTRY_DSN", "NO_PROXY",
)


@dataclass(frozen=True)
class _Document:
    """A document of the map and the lists in it that hold its records."""

    path: str
    lists: tuple[str, ...] = ("features",)
    refreshed: bool = False  # collected from outside every day, so it may honestly be empty
    times_and_paths_may_differ: bool = False


_DOCUMENTS = (
    _Document("/gis-workspace/manifest", ("layers",), times_and_paths_may_differ=True),
    _Document("/gis/catalog", ("layers",)),
    _Document("/municipios.geojson"),
    _Document("/barrios.geojson"),
    _Document("/assets.geojson"),
    _Document("/alerts.geojson", refreshed=True),
    _Document("/events", ("items",), refreshed=True),
    _Document("/municipios/event_density", ("by_geoid",), refreshed=True),
    _Document("/hydromet/gauges.geojson", refreshed=True),
    _Document("/hydromet/rainfall", ("items",), refreshed=True),
    _Document("/drought/summary", ("municipios",)),
    _Document("/drought/footprint.geojson"),
    _Document("/hydro/stream-tiles", ("tiles", "wetland_tiles")),
    _Document("/hydro/aquifers.geojson"),
    _Document("/hydro/geo/waterbodies.geojson"),
    _Document("/hydro/geo/watersheds.geojson"),
)
_POINT_TYPES = (
    "well", "spring", "gauge", "reservoir", "waterfall", "dam", "intake", "treatment_plant", "wastewater_plant",
    "pump_station", "tank", "water_system",
)

# The repository holds no drought data. Without any, both sides answer with an empty list, and that proves nothing.
_SAMPLES: dict[str, dict[str, Any]] = {
    "drought_conditions.jsonl": {"site_no": "72079", "asset_name": "Lajas", "observed_date": "2026-10-13", "value": 3},
    "drought_usdm_footprint.json": {
        "map_date": "2026-10-13",
        "retrieved_at": "2026-10-15T20:00:00Z",
        "footprint": {
            "type": "FeatureCollection",
            "features": [{
                "type": "Feature",
                "properties": {"category": "D3"},
                "geometry": {"type": "Polygon", "coordinates": [[[-67, 18], [-66, 18], [-66, 19], [-67, 18]]]},
            }],
        },
    },
}

_PREFERENCES = "/gis-workspace/preferences"
_LAYOUT = {
    "version": 1,
    "mode": "hydrology",
    "favourites": ["watersheds"],
    # Not plain ASCII, on purpose: a wrong text encoding shows here first.
    "views": [{"id": "route-check", "name": "Río Grande de Loíza"}],
}

_SESSION_MODE = re.compile(r'__PRII_SESSION__\s*=[^;]*?\bmode:\s*"(\w*)"')
_PAGE_SCRIPT = re.compile(r'<script[^>]*\bsrc="([^"]+\.js)"')
_TIME = re.compile(r"\d{4}-\d\d-\d\d([T ]\d\d:\d\d.*)?")


class _Wrong(Exception):
    """One check failed; the others can still run."""


class _Differs(_Wrong):
    """The two answers are not the same, but both are complete."""


class _Stop(Exception):
    """Nothing more can be checked."""


_ABSENT = object()  # in place of a value that only one of two objects has


@dataclass(frozen=True)
class _Answer:
    status: int
    kind: str  # the content type without its parameters
    body: bytes


# ── The two sides ─────────────────────────────────────────────────────────────


class _Repository:
    """The source tree's side. The tests use a small one with the same methods."""

    def __init__(self) -> None:
        sys.path[:0] = [str(REPO_ROOT), str(REPO_ROOT / "src")]
        from prii_desktop import DesktopConfig

        from desktop import config

        self.config = DesktopConfig.from_module(config)

    def state_folder(self) -> Path:
        """Where an app started with this process's environment keeps its settings."""
        from prii_desktop.setup_center import application_support_dir

        return application_support_dir(self.config)

    def fill(self, workspace: Path) -> None:
        """Do what the setup screen does when a person chooses this workspace."""
        from prii_desktop.setup_center import configure

        configure(self.config, workspace)

    def interface(self) -> Path:
        """The built dashboard, which the app is packed with."""
        return Path(self.config.dist_dir)

    def setup_module(self) -> str:
        """The code with which the setup screen fills a new user's workspace."""
        return self.config.setup_action.partition(":")[0]

    @staticmethod
    def documents() -> list[_Document]:
        documents = list(_DOCUMENTS)
        for kind in ("streams", "wetlands"):
            tiles = sorted((REPO_ROOT / "data" / "geo" / kind).glob("*.geojson"))
            documents += [_Document(f"/hydro/geo/{kind}-{tile.stem}.geojson") for tile in tiles]
        return documents + [_Document(f"/hydro/points.geojson?type={kind}") for kind in _POINT_TYPES]

    def client(self, workspace: Path) -> Callable[[str], _Answer]:
        """The backend of the source tree, answering inside this process from the same workspace."""
        from server.backend import main
        from server.backend.app import app

        if workspace / "data" != main.DATA:
            raise _Stop(f"the source tree reads {main.DATA}, not the temporary workspace")
        return _in_process(app)


def _in_process(app: Any) -> Callable[[str], _Answer]:
    """Ask a web application inside this process."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # the test client warns about its own use of httpx
        from starlette.testclient import TestClient
    # Not raise_server_exceptions=False: it answers 500 for every exception, also for the one that ends this program.
    client = TestClient(app)

    def ask(path: str) -> _Answer:
        try:
            answer = client.get(path, headers={"Accept": "application/json"})
        except Exception as problem:
            raise _Wrong(f"the source tree fails ({problem!r})") from None
        return _Answer(answer.status_code, answer.headers.get("content-type", "").split(";")[0], answer.content)

    return ask


class _Folder:
    """The temporary folder in place of the user's own: settings, home, workspace, browser and the app's log."""

    def __init__(self) -> None:
        # resolve(): it can be a link (macOS) or a short name (Windows), and paths are compared later.
        self.root = Path(tempfile.mkdtemp(prefix="aguayluz-routes-")).resolve()
        self.workspace = self.root / "workspace"
        self.log = self.root / "app.log"
        self.opened = self.root / "opened.txt"
        settings, home = self.root / "settings", self.root / "home"
        settings.mkdir()
        home.mkdir()
        self.environ = {name: value for name, value in os.environ.items() if not name.upper().startswith(_KEPT_OUT)}
        # The settings folder comes from the first on Linux, the second on Windows and the third on macOS.
        self.environ.update(XDG_CONFIG_HOME=str(settings), LOCALAPPDATA=str(settings), HOME=str(home))
        self.environ.update(USERPROFILE=str(home), BROWSER=str(self._browser()))
        # The app asks itself whether it is ready. A proxy, which the person may need for the internet, cannot answer.
        self.environ.update(no_proxy="127.0.0.1")

    def _browser(self) -> Path:
        """A program that only writes down the address it is given.

        Python's ``webbrowser`` puts the program named by ``BROWSER`` first on every system. It goes on to the
        real browser when that program is missing or does not end with exit code 0.
        """
        if os.name == "nt":
            # The file comes before ``echo``: after it, cmd would take the last digit of the port for a file number.
            program = self.root / "browser.cmd"
            program.write_text(f'@echo off\n>"%~dp0{self.opened.name}" echo %*\nexit /b 0\n', encoding="ascii")
        else:
            program = self.root / "browser"
            program.write_text(f'#!/bin/sh\necho "$1" > "${{0%/*}}/{self.opened.name}"\n', encoding="ascii")
            program.chmod(0o755)
        return program

    def remove(self) -> str:
        for pause in (0.1, 0.5, 1.0, 2.0, 0.0):
            try:
                shutil.rmtree(self.root)
                return "removed"
            except OSError as problem:
                reason = problem
            time.sleep(pause)  # Windows keeps a file for a moment after the program that used it has ended
        raise _Wrong(f"{self.root} could not be removed ({reason})")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect could lead away from this computer."""

    def redirect_request(self, *_: Any) -> None:
        return None


_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect)


class _App:
    """One start of the packaged app. Its process is the only one that this check ever stops."""

    def __init__(self, command: Sequence[str], mode: str, folder: _Folder, end: float) -> None:
        self.command = [*command, "--browser", f"--{mode}"]
        self.mode, self.folder, self.end = mode, folder, end
        self.base = ""
        self.process: subprocess.Popen[bytes] | None = None

    def time_left(self) -> float:
        """Seconds that may still be waited; there are none for an app that has ended."""
        code = self.process.poll() if self.process else None
        if code is not None:
            raise _Stop(f"the app ended by itself with exit code {code}")
        left = self.end - time.monotonic()
        if left <= 0:
            raise _Stop("the time limit is over")
        return left

    def start(self, lock: Path) -> str:
        """Start the app, learn its address from the lock file and wait until it answers there."""
        started = time.monotonic()
        try:
            # Undisturbed, because nobody would stop an app that runs already but is not noted yet.
            with _undisturbed(), self.folder.log.open("ab") as log:
                self.process = subprocess.Popen(
                    self.command, cwd=self.folder.root, env=self.folder.environ,
                    stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                )
        except OSError as problem:
            raise _Stop(f"the program cannot be started ({problem})") from None
        record = None
        while record is None:
            self.time_left()
            with contextlib.suppress(OSError, ValueError):  # not written yet, or only half of it
                record = json.loads(lock.read_text(encoding="utf-8"))
            time.sleep(0.05)
        base, pid, mode = record.get("base"), record.get("pid"), record.get("mode")
        # Whatever answers at another address may be the user's own app: send nothing there.
        if not _on_this_computer(base):
            raise _Stop(f"the lock file names the address {base}, which is not a loopback address")
        if pid != self.process.pid:
            raise _Stop(f"the lock file names process {pid}, but process {self.process.pid} was started")
        if mode != self.mode:
            raise _Stop(f"the lock file says the mode is {mode}")
        self.base = base
        while True:
            with contextlib.suppress(_Wrong):
                if self.ask("/livez").status == 200:
                    return f"ready after {time.monotonic() - started:.1f} s at {base}, process {pid}"
            time.sleep(0.05)

    def ask(self, path: str, body: bytes | None = None, accept: str = "application/json") -> _Answer:
        headers = {"Accept": accept} if body is None else {"Accept": accept, "Content-Type": "application/json"}
        request = urllib.request.Request(self.base + path, data=body, headers=headers)
        try:
            with _OPENER.open(request, timeout=min(60.0, self.time_left())) as answer:
                return _Answer(answer.status, answer.headers.get_content_type(), answer.read())
        except urllib.error.HTTPError as answer:
            with answer:
                return _Answer(answer.code, answer.headers.get_content_type(), answer.read())
        except (OSError, http.client.HTTPException) as problem:
            self.time_left()
            raise _Wrong(f"no answer ({problem})") from None

    def stop(self) -> None:
        if self.process is None:
            return
        try:
            if os.name != "nt":  # Windows has no way to ask a program without a console
                for request in (signal.SIGINT, signal.SIGTERM):
                    self.process.send_signal(request)
                    with contextlib.suppress(subprocess.TimeoutExpired):
                        self.process.wait(_PATIENCE)
        finally:  # this program can be asked to end while it waits
            self.process.kill()  # does nothing to a program that has ended
            self.process.wait()


def _on_this_computer(address: Any) -> bool:
    try:
        parts = urllib.parse.urlsplit(address)
        return parts.scheme == "http" and bool(parts.port) and ipaddress.ip_address(parts.hostname or "").is_loopback
    except (TypeError, ValueError, AttributeError):  # no text, a host name, or a port that is no number
        return False


# ── What is compared ──────────────────────────────────────────────────────────


def _parsed(answer: _Answer, side: str) -> dict[str, Any]:
    if answer.status != 200:
        raise _Wrong(f"{side} answers {answer.status}: {answer.body[:200].decode('utf-8', 'replace')}")
    if answer.kind not in ("application/json", "application/geo+json"):
        # The packaged app answers an address it does not know with 200 and its start page.
        raise _Wrong(f"{side} answers with {answer.kind} and not with JSON")
    try:
        value = json.loads(answer.body)
    except ValueError as problem:
        raise _Wrong(f"{side} answers with damaged JSON ({problem})") from None
    if not isinstance(value, dict):
        raise _Wrong(f"{side} answers with a {type(value).__name__} and not with an object")
    return value


def _count(value: dict[str, Any], name: str, side: str) -> int:
    records = value.get(name)
    if not isinstance(records, (list, dict)):
        raise _Wrong(f"{side} answers without {name}")
    return len(records)


def _compare(document: _Document, packaged: _Answer, source: _Answer) -> str:
    """What both answers hold, in a few words. Raises when the packaged app does not say what the source tree says."""
    theirs, ours = _parsed(source, "the source tree"), _parsed(packaged, "the packaged app")
    found = []
    for name in document.lists:
        expected, count = _count(theirs, name, "the source tree"), _count(ours, name, "the packaged app")
        if expected and not count:
            raise _Wrong(f"no {name}, but the source tree has {expected:,}")
        if not expected and not document.refreshed:
            raise _Wrong(f"no {name} in the source tree either, so nothing was compared")
        if count != expected:
            raise _Differs(f"{count:,} {name}, but the source tree has {expected:,}")
        found.append(f"{count:,} {name}")
    differences = [] if packaged.body == source.body else list(_differences(ours, theirs))
    wrong = [entry for entry in differences if not (document.times_and_paths_may_differ and _time_or_path(*entry))]
    if wrong:
        place, here, there = wrong[0]
        more = f" (and {len(wrong) - 1:,} more differences)" if len(wrong) > 1 else ""
        raise _Differs(f"{place} is {_short(here)}, but {_short(there)} in the source tree{more}")
    exempt = f", apart from {len(differences):,} times or paths" if differences else ""
    return f"{', '.join(found)}, the same as in the source tree{exempt}"


def _differences(ours: Any, theirs: Any, place: str = "") -> Iterator[tuple[str, Any, Any]]:
    if isinstance(ours, dict) and isinstance(theirs, dict):
        for name in sorted(ours.keys() | theirs.keys()):
            inside = f"{place}.{name}" if place else name
            yield from _differences(ours.get(name, _ABSENT), theirs.get(name, _ABSENT), inside)
    elif isinstance(ours, list) and isinstance(theirs, list) and len(ours) == len(theirs):
        for index, (here, there) in enumerate(zip(ours, theirs, strict=True)):
            yield from _differences(here, there, f"{place}[{index}]")
    elif type(ours) is not type(theirs) or ours != theirs:
        yield place, ours, theirs


def _time_or_path(place: str, ours: Any, theirs: Any) -> bool:
    """Whether both sides have a time here, or both a path. One that only one side has does not count."""
    if not (isinstance(ours, str) and isinstance(theirs, str)):
        return False
    return place.rpartition(".")[2] == "path" or bool(_TIME.fullmatch(ours) and _TIME.fullmatch(theirs))


def _short(value: Any) -> str:
    text = "absent" if value is _ABSENT else repr(value)
    return text if len(text) <= 80 else f"{text[:77]}..."


# ── The run ───────────────────────────────────────────────────────────────────


class _Run:
    """One run: a temporary folder, one started app at a time, and one printed line for each check."""

    def __init__(self, command: Sequence[str], program: Path, repository: Any, seconds: float = _SECONDS) -> None:
        self.command, self.program, self.repository = command, program, repository
        self.bundle = _packed_files(program)
        self.folder = _Folder()
        self.started = time.monotonic()
        self.end = self.started + seconds
        self.app: _App | None = None
        self.source: Callable[[str], _Answer]
        self.passed = self.failed = 0

    def check(self, name: str, test: Callable[..., str], *arguments: Any) -> None:
        """Run one check. It returns what it found, or raises ``_Wrong`` or ``_Stop``."""
        try:
            found = test(*arguments)
        except (_Wrong, _Stop) as problem:
            self.fail(name, problem)
            if isinstance(problem, _Stop):
                raise
        else:
            self.passed += 1
            print(f"ok    {name}: {found}", flush=True)

    def fail(self, name: str, problem: object) -> None:
        self.failed += 1
        print(f"FAIL  {name}: {problem}", flush=True)

    def run(self) -> int:
        """Do all checks, clean up whatever happens, and return the exit code: 0 only when all were done and passed."""
        timer = threading.Timer(self.end + _RESERVE - time.monotonic(), self.give_up)
        timer.daemon = True
        timer.start()
        complete = False
        try:
            with contextlib.suppress(_Stop), _environment(self.folder.environ):
                self.everything()
                complete = True
        finally:
            with _undisturbed():
                timer.cancel()
                log = self.log_tail()
                self.check("temporary folder", self.folder.remove)
                if self.failed or not complete:
                    print(log)
        print(f"\n{self.passed} checks passed, {self.failed} failed, {time.monotonic() - self.started:.1f} s")
        return 0 if complete and not self.failed else 1

    def give_up(self) -> None:
        """An answer of the source tree is made inside this process, and nothing else can interrupt it."""
        try:
            self.fail("time limit", f"not finished after {time.monotonic() - self.started:.0f} s")
            if self.app is not None and self.app.process is not None:
                self.app.process.kill()
                self.app.process.wait(_PATIENCE)
            print(self.log_tail(), flush=True)
            shutil.rmtree(self.folder.root, ignore_errors=True)
        finally:
            os._exit(1)

    def everything(self) -> None:
        self.check("settings folder", self.settings)
        self.check("browser in place of the real one", self.other_browser)
        self.repository.fill(self.folder.workspace)
        # Nothing further down would miss a file of these. Both sides read the workspace that was filled from the source
        # tree, not the packed data, and a browser loads most of the interface only when a page needs it.
        self.check("packed data", self.packed, self.folder.workspace / "data", "data")
        self.check("packed interface", self.packed, self.repository.interface(), "dashboard/dist")
        self.check("packed setup code", self.setup_code)
        self.check("drought samples", self.add_samples)
        self.check("source tree", self.source_tree)
        with self.start("operator") as app:
            for document in self.repository.documents():
                self.check(document.path, self.document, app, document)
            self.check("preferences, first look", self.nothing_saved, app)
            self.check("preferences, saved by the Operator", self.save, app)
            self.check("/map as Operator", self.page, app)
            self.check("system browser", self.browser, app)
        with self.start("guest") as app:
            self.check("preferences, refused to a Guest", self.refuse, app)
            self.check("/map as Guest", self.page, app)

    def settings(self) -> str:
        """Nothing is written and nothing is started before this has passed."""
        state = self.repository.state_folder().resolve()
        if not state.is_relative_to(self.folder.root):
            raise _Stop(f"refused, the app would keep its settings in {state} and not in the temporary folder")
        return "inside the temporary folder"

    def other_browser(self) -> str:
        """Try it as the app's Python will, which goes on to the real browser when this one does not run. That happens
        where no program may be started from the temporary folder."""
        program = self.folder.environ["BROWSER"]
        if not webbrowser.GenericBrowser(program).open("probe") or not self.folder.opened.exists():
            raise _Stop(f"refused, {program} does not run, so the app would open the real browser")
        self.folder.opened.unlink()
        return "runs"

    @contextlib.contextmanager
    def start(self, mode: str) -> Iterator[_App]:
        app = _App(self.command, mode, self.folder, self.end)
        lock = self.repository.state_folder() / ".running"
        lock.unlink(missing_ok=True)  # an app that was ended the hard way leaves it behind
        self.app = app
        try:
            self.check(f"start as {mode.capitalize()}", app.start, lock)
            yield app
        finally:
            app.stop()

    def packed(self, folder: Path, name: str) -> str:
        """Compare a folder of the source tree with the one that was packed under this name."""
        if self.bundle is None:
            raise _Wrong("the folder with the packed files was not found beside the program")
        files = [file.relative_to(folder) for file in sorted(folder.rglob("*")) if file.is_file()]
        if not files:
            raise _Wrong(f"the source tree has no files in {folder}, so nothing can be compared")
        wrong = []
        for file in files:
            packed = self.bundle / name / file
            if not packed.is_file() or not filecmp.cmp(folder / file, packed, shallow=False):
                wrong.append(f"{name}/{file.as_posix()}")
        if wrong:
            raise _Wrong(f"{len(wrong):,} of {len(files):,} files are missing or different, the first is {wrong[0]}")
        return f"{len(files):,} files, the same as in the source tree"

    def setup_code(self) -> str:
        """It is imported by name, which PyInstaller cannot see, and a run without the setup screen never needs it."""
        module = self.repository.setup_module()
        # The program lists the modules that are packed into it, and their names are plain text there.
        if module.encode() not in self.program.read_bytes():
            raise _Wrong(f"{module} is not in the program, so the setup screen cannot fill a new user's workspace")
        return f"{module} is in the program"

    def add_samples(self) -> str:
        _write_samples(self.folder.workspace / "data")
        return "added to the workspace, because the repository has no drought data"

    def source_tree(self) -> str:
        self.source = self.repository.client(self.folder.workspace)
        return "answers from the same workspace"

    def document(self, app: _App, document: _Document) -> str:
        try:
            return _compare(document, app.ask(document.path), self.source(document.path))
        except _Differs:
            # An outage can pass its last hour between the two answers. Such a difference is gone at the second look.
            return _compare(document, app.ask(document.path), self.source(document.path))

    def nothing_saved(self, app: _App) -> str:
        state = _parsed(app.ask(_PREFERENCES), "the packaged app")
        if state.get("enabled") is not True or state.get("preferences") is not None:
            raise _Wrong(f"expected enabled and nothing saved yet, got {_short(state)}")
        if self.saved_file.exists():
            raise _Wrong("the file is there before anything was saved")
        return "enabled, nothing saved yet"

    @property
    def saved_file(self) -> Path:
        return self.folder.workspace / "preferences" / "gis-workspace.json"

    def save(self, app: _App) -> str:
        answer = _parsed(app.ask(_PREFERENCES, _body(_LAYOUT)), "the packaged app")
        if answer.get("enabled") is not True:
            raise _Wrong(f"the answer is {_short(answer)}")
        try:
            stored = json.loads(self.saved_file.read_text(encoding="utf-8")).get("preferences")
        except (OSError, ValueError, AttributeError) as problem:
            raise _Wrong(f"the app says it saved them, but the file in the workspace is not usable ({problem})") from None
        if stored != _LAYOUT:
            raise _Wrong(f"the file in the workspace holds {_short(stored)}")
        self.still_saved(app)
        return "written to the workspace and read back"

    def still_saved(self, app: _App) -> None:
        kept = _parsed(app.ask(_PREFERENCES), "the packaged app").get("preferences")
        if kept != _LAYOUT:
            raise _Wrong(f"the app reads back {_short(kept)}")

    def refuse(self, app: _App) -> str:
        before = self.saved_file.read_bytes() if self.saved_file.exists() else None
        answer = app.ask(_PREFERENCES, _body({**_LAYOUT, "favourites": []}))
        if answer.status != 403:
            raise _Wrong(f"saving answers {answer.status}, expected 403")
        if before != (self.saved_file.read_bytes() if self.saved_file.exists() else None):
            raise _Wrong("saving answers 403, but the file has changed")
        self.still_saved(app)
        return "403, and the Operator's settings are still there after the restart"

    def page(self, app: _App) -> str:
        answer = app.ask("/map", accept="text/html")
        text = answer.body.decode("utf-8", "replace")
        script = _PAGE_SCRIPT.search(text)
        if answer.status != 200 or answer.kind != "text/html" or 'id="root"' not in text or script is None:
            raise _Wrong(f"{answer.status} {answer.kind} is not the built page: {_short(text)}")
        mode = _SESSION_MODE.search(text)
        if mode is None or mode[1] != app.mode:
            raise _Wrong(f"the page says the mode is {mode[1] if mode else 'nothing'!r}")
        # A missing file is answered with the start page, and a browser runs a script only when its type says so.
        program = app.ask(urllib.parse.urljoin("/map", script[1]), accept="*/*")
        if program.status != 200 or "javascript" not in program.kind:
            raise _Wrong(f"its script {script[1]} answers {program.status} {program.kind}")
        return f"the built page in {mode[1]} mode, with its script"

    def browser(self, app: _App) -> str:
        """The app opens the browser once it knows that it is ready, a little after its first answer."""
        until = min(self.end, time.monotonic() + _BROWSER_SECONDS)
        address = ""
        while not address and time.monotonic() < until:
            time.sleep(0.05)
            with contextlib.suppress(OSError):
                address = self.folder.opened.read_text(encoding="utf-8").strip()
        if not address.startswith(app.base):
            raise _Wrong(f"the program in its place was given {address or 'nothing'!r}, expected {app.base}")
        return f"replaced for this run, asked for {address}"

    def log_tail(self) -> str:
        if self.app is None:
            return "\nThe app was not started."
        with contextlib.suppress(OSError):
            lines = self.folder.log.read_text(encoding="utf-8", errors="replace").splitlines()[-40:]
            if lines:
                return "\n".join(["", "The end of the app's log:", *lines])
        return "\nThe app wrote nothing to its log. On Windows only a console build does (in CI the one in dist-smoke)."


def _write_samples(folder: Path) -> None:
    for name, record in _SAMPLES.items():
        (folder / name).write_text(json.dumps(record) + "\n", encoding="utf-8")


def _body(preferences: dict[str, Any]) -> bytes:
    document = {"contract_version": "aguayluz.gis-workspace-preferences/1.0", "preferences": preferences}
    return json.dumps(document, ensure_ascii=False).encode("utf-8")


@contextlib.contextmanager
def _environment(values: dict[str, str]) -> Iterator[None]:
    """Give this process the environment of the app, so that both sides find the same folders and settings."""
    before = dict(os.environ)
    os.environ.clear()
    os.environ.update(values)
    try:
        yield
    finally:
        os.environ.clear()
        os.environ.update(before)


def _packed_files(program: Path) -> Path | None:
    """The folder PyInstaller puts beside the program, or into ``Frameworks`` in a macOS app."""
    for folder in (program.parent / "_internal", program.parent.parent / "Frameworks"):
        if folder.is_dir():
            return folder
    return None


# Requests to end this program. GitHub cancels a step with SIGINT, 7.5 seconds later with SIGTERM (on Windows Ctrl+C and
# Ctrl+Break), and after 10 seconds by force. A terminal that is closed sends SIGHUP.
_REQUESTS = [getattr(signal, name) for name in ("SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP") if hasattr(signal, name)]


def _end_through_the_clean_up() -> None:
    """Every request to end this program leaves through the clean-up, not past it."""

    def leave(*_: Any) -> None:
        for request in _REQUESTS:
            signal.signal(request, signal.SIG_IGN)  # a second one would interrupt the clean-up
        sys.exit("ended from outside")

    for request in _REQUESTS:
        if request.name != "SIGHUP" or signal.getsignal(request) is not signal.SIG_IGN:  # ``nohup`` wants it ignored
            signal.signal(request, leave)


@contextlib.contextmanager
def _undisturbed() -> Iterator[None]:
    """A request to end waits until the end of this block."""
    waiting: list[int] = []
    before = {request: signal.getsignal(request) for request in _REQUESTS}
    for request, handler in before.items():
        if handler is not signal.SIG_IGN:  # a program that is started here has to ignore it, too
            signal.signal(request, lambda number, _: waiting.append(number))
    try:
        yield
    finally:
        for request, handler in before.items():
            signal.signal(request, handler)
        if waiting:
            signal.raise_signal(waiting[0])


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compare a packaged app with the source tree.")
    parser.add_argument("--exe", required=True, type=Path, help="the packaged program, on macOS the one inside the .app")
    program = parser.parse_args(argv).exe.resolve()
    if not program.is_file():
        parser.error(f"there is no program at {program}")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")  # a Windows console may not know every letter
    _end_through_the_clean_up()
    return _Run([str(program)], program, _Repository()).run()


if __name__ == "__main__":
    raise SystemExit(main())
