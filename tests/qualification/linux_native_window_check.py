"""Qualification-only test for the actual frozen Linux GTK app, never a release gate bypass.

Run within an isolated network namespace and Xvfb display on the CI runner.
No native OS permission overrides or browser/renderer substitutions are permitted.
"""
from __future__ import annotations

import argparse
from collections.abc import Mapping
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from urllib import error, request


def fingerprints(root: Path) -> dict[str, str]:
    return {
        str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(root.rglob("*")) if path.is_file()
    }


def own_window(pid: int) -> dict | None:
    """Only windows with the actual launched process's X11 PID are admissible."""
    listing = subprocess.check_output(["xwininfo", "-root", "-tree"], text=True)
    for wid in re.findall(r'^\s*(0x[0-9a-fA-F]+)\s+"AguaYLuz[^"]*"', listing, flags=re.M):
        props = subprocess.check_output(["xprop", "-id", wid, "_NET_WM_PID"], text=True)
        if not re.search(r"=\s*" + str(pid) + r"\s*$", props.strip()):
            continue
        info = subprocess.check_output(["xwininfo", "-id", wid], text=True)
        width = re.search(r"Width:\s+(\d+)", info)
        height = re.search(r"Height:\s+(\d+)", info)
        if width and height and "Map State: IsViewable" in info:
            w, h = int(width.group(1)), int(height.group(1))
            if w >= 760 and h >= 560:
                return {"id": wid, "owner_pid": pid, "width": w, "height": h, "viewable": True}
    return None


def read_lock(path: Path, pid: int) -> str | None:
    if not path.is_file():
        return None
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None
    base = state.get("base", "")
    if state.get("pid") != pid or state.get("mode") != "guest":
        raise RuntimeError("native isolated session identity or Guest mode mismatch")
    if not re.fullmatch(r"http://127\.0\.0\.1:\d+", base):
        raise RuntimeError("refusing a non-loopback session")
    return base


