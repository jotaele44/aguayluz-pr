"""Seed a minimal review queue so the GUI parity run has something to render.

`dashboard/gui-parity.playwright.config.mjs` already looks for this file and, when
it exists, runs it before uvicorn::

    python server/ingestion/seed_demo.py && python -m uvicorn server.backend.app:app ...

That branch had never fired, because the file did not exist. The consequence is
easy to miss and worth stating plainly: ``outputs/`` is gitignored apart from
``.gitkeep``, and the GUI Reachability E2E job runs no exporter, so in CI
``outputs/review_queue.json`` is absent, ``GET /review-queue`` returns
``{"total": 0, "items": []}``, and ``/review`` renders "no items". The
reachability spec was asserting that a route with no data in it does not crash —
a gate passing over something it never examined.

Two rules keep the fixture from becoming a liability:

*Never replace real data.* A working checkout's export is thousands of records.
If ``review_queue.json`` already exists it is left completely alone.

*Never leave fake data behind.* When this script does write the fixture it also
drops a marker file beside it. ``gui_parity_teardown.py`` removes the queue file
only when that marker is present, so a seeded run cleans up after itself and a
later ordinary backend run cannot serve ``SEED-*`` records as if they were real.
Without the marker a teardown could not tell a fixture apart from an export.

The backend re-reads this file on every request (``_load_json`` is called inside
the ``/review-queue`` handler, unlike the JSONL corpora loaded at import), so a
seed written here is picked up without a restart.

*Give the isolated backend the committed data.* ``AGUAYLUZ_DATA_HOME`` repoints
``DATA`` as well as ``OUTPUTS`` (``server/backend/main.py``, ``aguayluz.DATA_DIR``),
so a fresh per-run workspace would otherwise serve an empty ``data/`` and every
data endpoint (for example ``/municipios/summary``) would answer 503. Before
seeding, the repository's git-tracked ``data/`` files are copied into the
workspace once. They are copied, not linked, so nothing the run writes can reach
the checkout's own data; an existing ``<workspace>/data`` is never touched.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent

# Mirrors server/backend/main.py: AGUAYLUZ_DATA_HOME repoints both DATA and
# OUTPUTS, and OUTPUTS is named "exports" under a custom workspace.
_workspace = os.getenv("AGUAYLUZ_DATA_HOME", "").strip()
OUTPUTS = Path(_workspace) / "exports" if _workspace else REPO_ROOT / "outputs"

WORKSPACE_DATA = Path(_workspace) / "data" if _workspace else REPO_ROOT / "data"
REVIEW_QUEUE = OUTPUTS / "review_queue.json"
# Presence of this marker is the only thing that authorises deleting the queue
# file. It means "this run created that file", never "this file is disposable".
SEED_MARKER = OUTPUTS / ".review_queue.seeded"

# Deliberately small and deliberately mixed. `block` comes first because
# ReviewPage does no client-side sort — it renders backend file order, sliced to
# PAGE_SIZE = 25 — so a record appended to the end of a real export would sit on
# a page nobody looks at. The severities mirror scripts/federation_export.py,
# which writes "warn" when review_status == "needs_review" and "block" otherwise.
_ITEMS = [
    {
        "record_ref": "SEED-BLOCK-0001",
        "reason": "seeded fixture: blocked record for GUI parity",
        "severity": "block",
        "evidence_tier": "T1",
        "confidence": 91,
    },
    {
        "record_ref": "SEED-WARN-0001",
        "reason": "seeded fixture: needs-review record for GUI parity",
        "severity": "warn",
        "evidence_tier": "T2",
        "confidence": 64,
    },
    {
        "record_ref": "SEED-WARN-0002",
        "reason": "seeded fixture: second needs-review record",
        "severity": "warn",
        "evidence_tier": "T3",
        "confidence": 38,
    },
]


def _tracked_data_files() -> list[Path]:
    """Repository-relative paths of the git-tracked files under ``data/``.

    Falls back to every file under ``data/`` when git is unavailable (for
    example an exported source tree), which copies more but never less.
    """
    try:
        out = subprocess.run(
            ["git", "ls-files", "-z", "--", "data"],
            cwd=REPO_ROOT, capture_output=True, check=True, timeout=60,
        ).stdout
        names = [n for n in out.decode("utf-8").split("\0") if n]
        if names:
            return [Path(n) for n in names]
    except (OSError, subprocess.SubprocessError, UnicodeDecodeError):
        pass
    source = REPO_ROOT / "data"
    return [p.relative_to(REPO_ROOT) for p in source.rglob("*") if p.is_file()]


def materialize_data() -> int:
    """Copy the committed data into the workspace once; return files copied."""
    if WORKSPACE_DATA.exists():
        return 0
    staging = WORKSPACE_DATA.with_name(WORKSPACE_DATA.name + ".partial")
    if staging.exists():
        shutil.rmtree(staging)
    copied = 0
    for rel in _tracked_data_files():
        source = REPO_ROOT / rel
        if not source.is_file():
            continue  # tracked but deleted in the working tree
        target = staging / rel.relative_to("data")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        copied += 1
    staging.mkdir(parents=True, exist_ok=True)
    # The rename publishes the whole copy at once: a crash leaves only the
    # ".partial" directory, never a half-filled data/ that looks complete.
    staging.rename(WORKSPACE_DATA)
    return copied


def main() -> int:
    if not _workspace:
        print("seed_demo: AGUAYLUZ_DATA_HOME is required for isolated GUI parity", file=sys.stderr)
        return 2
    if REVIEW_QUEUE.exists():
        print(f"seed_demo: existing review queue blocks isolated seeding: {REVIEW_QUEUE}", file=sys.stderr)
        return 2
    if SEED_MARKER.exists():
        print(f"seed_demo: stale ownership marker {SEED_MARKER} — refusing to seed", file=sys.stderr)
        return 2

    try:
        copied = materialize_data()
    except OSError as exc:
        # The playwright config chains this with `&&`: failing here stops the
        # backend from starting on an empty data/ and answering 503 everywhere.
        print(f"seed_demo: could not copy committed data into {WORKSPACE_DATA}: {exc}", file=sys.stderr)
        return 1
    if copied:
        print(f"seed_demo: copied {copied} committed data files to {WORKSPACE_DATA}")

    payload = {"total": len(_ITEMS), "offset": 0, "items": _ITEMS}
    encoded = (json.dumps(payload, indent=2) + "\n").encode("utf-8")
    try:
        OUTPUTS.mkdir(parents=True, exist_ok=True)
        # Exclusive creation: never replace a concurrently created export.
        with REVIEW_QUEUE.open("xb") as f:
            f.write(encoded)
            f.flush()
            os.fsync(f.fileno())
        stat = REVIEW_QUEUE.stat()
        ownership = {
            "schema_version": 1,
            "run_id": os.getenv("AGUAYLUZ_GUI_PARITY_RUN_ID") or ("standalone-" + uuid.uuid4().hex),
            "sha256": hashlib.sha256(encoded).hexdigest(),
            "size": len(encoded),
            "st_dev": stat.st_dev,
            "st_ino": stat.st_ino,
            "target": str(REVIEW_QUEUE.resolve()),
        }
        with SEED_MARKER.open("x", encoding="utf-8") as f:
            json.dump(ownership, f, sort_keys=True)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
    except (OSError, ValueError) as exc:
        # If writing the marker failed, leave the unmatched fixture untouched;
        # a subsequent run will fail closed, not assume the file is disposable.
        print(f"seed_demo: incomplete fixture creation: {exc}", file=sys.stderr)
        return 1

    print(f"seed_demo: wrote {len(_ITEMS)} fixture records to {REVIEW_QUEUE}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
