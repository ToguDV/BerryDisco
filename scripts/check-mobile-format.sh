#!/usr/bin/env bash
# dart format gate for the Flutter client (apps/mobile).
#
# Only hand-written Dart is checked. Two committed trees are generated and are deliberately
# excluded (AGENTS.md §2.9):
#
#   apps/mobile/lib/api/**          from docs/api/openapi.yaml via `dart run swagger_parser`
#                                   (ADR-0016)
#   apps/mobile/**/*.g.dart         lib/design/tokens.g.dart from design/tokens.json via
#                                   `pnpm tokens`
#
# Neither tree is `dart format` clean (71 of the 92 generated files would be rewritten), and
# rewriting them would turn every regeneration into a diff and break the drift gates that prove
# the committed clients match their sources. They are verified by regeneration
# (`dart run swagger_parser --check`, `pnpm tokens && git diff --exit-code`), never by style.
#
# Usage:
#   scripts/check-mobile-format.sh           # check, exit 1 on drift (CI, pre-push)
#   scripts/check-mobile-format.sh --write    # format the same file set in place
#
# DART_BIN overrides the interpreter (default: `dart` on PATH).
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
cd "$root"

dart_bin="${DART_BIN:-dart}"
command -v "$dart_bin" >/dev/null || {
  echo "check-mobile-format: '$dart_bin' not on PATH; export DART_BIN=/path/to/dart" >&2
  exit 127
}

files=()
while IFS= read -r f; do
  files+=("$f")
done < <(git ls-files -- \
  'apps/mobile/*.dart' \
  ':!apps/mobile/lib/api/**' \
  ':!apps/mobile/*.g.dart')

if [ "${#files[@]}" -eq 0 ]; then
  echo "check-mobile-format: no hand-written Dart files found" >&2
  exit 1
fi

printf 'check-mobile-format: %d hand-written Dart file(s) under apps/mobile\n' "${#files[@]}" >&2

if [ "${1:-}" = "--write" ]; then
  "$dart_bin" format "${files[@]}"
else
  # --output=none keeps the working tree untouched: the gate reports, it does not fix.
  "$dart_bin" format --output=none --set-exit-if-changed "${files[@]}"
fi
