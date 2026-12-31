# BerryDisco — UX Design

> Status: **Accepted draft** (M0) · Scope: M0–M4 · Normative companions:
> [`tokens.json`](tokens.json) (visual values), [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md)
> (implementation rules), [`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) (system behaviour).
> When this document and `ARCHITECTURE.md` disagree about behaviour, the architecture wins and
> this file is the bug.

This document owns **what the user sees and does**: principles, information architecture, screen
inventory, flows, interaction, copy, accessibility, density. It does not own colours, spacing or
type sizes — those live in `tokens.json` and are explained in `DESIGN_SYSTEM.md`.

Two assumptions are inherited from `ARCHITECTURE.md` §8–§9 and must not be re-litigated here:

1. **The server is authoritative.** Writes are online-only except the M3 playlist queue, which
   replays in order and says nothing while it waits; everything else says so when the server is
   unreachable.
2. **One account, one library.** Auth protects the library over a network; it never models
   tenancy or sharing.

---

## 1. Design principles

Seven, in priority order. When two conflict, the lower number wins.

**P1. The library is the user's, the server is its index.**
A self-hoster already owns the bytes and can `rsync` them. Any screen that implies the app owns
the music is wrong.
→ *Therefore we show file-level facts (codec, bitrate, sample rate, size, on-disk path in the
track detail panel) instead of hiding them behind "quality: high".*

**P2. Upload is the product.**
The differentiator against Navidrome is acquiring music from the client, so the import pipeline
is a first-class surface with per-file state, not a progress dialog over a hidden queue.
→ *Therefore the importer drawer stays usable while files upload, every file has its own row and
result, and closing the drawer never cancels work.*

**P3. Every state is designed, or the screen is not done.**
Empty, loading, partial, needs-review, offline and error are normal outcomes of a media library,
not exceptions.
→ *Therefore each screen's acceptance criteria include its empty, loading and error rendering,
and no screen may show a bare spinner for longer than 400 ms.*

**P4. Numbers are content.**
Durations, byte counters, bitrates, play counts and percentages change width as they update; in
proportional type they jitter and the whole table jitters.
→ *Therefore every mutable number uses the numeric stack (`numeric-md`), tabular, and never
letter-spaced.*

**P5. Dense on the desk.**
Desktop is a keyboard-driven table at 54 px comfortable rows (42 px compact), with the
floating player dock always on screen and the queue one key away (`Q`).
→ *Therefore density buys rows, not micro-labels: the type scale and row height are what keep
that much data readable, and a pattern is never made denser by shrinking its type.*

**P6. Nothing happens silently.**
Import results, skipped duplicates, unsupported codecs, unsent telemetry —
all of these are visible somewhere durable, not only in a toast.
→ *Therefore destructive and lossy outcomes get a persistent surface; toasts are only for
confirmations the user can also verify elsewhere.*

**P7. Motion has a job.**
Motion orients (route and overlay transitions), confirms (hover, press, toggles, toasts) or
accompanies playback (vinyl rotation, progress ring, playing equaliser, ambient artwork glow).
It never becomes independent decoration: ambient motion runs only while music plays, pauses
when playback pauses or the window is hidden, and stops under `prefers-reduced-motion`. Durations
and easings come from `motion.*` tokens, and only `transform` and `opacity` animate.
→ *Therefore the player may feel alive while a track plays, and is still the moment the music
stops.*

---

### 1.1 Afterglow depth and motion (normative — overrides aesthetics)

These five rules are not preferences. A screen that violates one is not done, however good it
looks. They exist because the product is used daily, for years, and visual hierarchy does not
survive repetition unless depth and motion have jobs. R3 and R4 replace the flat restraint
policy of tokens v1.2.0 with the Afterglow visual language ([ADR-0030](../docs/adr/0030-afterglow-visual-language.md)).

**R1. Nothing needs explaining.**
If a control, state or field needs a sentence, subtext, helper text or a tooltip paragraph to be
understood, it does not belong on the screen. Fix the design: remove the element, replace it with
a conventional icon or shape, or move the decision to where it is obvious. Persistent visible text
is limited to the name of a thing, a number with a unit, and the label of the action offered.
Anything else is a design failure wearing copy as a disguise.

- No helper text under inputs. Label plus value is enough; an error replaces the border and is one
  line, never a paragraph underneath.
- No subtitles under buttons, no inline "learn more", no onboarding paragraphs.
- Empty state: icon + at most three words + one action (`Library empty` + Upload).
- A list row has at most one secondary line, and only data (artist, duration) — never an
  explanation of the row. The sole exception is a recommendation row (§4 #19): its secondary
  line may also carry the server's `reason` label, which is server data about that row, not
  explanatory copy written by the interface.
- Toast: four words (`Upload complete`).
- Error: one line, twelve words, one action.

*Test:* delete every string that is not a name, a number or an action label. If the screen stops
working, the design was wrong, not the copy.

**R2. Icons and shapes before words.**
Encode meaning in a glyph, a filled/hollow shape, a position or a shape+colour pair, not in a text
badge.

- Icon-only is the default for conventional actions (play, pause, next, search, close,
  remove), always with an accessible name (`aria-label`).
- Icon + label is allowed only for the primary action of a screen and for create/destroy actions,
  where a wrong guess is expensive.
- If an icon would need a sentence to be guessed, it is the wrong icon: use a short label instead.
  A tooltip is a discovery aid for the glyph, never the explanation of the control.
- Status is icon/shape/position first; colour is reinforcement, never the only channel.

**R3. Depth with purpose.**
Deep ink surfaces, artwork-derived ambient colour and token-only gradients, glass and glow.

- Surfaces come from the ink ramp (`surface.canvas` through `surface.overlay`) and text from
  `text.primary/secondary/tertiary`; ambient colour is extracted from the *playing* artwork and
  lives only behind content on ambient glow/background layers. The artwork itself is never
  tinted, blurred or overlaid, and ambient colour never colours chrome text, controls, focus or
  status.
- Gradients, glass blur, glow shadows and accent shadows exist only as tokens in `tokens.json`
  (`gradient.*`, `color.glass.*`, `glass.*`, `shadow.*`). No raw hex, `rgba()`, gradient, blur or
  glow literal in component code.
- **Glass belongs to floating layers only**: the player dock, Now Playing compact controls, the
  upload/importer drawer, command palette, modal and server gate. At most 3–4 glass layers are
  visible at once; every glass layer sits over a `color.scrim.*` or opaque surface and falls back
  to `color.glass.fallback` when `backdrop-filter` is unsupported. Glass is never used on table
  rows, cards, body content or inline controls.
- Gradient text is limited to large display headings (`display-*`, `title-xl`/`title-lg`); it is
  never body copy, labels or numbers. Glow (`shadow.glow-berry|glow-iris`) is limited to the
  primary action, play affordance and ambient artwork accents — never a table row, text or
  border. No sparkle, particles, confetti or patterned cover placeholders.
- Calm still comes from subtraction: one filled primary button visible at a time, one accent
  emphasis per screen, no decorative counters or badges for states an icon already carries, and
  anything that can be deleted without changing the task is deleted.

**R4. Motion with purpose.**
Motion orients, confirms or accompanies playback; it is never personality.

- Durations and easings are tokens (`motion.duration.instant|fast|base|slow|long`, `motion.easing.*`)
  and only `transform` and `opacity` animate; layout and shadow properties do not.
- Ambient motion (vinyl rotation, progress ring, playing equaliser, ambient glow breathing) runs
  only while audio is playing, pauses when playback pauses or the window is hidden, and stops
  entirely under `prefers-reduced-motion: reduce` (all durations resolve to 0 ms).
- Motion confirms interaction (hover, press, toggle, toast) but never delays it; no parallax,
  no bounce on transport or seek, no auto-playing text marquee, no shimmer on skeletons and no
  indeterminate loop that outlives its request.
- A static render of a paused screen shows the same hierarchy as the playing one; state is
  never carried by motion or colour alone; every action also has a keyboard path and focus
  ring.

**R5. Density is not decoration.**
The desktop table is dense because the data is dense: that buys more rows, not micro-labels,
captions, dividers or explanatory chrome inside the row.

*Review question, asked before adding anything to a screen:* "If I delete this, does the user
still know what to do?" If yes, delete it.

---

## 2. The single-user mental model

The owner runs the server and owns every byte in it. There is no second person in any flow, and
no screen may imply one.

**What follows from it:**

| Rule | Consequence in the UI |
| --- | --- |
| No account chrome | No avatar, no profile menu, no account switcher, no "signed in as". The sidebar ends at Settings; there is no profile or footer identity element. |
| No sharing affordances | No share sheet, no public links, no collaborator mentions, no "send to friend". |
| No roles or permissions | No "admin" label, no owner/member distinction, no greyed-out admin-only controls. |
| Devices, not people | Sessions are listed as devices with last-seen timestamps. A device is revoked to protect the library, not to manage a team. |
| Server identity lives in Settings | Version, capabilities, limits and storage are read from `/server/info` and `/server/stats` on **Settings → Server** (cached info from the session snapshot; a failed fetch shows the query's error banner with Retry). There is no explicit online/offline status or last-checked timestamp in Settings, and the sidebar carries no library badge, server box or track-count footer (R3/R4: depth with purpose; calm by subtraction). |
| Sign-out is an access action | Wording: "Sign out of this device". It is a security action and a confirm, not a celebration. |
| Errors are never social | Never "You don't have permission". The only actor is the server: "The server could not read that file." |
| Undo beats permission | Because it is one person's data, the UI errs toward safe, reversible defaults and explicit undo rather than modal gates. |

**Empty state is a first-class first-run state.** A brand-new install has an empty library by
definition. It offers exactly one action — upload — because R1 allows one action and no sentence.
While that button is on screen the app bar's own upload action stands down: one action is one
control, and two controls with the same accessible name are a defect a screen reader reads twice
and a test resolves by luck. A user who already has a library on disk configures
`LIBRARY_SCAN_ROOTS` on the server (a docker-mount concern, documented in
`docs/ops/DEPLOYMENT.md`); the library fills on the next scan.
The client does not invent an endpoint, a second button or an empty-state link for it.

---

## 3. Information architecture

The desktop client exposes the content model (`tracks`, `albums`, `artists`, `genres`,
`playlists`, `collections`). The layout below is its only presentation:
[ADR-0023](../docs/adr/0023-desktop-only-client.md) removed the second client.

### 3.1 Desktop (Electron)

```
┌───────────────────────────────┬──────────────────────────────────────────────┐
│ SIDEBAR 252                   │ TOPBAR 60 · ⌘K / Ctrl+K palette              │
│                               │  [search] [upload]                           │
│ ◉ brand mark                  ├──────────────────────────────────────────────┤
│                               │                                              │
│ ── Browse ──                  │  ROUTE CONTENT                               │
│  Home          (root /)       │                                              │
│  Tracks        (/tracks)      │   Home        hero + rails, 54px cards       │
│  Albums                       │   Tracks      table, 54px comfortable rows   │
│  Artists                      │   Albums      grid of 168px cards            │
│  Genres                       │   Album       204px art + track list         │
│  Needs review  (2)            │   Artist      header + albums + tracks       │
│  Search                       │   Playlist    header + ordered rows          │
│  For You      (capability)    │   Search      grouped results by entity      │
│  Playlists                    │   Stats       ranked lists + year in review  │
│  + New playlist               │   Organise    dry-run rename diff (Settings) │
│  Stats                        │                                              │
│  Organise                     │   Upload      importer drawer (over any route)│
│  Settings                     │                                              │
├───────────────────────────────┴──────────────────────────────────────────────┤
│ PLAYER DOCK 78 (inside 92 clearance) — floating glass, radius xl             │
│ [56 art] title/artist | ⏮ ⏯ ⏭ | 1:12 ──waveform── 3:40 | volume | queue (Q)  │
└──────────────────────────────────────────────────────────────────────────────┘
  NOW PLAYING — full-screen overlay from the dock artwork; vinyl, progress ring,
  waveform/seek, transport, queue; Esc returns focus to the dock
  COMMAND PALETTE — ⌘K / Ctrl+K overlay: navigation, actions, library results
  QUEUE — inside the full-screen Now Playing overlay, toggled by Q / dock button
  IMPORTER DRAWER — right glass overlay, toggled by U / topbar upload button
  TRACK PANEL 400 — track detail; [Remove from library] opens the confirm dialog (ADR-0019)
  Selection — Ctrl/Cmd+click a row, Ctrl/Cmd+A for the loaded rows; Delete opens the same dialog
```

Routes are addressable, and are the ones the desktop router registers: `/` (Home), `/home`
(redirects to `/`), `/tracks` (still addressable), `/albums`, `/albums/:albumId`, `/artists`,
`/artists/:artistId`, `/genres`, `/genres/:genreId`, `/playlists`, `/playlists/:playlistId`,
`/needs-review`, `/search`, `/stats`, `/organise`, `/for-you`, `/downloads` and `/settings`, so that Back, deep
links and window restore behave.
Overlays (Now Playing with its queue, importer/upload drawer, command palette) are NOT routes: closing
the overlay returns to the route underneath. Home is the root landing; with an empty library it
is the same single empty state with Upload as the only action (§1.1 R1). Playlists and
collections are MVP; Search, Stats, Organise and Recommendations are implemented and
capability-gated: without the capability the nav item is hidden and the route redirects to
Tracks, so an older server degrades by absence. Routes exist from day one so deep links never
404 in a confusing way (§4). The desktop restores the last route on launch; nothing else about
the UI is persisted.

---

## 4. Screen inventory

Milestones: **MVP** = M2 client scope, **M3** = stats, search, multi-device resume,
**M4** = analysis, transcode, recommendations. Lyrics were scheduled for M4, did not ship with it,
and shipped as a post-1.0 slice ([ADR-0032](../docs/adr/0032-lyrics.md)). A screen marked M3 is present in navigation on day one but renders the
*labelled* placeholder, never a dead link.

| # | Screen | Purpose | Primary action | Milestone | Empty / loading / error |
| --- | --- | --- | --- | --- | --- |
| 1 | Connect | Point the client at a server; verify reachability | Connect | MVP | E: form, no library context · L: inline status row "Checking…" · Err: "No response from that address" + Test again |
| 2 | Login | Authenticate against the known server | Sign in | MVP | L: button busy, fields locked · Err: `invalid_credentials` inline under fields |
| 3 | Tracks | Find and play anything (direct route; Home is root) | Play track | MVP | E: "Your library is empty" + Upload · L: 12 skeleton rows · Err: retry banner above table · A play/pause button over the row thumbnail is revealed on row hover/focus-within as an additional pointer affordance: it shows Pause and pauses the current row while that row is playing, otherwise it shows Play and plays (or resumes) the row; Enter and double-click still play the row, and double-clicking the thumbnail button plays it instead of toggling it off |
| 4 | Albums | Visual browse | Open album | MVP | E: "No albums yet" · L: 8 skeleton cards · Err: inline banner |
| 5 | Album detail | Play or queue a whole album, or start radio from it; inspect metadata | Play album or Play radio | MVP | L: header + 8 skeleton rows · Err: "That album is no longer in your library" + Back · Gated on both the `enrichment.musicbrainz` capability and `features.externalEnrichment: true`: a Metadata section shows cached external facts (including genres and safe release-group links) and `Refresh metadata` once a cache row exists; the header uses the cached external cover through the media proxy when no embedded cover exists, with the monogram fallback; absent without either gate |
| 6 | Artist detail | See an artist's albums and tracks; start radio from the artist | Play artist or Play radio | MVP | E: "No albums under this artist" · L: skeleton header · Gated on both the `enrichment.musicbrainz` capability and `features.externalEnrichment: true`: the header shows the cached artist photo (Deezer or Wikimedia) through the media proxy with a monogram fallback, and a Metadata section shows cached external facts (description, aliases, genres, members, popularity, safe links, tags) plus `Refresh metadata` once a cache row exists; absent without either gate · `More artists` lists related artists from `GET /artists/{artistId}/related` (shared genres and album credits), hidden while no artist scores |
| 7 | Genres / Genre detail | Browse by normalised genre | Filter to genre | MVP | E: "No genres yet — tracks without a genre are listed as Unsorted" |
| 8 | Playlist detail | Ordered list, manual or smart | Play playlist | MVP | E: icon + `Playlist empty` + Add tracks · Err: rule invalid, one line; a rejected reorder restores the previous order with one line (AC-28) · The tracklist rows carry the same thumbnail play/pause button as the Tracks table, revealed on row hover/focus-within and toggling the current row without leaving the playlist · The Playlists page offers `From pattern`: six presets (by artist, genre, decade, format, recently added, most played) build a smart playlist's rules with the existing closed vocabulary and `POST /playlists`, with no new API |
| 9 | Upload / Importer drawer | Acquire music: dropzone, per-file queue | Add files | MVP | E: dropzone · L: queued → hashing → uploading (`bytes / expected · %`, determinate violet bar) → processing (indeterminate bar only while in flight); done/duplicate retire after 5 s; failed stays with one line + Retry unless `file_damaged` (Damaged, no Retry); summary `3 imported · 1 uploading · 1 failed`; floating glass drawer over scrim with opaque fallback, ambient motion paused/static under reduced motion |
| 10 | Metadata review | Fix low-confidence tags before they rot | Save changes | MVP | E: "Nothing to review" · Err: inline field errors |
| 11 | Import results | Durable outcome of a batch | Open imported track | MVP | E: n/a · Err: listed per file with reason |
| 12 | Player dock | Persistent transport + waveform seek + volume; shuffle/repeat modes and the resume seek; expands into Now Playing | Play / pause | MVP (modes M3) | L: disabled transport, no track · Err: "Could not play this file" in the dock with Retry; floating glass dock over scrim inside 92 px clearance · the dock waveform previews the target while dragging and mutes the stream until the pointer is released, then commits the seek once |
| 13 | Queue (inside Now Playing overlay) | Reorder, remove, see what is next; clearing or removing shows Undo | Reorder | MVP | E: "Nothing queued" · L: skeleton 4 rows · Each row carries the thumbnail play/pause overlay on hover/focus-within, playing that queue entry or toggling the current one |
| 14 | Settings → Sessions | Revoke a lost device | Revoke | **M3 — not shipped** | v1 exposes only `POST /auth/logout {allDevices:true}`; the per-device list arrives with M3 (API.md §13). L: 2 rows · Err: "Could not revoke; try again" |
| 15 | Settings → Server | `/server/info`: version, capabilities, limits, storage | Re-check | MVP | L: skeleton · Cached info from the session snapshot has no timestamp · Err: the `/server/info` query's `ErrorBanner` with Retry when the fetch fails |
| 16 | Needs review | Tracks with low metadata confidence | Review | MVP | Seeded smart collection, backed by `metadataConfidence` · E: icon + `Nothing to review` |
| 17 | Stats | Top tracks, albums and artists and the year in review, read-only | (read-only) | **M3 — shipped** | Gated on both `stats.detail` and `features.statsDetail`; the nav item and route render nothing without either gate · the year-in-review section shows the year's totals, one monthly row per month with plays (titled by month name; zero months are omitted — a bare month number is neither a name nor a number with a unit, §1.1 R1/R2) and top tracks, and is absent for a year with no plays · the year section covers the server's current calendar year only (no year selector is shipped, so last year's review is not reachable) |
| 18 | Search | Cross-entity query | Open result | **M3 — shipped** | Gated on the `search` capability (`features.search`); the nav item and route render nothing without it · E: `No results for "<query>"` echoes the query as data, shown only when Tracks, Albums and Artists are all empty · L: 6 skeleton rows · Err: banner with Retry |
| 19 | Recommendations / mood collections | Content-based suggestions (`GET /recommendations/*`, capability `recommendations`) | Play track | **M4 — shipped** | Every row carries its reason as a badge (`Similar`, `You play`, `Rediscover`), never a sentence · a capability-gated `/for-you` route with the two labelled lists and `Play radio` in the track panel and on the album and artist pages · E: `Nothing forgotten` / `No discovery yet` / `Nothing similar` · Err: one line + Retry, never an empty list |
| 20 | Track detail | File-level facts (format, bitrate, plays), add to playlist and remove; capability-gated external facts | Remove from library | MVP | Right panel. Confirm names the track, offers keep-the-file, and deletes it only after `DELETE` is typed (ADR-0019) · Err: inline banner, panel stays open · Gated on both the `enrichment.musicbrainz` capability and `features.externalEnrichment: true`: a Metadata section shows cached external facts (including genres) with `Refresh metadata` once a cache row exists; absent without either gate |
| 21 | Organise library | Dry-run rename diff into the canonical tree; apply moves files | Organise library | **M3 — shipped**, gated on `library.organise` | E: icon + `Library organised` · L: skeleton rows · Err: banner with Retry. Settings → Library shows the plan (`from` → `to`) as the page list before any confirmation. Apply requires typing `ORGANISE` and is the only call that moves a file; a failed plan or apply renders Err with Retry and keeps the dialog open |
| 22 | Home | Root landing `/`; continue listening, album of the week, year pulse, Made for you, recent additions, artists, genres and rediscoveries with server reasons | Continue listening / open destination | **MVP — Afterglow** | E: icon + `Library empty` + Upload as the one action · L: skeleton hero + rails · Err: one line + Retry; reads existing list/stats/recommendation endpoints and capability gates only; ambient colour from the playing artwork behind content |
| 23 | Now Playing overlay | Full-screen playback from the dock artwork: scratchable vinyl, progress ring, waveform/seek, transport, queue and radio | Play / pause / seek / scratch | **MVP — Afterglow** | Overlay, not a route; `Esc`/close returns focus to the dock · L: neutral artwork placeholder + disabled transport · E: `Nothing queued` · Err: `Could not play this file` + Retry · ambient rotation/equaliser/glow pause with playback or hidden window and stop under reduced motion; the waveform is a focusable `role="slider"` with `aria-valuetext` and Home/End/arrow keys · the drawn record is a vertical `role="slider"` (`Scratch record`): drag up/down or hold `↑`/`↓` to bend pitch 0.5–1.75× while held, releasing restores 1× |
| 24 | Command palette | `⌘K` / `Ctrl+K` overlay for navigation, actions and library results on any route | Run command / open result | **MVP — Afterglow** | Overlay, not a route; `↑/↓`, `Enter`, `Esc`, focus trap and focus restore · E: `No commands or results for "<query>"` echoing the query as data · L: pending results within the existing search route; no new endpoint |
| 25 | Downloads | Opt-in Soulseek search and durable download queue (ADR-0031): search results show file, format, size, bitrate, length and peer; each download shows status, progress, advisory warning, error and its resulting track | Search / Download / Add anyway / Retry | **Post-M4 — shipped**, gated on both `soulseek` and `features.soulseek` | E: `No downloads` · `No results for "<query>"` · L: 5 skeleton rows while a search runs, 3 while the queue loads · Err: one-line banner with Retry · awaiting-confirmation shows the suspected-lossy line with `Add anyway` and `Discard`; failed shows the reason with `Retry`; succeeded shows `Already in library` or `Added to library` and `Open track` |

Screens 22–24 are the Afterglow surfaces ([ADR-0030](../docs/adr/0030-afterglow-visual-language.md));
they use the existing MVP routes/data and add no endpoint. One row is
labelled and absent in v1: 14 (Sessions) exposes only `POST /auth/logout {allDevices:true}`
and gains the per-device list with M3. The rest ship: 17 (stats) is gated on `stats.detail` and
`features.statsDetail`, 18 (search) on `features.search`, 19 (recommendations) on the `/for-you`
route, 21 (organise) is Settings → Library behind the typed `ORGANISE` gate, and 25 (Downloads)
is gated on both `soulseek` and `features.soulseek`.

---

## 5. Core flows

Each flow lists what the user does and what the client must be doing at the same time. API names
refer to `ARCHITECTURE.md` §7; nothing here introduces a new endpoint or field.

### 5.1 First run — connect to a server

1. Window opens at 1280×800 (minimum 1024×720) with no sidebar, no player dock. A 440 px card is
   centred on `surface.canvas`; the page background is empty on purpose — there is nothing to
   navigate yet.
2. **Server URL** is focused, `numeric` stack off, URL in the default sans face. It is prefilled
   from the last successful connection or `http://localhost:8080`.
3. On blur (never per keystroke) the client calls `GET /health` with a 3 s timeout and renders
   one inline status row under the field: success dot + "Reachable · BerryDisco 0.1.4", or
   danger dot + "No response". A manual **Test again** appears after a failure.
4. If the scheme is `http` and the host is not loopback, a private range or `.local`, show a
   caution chip "Unencrypted connection" with one sentence of explanation. It is a warning, not
   a block: LAN deployments are a supported, documented case.
5. URLs are normalised on submit: trailing slash stripped, missing scheme prefixed with `https`,
   path preserved (`pi5.lan/berrydisco` → `https://pi5.lan/berrydisco`).
6. **Connect** expands the same card into the credential fields (no wizard, no page change): the
   URL collapses to a summary line with an **Edit** affordance. Email, password, and a disabled
   "Two-factor" row (ADR-0004: designed for, not shipped).
7. Enter submits. Failure of `invalid_credentials` renders under the password field, focus
   returns to it, and the message is announced once (`aria-live="polite"`). Transport failures
   keep the entered credentials and offer **Test again**.
8. Success: the server URL and refresh token are persisted by the main process; the router
   replaces the card with the Home route (`/`). No splash, no carousel. If the library is empty,
   Home opens directly into its single empty state with Upload (5.2 step 1).

### 5.2 Login (returning user)

1. The card opens in the credential state with the server summary visible.
2. **Sign in** disables and shows an in-button spinner (never a full-screen spinner).
3. On success the shell mounts once: sidebar, topbar, player dock, and the last route restored by
   the desktop window state.
4. On failure, five attempts per 15 minutes are rate-limited server-side; the UI says "Too many
   attempts. Wait a minute and try again." and disables the button with a countdown.
5. **Change server** returns to 5.1 without clearing the current session until a new login
   succeeds (prevents being stranded offline).

### 5.3 Upload — desktop drag & drop

1. Dragging files over any part of the window raises a **whole-window** drop overlay: 2 px berry
   border inset 8 px, `upload.dropzone-bg` tint, copy "Drop to add to your library" plus a
   `numeric-md` summary ("4 files · 1.2 GB"). Dropping on the table does not trigger playback.
2. On drop the importer drawer opens on the right as a floating glass layer over a
   `color.scrim.modal` with an opaque `color.glass.fallback` when `backdrop-filter` is unsupported,
   and appends one row per file in selection order. The list is virtualised (ADR-0017); rows
   never reorder after creation.
3. Each row enters **queued**, then **hashing** (`sha256` is required by `POST /uploads`), shown
   as `Hashing 34%` plus a violet determinate bar. Files whose extension is not in the allow-list
   are never queued: the allow-list is the server's (`limits.allowedCodecs` on `GET /server/info`),
   not a constant in the client, so the dialog and the server cannot drift. The selection is
   filtered before the drawer opens and the whole selection produces one line, `3 files skipped`
   (a toast, §7). Cover art and `.cue`/`.log` sidecars are ignored, not counted. A file whose
   *bytes* disagree with its extension is still refused, by the server, after hashing (5.6 step 3).
4. `POST /uploads {filename, size, sha256, albumHint?}`. If the response has
   `alreadyExists: true`, the row becomes **duplicate**: neutral badge "Already in library",
   a link to the existing track, and no bytes are sent.
5. Chunked `PUT /uploads/{id}/chunks/{index}` runs sequentially per file, two files in parallel.
   Progress is `bytes_received / bytes_expected`, sampled at 10 Hz, rendered as
   `182.4 MB / 412.8 MB · 44%` in `numeric-md` next to a violet bar. Pause and resume are always
   available; resuming continues from the last acknowledged chunk index.
6. `POST /uploads/{id}/complete` returns `202 {importId}`; the row becomes **processing**
   (indeterminate bar, "Reading tags and artwork"). The client polls at 1 s, backing off to 5 s
   after 30 s: the importing set in one request (`GET /imports?ids=`), or one row on its own
   (`GET /imports/{id}`) when it is the only one.
7. On `status: "done"` the row becomes **done**: success check, the resolved title in
   `title-sm`, and "Open" to jump to the track. It leaves the list **five seconds** after it
   settled, as does `duplicate` ("Already in library") and `cancelled`: the drawer is the work in
   flight, not a log, and a folder import otherwise ends as a scroll of things that already
   happened. Failures do not retire — `error_code` stays and `Retry failed` lives on those rows.
   The footer keeps the record (item 8), and `Clear finished` is still what drops a row from the
   queue itself; retirement only decides what is drawn.
8. The drawer footer is a running summary: "3 imported · 1 uploading · 1 failed" with
   **Retry failed (1)**, counted over every row of the batch, retired or not. Closing the drawer
   changes nothing; the sidebar Upload item carries a violet count badge while a batch is
   active, and exactly one notification fires when the batch settles — never one per file.

### 5.4 Metadata review

1. When a batch settles with low-confidence tracks (`metadata_confidence: low`), the drawer
   advances to **step 2 — Review** and the footer reads "Review 2 files". The step is optional and
   never blocks playback; imported tracks are already in the library.
2. One card per file: cover thumb 56, and editable Title, Artist, Album, Album artist, Year,
   Genre, Track no, Disc no. Codec, bitrate, sample rate, channels and size are read-only, in
   `numeric-md`, with a hairline above them.
3. Validation is inline and specific: year outside 1900–current, track number below 1, empty
   album. The field gets a danger border and one sentence under it; **Save** disables while any
   card is invalid.
4. A duplicate detected by `sha256` (or an identical album+track number) shows a `warning` banner
   above the fields: "Already in library · 320 kbps MP3" with **Open** and a **Skip this file**
   toggle, default on. Skipping leaves the library untouched.
5. **Save** issues `PATCH /tracks/{id}` only for changed tracks, updates rows optimistically, and
   confirms with a toast carrying **Undo** (which re-PATCHes the previous values). Writes are
   online-only: if the server is unreachable, Save is disabled with "Connect to the server to
   save changes" — nothing is queued.
6. Closing the drawer or stepping back with unsaved edits raises a confirm sheet: "Discard 3
   unsaved changes?" (destructive `Discard`, neutral `Keep editing`).

### 5.5 Playback and queue

1. Activating a row (Enter, double-click, or the thumbnail play button) plays it and replaces the queue with the current
   list **in the current sort order**, with the activated row as the starting index. When that row is already the
   current track, the thumbnail button shows Pause and toggles pause/resume without restarting the queue;
   a double-click on the thumbnail plays the row and never leaves it current-but-paused.
2. The stream is `GET /tracks/{id}/stream` with a `Range` request; artwork is fetched at the
   player-dock size. Playback state is local (Zustand + `<audio>` + Web Audio graph); the server
   only receives telemetry.
3. Starting a track from an album, playlist or search results always states the queue context in
   the player: "Playing from *Vermilion Hours*".
4. Seeking is optimistic: the thumb moves immediately, the request follows, and a failed seek
   snaps back with one inline line in the dock/Now Playing ("Could not seek in this file").
5. **Next/Previous** follow the queue. Previous restarts the current track when elapsed > 3 s. It uses
the registered `<audio>` element, so the button, the `MediaTrackPrevious` shortcut and MediaSession
`previoustrack` all reset `currentTime` to 0 and keep the current track (at queue start it also
resets to 0 instead of stopping).
6. Dragging reorder inside the queue is available; keyboard users get
   `Alt+↑/↓` on the focused row (WCAG 2.5.7: dragging always has a non-drag alternative).
7. Playback telemetry is batched (10 events or 30 s) and posted to `/playback/events`. It never
   blocks or interrupts playback and never toasts on failure.
8. If the server goes away mid-track, the current buffer finishes, then the transport disables
   with "Server unreachable. Retrying."

**Shuffle and repeat are M3** (`PRODUCT_SPEC.md` §6.1) and ship, off by default.
Shuffle builds a seeded permutation of the queue once, with the playing row pinned first; Next and
Previous walk that order, so Previous after a shuffle plays the row that actually preceded this one,
and removing a track remaps the order instead of reshuffling the rest. Repeat cycles off → all → one:
`all` wraps to the first row of the order, `one` replays the row that ended without reloading it
(a manual Next still advances). The slots in the transport stay where the MVP reserved them, so
the bar did not reflow when they were enabled. State is announced, never colour alone: the renderer
uses `aria-pressed` with the `is-active` transport fill and no mode label, and the berry tint is
reinforcement. Telemetry reports the playhead as `positionMs`, which is what `GET /server/playback`
resumes from.

**Lyrics (ADR-0032).** A `Lyrics` toggle in the Now Playing secondary row swaps the right column's
title block and queue for the full lyric view: a compact track header (40 px artwork thumbnail,
`title-sm` title over `body-sm` artist, provider and `Refresh lyrics` control) over a centred
lyric column masked by a vertical edge fade (`gradient.lyric-fade`). Lines follow a size/colour
ladder from the active line (`display-md` `text.primary`) through its neighbours (±1 `title-lg`
`text.secondary`, ±2 `title-sm` `text.tertiary`) to far lines (`body-md` `text.tertiary`),
auto-centred in the scroll area (`smooth`, `auto` under reduced motion). The active line settles
in with a transform transition and a duplicate `aria-hidden` berry layer fills it left-to-right
as the line is sung (`--lyric-progress` from the rAF loop while playing). While playing, the
active line follows the `<audio>` element on animation frames (the store's `currentMs` ticks only
on `timeupdate`); paused it follows `currentMs`, so a seek updates it immediately. Under reduced
motion the rAF loop and fill layer are dropped and the active line stays static `text.primary`.
The waveform, transport and secondary row stay pinned. In track view the current synced line
appears as a one-line truncated subtitle under the artist/album meta and opens the lyric view on
click; it is hidden before the first line, for plain-only lyrics and for instrumental tracks.
Plain-only lyrics render as static centred lines; an instrumental track shows `Instrumental`.
States: `Loading lyrics` (1.5 s polling bounded to 30 s while the worker fetches), `No lyrics`,
`Could not load lyrics` + `Retry`, and a `Refresh lyrics` control that calls the manual refresh
route. The surface renders only when `/server/info` advertises `lyrics` and `features.lyrics`;
`ENABLE_LYRICS=false` hides it.

**Resume from another device** is an offer, not an action, and it is asked once per session from
`GET /server/playback`, filtered to other devices and to listens that did not finish. It is a
persistent toast (`Resume playback`, action `Resume track`) when the position is at least 3 s in
and at least 15 s from the end; the toast never appears while this device already has a queue,
accepting it plays the track and seeks through the player's pending-seek slot, and dismissing it
settles the offer. It is not a modal, carries no sentence, and is capability-gated (AC-03): a
server without `playback.resume` shows nothing.

### 5.6 Recovering from a failed upload

1. Every failure is attached to its row, not to the batch. The drawer keeps failed rows until
   dismissed so the outcome survives a closed drawer.
2. **Network interruption.** The row pauses with "Connection lost. Retrying in 8 s" and retries
   three times with exponential backoff. Resume continues from the last acknowledged chunk; it
   never restarts from byte 0.
3. **Mis-labelled container** (ALAC bytes named `.mp3`, APE, WMA, DSD). The extension is only a
   pre-filter (§5.3 step 3), so the server is what refuses this file: the row carries "This file
   type isn't supported yet. ALAC, APE, WMA and DSD arrive in M4." Actions: **Remove** only — no
   Retry, because retrying cannot succeed. The same sentence appears in the import results list,
   so the rejection is not only a transient drawer row.
4. **Size or duration limits** (> 2 GB, > 4 h per ADR-0005). Failed with the limit named, plus
   the file's actual size in `numeric-md` so the user can see why.
5. **Server restarted mid-upload.** A chunk `PUT` returning 404 orphans the `uploadId`. The
   client re-creates the upload exactly once, resets the row's progress to 0 and labels the row
   "Restarted" so progress appearing to go backwards is explained.
6. **Disk full on the server.** The `complete` step fails; the row reads "The server is out of
   space. Free space in `data/inbox` and retry." with the technical code in `mono` beneath.
7. **Damaged file.** Every upload is decoded for corruption during import, before indexing
   (ADR-0025). A repairable FLAC is silently repaired losslessly and imported with its new
   digest; an unrecoverable or non-FLAC corrupt file ends `failed` with `file_damaged`, and its
   row reads **Damaged** with the one-line message "This file is damaged and could not be
   repaired." and no Retry. The failure is non-retryable, so `Retry failed` leaves that row out.
8. Batch-level recovery: **Retry failed (2)** re-enters the pipeline for failed rows only;
   successfully imported rows are untouched. A digest of the batch ("3 imported, 2 failed") stays
   in the drawer footer until dismissed.

### 5.7 Soulseek download (opt-in)

1. The owner opens **Downloads** (only when `/server/info` carries `soulseek` and
   `features.soulseek`) and types a query. `POST /soulseek/searches` starts the search; the page
   polls `GET /soulseek/searches/{searchId}` and shows results arriving (a `Searching` status,
   skeleton rows until the first result), each row naming the file, format, size, bitrate, length
   and peer availability.
2. **Download** on one result. `POST /soulseek/downloads` accepts only `(searchId, resultId)`;
   the server re-resolves the remote path, enforces the free-space and active-download bounds
   and returns a durable record. The button becomes a status pill on the result; the queue at
   the bottom shows the record and polls while anything is active.
3. The worker downloads through slskd, validates through the same integrity pipeline as an
   upload and, when it is not flagged, hands the bytes to `import.upload`. Success shows
   **Added to library** (or **Already in library** with the existing track) and **Open track**;
   a rejection shows its one-line reason and **Retry** without adding a track.
4. A lossless file that looks like it came from a lossy source stops at **Check file** with the
   advisory line and two actions: **Add anyway** continues the import; **Discard** cancels the
   record and deletes the staged bytes. An unanswered record expires after 48 hours.
5. Active records show a determinate progress bar with **Cancel**; failed or cancelled records
   show **Retry**. Nothing in this flow is a modal dialog; the page reports failures in one line
   with **Retry**.

---

## 6. Interaction rules

### 6.1 Keyboard map (desktop, global unless a text field has focus)

| Key | Action | Notes |
| --- | --- | --- |
| `Space` | Play / pause | Never while a text input, textarea, select or contentEditable element has focus; works when a button, link, row or the document body has focus, and never activates the focused control; ignores Alt/Meta/Ctrl/Shift, repeats and IME composition |
| Media Play/Pause, Media Next, Media Previous, Media Stop | Play/pause, next, previous, stop | Hardware media keys; when `navigator.mediaSession` exists the player's MediaSession handlers are the only transport path and DOM `Media*` keydown is ignored (no double invocation); without MediaSession the DOM keydown fallback works even while a text field or modal has focus |
| OS media controls | Play, pause, stop, next, previous, seek | Media Session action handlers (`play`, `pause`, `stop`, `previoustrack`, `nexttrack`, `seekto`) plus `MediaMetadata` (title, artist, album, cover) from the player dock/Now Playing, registered once; each action invokes its transport once, and Previous resets the audio element past 3 s |
| `Enter` | Play focused row / activate | In tables, plays; on cards, opens |
| `Shift+Enter` | Play next | Inserts after the current track |
| `Ctrl/Cmd+Enter` | Add to queue | Appends, does not start |
| `↑` / `↓` | Move row focus | Roving tabindex: one tabbable row plus its row action buttons; other rows stay out of the tab order |
| `Home` / `End` | First / last row | `PgUp`/`PgDn` move one viewport (14 rows) |
| `←` / `→` | Seek −5 s / +5 s | `Shift` = 30 s |
| `Ctrl/Cmd+←` / `→` | Previous / next track | |
| `Alt+↑` / `↓` | Volume ±5 % | `Alt+Shift` = ±1 % |
| `Alt+↑` / `↓` (focused queue row) | Reorder the focused queue row in the displayed play order | Handled on the row and stops propagation so volume does not also change |
| `M` | Mute toggle | Restores previous level |
| `/` | Focus search | Selects existing query |
| `Ctrl/Cmd+K` | Toggle command palette | Global overlay on any route; filters commands and library results from the existing search, `↑/↓`, `Enter`, `Esc` closes and restores focus |
| `Esc` | Clear search, else clear the row selection, else close overlay | Never closes the window; closes Now Playing or the command palette and restores focus to the trigger |
| `U` | Toggle importer drawer | Works from any route; ignores modifiers, repeats and IME composition, never fires from a text field |
| `Q` | Toggle Now Playing overlay containing its queue | Same guards as `U` |
| `Ctrl/Cmd+A` | Select all loaded rows | Enables bulk queue / remove |
| `Shift+Space` / `Ctrl/Cmd+Space` | Toggle the focused row in the selection | The keyboard equivalent of `Ctrl/Cmd+click`; plain `Space` stays Play/Pause |
| `Ctrl/Cmd+click` | Toggle one row in the selection | `aria-selected` + the inline-start rule; the row's title still opens on a plain click |
| `Delete` | Remove selected from library | Confirm dialog, see 6.3 |
| `?` | Keyboard help sheet | Toggles the sheet; lists the active shortcuts |
| `Tab` / `Shift+Tab` | Move focus | Focus ring is always visible, never clipped; overlays trap Tab inside the top layer |

Rules: no single-letter shortcut fires while an input is focused; `Space` is not a single-letter
shortcut and follows its own row (owned by text fields, never by buttons or links). The modal scrim
blocks `Space`, `Q`, `U` and `Esc` while a dialog is open; when MediaSession is absent the DOM
media-key fallback is evaluated before that guard so hardware keys still control transport while
a modal or text field has focus (when MediaSession exists its handlers are the only path).
Shortcuts are not remappable in the MVP but are documented in-app; the player keeps working when
focus is anywhere.

### 6.2 Focus management

- Focus is visible on every interactive element: 2 px `--component-focus-ring` at 2 px offset,
  including rows, chips, toggles and the seek slider. `:focus-visible` semantics: pointer clicks
  do not draw the ring, keyboard navigation always does. Input-like controls (text/search
  inputs, `.fake-input`, `.search-inline`, `.filter-field`, `.search-big`, `.field
  input/select/textarea`, `.input`, `.select`, `.inline-control select`, `.detail-playlist
  select`, `.rule-editor select/input`) are the documented exception: their focus state is the
  1 px `component.input.border-focus` + `component.input.bg-focus` change without an outer ring
  or halo (`DESIGN_SYSTEM` §7.2), while buttons, links, rows, cards, toggles and sliders keep
  the 2 px ring.
- Overlays (Now Playing with its queue, importer drawer, command palette, modal) trap focus, set
  `aria-modal` where modal, and restore focus to the invoking element on close. `Esc` closes;
  a drawer never steals focus from a field the user is typing in on another surface — but it
  does take focus when opened by keyboard. The command palette focuses its input on open and
  returns focus to the route control that opened it.
- Route changes move focus to the route's `<h1>` and announce the new screen once. The scroll
  container gets `scroll-padding-bottom: 92px` (`layout.desktop.player-bar-height`) so the
  floating dock (78 px inside 14 px inset) never obscures a focused row (WCAG 2.4.11).
- Row focus and row selection are separate concepts: focus is where the keyboard is, selection
  is what an action applies to. Selection is announced ("3 selected").
- The importer drawer's list is `aria-live="polite"` only for *state changes of the focused row*;
  progress ticks are throttled to one announcement every 10 s to avoid flooding.

### 6.3 What a destructive action must confirm

| Action | Dialog? | Copy requirement |
| --- | --- | --- |
| Remove track(s) from library | Yes | Names the count. Two choices, one dialog: **keep the file** ("the audio file stays on the server and a rescan adds it back") or **delete it** ("deletes the audio file from the server; it cannot be undone"). Deleting the file requires typing `DELETE`; keeping it does not. Default is delete (ADR-0019). Never "Delete forever". |
| Delete playlist / smart collection | Yes | Names the playlist and item count. |
| Sign out of this device | Yes | "You'll need your password to sign back in." |
| Revoke a device | Yes | Names the device and its last-seen time. |
| Cancel an in-flight upload | Yes | States how many bytes already sent will be discarded. |
| Discard unsaved metadata | Yes | Counts the changed files. |
| Organise library (apply) | Yes | Names the move count and shows the first planned `from` → `to` entries. Typing `ORGANISE` is required before the confirm enables; the dry-run plan alone moves nothing. |
| Clear the queue | No | Undo toast, 5 s. |
| Remove one row from the queue | No | Undo toast. |
| Retry / pause / resume an upload | No | Not destructive. |

Confirm dialogs: destructive button on the right, `danger` filled with `text.inverse`; the safe
action is the default focus; `Esc` cancels; the dialog states the consequence, not the question
("This removes 12 tracks from the library index."). The two typed confirmations are device
revocation and deleting audio files (`DELETE`), and both exist because neither action can be
undone from the app.
revocation is *not* typed either — this is one person's data and the confirm is not a safety
theatre exercise.

---

## 7. Content and copy

**Voice.** A knowledgeable friend who runs the same setup: direct, specific, unexcited. Sentence
case everywhere. No exclamation marks. No emoji, ever (they render differently per platform and
lie about meaning in a media library). No "Oops", no "Whoops", no "Uh oh", no "Awesome!". No
marketing adjectives — the product is not "powerful", "seamless" or "magical".

**Person.** Second person for the user, third person for the server. "Your library"; "the server
could not read this file". Never "we" (there is no we — the user runs it).

**Error formula (one line, ≤ 12 words).** Icon, what happened, one action: "Upload stopped at
44 %. Retry". Never a three-sentence explanation. The cause appears only when it is known and
changes what the user does ("Server unreachable"). The technical code (`error.code`) lives behind
a disclosure in `numeric-md`; it is never the message and never a second visible line. Errors are
the one place where a short sentence is allowed; everything else follows R1.

**No blame.** Never "You entered an invalid URL", "You must…", "Invalid input". Use "That address
doesn't look like a server URL. It should start with `http://` or `https://`." The subject of a
failure is the system or the thing, not the person.

**Number, date, size formats.** All dashed through the locale, but internally fixed: durations
`m:ss` and `h:mm:ss` only above an hour; file sizes binary (`412.8 MB`, `1.2 GB`); bitrate
`320 kbps` / `1411 kbps`; sample rate `44.1 kHz` / `96 kHz`; dates relative under 7 days
("3 days ago") and absolute after (`12 Nov 2026`); counts with thousands separators (`9,214`).
Durations and sizes never use the proportional stack.

**Button labels.** Verb + object where ambiguity is possible: "Import 4 files", "Retry 2
uploads", "Organise library", "Remove from library". Never "OK", "Yes", "Submit", "Continue" alone.
Loading state keeps the label and adds a spinner ("Importing…" is allowed; the label does not
collapse to "…").

**Empty states** are icon + at most three words + one action: a ghost library glyph, `Library
empty`, and `Upload`. The cause is visible from the screen; it is not restated in a sentence.

**Copy budget.** The limits are normative; exceeding one is a review failure.

| Element | Budget | Example |
| --- | --- | --- |
| Screen title | ≤ 3 words | `All tracks` |
| Button | verb + object, ≤ 3 words | `Import 4 files` |
| Empty state | icon + ≤ 3 words + one action | glyph · `Library empty` · Upload |
| Row secondary line | data only, ≤ 2 values | `Halcyon Drift · 6:12` |
| Toast | ≤ 4 words | `Upload complete` |
| Error | ≤ 12 words + one action | `Upload stopped at 44 %. Retry` |
| Tooltip | ≤ 4 words, only for a non-obvious glyph | `Expand sidebar` |
| Helper / subtext | **0 words — does not exist** | — |

**Copy that must never exist** (banned strings, enforced by review): "Are you sure?", "Something
went wrong", "An error occurred", "Welcome back!", "Let's get started", "Enjoy your music!",
"Upgrade", "Premium", "Share with friends", "Sign in with Google".

---

## 8. Accessibility targets

Target: **WCAG 2.2 level AA**, verified per release against the checklist in
`docs/qa/TESTING.md`. Below are the commitments that constrain design decisions, with the
measured evidence for this palette.

### 8.1 Contrast evidence (computed from `tokens.json` v2.0.0, sRGB relative luminance)

AA requires 4.5:1 for normal text, 3:1 for large text (≥ 18.66 px bold / 24 px regular) and 3:1
for non-text UI (WCAG 1.4.11). Every ratio below is computed from the current token palette
(Afterglow, [ADR-0030](../docs/adr/0030-afterglow-visual-language.md)); translucent glass pairs are
composites over the named scrim or opaque fallback.

| Pair | Ratio | Verdict |
| --- | --- | --- |
| `text.primary` #F7F4FF on canvas #06050D | **18.68** | AAA |
| `text.primary` on surface #0D0A1A / raised #130F24 / overlay #1A1530 | **17.98 / 17.24 / 16.20** | AAA |
| `text.secondary` #BEB4DC on canvas / surface / raised / overlay | **10.39 / 10.00 / 9.59 / 9.01** | AAA |
| `text.tertiary` #968CB8 on canvas / surface / raised / selected | **6.51 / 6.27 / 6.01 / 5.64** | AA |
| `text.tertiary` on overlay #1A1530 | 5.65 | AA (non-essential metadata; overlays use secondary for metadata) |
| `text.quaternary` #7D7399 on canvas / surface | **4.62 / 4.45** | canvas AA; surface fails normal text — reserved non-text decoration |
| `text.disabled` #5A526E on canvas | 2.77 | exempt (disabled) |
| `text.on-accent` #1A0510 on berry.500 #FF5CA8 | **6.85** | AA — berry buttons use near-black, not white |
| `text.on-accent` on berry.400 #FF7BB7 / berry.300 #FF9BCB / berry.200 #FFC2DD | **8.17 / 10.07 / 13.06** | AA/AAA |
| `text.on-accent` on berry.600 #E0308A / berry.700 #C41E74 | **4.62 / 3.53** | berry.600 AA; berry.700 fails — never `on-accent` on berry.700 |
| `text.on-brand` #FFFFFF on `gradient.brand` stops #C41E74 / #6C3CE0 / #3558D6 | **5.55 / 6.25 / 5.97** | AA — white text only with the brand gradient or berry.700 |
| White #FFFFFF on berry.500 | 2.86 | **fails** — forbidden |
| `text.primary` on berry.500 | 2.63 | **fails** — forbidden |
| `berry.500` / `berry.400` / `berry.300` as text on canvas | **7.10 / 8.47 / 10.43** | AA/AAA |
| `berry.600` as text on canvas | 4.79 | AA (reserved for borders/icons in component use) |
| `violet.400` / `violet.500` on canvas | **7.45 / 4.79** | AA |
| `violet.600` #6C3CE0 on canvas | 3.25 | fails — decoration only |
| `teal.400` / `teal.500` on canvas | **13.71 / 10.94** | AAA |
| `blue.400` / `blue.500` on canvas | **8.21 / 5.49** | AA; `blue.600` 3.40 fails — decoration only |
| `gold.400` / `gold.500` on canvas | **13.35 / 11.09** | AAA |
| `semantic.success` / `warning` / `info` on canvas | **11.80 / 11.09 / 9.55** | AAA |
| `semantic.danger` #FF6470 on canvas / surface / overlay | **7.06 / 6.80 / 6.12** | AA |
| `text.inverse` #06050D on danger #FF6470 | **7.06** | AA (destructive button) |
| `border.control` #665C74 on canvas / surface | **3.23 / 3.11** | input outlines + persistent visible label |
| focus ring `berry.400` #FF7BB7 on canvas / overlay | **8.47 / 7.34** | passes 1.4.11 (needs 3:1) |
| `status.offline` #8B8297 on raised #130F24 | 5.12 | reserved status colour; not a text substitute |
| Selected row #251228: primary / secondary / tertiary | **16.17 / 8.99 / 5.64** | AA/AAA |
| `gradient.text` stops #FFC2DD / #FF7BB7 / #C9B8FF / #5EEAD4 on canvas | **13.54 / 8.47 / 11.38 / 13.71** | AA min; large display headings only (R3) |
| `glass.fill` #110D21 at 72 % over `scrim.modal` over canvas (≈ #0E0A1B): primary / secondary / tertiary | **17.94 / 9.97 / 6.25** | AA (composite; always pair with scrim + fallback) |
| `glass.fill-strong` #120E22 at 94 % over `scrim.modal` over canvas (≈ #110D21): primary / secondary / tertiary | **17.53 / 9.74 / 6.11** | AA (composite; palette/modals) |
| `color.glass.fallback` #130F24: primary / secondary / tertiary | **17.24 / 9.59 / 6.01** | AA (opaque fallback when `backdrop-filter` is unsupported) |

**D-01, D-02 and D-03 were fixed in `tokens.json` v1.1.0** (2026-12-05) and remain closed after
the v2.0.0 re-palette ([ADR-0030](../docs/adr/0030-afterglow-visual-language.md)): the current
equivalents are `text.tertiary` (6.51 / 6.27 / 6.01 / 5.64), `border.control` (3.23 / 3.11) and
`component.button.primary.bg-pressed` berry.700 with `text.on-brand` (5.55). The historical
v1.1.0 evidence is recorded in `DESIGN_SYSTEM.md` §2.4.

No open contrast defects remain. White on a plain berry fill (2.86:1), `text.primary` on
berry.500 (2.63:1) and `text.on-accent` on berry.700 (3.53:1) are **forbidden combinations**,
not defects: nothing in the system may produce them. Glass text is valid only over a scrim with
the opaque fallback available (§2.5); each screen's axe run verifies the rendered composite.

### 8.2 Commitments

- **Target size** — every control is ≥ 24×24 px (WCAG 2.5.8) and ≥ 32 px
  for row-level actions; 48 px is the standard, not the exception.
- **Keyboard only** — every MVP flow is completable with the keyboard, including
  upload (file dialog), metadata review, queue reorder and confirm dialogs. No hover-only
  affordance carries a unique action: the track thumbnail's play/pause button is an additional
  pointer affordance, revealed on row hover and focus-within and mirrored by Enter on the row and
  double-click play; it shows Play when idle and Pause on the playing row.
- **Reduced motion** — `prefers-reduced-motion: reduce` sets all
  motion durations to 0 ms (`motion.reduced-motion.override`): drawer, palette and Now Playing
  transitions become cuts, hover scale is removed, and ambient loops (vinyl rotation, progress
  ring, playing equaliser, artwork glow breathing) stop on a static frame. Progress bars keep
  updating position (they are data, not decoration) but stop easing. No parallax, no marquee,
  no bouncing, no shimmer; a paused or reduced-motion screen still carries playback state by
  icon, text and position.
- **Player semantics** — the player dock and Now Playing overlay form a named `region`
  ("Player"); the transport buttons are buttons with `aria-label` ("Play", "Pause", "Next
  track"); the seek control is an `input[type=range]` with `aria-valuetext` ("1 minute 12
  seconds of 3 minutes 40"); the queue toggle reports `aria-expanded`; on track change a single
  `aria-live="polite"` announcement reads "Now playing: Nightshift Assembly by Halcyon Drift".
  Now Playing is a focus-trapped overlay whose close restores focus to the dock trigger;
  the dock seek is a real range input and the Now Playing waveform is a focusable `role="slider"`
  with `aria-valuetext` and Home/End/arrow keys, so a drawn waveform is never the only way to seek;
  the record's scratch bend is a second focusable vertical `role="slider"` with `aria-valuetext`
  (`Normal speed` / `N% faster` / `N% slower`) and `↑`/`↓` keys, so the pointer gesture is never
  the only path.
- **Colour is never the only signal.** Status, selection, "needs review" and upload failure each
  carry an icon or a shape as well as a hue: failure = alert glyph; needs review = diamond glyph;
  playing = static three-bar mark (or playing equaliser while music plays) + berry text;
  selected = berry 2 px leading rule + `aria-selected`. A short word is shown only where the
  glyph alone is ambiguous (R2). Red/green is never the sole difference between two states
  (deuteranopia-safe check in review).
- **Text scaling** — the desktop supports 100–150 % OS scaling without loss of function.
  At 1.5×, table rows grow (row height becomes `max(54px, 1.5em line box)` from
  `layout.desktop.row-height-comfortable`), columns drop in the documented order (see §9), and
  no text is clipped or truncated to nothing.
- **Focus not obscured** — sticky topbar, floating dock (78 px dock inside 92 px clearance) and
  overlays never cover the focused element: scroll padding equals the dock clearance, overlays
  set the content inert.
- **Accessible authentication** (3.3.8) — no CAPTCHA, no memory test; paste is allowed in both
  password fields; a password manager must work (correct `autocomplete` attributes).
- **Consistent help** (3.2.6) — one help entry in Settings. No inline help
  links inside flows: a control that needs a link to be understood is redesigned (R1).

---

## 9. Density and responsive behaviour

Density comes from component padding tokens, never from ad-hoc values (`DESIGN_SYSTEM.md` §4).

| Viewport | Sidebar | Table | Columns shown | Queue | Topbar |
| --- | --- | --- | --- | --- | --- |
| **≥ 1280 px** | 252 px, labels + count badges | 54 px comfortable rows (42 compact), 40 px art | #, title+artist, album, genre, format, bitrate, duration, added (8) | 360 px docked overlay, pushes nothing | search 280 + genre + format + upload |
| **1024–1279 px** | 72 px collapsed, icons + tooltips | 54 px rows (42 compact), 40 px art | #, title+artist, album, bitrate, duration (5) | 360 px overlay with scrim | search 220 as icon-expand, filters in one "Filters" button |
| **< 1024 px** (resize artefact only; the window enforces 1024×720) | overlay drawer, closed by default | 54 px rows, single column: art + title/artist + duration | 3 | full-width overlay | search icon only |

Column drop order when space is short: genre → added → format → album → bitrate. The title
column never drops and never goes below 240 px. The floating dock stays 78 px tall inside 92 px
clearance (`layout.desktop.player-bar-height`) at every width; below 1024 px volume collapses
into a popover and the queue button remains.

At ≥ 1280 px the content is capped at `layout.desktop.content-max-width` (1360) with 32 px
gutters, centred above the dock. Long lists are virtualised with sticky `label-xs` headers
whose letters do not animate on scroll.

---

## 10. Anti-patterns (explicitly rejected)

These are decisions, not preferences. A PR that introduces one is rejected with a link here.

1. **No infinite carousels.** Horizontal auto-advancing shelves do not exist. Discovery is a
   list, a grid, or a rule the user can read.
2. **No fake social.** No "followers", no "shared with you", no avatars, no reactions, no
   "friends are listening". Single user means single user.
3. **No algorithmic hero.** No full-bleed "Made for you" banner above the library. In M4
   recommendations are a collection like any other, labelled with the feature that produced it.
4. **No autoplay of recommendations.** The queue ends, or repeats. It never slides into content
   the user did not queue.
5. **No colour-only state.** Status is an icon and a shape; a word appears only where the glyph
   alone is ambiguous.
6. **No disappearing errors.** Failures that need a decision are inline and persistent, not a
   six-second toast.
7. **No spinners over 400 ms.** Skeletons that mirror the layout, with the count of expected
   items; a generic rotating circle is only acceptable inside a button.
8. **No modal on modal.** One overlay layer at a time; a confirm from inside a drawer replaces
   the drawer's content or waits for it to close.
9. **No drag-only action.** Reorder and queue insert have keyboard/menu paths.
10. **No unlabelled icon buttons.** Every icon-only control has an accessible name; a tooltip is
    added only when the glyph is not conventional (R2).
11. **No truncation without recourse.** A truncated title is exposed in full on hover/focus
    or in the detail panel; ellipsis is never the only access to a value.
12. **No "quality: high".** Real codec, bitrate, sample rate and size are shown; inventing a
    quality tier hides the user's own data (P1).
13. **No green = lossless, red = hi-res, or any semantic colour reused as a format badge.**
    Format is a neutral badge with mono values; colour means state.
14. **No raw gradients, glass or glow.** Depth is token-only and purposeful (R3, ADR-0030):
    gradients, glass blur, glow and accent shadows come from `tokens.json`; glass is only for
    floating layers over a scrim with an opaque fallback and never on table rows or content;
    glow is limited to primary actions and ambient artwork accents; gradient text is large
    display headings only; no sparkle, particles, confetti or patterned covers.
15. **No hamburger menu.** A 252 px sidebar is cheaper than a click.
16. **No hover-only affordance** for anything that changes state; hover reveals are limited to
    row actions that also appear on focus and on selection. The thumbnail play/pause button
    follows this rule: it is additive to Enter/double-click play and revealed on row hover and
    focus-within, showing Play or Pause to match the row's playback state.
17. **No "consume your library" gamification.** No streaks, no listening goals, no badges for
    behaviour.
18. **No uppercase body copy, no letter-spaced lowercase.** Case is a typographic token
    (`label-xs`), not a style choice per screen.
19. **No skippable onboarding tour.** The first screen does one job; there is nothing to tour.
20. **No mixed units.** Durations are always `m:ss`; never "3.4 minutes", never "204 s".
21. **No helper text, subtitles or explainer paragraphs inside the interface.** If the control
    needs one, redesign the control (R1).
22. **No idle or decorative looping animation.** Ambient motion (vinyl, progress ring, playing
    equaliser, artwork glow) runs only while music plays, pauses when playback pauses or the
    window is hidden, and stops under reduced motion; skeletons stay static; indeterminate bars
    travel only while their request is in flight. No shimmer, pulsing dots, marquee text,
    particles or looping shimmer decoration.
23. **No toolbar of counters or badges that repeats what the rows already say.**

---

## 11. Open questions

1. **Delete semantics.** Decided (ADR-0019): the client deletes the audio file with the row, by
   default, behind a typed confirmation; keeping the file is the alternative in the same dialog. If
   users report the confirmation as too heavy, M3 revisits a trash directory.
2. **Offline listening.** No offline write survives the removal of the Android client, which
   carried the only offline mutation queue
   ([ADR-0023](../docs/adr/0023-desktop-only-client.md)), and read-caching audio on desktop is not
   decided. Current answer: no — the desktop streams, and an unreachable server is reported in the
   dock/Now Playing (§5.5 step 8).
3. **Multi-device resume (M3).** Decided and shipped: `GET /server/playback` exists, and the player
   reports `positionMs` with every listen so a later session has a position. The offer is a
   persistent toast (see §5.5). A "continue listening" list across tracks is not built; the queue
   stays the user's.
4. **Smart collection editor.** Rules are a closed enum; the UX is a form of three rows, not a
   query builder. Needs a dedicated screen spec before M3.
5. **Lyrics (shipped, ADR-0032).** On-demand LRCLIB → lyrics.ovh lookup cached in `track_lyrics`,
   shown as a full synced lyric view plus a one-line live subtitle in Now Playing. No offline or
   embedded-tag lyrics; plain-only answers are not time-synced.
