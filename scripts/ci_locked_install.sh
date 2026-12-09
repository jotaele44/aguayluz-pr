#!/usr/bin/env bash
# Install Python packages in CI at the versions recorded in uv.lock.
#
# pyproject.toml and server/backend/requirements.txt hold floor specs
# (`ruff>=0.5`, `fastapi>=0.111.0`). Installed as they are, every CI run takes
# whatever is newest upstream that day, so one release can break every pull
# request at once: ruff 0.17.6 flagged the rendered desktop/setup.py, and
# FastAPI 0.165 stopped flattening included routers, which mounted the
# source-intelligence router twice (fixed in 73b0487c). uv.lock already
# holds the tested set (Dependabot updates it weekly; validate.yml's `lock` job
# keeps it consistent with pyproject.toml), so this exports it as a constraints
# file and installs the requested packages under it.
#
# Usage: scripts/ci_locked_install.sh ARGS...
#   ARGS are passed to `uv pip install --system` unchanged, e.g.
#   scripts/ci_locked_install.sh -e '.[dev]' -r server/backend/requirements.txt
#
# Constraints cap versions and never add packages. Packages that uv.lock does
# not record (uvicorn, mypy) stay unconstrained; their dependencies that it
# does record are still held to the locked versions. The git-pinned prii-*
# packages are left out of the constraints because pip-style constraints cannot
# be direct references; [tool.uv.sources] in pyproject.toml pins their revisions.
# Needs uv on PATH.
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: ci_locked_install.sh ARGS... (passed to uv pip install --system)" >&2
  exit 2
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
constraints="$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uv-lock-constraints.XXXXXX")"
trap 'rm -f "$constraints"' EXIT

exported="$(uv export --project "$root" --frozen --all-extras --no-emit-project \
  --no-hashes --no-header --no-annotate --format requirements-txt)"
printf '%s\n' "$exported" | { grep -v ' @ ' || true; } > "$constraints"

if ! grep -q '==' "$constraints"; then
  echo "::error::uv export of uv.lock produced no pinned versions." >&2
  exit 1
fi
echo "Installing under $(grep -c '==' "$constraints") version pins from uv.lock."

uv pip install --system --constraint "$constraints" "$@"
