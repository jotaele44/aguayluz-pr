"""Seed a minimal review queue so the GUI parity run has something to render.

`dashboard/gui-parity.playwright.config.mjs` already looks for this file and, when
it exists, runs it before uvicorn::

    python server/ingestion/seed_demo.py && python -m uvicorn server.backend.app:app ...

The config points ``AGUAYLUZ_DATA_HOME`` at a temporary workspace: ``data/`` is a
copy of the committed data and ``exports/`` starts empty, and the GUI
Reachability E2E job runs no exporter. Without this script
``exports/review_queue.json`` is absent, ``GET /review-queue`` returns
``{"total": 0, "items": []}``, and ``/review`` renders "no items". The
reachability spec would then assert only that a route with no data in it does
not crash — a gate passing over something it never examined.

Two rules keep the fixture from becoming a liability:

*Never replace real data.* The script runs only inside an isolated workspace:
without ``AGUAYLUZ_DATA_HOME`` it exits 2 and writes nothing, so it never touches
the checkout's ``outputs/``. It also exits 2 if ``review_queue.json`` or an
ownership marker already exists in the workspace, and it creates the queue file
exclusively, so a file that appears concurrently is never overwritten.

*Never leave fake data behind.* After writing the fixture it writes a JSON
ownership marker, ``.review_queue.seeded``, beside it. The marker records the run
id, the sha256 and size of the bytes written, the file's device and inode, and
its resolved path. ``gui_parity_teardown.py`` deletes the queue and the marker
only when the file still matches that record, and the run id too when the
teardown is given one. On any mismatch it refuses, exits 1 and
leaves both in place as evidence, so a teardown never mistakes a replaced or
edited file for the fixture.

The backend re-reads this file on every request (``_load_json`` is called inside
the ``/review-queue`` handler, unlike the JSONL corpora loaded at import), so a
seed written here is picked up without a restart.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import uuid
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent

# Mirrors server/backend/main.py: AGUAYLUZ_DATA_HOME repoints both DATA and
# OUTPUTS, and OUTPUTS is named "exports" under a custom workspace.
_workspace = os.getenv("AGUAYLUZ_DATA_HOME", "").strip()
OUTPUTS = Path(_workspace) / "exports" if _workspace else REPO_ROOT / "outputs"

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


def main() -> int:
    if not _workspace:
        print("seed_demo: AGUAYLUZ_DATA_HOME is required for isolated GUI parity", file=sys.stderr)
        return 2
    if REVIEW_QUEUE.exists():
        print(
            f"seed_demo: existing review queue blocks isolated seeding: {REVIEW_QUEUE}",
            file=sys.stderr,
        )
        return 2
    if SEED_MARKER.exists():
        print(
            f"seed_demo: stale ownership marker {SEED_MARKER} — refusing to seed", file=sys.stderr
        )
        return 2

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
