# 0006 — Metadata and classification

- **Status:** Accepted
- **Amended:** 2026-12-14 by [ADR-0024](0024-metadata-enrichment.md) — external enrichment is an
  explicit per-entity MusicBrainz lookup cached locally, off by default and never fetched at import;
  2026-12-22 by [ADR-0026](0026-enrichment-default-on.md) — enabled by default with the project
  contact; 2026-12-22 by [ADR-0027](0027-automatic-enrichment.md) — automatic background
  backfill in the worker, still guarded, cached and never modifying files or tags; and 2026-12-22
  by [ADR-0028](0028-artist-metadata-and-photos.md) — automatic artist biographies, photos,
  aliases, genres, members and safe links from MusicBrainz and English Wikipedia/Wikimedia.
- **Date:** 2026-12-05
- **Affects:** `apps/worker/src/jobs/import`, `apps/api/src/domain/classification`, `packages/db`

## Context

"Classify songs by categories" is the product promise that separates BerryDisco from a folder
player. But "category" is ambiguous: genre? mood? decade? "this week's rotation"? And the input
data is notoriously bad — missing `albumartist`, inconsistent genre spellings (`Drum & Bass`,
`DnB`, `drumandbass`), one-off compilation albums, files named `01 - Track 01.mp3`.

An ML classification pipeline would be exciting and wrong for the MVP: it cannot be debugged by
the user, it costs CPU on a Pi, and its output would be indistinguishable from noise when the
tags themselves are broken.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Tiered: tags → curated rules → audio analysis (later)** | Deterministic and explainable in the MVP; no extra service; each tier is independently testable; users understand why a track is in a category | Tier 1 depends on users having decent tags; tier 3 deferred |
| B. ML classifier from day one (embeddings on spectrograms) | Impressive, handles untagged files | Unverifiable, CPU-heavy, a black box in a self-hosted tool, needs a labelled dataset we do not have |
| C. External metadata services (MusicBrainz, Discogs, AcoustID) as the source of truth | Accurate enrichment, fingerprint matching | Network dependency at import, rate limits, licensing constraints, privacy; must be opt-in |
| D. Folder-structure classification only | Trivial | Fails for flat libraries and for uploads from a phone |

## Decision

**Three tiers. Tier 1 and 2 ship in the MVP; tier 3 is M4 and additive.**

**Tier 1 — tags (authoritative for MVP).** `music-metadata` parses the container. We store
`title, artist, albumartist, album, track, disc, year, genre, bpm, replaygain, codec, bitrate,
sample_rate, channels, duration` and an extracted embedded cover. Missing fields fall back to
filename heuristics (`NN - Artist - Title`), and the row is flagged
`metadata_confidence: low | medium | high`. Low-confidence tracks surface in a "Needs review"
collection rather than being silently mis-filed.

Genre normalisation is a curated table (`genre_aliases`): canonical slug + display name +
aliases, seeded with ~120 entries and editable via `PATCH /genres/{id}`. Unknown genres are kept
as-is with a normalised slug rather than discarded.

**Tier 2 — smart collections (rules, not jobs).** Stored as JSONB evaluated into a `tracks`
query, validated by the same Zod schema the API exposes:

```json
{ "all": [ { "field": "addedAt", "op": "withinDays", "value": 30 },
           { "field": "bitrateMode", "op": "eq", "value": "lossless" } ] }
```

Fields allowed: `year, addedAt, genre, artist, album, playCount, lastPlayedAt, bitrateMode,
durationMs, codec, metadataConfidence`. Ops: `eq, neq, in, gt, gte, lt, lte, withinDays, contains`. No arbitrary
SQL, no user-supplied expressions — the rule set is a closed enum, which keeps it safe and
explainable ("why is this here?" is answerable in the UI).

**Tier 3 — audio analysis (M4).** `track_features(track_id, bpm, key, energy, valence, loudness,
danceability)` computed by `essentia.js` (WASM) in the worker, backfilled by a low-priority
queue. Powers the `Energy`, `Late night`, `Warmup` collections and the content-based half of the
recommender ([ADR-0012](0012-recommendations-approach.md)).

External enrichment (MusicBrainz lookup; Cover Art Archive image download is not in the shipped
slice) is strictly outbound and cached locally; since [ADR-0027](0027-automatic-enrichment.md) it
runs automatically in the worker under the guarded client of
[ADR-0024](0024-metadata-enrichment.md) and [SECURITY](../SECURITY.md) §6.6, still never during
the import transaction and still display-only.

## Consequences

**Positive**
- Every MVP category is deterministic: same input → same library, and a user can inspect the
  rule or the tag that produced it.
- No new container, no model download, works offline.
- The schema (`metadata_confidence`, `genre_aliases`) makes the messy-data problem a first-class
  feature rather than an edge case.

**Negative / accepted costs**
- Untagged files (a common case for rips and Telegram-sourced MP3s) get weak categorisation
  until tier 3. Accepted, and made visible rather than hidden.
- Tier 3 later means `classification` is never "finished"; the roadmap says M4 explicitly so
  nobody expects ML in the MVP.
- Genre alias curation is manual labour with diminishing returns. Capped at a curated seed list.

**Follow-up**
- Fixtures: 12 hand-crafted audio files in `packages/test-utils/fixtures` covering
  tags-present, tags-absent, VA compilation, multi-disc, embedded cover, no cover.
- Golden tests for genre normalisation and filename parsing.

## Revisit if

Tier 3's accuracy on real libraries proves insufficient for recommendations (then a small
supervised model, still local), or users ask for multi-language genre labels (then i18n the
alias table, not the schema).
