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

## Amendment (2026-12-10) — the analysis budget was wrong; analysis is windowed

Status stays **Accepted** and the decision above is unchanged. This amendment corrects the
budget in "Negative / accepted costs" (≈1–3 s per track) and records the windowing it forced.
It is a dated amendment, not a rewrite of the original text above.

**Measured cost, qualified by window and rate.** Through the capped pipeline a whole-decode
180 s track cost 28.9 s (2.1 tracks/min); `essentiaFeatures` alone on an uncapped host cost
10–12 s ([`../qa/TESTING.md`](../qa/TESTING.md) §6.1). Re-measured 2026-12-10 with
`pnpm bench:analysis` (6 hard-linked copies of the `seed-real-library` 180 s 220 Hz sine MP3;
decode → window → essentia → embedding, the functions `analyzeTrack` composes; steady-state
means tracks 2–6, after the first track's WASM load): host one core pinned
(`taskset -c 0`, no quota) whole-decode 10.28 s/track steady-state, window 60 4.14 s/track,
window 30 2.55 s/track, window 20 2.02 s/track; under a real 1 CPU / 1 GB cap
(`docker run --cpus=1 --memory=1g`, same image the capped stack runs) whole-decode
24.99 s/track, window 60 9.14 s/track, window 30 5.00 s/track, window 20 3.69 s/track.
Every figure is at the same 44.1 kHz decode; only the analysed length changes, so the
sample rate is not the variable that decides the budget. **Outcome against the original
budget, stated plainly: the 1–3 s/track budget was never met for whole-file analysis at
44.1 kHz on either host.** This amendment therefore replaces that budget with the measured
per-window costs above; it does not claim the original budget was met. The bench fixture is
one generated sine run six times: essentia's rhythm/key work is content-dependent, so
content-dependent cost on music is not measured here and these rates are that sine's, not a
property of music. Feature values from a pure tone are meaningless and are not quoted.

**Candidate rejected: a 22 050 Hz analysis rate.** Re-measured 2026-12-10 on the same probe
(`scripts/bench-analysis.ts --window 300 --count 1`): at 22 050 Hz essentia took 6.50 s and
read 74.9 BPM; at 44 100 Hz it took 11.76 s and read 112.0 BPM. RhythmExtractor2013's wrapper
passes no sample rate, so its BPM is computed on 22 050 samples as if they were 44.1 kHz;
the other algorithms take a `sampleRate` but the call sites deliberately pass no positional
arguments, so a rate would have to be threaded through them with no coverage for the WASM
abort path (`apps/worker/src/features/essentia.ts`). Stored numbers at 22 050 would not mean
what the 44.1 kHz rows mean. Rejected. Re-runnable probe:
`pnpm exec tsx scripts/bench-analysis.ts --window 300 --count 1 --sample-rate 22050` against
`--sample-rate 44100` (the per-track `bpm=` line is the evidence).

**Chosen: the loudest window, behind `ANALYSIS_WINDOW_SECONDS` (default 20, range 10–300).**
The decoder still returns at most the first 300 s; `selectAnalysisWindow` then picks the
highest-energy window (candidate starts every 1 s plus the end-aligned start, earliest wins
ties). The default is the longest measured window that meets exit criterion 1 under the
1 CPU cap: window 20 measured 3.69 s/track capped (16.26 tracks/min, above the 13.19
tracks/min the criterion needs) where window 30 measured 5.00 s/track capped
(12.00 tracks/min, short of it) and window 60 measured 9.14 s/track capped (6.56 tracks/min).
No feature-quality measurement in this repository says 20 s summarises a track as well as
60 s does, and none says 60 s summarises a track well either — the absence of evidence
applies to every window. The default is therefore justified against the exit criterion's
rate, not against feature quality, and it should be revisited when a feature-quality
evaluation exists. Operators may raise `ANALYSIS_WINDOW_SECONDS` (30/60/300 cost the capped
rates above) accepting that backfill then misses the 24 h criterion. Window 300 reproduces
the pre-amendment whole-decode behaviour.

**What the stored numbers now mean.** `bpm`, `key`, `scale`, `energy`, `valence`, `loudness`,
`danceability` and the embedding all describe the selected window, not the whole track:
loudness and energy read higher than whole-track values on tracks with quiet passages, and
the embedding's 16 time segments tile the window. Rows analysed under the window carry a
`+window<N>s` suffix in `analyzer_version` (e.g. `essentia.js-0.1.3+berrydisco-signal-1+window20s`);
rows without the suffix are whole-decode rows and are **not comparable** with windowed ones.
Comparability holds only within one suffix: a `+window30s` row and a `+window120s` row are as
incomparable as a whole-decode row, so cosine similarity and the feature envelope compare like
with like only among rows sharing the same `+window<N>s` suffix. The sweep
(`enqueueMissingFeatures`) re-enqueues `done` rows whose `analyzer_version` does not end in the
currently configured suffix, and the consumer recomputes them (a matching-suffix `done` row is
still skipped), so upgrading with an analysed library, or later changing
`ANALYSIS_WINDOW_SECONDS`, re-analyses the library on the next sweep and the mixed state
repairs itself — no manual clearing of `track_features` is needed. If that re-analysis
exhausts its attempts, the terminal `failed` upsert clears the previous window's feature
columns and nulls the embedding, and writes `source = 'none'` with
`analyzer_version = 'none'` (the sentinel migration `0006` defines for failed rows, where
both are meaningless because no analysis produced the row): a failed row never keeps a prior
window's essentia or fallback numbers, source or version under a `failed` status. Asserted in
`apps/worker/src/features/features.test.ts` (unit, over a recording fake `sql`) and in
`apps/worker/test/integration/features.test.ts` (real database row).

**Quiet intros.** The loudest-window search is the mitigation: an intro quieter than the
music after it is skipped, up to the 300 s decode cap. The accepted cost is the remainder —
with the 20 s default, an intro longer than 280 s still occupies the head of every candidate
window the search can reach, and such a track is summarised by its best 20 s window inside
the first 300 s, intro included. A track that is quiet throughout is summarised as-is
(earliest window on ties, which for uniform energy is the first).

**Exit criterion 1, re-run on the capped stack 2026-12-10.** ≥95 % of 20 000 tracks in 24 h
needs 13.19 tracks/min under the 1 CPU cap. The capped sweep was re-run at fixture scale
through the real pipeline (deploy/loadtest overlay, api/worker/postgres each verified
`NanoCpus=1000000000`, `SEED_COUNT=40` real 180 s files, sweep triggered by restarting the
worker, as in TESTING §6.1): 40/40 rows `done` (`source = 'essentia'`, `+window20s`), first→last
`analyzed_at` span 143.8 s over 39 intervals = **16.27 tracks/min steady-state (3.69 s/track)**,
matching the capped bench's window-20 rate; restart→40th row took ≤166 s including boot and
enqueue. At that measured rate 24 h covers ≈23 400 tracks — above 19 000 — so the rate half of
exit criterion 1 is **met on this fixture**, with the sine-fixture and content-dependence
caveats above stated rather than smoothed over. The full 20 000-track capped sweep was not
run (at 16.27 tracks/min it is ≈20 h of wall clock); the claim rests on the measured rate
over 40 real pipeline rows, the same sampling shape as the original 21-row measurement in
§6.1, now from the other side of the criterion. Resume-after-restart remains met (a
matching-suffix `done` row is skipped before decoding).

## Implementation note (2026-12-10) — track-seeded radio ranks on the stored embedding

Signal 1 is now read by the ranking, closing the gap the two notes above left open.
`similar_to` for a **track** seed is ordered by cosine similarity between the seed track's
`track_features.embedding` and each candidate's, computed in the same bounded query
(`apps/api/src/repositories/recommendations.ts`): a LATERAL join to `track_features` keyed on the
candidate track, so the 512-dim dot product is evaluated only for rows the metadata predicates
(album, album artist, genre, year ±10) already produced — no pgvector, no scan of every stored
embedding. The order is deterministic: cosine (descending, unscored candidates last), then the
metadata ordering, then track id. A candidate is scored only when its row is `done` with an
embedding from the same analysis window as the seed (same `+window<N>s` suffix; suffix-less rows
compare only with each other), and a zero-norm embedding scores as unscored rather than dividing
by zero. When the seed track has no `done` row the score is NULL for every candidate and the
metadata ordering decides, exactly as before; album- and artist-seeded radio keep the metadata
ordering, because those seeds are sets with no single stored embedding. The response shape and
the `reason` values are unchanged — only the order inside `similar_to` changed, as the notes above
predicted. Evidence: `apps/api/test/integration/recommendations.test.ts`
(«ranks track-seeded similar_to by embedding cosine…» and «falls back to metadata similarity when
the seed track has no done feature row»), run 2026-12-10 with
`TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_lane_gates pnpm vitest run apps/api/test/integration/recommendations.test.ts`.
Status stays **Accepted**; this is additive work under the decision above, not a new decision.
