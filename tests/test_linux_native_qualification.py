"""Tests for the qualification-only fail-closed native window harness."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import json
import subprocess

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
