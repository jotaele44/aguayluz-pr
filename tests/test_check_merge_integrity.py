"""tools/check_merge_integrity.py: what a keep-both-sides merge leaves in data files."""

from __future__ import annotations

import importlib.util
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location(
    "check_merge_integrity", REPO / "tools" / "check_merge_integrity.py"
)
assert _spec and _spec.loader
cmi = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cmi)


def test_duplicate_key_names_the_object_by_id():
    # The shape #357 left on main: a second "rationale" inside one capability.
    text = (
        '{"capabilities": [{"id": "a"}, '
        '{"id": "salud-sdwis-water-ingest", "rationale": "new", "rationale": "old"}]}'
    )
    assert cmi.check_json(text) == [
        (1, "duplicate key 'rationale' in $.capabilities[1 id=salud-sdwis-water-ingest]")
    ]


def test_nested_duplicate_key_is_found():
    assert cmi.check_json('{"a": {"b": 1, "b": 2}}') == [(1, "duplicate key 'b' in $.a")]


def test_unparseable_json_reports_its_line():
    # federation.json before #453: an entry with no trailing comma.
    findings = cmi.check_json('{\n  "a": 1\n  "b": 2\n}')
    assert len(findings) == 1
    assert findings[0][0] == 3
    assert findings[0][1].startswith("does not parse: Expecting ',' delimiter")


def test_clean_json_passes():
    assert cmi.check_json('{"a": [1, {"b": 2}], "c": {"b": 3}}') == []


def test_jsonl_checks_every_line():
    text = '{"a": 1}\n\n{"a": 1, "a": 2}\n{"a": \n'
    assert cmi.check_jsonl(text) == [
        (3, "line 3: duplicate key 'a' in $"),
        (4, "line 4 does not parse: Expecting value"),
    ]


def test_conflict_markers_and_separator():
    text = "a\n<<<<<<< HEAD\nb\n||||||| base\n=======\nc\n>>>>>>> main\n"
    assert [line for line, _ in cmi.check_markers(text, ".py")] == [2, 4, 5, 7]


def test_markdown_may_underline_a_heading_with_equals():
    assert cmi.check_markers("Title\n=======\n", ".md") == []
    assert cmi.check_markers("Title\n=======\n", ".txt") == [(2, "conflict separator '======='")]


def test_cli_fails_on_a_tracked_duplicate_key(tmp_path):
    subprocess.run(["git", "init", "-q"], cwd=tmp_path, check=True)
    (tmp_path / "ok.json").write_text('{"a": 1}\n', encoding="utf-8")
    (tmp_path / "bad.json").write_text('{"a": 1, "a": 2}\n', encoding="utf-8")
    (tmp_path / "untracked.json").write_text("{not json", encoding="utf-8")
    subprocess.run(["git", "add", "ok.json", "bad.json"], cwd=tmp_path, check=True)
    assert cmi.main(["--root", str(tmp_path)]) == 1
    (tmp_path / "bad.json").write_text('{"a": 1}\n', encoding="utf-8")
    assert cmi.main(["--root", str(tmp_path)]) == 0


def test_repository_passes():
    assert cmi.main(["--root", str(REPO)]) == 0
