# 0012 — Recommendations approach

- **Status:** Accepted (2026-12-10)
- **Date:** 2026-12-05
- **Affects:** `packages/db` (feature/embedding tables), `apps/worker`, `apps/api` (`/recommendations`)

## Context

Recommendations are the second differentiator, after client-side upload. But they are entirely
dependent on the first: an empty library recommends nothing, and a library with bad metadata
recommends nonsense. They are therefore scheduled for M4, after the library can be filled and
the play history has some shape.

The single-user constraint changes the problem fundamentally. Collaborative filtering needs many
users; we have one. What we do have is **the user's own listening history**, which is a
surprisingly strong signal at 2k–50k tracks: repetition, skip behaviour, time of day, and
sequential co-listening (what gets played in the same session).

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Content features (audio analysis) + own-history heuristics, pgvector** | Works with one user from day one; explainable ("because it sounds like X"); no external service; CPU-only | Needs an analysis pass on the whole library; mood taxonomies are fuzzy; cold start for unanalysed tracks |
| B. Collaborative filtering | Strong with many users | Impossible with one user; would require a hosted service or opt-in federation |
| C. Third-party APIs (Last.fm, Spotify) | Instant, curated | Sends library data to a third party; contradicts self-hosting; needs API keys |
| D. Hand-written playlists only | Zero risk, zero value | Not a recommendation system |
| E. LLM-based tagging | Rich natural-language "sounds like" descriptions | Cost per track, non-determinism, privacy, no offline story |

## Decision

**Two signals, combined by a simple, explainable ranker:**

1. **Content-based (primary).** In M4 the worker computes per-track features with `essentia.js`
   (WASM): `bpm, key, energy, valence, loudness, danceability`, plus a 512-dim embedding from a
   small music-tagging model run locally. Stored in `track_features` and
   `track_embeddings vector(512)` (pgvector). Similarity = cosine distance over embeddings,
   optionally filtered by a feature envelope (energy/key range).
2. **Behavioural (secondary).** From `play_events`: recency/frequency with time decay
   (`score = Σ exp(-Δt/τ)`), skip rate as a negative signal (`ms_played / duration < 0.25`),
   session co-occurrence (tracks played within 30 minutes of each other), and artist
   repetition penalties. All computable in SQL; no separate service.

Surfaces (M4): "Start radio" from any track/artist/album (seed → similar + behavioural
diversification), a "Forgotten favourites" collection (high historical score, low recent
plays), and a weekly "Discovery" mix (content-similar to top-played, never-played).

Determinism and explainability are requirements: each recommendation row carries a `reason`
(`similar_to`, `because_you_play`, `rediscover`) and the UI states it. A black box that cannot
explain itself is a black box the user will not trust with their library.

## Implementation note (2026-12-10)

The M4 track-features slice (`feat/m4-track-features`, migration `0006_track_features.sql`)
ships the content-signal half of the decision above, with one storage departure from point 1:

- **No `track_embeddings vector(512)` (pgvector) table.** The 512-dim embedding is a
  `double precision[]` column with a `cardinality = 512` CHECK inside `track_features`
  itself. Reason: neither shipped Postgres image (`postgres:16-alpine` in `deploy/` and in
  the test database) carries the pgvector extension, and nothing stateful may live outside
  Postgres (ADR-0003). Cosine similarity over 512 doubles is computable in SQL over the
  array; moving to a pgvector column later is an additive migration once the image gains
  the extension.
- **No local music-tagging model.** The embedding is a hand-built, deterministic mel-band
  vector computed in the worker from the decoded signal (the "cheap, weaker" option the
  open question below anticipated), not an ONNX tagging model. Essentia.js (WASM) supplies
  bpm/key/loudness/danceability; energy and valence are BerryDisco estimators (essentia core
  has no valence algorithm), and rows the WASM analyser cannot produce are recorded as
  `signal-fallback`, never as essentia output.
- **Pending/failed semantics.** A `failed` row records the attempts so far and is terminal
  only at `attempts >= 3`; below that it is retryable, the backfill sweep re-enqueues it,
  and `GET /server/stats` counts it as pending (`featuresPendingCount` includes retryable
  failures; `featuresFailedCount` counts terminal failures only).

## Consequences

**Positive**
- Works offline and with one user; no data leaves the server.
- `pgvector` in the existing Postgres (ADR-0003) means no new service.
- Backfill is a resumable queue, so features arrive progressively without blocking the UI.

**Negative / accepted costs**
- Whole-library analysis on a Pi 5 is slow: estimate ~1–3 s per track single-threaded, i.e.
  hours for 10k tracks. Mitigated by a low-priority queue, parallelism config, and a "features
  pending" indicator rather than a blocking spinner.
- WASM model adds ~30–80 MB to the worker image and a new failure surface. Pinned, checksummed.
- Recommendation quality is unproven until M4's evaluation harness exists.

**Open questions**
- Which embedding model: an ONNX music-tagging model (better quality, heavier) vs a hand-built
  feature vector (cheap, weaker). Decide at M4 kickoff with a 50-track evaluation set.
- Whether to expose the M3 stats surface before recommendations exist (leaning yes: stats build
  the play history that recommendations need, and give the user a reason to keep using it).

## Revisit if

M4 ships and quality is poor with content features alone (then consider opt-in federated
collaborative signals across instances — a privacy-sensitive, separate ADR), or a second user
profile is ever introduced, which would make collaborative filtering viable locally.

## Implementation note (2026-12-10) — the three surfaces

The behavioural signal and the three surfaces shipped first, because they need no new table:
`GET /recommendations/radio`, `/recommendations/forgotten` and `/recommendations/discovery` rank
stored metadata (album, album artist, genre, release year ±10) and `play_events` in bounded SQL,
and every row carries the `reason` this ADR requires (API.md §15). Content-based similarity is
therefore currently metadata similarity. The analysis pass above exists (`track_features`, filled
by `features.analyze`), but no surface ranks on it: `similar_to` does not mean "sounds like"
until the ranking reads the embedding, and populating that half changes the ordering inside
`similar_to` without changing the response shape. The determinism and explainability requirements
hold either way.

Status was still `Proposed` while this shipped, which was bookkeeping rather than a missing
decision: the accepted half (signal 2 plus the three surfaces) is in the tree and covered by
`apps/api/src/domain/recommendations.test.ts` and
`apps/api/test/integration/recommendations.test.ts`, and the half that is not (signal 1,
`track_features`/`track_embeddings`) is recorded above as the remaining work. This ADR is therefore
`Accepted` as of this note; populating signal 1 is an additive migration under it, not a new one.

## Implementation note (2026-12-10) — status at documentary closure

All three M4 pieces named for this ADR are implemented in the tree: the three recommendation
surfaces (above), the `track_features` backfill (`features.analyze`, migration
`0006_track_features.sql`, essentia.js with a recorded `signal-fallback`), and — under
[ADR-0021](0021-transcode-cache.md) — the opt-in transcode cache the milestone also carried. The
ADR therefore stands as `Accepted`.

One gap remains open and is stated plainly so nobody reads `similar_to` as audio similarity: no
surface ranks on the stored embedding yet. The backfill populates `track_features`; the ranking
still orders `similar_to` by metadata (album, album artist, genre, year ±10). Making the ranking
read the embedding is additive work under this ADR — it changes the order inside `similar_to`,
not the response shape — and until it lands, "sounds like" is not a claim any surface makes.
