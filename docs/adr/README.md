# Architecture Decision Records

One file per decision that is **hard to reverse** or **surprising to a newcomer**. The point is
not ceremony: it is to stop the same argument from being re-run every three months, and to give
a future maintainer the option to revisit a decision on its merits rather than guessing at them.

## Conventions

- Filename: `NNNN-kebab-case-title.md`, numbered sequentially, never renumbered.
- One decision per ADR. If you find yourself writing "and also", split it.
- State the **alternatives you rejected and why**. An ADR without alternatives is a changelog entry.
- Status: `Proposed` → `Accepted` → (`Deprecated` | `Superseded by NNNN`). A superseded ADR is
  never deleted; it gets a header pointing at its replacement.
- An accepted ADR is amended by a new ADR, not edited into something else. Typo fixes are fine.
  The amended file gets an amendment line under its metadata that names the amending ADR and what
  changed, and the index says `Accepted (amended by NNNN)`: the decision still stands, the
  details that moved are in the amending ADR.
- Date format: `YYYY-MM-DD`, UTC.

## When to write one

Write an ADR **before** the code when the decision involves any of: a new runtime dependency,
a persistence schema change, an API compatibility commitment, an auth or crypto choice, a
process/boundary change, or anything a reviewer could reasonably have chosen differently.

Not worth an ADR: naming a variable, adding a dev-only dependency, refactoring internals.

## Template

Copy [`0000-template.md`](0000-template.md).

## Index

| ADR | Title | Status | Area |
| --- | --- | --- | --- |
| [0001](0001-monorepo-and-toolchain.md) | Monorepo layout and toolchain | Accepted (amended by 0018 and 0023) | Build |
| [0002](0002-backend-runtime.md) | Backend runtime: TypeScript + Fastify | Accepted | Backend |
| [0003](0003-postgres-only-state.md) | Postgres as the only stateful service | Accepted (amended by 0031) | Infra |
| [0004](0004-single-user-auth.md) | Single-user authentication | Accepted | Security |
| [0005](0005-audio-storage-and-streaming.md) | Audio storage layout and streaming | Accepted (amended by 0021) | Media |
| [0006](0006-metadata-and-classification.md) | Metadata and classification | Accepted (amended by 0024, 0026, 0027 and 0028) | Domain |
| [0007](0007-client-state-and-offline.md) | Client state, IPC custody, offline rules | Accepted (amended by 0018 and 0023) | Clients |
| [0008](0008-contract-first-api.md) | Contract-first API | Superseded by 0014 | API |
| [0009](0009-design-token-pipeline.md) | Design token pipeline | Accepted (amended by 0018, 0023 and 0030) | Design |
| [0010](0010-testing-and-ci-gates.md) | Testing strategy and CI gates | Accepted (amended by 0018, 0020 and 0023) | Quality |
| [0011](0011-observability-and-backups.md) | Observability and backups | Accepted | Ops |
| [0012](0012-recommendations-approach.md) | Recommendations approach | Accepted | Domain |
| [0013](0013-license.md) | License: AGPL-3.0-only, whole repository | Accepted | Legal |
| [0014](0014-contract-source.md) | Contract source: OpenAPI document with generated types | Accepted | API |
| [0015](0015-tag-writeback.md) | Tag write-back to audio files | Accepted | Media |
| [0016](0016-dart-client-generation.md) | Dart client generation: swagger_parser with plain DTOs and Dio | Superseded by 0018 | Clients |
| [0017](0017-virtualised-upload-list.md) | Virtualised upload list in the desktop renderer | Accepted | Clients |
| [0018](0018-react-native-client.md) | React Native client: Expo, expo-router and a headless design gate | Superseded by 0023 | Clients |
| [0019](0019-track-deletion-semantics.md) | Track deletion from the clients: one batch route, files deleted on request | Accepted | API |
| [0020](0020-e2e-without-visible-windows.md) | Desktop E2E without visible windows | Accepted | Quality |
| [0021](0021-transcode-cache.md) | Transcode cache: `media.derivative` job, served derivative, opt-in switch | Accepted | Media |
| [0022](0022-desktop-auto-update.md) | Desktop auto-update through electron-updater, gated on an unsigned-build dialog | Accepted | Clients |
| [0023](0023-desktop-only-client.md) | Desktop-only client: remove the Android client | Accepted | Clients |
| [0024](0024-metadata-enrichment.md) | External metadata enrichment with MusicBrainz | Accepted (amended by 0026, 0027, 0028 and 0029) | Domain |
| [0025](0025-import-integrity-repair.md) | Import integrity checks and silent FLAC repair | Accepted (amended by 0031) | Media |
| [0026](0026-enrichment-default-on.md) | Metadata enrichment enabled by default with the project contact | Accepted (amended by 0027) | Domain/API |
| [0027](0027-automatic-enrichment.md) | Automatic background metadata enrichment | Accepted (amended by 0028 and 0029) | Domain/API |
| [0028](0028-artist-metadata-and-photos.md) | Artist biographies, photos and open artist metadata | Accepted (amended by 0029) | Domain/API |
| [0029](0029-fallback-enrichment-providers.md) | Fallback enrichment providers: Deezer and Wikipedia | Accepted | Domain/API |
| [0030](0030-afterglow-visual-language.md) | Afterglow visual language: deep ink, ambient colour, token glass/gradient/glow and purposeful motion | Accepted | Design |
| [0031](0031-soulseek-acquisition.md) | Soulseek acquisition through an opt-in slskd companion | Accepted | Media |
| [0032](0032-lyrics.md) | Lyrics from public keyless providers: LRCLIB → lyrics.ovh, cached on demand, synced view in Now Playing | Accepted | Domain/API/Clients |
