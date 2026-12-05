# 0016 — Dart client generation: swagger_parser with plain DTOs and Dio

- **Status:** Proposed
- **Date:** 2026-12-05
- **Affects:** `apps/mobile`, `packages/design-tokens`, CI

## Context

[ADR-0014](0014-contract-source.md) makes `docs/api/openapi.yaml` the source of truth and
regenerates client code from it. The desktop client consumes generated TypeScript types; the
Android client (`apps/mobile`, Flutter) needs a Dart client from the same document: models, an
HTTP client, and the `Range`/`HEAD` media operations the player will need in phase 2.

The constraints that mattered more than code style:

1. **No Java, no Node, no extra toolchain in CI.** The Flutter job already installs the SDK; a
   generator that needs `openapi-generator-cli`'s JAR or a Node CLI adds a second runtime to a
   gate that otherwise needs none.
2. **One command, reviewable output.** A reviewer must be able to regenerate the client with one
   command and diff the result. A two-stage pipeline (generate models, then run `build_runner`)
   makes the committed artefacts the product of two tools and doubles the failure surface.
3. **Generated code is committed and never edited** (AGENTS.md §2.9), so it must survive
   `flutter analyze` and `flutter build apk` unchanged.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. `openapi-generator` (`dart-dio`) | Mature; handles large specs | Needs a Java runtime and a downloaded JAR in CI; generated code is not lint-clean; the `dart-dio` templates lag Dio 5 |
| **B. `swagger_parser` (Dart, `dart run`), `http_client: dio`, `serializer: plain`** | Runs on the Dart SDK already in CI; one command; plain DTOs need no `json_serializable`/`build_runner`; standalone Dio client with no `retrofit` codegen | Younger generator; a few schema shapes it cannot express, which must be mapped by hand (`SmartRule`) |
| C. `swagger_parser` with Freezed + Retrofit | Idiomatic immutable models | Adds `freezed`, `retrofit`, `build_runner` and a second generation stage; the added value is `copyWith` on models the client never mutates |
| D. Hand-written client | Full control | Drift is guaranteed; rejected in ADR-0008 |

## Decision

**`swagger_parser` 2.x as a dev dependency, configured in `apps/mobile/swagger_parser.yaml`, with
`http_client: dio` and `serializer: plain`.** Output is `apps/mobile/lib/api/**` (90 files), which
is committed. Regeneration:

```bash
cd apps/mobile
dart run swagger_parser                 # write
dart run swagger_parser --check -f swagger_parser.yaml   # verify, no write
```

Consequences that reviewers should know:

- **`generation.stream_binary_responses: true`** so `GET /tracks/{id}/stream` returns
  `Stream<List<int>>` with `range` and `ifNoneMatch` parameters. The player in phase 2 seeks by
  byte range; the client already carries the capability.
- **`SmartRule` is mapped, not generated.** Its `value` is
  `string | number | boolean | array of string|number`, which has no single Dart type. The
  generator refuses the union and would otherwise emit something wrong, so
  `generation.type_mappings` points that schema at `lib/core/json/smart_rule.dart`, a hand-written
  sealed model with the contract's closed field/operator vocabularies. This is the only hand-written
  code the generator imports; it is phase 2 surface (playlists, collections).
- **`lib/api/**` is excluded from `flutter analyze`** in `apps/mobile/analysis_options.yaml`,
  because generated style would otherwise require disabling six lints for hand-written code too.
  Correctness is still proven: `flutter test` and `flutter build apk` compile it, and
  `dart run swagger_parser --check` proves the committed output matches the contract.
- **The generator does not know which operations are used.** All 42 operations are generated, so
  phase 2 (upload, playlists, playback events) needs no regeneration-only commit.

## Follow-up

- Wire `dart run swagger_parser --check` into `.github/workflows/ci.yml` next to the existing
  artefact-diff steps. It needs a Flutter job; the change belongs to whoever owns that workflow.
