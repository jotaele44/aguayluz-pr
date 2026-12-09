from __future__ import annotations

import contextlib
import importlib.util
import io
import os
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

# fmt: off

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "check_gui_parity.py"
SPEC = importlib.util.spec_from_file_location("check_gui_parity", SCRIPT)
assert SPEC and SPEC.loader
parity = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(parity)


class GuiParityContractTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self._write(
            "server/backend/main.py",
            """
from fastapi import FastAPI
app = FastAPI()

@app.get("/items")
def list_items():
    return []
""".strip()
            + "\n",
        )
        self._write(
            "frontend/src/App.jsx",
            """
import { Route, Routes } from "react-router-dom";
import Items from "./pages/Items";
export default function App() {
  return <Routes><Route path="/items" element={<Items />} /></Routes>;
}
""".strip()
            + "\n",
        )
        self._write(
            "frontend/src/Header.jsx",
            'export default () => <a href="/items">Items</a>;\n',
        )
        self._write(
            "frontend/src/pages/Items.jsx",
            """
export default function Items() {
  return <button onClick={() => fetch("/items")}>Refresh</button>;
}
""".strip()
            + "\n",
        )
        self._write("frontend/tests/gui-parity.spec.mjs", "// browser smoke\n")

    def tearDown(self) -> None:
        self.temp.cleanup()

    def _write(self, rel: str, text: str) -> None:
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def _manifest(self) -> dict:
        return {
            "schema_version": parity.MANIFEST_SCHEMA,
            "repository": "example/repo",
            "discovery": {
                "backend_roots": ["server/backend"],
                "production_roots": [],
                "analysis_roots": [],
                "frontend_roots": ["frontend/src"],
                "frontend_capability_roots": ["frontend/src/pages"],
                "frontend_api_roots": [],
                "route_files": ["frontend/src/App.jsx"],
                "navigation_files": ["frontend/src/Header.jsx"],
                "exclude": [],
            },
            "capabilities": [
                {
                    "id": "items",
                    "classification": "user",
                    "status": "active",
                    "requires_terminal": False,
                    "backend": {
                        "files": ["server/backend/main.py"],
                        "endpoints": ["GET /items"],
                    },
                    "frontend": {
                        "routes": ["/items"],
                        "e2e_routes": ["/items"],
                        "components": ["frontend/src/pages/Items.jsx"],
                        "discoverability": ["frontend/src/Header.jsx"],
                    },
                    "tests": {
                        "e2e": ["frontend/tests/gui-parity.spec.mjs"],
                    },
                }
            ],
            "exceptions": [],
        }

    def test_complete_capability_is_bidirectionally_valid(self) -> None:
        manifest = self._manifest()
        candidates = parity.discover_candidates(self.root, manifest)
        issues = parity.validate_manifest(self.root, manifest, candidates)
        self.assertEqual([], issues)
        mapped = parity.mapped_candidate_ids(manifest, candidates)
        endpoint_ids = {
            item["id"]
            for item in candidates
            if item["kind"] == "backend_endpoint"
        }
        route_ids = {
            item["id"] for item in candidates if item["kind"] == "gui_route"
        }
        self.assertTrue(endpoint_ids <= mapped)
        self.assertTrue(route_ids <= mapped)

    def test_backend_without_gui_is_rejected(self) -> None:
        manifest = self._manifest()
        manifest["capabilities"][0]["frontend"] = {}
        candidates = parity.discover_candidates(self.root, manifest)
        issues = parity.validate_manifest(self.root, manifest, candidates)
        codes = {item["code"] for item in issues}
        self.assertIn("BACKEND_NOT_GUI_SURFACED", codes)
        self.assertIn("GUI_PATH_NOT_E2E_TESTED", codes)

    def test_ratchet_rejects_a_new_unclassified_endpoint(self) -> None:
        manifest = self._manifest()
        before = parity.discover_candidates(self.root, manifest)
        baseline = parity.build_baseline(manifest, before)
        with (self.root / "server/backend/main.py").open("a", encoding="utf-8") as handle:
            handle.write(
                '\n@app.post("/items/run")\ndef run_items():\n    return {"ok": True}\n'
            )
        after = parity.discover_candidates(self.root, manifest)
        issues = parity.validate_manifest(self.root, manifest, after)
        report, passed = parity.evaluate(
            manifest, baseline, after, issues, strict=False
        )
        self.assertFalse(passed)
        self.assertEqual(2, report["summary"]["new_gaps"])
        self.assertTrue(
            all(
                item["signal"] == "BACKEND_NOT_GUI_SURFACED"
                for item in report["new_findings"]
            )
        )

    def test_expired_staged_capability_and_exception_are_rejected(self) -> None:
        manifest = self._manifest()
        manifest["capabilities"][0].update(
            {
                "status": "staged",
                "feature_flag": "items",
                "tracking": "ITEM-1",
                "expires_on": "2025-01-01",
            }
        )
        manifest["exceptions"] = [
            {
                "id": "expired",
                "reason": "temporary",
                "owner": "maintainer",
                "tracking": "ITEM-2",
                "expires_on": "2025-01-01",
                "candidate_ids": ["example"],
            }
        ]
        candidates = parity.discover_candidates(self.root, manifest)
        issues = parity.validate_manifest(
            self.root, manifest, candidates, today=date(2026, 1, 1)
        )
        codes = [item["code"] for item in issues]
        self.assertEqual(2, codes.count("EXPIRED_PARITY_EXCEPTION"))

    def _staged_manifest(self, expires_on: object) -> dict:
        manifest = self._manifest()
        manifest["capabilities"][0].update(
            {
                "status": "staged",
                "feature_flag": "items",
                "tracking": "ITEM-1",
                "expires_on": expires_on,
            }
        )
        return manifest

    def test_staged_expiry_warning_window_matches_the_failure_boundary(self) -> None:
        manifest = self._staged_manifest("2026-03-01")
        candidates = parity.discover_candidates(self.root, manifest)
        # (today, days left reported or None for no warning, blocking issue?)
        cases = [
            (date(2026, 1, 29), None, False),  # 31 days left: quiet
            (date(2026, 1, 30), 30, False),    # 30 days left: first warning
            (date(2026, 2, 28), 1, False),
            (date(2026, 3, 1), 0, False),      # expires_on is the last passing day
            (date(2026, 3, 2), None, True),    # expired: blocking, no warning
        ]
        for today, days_left, blocking in cases:
            with self.subTest(today=today.isoformat()):
                warnings = parity.staged_expiry_warnings(manifest, today=today)
                if days_left is None:
                    self.assertEqual([], warnings)
                else:
                    self.assertEqual(1, len(warnings))
                    self.assertEqual("STAGED_CAPABILITY_EXPIRING", warnings[0]["code"])
                    self.assertEqual("items", warnings[0]["capability_id"])
                    self.assertEqual("2026-03-01", warnings[0]["expires_on"])
                    self.assertEqual(days_left, warnings[0]["days_left"])
                issues = parity.validate_manifest(
                    self.root, manifest, candidates, today=today
                )
                expired = any(
                    item["code"] == "EXPIRED_PARITY_EXCEPTION" for item in issues
                )
                self.assertEqual(blocking, expired)

    def test_staged_expiry_warning_stays_quiet_when_it_should(self) -> None:
        today = date(2026, 2, 20)
        # Not staged: an active capability has no expiry to warn about.
        self.assertEqual([], parity.staged_expiry_warnings(self._manifest(), today=today))
        # Missing or invalid expiry is a blocking issue elsewhere, not a warning.
        for bad in (None, "", "not-a-date", 20260301):
            with self.subTest(expires_on=bad):
                manifest = self._staged_manifest(bad)
                self.assertEqual([], parity.staged_expiry_warnings(manifest, today=today))
        # A custom window is honoured.
        manifest = self._staged_manifest("2026-03-01")
        self.assertEqual([], parity.staged_expiry_warnings(manifest, today=today, warn_days=5))
        self.assertEqual(1, len(parity.staged_expiry_warnings(manifest, today=today, warn_days=9)))

    def test_staged_expiry_warning_never_changes_the_verdict(self) -> None:
        manifest = self._staged_manifest("2026-03-01")
        candidates = parity.discover_candidates(self.root, manifest)
        baseline = parity.build_baseline(manifest, candidates)
        today = date(2026, 2, 20)
        issues = parity.validate_manifest(self.root, manifest, candidates, today=today)
        warnings = parity.staged_expiry_warnings(manifest, today=today)
        self.assertEqual(1, len(warnings))

        plain, plain_passed = parity.evaluate(
            manifest, baseline, candidates, issues, strict=False
        )
        warned, warned_passed = parity.evaluate(
            manifest, baseline, candidates, issues, strict=False, warnings=warnings
        )
        self.assertEqual(plain_passed, warned_passed)
        self.assertEqual(plain["errors"], warned["errors"])
        self.assertEqual(plain["summary"], warned["summary"])
        self.assertEqual([], plain["warnings"])
        self.assertEqual(warnings, warned["warnings"])
        self.assertEqual(parity.REPORT_SCHEMA, warned["schema_version"])

        self.assertIn("STAGED_CAPABILITY_EXPIRING", parity._render_summary(warned))
        self.assertNotIn("Warnings", parity._render_summary(plain))

    def test_staged_expiry_warning_is_printed_and_annotated(self) -> None:
        manifest = self._staged_manifest("2026-03-01")
        candidates = parity.discover_candidates(self.root, manifest)
        baseline = parity.build_baseline(manifest, candidates)
        today = date(2026, 2, 20)
        issues = parity.validate_manifest(self.root, manifest, candidates, today=today)
        report, _ = parity.evaluate(
            manifest,
            baseline,
            candidates,
            issues,
            strict=False,
            warnings=parity.staged_expiry_warnings(manifest, today=today),
        )
        for in_actions in ("true", ""):
            with self.subTest(github_actions=in_actions):
                out, err = io.StringIO(), io.StringIO()
                env = {"GITHUB_ACTIONS": in_actions}
                with mock.patch.dict(os.environ, env), \
                        contextlib.redirect_stdout(out), \
                        contextlib.redirect_stderr(err):
                    parity._print_console(report)
                self.assertIn("warning STAGED_CAPABILITY_EXPIRING", err.getvalue())
                self.assertIn("items", err.getvalue())
                self.assertEqual(
                    in_actions == "true",
                    "::warning title=STAGED_CAPABILITY_EXPIRING::" in out.getvalue(),
                )


if __name__ == "__main__":
    unittest.main()
