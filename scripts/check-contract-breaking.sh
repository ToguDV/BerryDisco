#!/usr/bin/env bash
# Breaking-change check for docs/api/openapi.yaml against a base revision
# (TESTING.md §5, ADR-0010 layer 3). The base defaults to origin/main and is
# read as a git ref (`<base>:docs/api/openapi.yaml`), so no extraction step
# is needed; `--fetch` lets oasdiff pull the revision if a shallow clone
# does not have it yet.
#
# `oasdiff` is a Go binary, not a pnpm dependency: it is deliberately not in
# `pnpm verify`, which must run in a clean clone after `pnpm install`. The
# CI job `contract-breaking` installs a pinned, checksum-verified release
# (1.42.0) and runs this script; locally, put any oasdiff >= 1.42 on PATH or
# point OASDIFF_BIN at one.
#
# Accepted findings live in `scripts/oasdiff-err-ignore.txt` (one line per
# finding, with the reason in its header): the one-time `method_not_allowed`
# response-enum widening from PR #30 and the `file_damaged` ImportError widening
# from ADR-0025, which oasdiff reports once per operation/status. Everything
# else still fails the job.
set -euo pipefail

BASE_REF="${1:-origin/main}"
SPEC="docs/api/openapi.yaml"
BIN="${OASDIFF_BIN:-oasdiff}"

if ! command -v "$BIN" >/dev/null 2>&1; then
  echo "check-contract-breaking: oasdiff not found (looked for '$BIN')" >&2
  echo "Install oasdiff 1.42.0 (see the contract-breaking CI job) or set OASDIFF_BIN." >&2
  exit 127
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

exec "$BIN" breaking "${BASE_REF}:${SPEC}" "$SPEC" --fail-on WARN --fetch \
  --err-ignore "${SCRIPT_DIR}/oasdiff-err-ignore.txt"