def local_request(base: str, path: str, payload: Mapping | None = None) -> tuple[int, bytes]:
    opener = request.build_opener(request.ProxyHandler({}))
    req = request.Request(
        base + path,
        data=None if payload is None else json.dumps(payload).encode("utf-8"),
        headers={"Accept": "application/json", "Content-Type": "application/json"},
    )
    try:
        with opener.open(req, timeout=45) as resp:
            return resp.status, resp.read()
    except error.HTTPError as exc:
        return exc.code, exc.read()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", type=Path, required=True)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--expected-head", required=True)
    args = parser.parse_args()
    exe, repo, out = args.exe.resolve(), args.repo.resolve(), args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    receipt = {"head": args.expected_head, "status": "ERROR", "scope": "actual frozen native Linux GTK Guest window"}
    proc = None
    try:
        # Do not consider a loaded page offline if a default network route exists.
        routes = json.loads(subprocess.check_output(["ip", "-json", "route", "show", "default"], text=True))
        routes6 = json.loads(subprocess.check_output(["ip", "-6", "-json", "route", "show", "default"], text=True))
        interfaces = json.loads(subprocess.check_output(["ip", "-json", "link", "show"], text=True))
        if routes or routes6 or [link["ifname"] for link in interfaces] != ["lo"]:
            raise RuntimeError("native test requires a loopback-only network namespace")
        receipt["network_interfaces"] = ["lo"]
        if not os.environ.get("DISPLAY"):
            raise RuntimeError("native test needs an actual X11 display")
        receipt["no_default_route"] = True
        bundle = exe.parent / "_internal"
        identity = json.loads((bundle / "config/build-identity.json").read_text())
        if identity.get("git_sha") != args.expected_head:
            raise RuntimeError("frozen identity does not match qualification head")
        before = fingerprints(repo / "data")
        if not before or before != fingerprints(bundle / "data"):
            raise RuntimeError("packed dataset differs from exact committed source")
        with tempfile.TemporaryDirectory(prefix="aguayluz-native-") as temporary:
            home = Path(temporary).resolve()
            workspace = home / "workspace"
            support = home / "config"
            # Reuse the established setup and launchpad configuration contracts,
            # in an isolated Guest workspace. No production preference is changed.
            env = {
                "PATH": os.environ["PATH"], "HOME": str(home),
                "XDG_CONFIG_HOME": str(support), "XDG_CACHE_HOME": str(home / "cache"),
                "DISPLAY": os.environ["DISPLAY"], "PRII_OFFLINE": "1",
                "AGUAYLUZ_DATA_HOME": str(workspace),
                "NO_PROXY": "127.0.0.1,localhost",
            }
            for key in ("XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS"):
                if key in os.environ:
                    env[key] = os.environ[key]
            sentinel = home / "browser-sentinel"
            marker = home / "browser-fallback"
            sentinel.write_text("#!/bin/sh\nprintf 'fallback attempted\\n' > " + "'" + str(marker) + "'" + "\nexit 0\n")
            sentinel.chmod(0o700)
            env["BROWSER"] = str(sentinel)
            os.environ.update(env)
            sys.path[:0] = [str(repo), str(repo / "src")]
            from desktop import config as dc
            from prii_desktop import DesktopConfig
            from prii_desktop.setup_center import application_support_dir, configure
            from prii_desktop.launchpad import build_session, launchpad_spec, save_prefs
            from aguayluz.gis_workspace import preferences_document
            conf = DesktopConfig.from_module(dc)
            state = application_support_dir(conf).resolve()
            if not state.is_relative_to(home):
                raise RuntimeError("the runtime state path is not isolated")
            configure(conf, workspace)
            session = build_session(launchpad_spec(conf), mode="guest", start_route="/map", options={}, saved={})
            save_prefs(conf, session, skip=True)
            preferences = workspace / "preferences/gis-workspace.json"
            preferences.parent.mkdir(exist_ok=True)
            # Public hydrology scope only, local basemap, no facility/asset records.
            preferences.write_text(preferences_document({
                "version": 1, "mode": "hydrology", "overrides": {"hydrology": {"basemap": "local"}},
            }, datetime.now(timezone.utc).isoformat()), encoding="utf-8")
            if fingerprints(workspace / "data") != before:
                raise RuntimeError("isolated workspace data differs")
            with (out / "native-launch.log").open("w", encoding="utf-8") as log:
                proc = subprocess.Popen([str(exe), "--skip-launchpad", "--route", "/map"], cwd=home, env=env,
                                        stdout=log, stderr=subprocess.STDOUT)
                try:
                    deadline = time.monotonic() + 120
                    base = None
                    window = None
                    while time.monotonic() < deadline:
                        if proc.poll() is not None or marker.exists():
                            raise RuntimeError("native app exited or attempted browser fallback")
                        window = own_window(proc.pid)
                        base = read_lock(state / ".running", proc.pid)
                        if window and base:
                            try:
                                if local_request(base, "/livez")[0] == 200:
                                    break
                            except OSError:
                                pass
                        time.sleep(.5)
                    else:
                        raise RuntimeError("no genuine native window and healthy backend before deadline")
                    receipt["window"] = window
                    answers = {}
                    for route in ("/livez", "/health", "/map", "/gis-workspace/watersheds", "/gis-workspace/preferences"):
                        status, body = local_request(base, route)
                        answers[route] = status
                        if status != 200:
                            raise RuntimeError(f"{route} failed with status {status}")
                        if route == "/map" and not re.search(rb'mode:\s*"guest"', body):
                            raise RuntimeError("map page does not identify Guest mode")
                        if route.endswith("watersheds"):
                            doc = json.loads(body)
                            if len(doc["watersheds"]) != len({r["id"] for r in doc["watersheds"]}):
                                raise RuntimeError("duplicate watershed identities")
                            receipt.update(watersheds=len(doc["watersheds"]), source_denominator=doc["source_denominator"])
                        if route.endswith("preferences"):
                            settings = json.loads(body)["preferences"]
                            if settings["mode"] != "hydrology" or settings["overrides"]["hydrology"]["basemap"] != "local":
                                raise RuntimeError("public-only local hydrology arrangement not retained")
                    receipt["routes"] = answers
                    prior = preferences.read_bytes()
                    status, _ = local_request(base, "/gis-workspace/preferences", {
                        "contract_version": "aguayluz.gis-workspace-preferences/1.0", "preferences": {"version": 1},
                    })
                    if status != 403 or preferences.read_bytes() != prior:
                        raise RuntimeError("native Guest preference boundary failed")
                    receipt["guest_write_status"] = status
                    # Actual X11 window capture, after backend health and time for the real route to render.
                    # A person must still inspect the visual evidence; nonblank is not semantic map qualification.
                    time.sleep(10)
                    final = own_window(proc.pid)
                    if not final or final["id"] != window["id"] or marker.exists():
                        raise RuntimeError("native window did not persist")
                    screenshot = out / "native-hydrology.png"
                    subprocess.run(["import", "-window", final["id"], str(screenshot)], check=True, timeout=20)
                    from PIL import Image
                    with Image.open(screenshot) as im:
                        im = im.convert("RGB")
                        colors = len(im.getcolors(maxcolors=im.width * im.height) or [])
                        if im.width < 760 or im.height < 560 or colors < 100:
                            raise RuntimeError("native screenshot is undersized or blank")
                        receipt["screenshot"] = {"width": im.width, "height": im.height, "colors": colors,
                                                 "sha256": hashlib.sha256(screenshot.read_bytes()).hexdigest()}
                    receipt["data_unchanged"] = before == fingerprints(workspace / "data") == fingerprints(bundle / "data") == fingerprints(repo / "data")
                    if not receipt["data_unchanged"]:
                        raise RuntimeError("qualification data changed")
                    receipt["status"] = "PASS_BOUNDED_PENDING_VISUAL_REVIEW"
                finally:
                    if proc.poll() is None:
                        proc.terminate()
                        try:
                            proc.wait(timeout=10)
                        except subprocess.TimeoutExpired:
                            proc.kill()
                            proc.wait(timeout=5)
                    receipt["intentional_process_stop"] = proc.returncode
                    receipt["browser_fallback"] = marker.exists()
    except Exception as exc:
        receipt["error"] = f"{type(exc).__name__}: {exc}"
    finally:
        (out / "native-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(receipt, indent=2))
    return 0 if receipt["status"] == "PASS_BOUNDED_PENDING_VISUAL_REVIEW" else 1


if __name__ == "__main__":
    raise SystemExit(main())
