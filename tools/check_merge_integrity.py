#!/usr/bin/env python3
"""Fail on what a conflict resolution that keeps both sides leaves behind.

A merge that resolves a conflict by keeping both sides (``git merge-file
--union`` does exactly this) is harmless where the two sides only added
lines, but where both changed the same lines it keeps both versions. In
2026-11 that broke three JSON files on main (#453) and, twice, left an object
with two ``"rationale"`` keys: valid JSON, but a parser keeps only the last
one, so the other text was silently lost.

This checks every tracked file, with the standard library only:

- ``*.json``: parses, and no object repeats a key;
- ``*.jsonl``: every non-empty line parses, and no object repeats a key;
- text files: no conflict marker lines (``<<<<<<< ``, ``||||||| ``,
  ``>>>>>>> ``), and no bare ``=======`` line outside Markdown, where it can
  underline a heading.

``dashboard/scripts/check-merge-integrity.mjs`` covers the JavaScript side.

Usage: ``python tools/check_merge_integrity.py [--root PATH]``. Exit status 1
when anything is found. Under GitHub Actions each finding is also printed as
an error annotation.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

MARKER_PREFIXES = ("<<<<<<< ", "||||||| ", ">>>>>>> ")
SEPARATOR = "======="
MARKDOWN_SUFFIXES = {".md", ".markdown", ".rst"}


class _Pairs(list):
    """A JSON object kept as its (key, value) pairs, so repeated keys survive."""


def _load_pairs(text: str) -> Any:
    return json.loads(text, object_pairs_hook=_Pairs)


def duplicate_keys(value: Any, path: str = "$") -> list[str]:
    """Return one message per repeated key, naming the object's JSON path."""
    found: list[str] = []
    if isinstance(value, _Pairs):
        seen: set[str] = set()
        reported: set[str] = set()
        for key, _ in value:
            if key in seen and key not in reported:
                reported.add(key)
                found.append(f"duplicate key {key!r} in {path}")
            seen.add(key)
        for key, child in value:
            found.extend(duplicate_keys(child, f"{path}.{key}"))
    elif isinstance(value, list):
        for index, child in enumerate(value):
            label = index
            if isinstance(child, _Pairs):
                ident = next((v for k, v in child if k == "id" and isinstance(v, str)), None)
                if ident:
                    label = f"{index} id={ident}"
            found.extend(duplicate_keys(child, f"{path}[{label}]"))
    return found


def check_json(text: str) -> list[tuple[int, str]]:
    try:
        doc = _load_pairs(text)
    except json.JSONDecodeError as exc:
        return [(exc.lineno, f"does not parse: {exc.msg} (line {exc.lineno}, column {exc.colno})")]
    return [(1, message) for message in duplicate_keys(doc)]


def check_jsonl(text: str) -> list[tuple[int, str]]:
    findings: list[tuple[int, str]] = []
    for lineno, line in enumerate(text.splitlines(), 1):
        if not line.strip():
            continue
        try:
            doc = _load_pairs(line)
        except json.JSONDecodeError as exc:
            findings.append((lineno, f"line {lineno} does not parse: {exc.msg}"))
            continue
        findings.extend((lineno, f"line {lineno}: {m}") for m in duplicate_keys(doc))
    return findings


def check_markers(text: str, suffix: str) -> list[tuple[int, str]]:
    findings: list[tuple[int, str]] = []
    for lineno, line in enumerate(text.splitlines(), 1):
        if line.startswith(MARKER_PREFIXES):
            findings.append((lineno, f"conflict marker: {line[:40]!r}"))
        elif line == SEPARATOR and suffix not in MARKDOWN_SUFFIXES:
            findings.append((lineno, "conflict separator '======='"))
    return findings


def check_file(path: Path) -> list[tuple[int, str]]:
    data = path.read_bytes()
    if b"\0" in data[:8192]:
        return []  # binary
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return []  # not UTF-8 text; nothing here can be a JSON or source file
    suffix = path.suffix.lower()
    findings = check_markers(text, suffix)
    if suffix == ".json":
        findings.extend(check_json(text))
    elif suffix == ".jsonl":
        findings.extend(check_jsonl(text))
    return findings


def tracked_files(root: Path) -> list[str]:
    out = subprocess.run(
        ["git", "ls-files", "-z"], cwd=root, check=True, capture_output=True
    ).stdout
    return [name for name in out.decode("utf-8").split("\0") if name]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", type=Path, default=Path.cwd())
    args = parser.parse_args(argv)
    root = args.root.resolve()
    annotate = os.environ.get("GITHUB_ACTIONS") == "true"
    problems = 0
    files = tracked_files(root)
    for name in files:
        path = root / name
        if not path.is_file():
            continue
        for lineno, message in check_file(path):
            problems += 1
            print(f"{name}:{lineno}: {message}")
            if annotate:
                print(f"::error file={name},line={lineno}::{message}")
    if problems:
        print(f"MERGE_INTEGRITY_FAIL {problems} problem(s) in {len(files)} tracked files")
        return 1
    print(f"MERGE_INTEGRITY_PASS {len(files)} tracked files")
    return 0


if __name__ == "__main__":
    sys.exit(main())
