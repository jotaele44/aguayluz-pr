"""Tests for the qualification-only fail-closed native window harness."""
import json
import subprocess
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import pytest

SPEC = spec_from_file_location(
    "linux_native_window_check",
    Path(__file__).resolve().parents[1] / "tests/qualification/linux_native_window_check.py",
)
mod = module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def test_native_window_must_be_owned_and_viewable(monkeypatch):
    tree = '0x1 "AguaYLuz":\n0x2 "AguaYLuz":\n0x3 "AguaYLuz":\n'
    responses = {
        ("xwininfo", "-root", "-tree"): tree,
        ("xprop", "-id", "0x1", "_NET_WM_PID"): "_NET_WM_PID(CARDINAL) = 81\n",
        ("xprop", "-id", "0x2", "_NET_WM_PID"): "_NET_WM_PID(CARDINAL) = 42\n",
        ("xprop", "-id", "0x3", "_NET_WM_PID"): "_NET_WM_PID(CARDINAL) = 42\n",
        ("xwininfo", "-id", "0x2"): "Width: 1280\nHeight: 860\nMap State: IsUnMapped\n",
        ("xwininfo", "-id", "0x3"): "Width: 1280\nHeight: 860\nMap State: IsViewable\n",
    }
    monkeypatch.setattr(subprocess, "check_output", lambda cmd, **_: responses[tuple(cmd)])
    assert mod.own_window(42) == {"id": "0x3", "owner_pid": 42, "width": 1280, "height": 860, "viewable": True}
    assert mod.own_window(99) is None


def test_lock_isolated_guest_loopback_only(tmp_path):
    lock = tmp_path / ".running"
    assert mod.read_lock(lock, 42) is None
    lock.write_text("{")
    assert mod.read_lock(lock, 42) is None
    for value in [
        {"pid": 43, "mode": "guest", "base": "http://127.0.0.1:1000"},
        {"pid": 42, "mode": "operator", "base": "http://127.0.0.1:1000"},
        {"pid": 42, "mode": "guest", "base": "http://10.0.0.1:1000"},
    ]:
        lock.write_text(json.dumps(value))
        with pytest.raises(RuntimeError):
            mod.read_lock(lock, 42)
    lock.write_text(json.dumps({"pid": 42, "mode": "guest", "base": "http://127.0.0.1:1000"}))
    assert mod.read_lock(lock, 42) == "http://127.0.0.1:1000"


def test_dataset_hashes_are_relative_and_content_bound(tmp_path):
    (tmp_path / "data").mkdir()
    f = tmp_path / "data" / "a.json"
    f.write_text("{}")
    first = mod.fingerprints(tmp_path)
    assert list(first) == ["data/a.json"]
    f.write_text("[]")
    assert mod.fingerprints(tmp_path) != first



def test_actual_native_error_text_cannot_pass_even_with_nonblank_colors():
    visual = {**mod.screenshot_words("Hydrology Visible layers Map unavailable: Can't find variable: localStorage"),
              "land_and_hydrology": True}
    assert visual["map_error"]
    assert not mod.semantic_pass(visual, {"owned_application": True, "interactive_canvas": True})


def test_semantic_requires_owned_canvas_positive_mode_legend_and_real_palette():
    # Unit fixture for the predicate, not a native screenshot or runtime proof.
    good = {**mod.screenshot_words("Hydrology Visible layers and mapped features"), "land_and_hydrology": True}
    accessible = {"owned_application": True, "interactive_canvas": True}
    assert mod.semantic_pass(good, accessible)
    for key in ("hydrology_mode", "legend", "land_and_hydrology"):
        assert not mod.semantic_pass({**good, key: False}, accessible)
    for key in ("owned_application", "interactive_canvas"):
        assert not mod.semantic_pass(good, {**accessible, key: False})


def test_palette_central_region_rejects_blank_even_if_other_ui_is_colored():
    from PIL import Image, ImageDraw
    image = Image.new("RGB", (1280, 860), (2, 6, 23))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 300, 800), fill=(23, 35, 58))
    draw.rectangle((0, 0, 300, 100), fill=(56, 189, 248))
    assert not mod.map_palette(image)["land_and_hydrology"]
    # Bounded detector unit exercise only; actual candidate evidence is the
    # unaltered hosted X11 window, not this image.
    draw.rectangle((650, 400, 1000, 540), fill=(23, 35, 58))
    draw.line((660, 410, 990, 530), fill=(56, 189, 248), width=3)
    assert mod.map_palette(image)["land_and_hydrology"]
