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

> Known documentation gap: `ARCHITECTURE.md` cites `adr/0007-client-state-and-offline.md`, which
> is not yet in `docs/adr/`. Until it lands, §8.1 (Electron process boundaries) and §9 (state,
> sync and consistency) are the operative text, and the rules below follow them literally.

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
→ *Therefore the upload drawer stays usable while files upload, every file has its own row and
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

**P5. Dense on the desk, reachable on the phone.**
Desktop is a keyboard-driven table at 48 px rows where 40 tracks are visible at once. Android is
a thumb-reachable list at 64 dp rows with the transport never more than one gesture away.
→ *Therefore the two clients share tokens and states but not layouts, and a desktop pattern is
never "adapted" to mobile by shrinking it.*

**P6. Nothing happens silently.**
Import results, skipped duplicates, unsupported codecs, dropped downloads, unsent telemetry —
all of these are visible somewhere durable, not only in a toast.
→ *Therefore destructive and lossy outcomes get a persistent surface; toasts are only for
confirmations the user can also verify elsewhere.*

**P7. Motion is feedback, not personality.**
The player moves when the user moves it. Ambient animation competes with a waveform that is
already visually busy.
→ *Therefore durations are short (80–320 ms), easings are standard, and nothing loops except
loading indicators and the playing indicator.*

---

### 1.1 Restraint (normative — overrides aesthetics)

These five rules are not preferences. A screen that violates one is not done, however good it
looks. They exist because the product is used daily, for years, and decoration does not survive
repetition.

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
  explanation of the row. The sole exception is a recommendation row (§4 #21): its secondary
  line may also carry the server's `reason` label, which is server data about that row, not
  explanatory copy written by the interface.
- Toast: four words (`Upload complete`).
- Error: one line, twelve words, one action.

*Test:* delete every string that is not a name, a number or an action label. If the screen stops
working, the design was wrong, not the copy.

**R2. Icons and shapes before words.**
Encode meaning in a glyph, a filled/hollow shape, a position or a shape+colour pair, not in a text
badge.

- Icon-only is the default for conventional actions (play, pause, next, search, close, download,
  remove), always with an accessible name (`aria-label` / `accessibilityLabel`).
- Icon + label is allowed only for the primary action of a screen and for create/destroy actions,
  where a wrong guess is expensive.
- If an icon would need a sentence to be guessed, it is the wrong icon: use a short label instead.
  A tooltip is a discovery aid for the glyph, never the explanation of the control.
- Status is icon/shape/position first; colour is reinforcement, never the only channel.

**R3. No gradients, no glows, no sparkle.**
Flat fills only.

- No `linear-gradient` or `radial-gradient` in chrome, badges, charts, skeletons or cover
  placeholders. Real album art is user content and may contain anything; we never add gradient or
  blur overlays on it.
- No coloured `box-shadow`, no glow token, no decorative `filter: blur()`, no shimmer, no pulsing
  dots, no particle effects, no animated equaliser.
- Elevation is a 1 px border plus the surface ramp. A neutral black shadow is allowed only on true
  overlays (menu, modal, bottom sheet); nothing on the canvas casts a shadow.
- Cover placeholders are a flat `color.artwork.*` surface with a monogram or a simple geometric
  mark.

**R4. Calm by subtraction.**
One accent colour per screen, one filled primary button visible at a time, one source of emphasis.
If a screen can lose an element and still complete its task, it loses it.

- No decorative counters, no badges for states an icon already carries, no "new" dots, no
  dashboard furniture that does not change a decision.
- No separator between every section; space and the surface ramp group content.
- Numbers that inform stay (durations, bitrates, counts); numbers that decorate go.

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
| No account chrome | No avatar, no profile menu, no account switcher, no "signed in as". The sidebar footer is a **library badge**, not a user badge. |
| No sharing affordances | No share sheet, no public links, no collaborator mentions, no "send to friend". Android's *system* share sheet is an input path (receiving files), never an output. |
| No roles or permissions | No "admin" label, no owner/member distinction, no greyed-out admin-only controls. |
| Devices, not people | "Devices" lists the desktop and the phone with last-seen timestamps. A device is revoked to protect the library, not to manage a team. |
| One library badge | A single pill: server name, connection state, and library size — `● pi5.lan · 9,214 tracks`. It is the only persistent identity element in the product. |
| Sign-out is an access action | Wording: "Sign out of this device". It is a security action and a confirm, not a celebration. |
| Errors are never social | Never "You don't have permission". The only actor is the server: "The server could not read that file." |
| Undo beats permission | Because it is one person's data, the UI errs toward safe, reversible defaults and explicit undo rather than modal gates. |

The library badge states, in this order: connection (`online` / `offline` / `syncing`), server
host, track count. It is not a button that opens a profile; it opens **Settings → Server**,
which is where `/server/info` (version, capabilities, storage) lives.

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

Both clients expose the same content model (`tracks`, `albums`, `artists`, `genres`,
`playlists`, `collections`). Navigation differs because the input devices differ, not because
the model does.

### 3.1 Desktop (Electron)

```
┌───────────────────────────────┬──────────────────────────────────────────────┐
│ SIDEBAR 248                   │ TOPBAR 56                                    │
│                               │  [upload]                                  │
│ ◉ brand mark   Library badge  ├──────────────────────────────────────────────┤
│                               │                                              │
│ ── Browse ──                  │  ROUTE CONTENT                               │
│  Tracks        (default)      │                                              │
│  Albums                       │   Tracks      table, 48px rows, virtualised  │
│  Artists                      │   Albums      grid of 168px cards            │
│  Genres                       │   Album      240px art + track list          │
│                               │   Artist     header + albums + tracks        │
│  Needs review  (2)  filter    │   Playlist   header + ordered rows           │
│  Search                       │   Collection rules + result rows             │
│  Recommendations (capability) │   Search     grouped results by entity       │
│                               │                                              │
│ ── Playlists ──              │   Upload     drawer (over any route)         │
│  Late night                   │   Stats      ranked track/album/artist lists │
│  New in, 30 days              │   Organise   dry-run rename diff (Settings)  │
│  + New playlist               │                                              │
│                               │                                              │
│  Upload        (4)            │                                              │
│  Stats                        │                                              │
│ ─────────────────             │                                              │
│  ● pi5.lan · 9,214 tracks     │                                              │
│  412 GB used                  │                                              │
├───────────────────────────────┴──────────────────────────────────────────────┤
│ PLAYER BAR 88  [56 art] title/artist | ⏮ ⏯ ⏭ | 1:12 ──────waveform──── 3:40 │
│                                    | volume ── | queue (Q)                  │
└──────────────────────────────────────────────────────────────────────────────┘
  QUEUE PANEL 360 — right overlay, toggled by Q / player button
  UPLOAD DRAWER 520 — right overlay, toggled by U / topbar button
  TRACK PANEL 400 — track detail; [Remove from library] opens the confirm dialog (ADR-0019)
  Selection — Ctrl/Cmd+click a row, Ctrl/Cmd+A for the page; Delete opens the same dialog
```

Routes are addressable (`/tracks`, `/albums/:id`, `/artists/:id`, `/genres/:slug`,
`/playlists/:id`, `/collections/:id`, `/upload`, `/search`, `/stats`, `/organise`, `/for-you`,
`/settings/*`) so that Back, deep links and window restore behave. Overlays (queue, upload
drawer) are NOT routes: closing the drawer returns to the route underneath. Playlists and
collections are MVP; Search, Stats, Organise and Recommendations are implemented and
capability-gated: without the capability the nav item is hidden and the route redirects to
Tracks, so an older server degrades by absence. Routes exist from day one so deep links never
404 in a confusing way (§4).

### 3.2 Android (React Native)

What the phone client has, as built. A destination that does not exist is not listed here and not
rendered in the app; the phase that adds it updates this block (AGENTS.md §3).

```
BOTTOM NAV 72 (4 tabs, always visible when a route is not full-screen)
  [Library] [Search] [Playlists] [Settings]
  Search results come from GET /search, grouped by entity; the tab is a real field.

Library tab
  AppBar 56   "Library"                                  [upload]
  chips       Tracks · Albums · Artists · Genres · For you (Tracks is the default)
  list        64dp rows: 56dp art | title + artist · duration | ▷ (play from here)
  tap         row → track detail; ▷ → plays the loaded list from that row
  long-press  sheet: Track details · Remove from library (confirm names the count, ADR-0019)
  For you     two labelled lists — Forgotten favourites · Discovery — each row carrying its
              reason as a badge (Similar · You play · Rediscover) and playing its own list
  empty       glyph + "Library empty" + Upload
  FAB         none — upload is the AppBar action and the empty-state action

Playlists tab
  AppBar      "Playlists"                                [+]
  chips       Playlists · Collections
  playlist    64dp rows: glyph (manual ▤ / smart ⚙) | name | N tracks · duration
  detail      ordered rows; manual: drag handle + remove per row, [add tracks] in the AppBar
              smart: the rule tree at the top, membership read-only, [rules] in the AppBar
              overflow: Rename · Delete (Delete confirms with the item count)
  collections read-only rows with the server's evaluated count → rules + matching tracks
  empty       "No playlists yet" + New playlist · "No collections"

Search tab      field over GET /search, grouped Tracks · Albums · Artists; nothing under
                two characters; `Search unavailable` without the capability
Settings tab    Server · Capabilities · Account · Diagnostics (pending edits, while any) ·
                Session (sign out, all devices) · Stats · Downloads

MINI PLAYER 64 (above the nav, only when a queue is loaded)
  art 40 + title + artist | play/pause; tap opens Now playing

DETAIL ROUTES (keep the nav and the mini player)
  Track detail   file-level facts; AppBar: [radio] · [remove from library]
  Radio          /recommendations/radio?seedType=&seedId= from one track, album or artist;
                 rows carry their reason; the AppBar names the seed, not "Radio"

FULL-SCREEN ROUTES (hide both bars)
  Now playing    swipe down on the artwork, or ▽, collapses to the mini player; seek,
                 previous/play/next; shuffle toggles and repeat cycles off → all → one

SHEETS AND OVERLAYS (do not navigate)
  Upload sheet   modal bottom sheet, 90% height, per-file stage/progress
  New playlist   sheet: Playlist (name dialog) · Smart playlist (rules form)

SYSTEM ENTRY POINTS
  Media notification  transport controls (play/pause, previous, next) + seek bar
  ACTION_SEND / ACTION_SEND_MULTIPLE  not implemented: the picker inside the Upload sheet is
                                      the only way in, and Back has somewhere to go
  Deep link berrydisco://track/{id}   not implemented
```

Tab switching preserves each tab's scroll position and filter state for the session; it does not
preserve them across launches (there is no persisted UI state beyond the last route, which the
desktop restores and the phone does not need).

---

## 4. Screen inventory

Milestones: **MVP** = M2 client scope, **M3** = stats, search, offline downloads,
multi-device resume, **M4** = analysis, transcode, recommendations. Lyrics were scheduled for M4
and did not ship; no open plan carries them. A screen marked M3 is present in navigation on day
one but renders the *labelled* placeholder, never a dead link.

| # | Screen | Purpose | Primary action | Platform | Milestone | Empty / loading / error |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Connect | Point the client at a server; verify reachability | Connect | Both | MVP | E: form, no library context · L: inline status row "Checking…" · Err: "No response from that address" + Test again |
| 2 | Login | Authenticate against the known server | Sign in | Both | MVP | L: button busy, fields locked · Err: `invalid_credentials` inline under fields |
| 3 | Tracks | Default home; find and play anything | Play track | Both | MVP | E: "Your library is empty" + Upload · L: 12 skeleton rows · Err: retry banner above table |
| 4 | Albums | Visual browse | Open album | Both | MVP | E: "No albums yet" · L: 8 skeleton cards · Err: inline banner |
| 5 | Album detail | Play or queue a whole album, or start radio from it; inspect metadata | Play album or Play radio | Both | MVP | L: header + 8 skeleton rows · Err: "That album is no longer in your library" + Back |
| 6 | Artist detail | See an artist's albums and tracks; start radio from the artist | Play artist or Play radio | Both | MVP | E: "No albums under this artist" · L: skeleton header |
| 7 | Genres / Genre detail | Browse by normalised genre | Filter to genre | Both | MVP | E: "No genres yet — tracks without a genre are listed as Unsorted" |
| 8 | Playlist detail | Ordered list, manual or smart | Play playlist | Both | MVP | E: icon + `Playlist empty` + Add tracks · Err: rule invalid, one line; a rejected reorder restores the previous order with one line (AC-28) |
| 9 | Upload | Acquire music: dropzone, per-file queue | Add files | Both | MVP | E: dropzone · L: hashing/uploading rows · Err: per-row failure, batch keeps going |
| 10 | Metadata review | Fix low-confidence tags before they rot | Save changes | Both | MVP | E: "Nothing to review" · Err: inline field errors |
| 11 | Import results | Durable outcome of a batch | Open imported track | Both | MVP | E: n/a · Err: listed per file with reason |
| 12 | Player bar | Persistent transport + seek + volume; shuffle/repeat modes and the resume seek | Play / pause | Desktop | MVP (modes M3) | L: disabled transport, no track · Err: "Could not play this file" in the bar with Retry |
| 13 | Queue panel | Reorder, remove, see what is next | Reorder | Desktop | MVP | E: "Nothing queued" · L: skeleton 4 rows |
| 14 | Now playing | Full-screen transport, artwork, queue/lyrics | Play / pause | Android | MVP (shuffle and repeat M3) | Lyrics tab: "Arrives in M4" · Err: offline and not downloaded → "This track is not downloaded" · A resume point from another device shows as one button, `Continue from 3:03` |
| 15 | Offline manager | See and manage explicit downloads | Remove download | Android | **M3 — shipped** | E: `No downloads` with no explanatory sentence · each row is the stored copy, badged `Stored copy` · failed tracks are their own rows with one `Retry downloads` · the storage line is `used / budget` · Err: one-line banner, the list stays |
| 16 | Settings → Sessions | Revoke a lost device | Revoke | Both | **M3 — not shipped** | v1 exposes only `POST /auth/logout {allDevices:true}`; the per-device list arrives with M3 (API.md §13). L: 2 rows · Err: "Could not revoke; try again" |
| 17 | Settings → Server | `/server/info`: version, capabilities, storage | Re-check | Both | MVP | L: skeleton · Err: unreachable, values shown as last known with timestamp. Android adds a *Diagnostics* section whose one row is `Pending edits` with a count, shown only while the offline queue is not empty |
| 18 | Needs review | Tracks with low metadata confidence | Review | Both | MVP | Seeded smart collection, backed by `metadataConfidence` · E: icon + `Nothing to review` |
| 19 | Stats | Top tracks, albums and artists and the year in review, read-only | (read-only) | Both | **M3 — shipped** | Desktop gated on `stats.detail`; the nav item and route render nothing without it · the year-in-review section shows the year's totals, one monthly row per month with plays (titled by month name; zero months are omitted — a bare month number is neither a name nor a number with a unit, §1.1 R1/R4) and top tracks, and is absent for a year with no plays · the year section covers the server's current calendar year only (no year selector is shipped, so last year's review is not reachable from either client) · Android: the year section and three independent ranking sections under it share the 30-play floor; a section under 30 plays shows `Not enough plays yet` instead of a list; each section's failure is its own one-line banner with Retry; `Stats unavailable` when the capability is absent |
| 20 | Search | Cross-entity query | Open result | Both | **M3 — shipped** | Desktop gated on the `search` capability (`features.search`); the nav item and route render nothing without it · E: `No results for "<query>"` echoes the query as data · L: 6 skeleton rows · Err: banner with Retry · Android: grouped Tracks/Albums/Artists, `No results` when all three are empty, nothing under two characters |
| 21 | Recommendations / mood collections | Content-based suggestions (`GET /recommendations/*`, capability `recommendations`) | Play track | Both | **M4 — shipped on both clients** | Every row carries its reason as a badge (`Similar`, `You play`, `Rediscover`), never a sentence · Android: two labelled lists behind the Library's *For you* chip, plus `Start radio` from a track, album or artist · Desktop: a capability-gated `/for-you` route with the two lists and `Play radio` in the track panel and on the album and artist pages · E: `Nothing forgotten` / `No discovery yet` / `Nothing similar` · Err: one line + Retry, never an empty list |
| 22 | Lyrics | Time-synced lyrics in now playing | Seek to line | Android | **M4 — not shipped** | "No lyrics for this track" |
| 23 | Smart rules | Inspect and edit a playlist's rule tree, as the closed field/operator vocabulary | Save | Android | MVP | E: one starter rule · Err: an invalid field/operator is refused inline, one line, before any request; the count shown is the server's last evaluation (v1 has no dry-run route) |
| 24 | Track detail | File-level facts (format, bitrate, plays) and the row's two writes: remove, or add to a playlist | Remove from library | Both | MVP | Desktop: right panel · Android: route. Confirm names the track, offers keep-the-file, and deletes it only after `DELETE` is typed (ADR-0019) · Err: inline banner, panel stays open |
| 25 | Organise library | Dry-run rename diff into the canonical tree; apply moves files | Organise library | Both clients implemented, gated on `library.organise`: desktop Settings → Library, Android Settings row (`settings-organise`) | **M3 — shipped on desktop and Android** | E: icon + `Library organised` · L: skeleton rows · Err: banner with Retry. The plan (`from` → `to`) is shown before any confirmation on both clients: on desktop as the page list, on Android as the dialog's first entries above the typed field, under the move-count line. Apply requires typing `ORGANISE` on both clients and is the only call that moves a file; a failed plan or apply renders Err with Retry and keeps the dialog open |

Screens 19–22 exist in the inventory so navigation, spacing and placeholder components are
designed once. 15 (offline manager), 19 (stats), 20 (search), 21 (recommendations) and 25
(organise) ship: stats and the offline manager are rows in Settings on Android, search is a tab,
recommendations are the Library's *For you* chip and the desktop's `/for-you` route, and organise
is Settings → Library on desktop and the Settings row on Android (typed `ORGANISE` gate on both).
22 (lyrics) stays empty-but-labelled and no other screen may
link to it as if complete.

---

## 5. Core flows

Each flow lists what the user does and what the client must be doing at the same time. API names
refer to `ARCHITECTURE.md` §7; nothing here introduces a new endpoint or field.

### 5.1 First run — connect to a server (desktop; Android is the same minus the window)

1. Window opens at 1280×800 (minimum 1024×720) with no sidebar, no player bar. A 440 px card is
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
   replaces the card with the Tracks route. No splash, no carousel. If the library is empty, the
   Tracks route opens directly into its empty state (5.2 step 1).

### 5.2 Login (returning user)

1. The card opens in the credential state with the server summary visible.
2. **Sign in** disables and shows an in-button spinner (never a full-screen spinner).
3. On success the shell mounts once: sidebar, topbar, player bar, and the last route restored by
   the desktop window state.
4. On failure, five attempts per 15 minutes are rate-limited server-side; the UI says "Too many
   attempts. Wait a minute and try again." and disables the button with a countdown.
5. **Change server** returns to 5.1 without clearing the current session until a new login
   succeeds (prevents being stranded offline).

### 5.3 Upload — desktop drag & drop

1. Dragging files over any part of the window raises a **whole-window** drop overlay: 2 px berry
   border inset 8 px, `upload.dropzone-bg` tint, copy "Drop to add to your library" plus a
   `numeric-md` summary ("4 files · 1.2 GB"). Dropping on the table does not trigger playback.
2. On drop the drawer opens at 520 px on the right and appends one row per file in selection
   order. The list is virtualised (ADR-0017); rows never reorder after creation.
3. Each row enters **queued**, then **hashing** (`sha256` is required by `POST /uploads`), shown
   as `Hashing 34%` plus a violet determinate bar. Files whose extension is not in the allow-list
   are never queued: the allow-list is the server's (`limits.allowedCodecs` on `GET /server/info`),
   not a constant in the client, so the dialog and the server cannot drift. The selection is
   filtered before the drawer opens and the whole selection produces one line, `3 files skipped`
   (a toast, §7). Cover art and `.cue`/`.log` sidecars are ignored, not counted. A file whose
   *bytes* disagree with its extension is still refused, by the server, after hashing (5.8 step 3).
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

### 5.4 Upload — Android share or browse

**Status (phase 2b, as built).** Implemented: the in-app picker (item 2, filtered to the server's
own allow-list, `limits.allowedCodecs`), one `3 files skipped` line when a pick contained audio
the server refuses, per-row stage and acknowledged-chunk progress, `duplicate` as "Already in
library", failures with the shared copy, cancel/retry per row (item 6's geometry), and the
batch-level `Stop 12 uploads` control with its single `Stopped 12 uploads` line.
Not implemented: the `ACTION_SEND` share target (item 1), the "Wi-Fi only" gate with its "Use
mobile data" escape (items 3 and 5), and item 7's five-second retirement — the sheet still keeps
every finished row, so the desktop drawer and the sheet diverge until it is ported (`apps/mobile`,
which needs the mobile toolchain to verify). Item 4's warning still holds:
the queue survives a restart because it is persisted, and the sheet never claims an interrupted
batch continues by itself.

1. **Share target.** From Files or another app: `ACTION_SEND_MULTIPLE` → the app opens on the
   Upload sheet with the files already staged, before any navigation. If the app was cold
   started, the sheet appears over the Library tab so Back has somewhere to go.
2. **In-app.** Library → overflow → **Upload** (there is no FAB; the primary action of the tab is
   browsing, not uploading). **Choose files** opens SAF multi-select, filtered by the extensions
   derived from the server's allow-list. The platform filter is advisory, so the sheet splits what
   came back: supported files are queued, the rest becomes one count line. The sheet shows name
   and size per pick, with total size in `numeric-md`.
3. The pipeline is the desktop pipeline (hash → `POST /uploads` → chunks → complete → poll
   `GET /imports/{id}`). It runs in a foreground service so that backgrounding the app does not
   stop it; the notification shows "Uploading 2 of 4 · 44%" and a Cancel that cancels the batch.
4. If the app process is killed, the client loses the batch; the server reaps stale `inbox/`
   directories after 48 h (ADR-0005). The UI never claims that an interrupted batch will
   continue on its own.
5. With "Upload over Wi-Fi only" enabled (default) and no Wi-Fi, rows sit in **waiting for
   Wi-Fi** instead of failing. The sheet states this once, at the top, and offers "Use mobile
   data for this batch".
6. Row states, copy and colours are identical to desktop. The sheet is 90 % height, drag handle
   36×4 dp, and its rows are the same component.

### 5.5 Metadata review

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

### 5.6 Playback and queue

1. Activating a row (Enter, double-click, tap) plays it and replaces the queue with the current
   list **in the current sort order**, with the activated row as the starting index.
2. The stream is `GET /tracks/{id}/stream` with a `Range` request; artwork is fetched at the
   player-bar size. Playback state is local (Zustand + `<audio>` + Web Audio graph on desktop,
   `just_audio` on Android); the server only receives telemetry.
3. Starting a track from an album, playlist or search results always states the queue context in
   the player: "Playing from *Vermilion Hours*".
4. Seeking is optimistic: the thumb moves immediately, the request follows, and a failed seek
   snaps back with one inline line in the player bar ("Could not seek in this file").
5. **Next/Previous** follow the queue. Previous restarts the current track when elapsed > 3 s.
6. Dragging reorder inside the queue is available on both platforms; keyboard users get
   `Alt+↑/↓` on the focused row (WCAG 2.5.7: dragging always has a non-drag alternative).
7. Playback telemetry is batched (10 events or 30 s) and posted to `/playback/events`. It never
   blocks or interrupts playback and never toasts on failure; pending events are counted in
   Settings → Diagnostics.
8. If the server goes away mid-track, the current buffer finishes, then the transport disables
   with "Server unreachable. Retrying." A downloaded track on Android keeps playing (5.7).

**Shuffle and repeat are M3** (`PRODUCT_SPEC.md` §6.1) and ship on both clients, off by default.
Shuffle builds a seeded permutation of the queue once, with the playing row pinned first; Next and
Previous walk that order, so Previous after a shuffle plays the row that actually preceded this one,
and removing a track remaps the order instead of reshuffling the rest. Repeat cycles off → all → one:
`all` wraps to the first row of the order, `one` replays the row that ended without reloading it
(a manual Next still advances). The slots in the transport stay where the MVP reserved them, so
neither bar reflowed when they were enabled. State is announced, never colour alone: the desktop
uses `aria-pressed` with the `is-active` transport fill and no mode label; Android puts the state in
the accessible name (`Shuffle`, `Repeat all`, `Repeat one`) and in `aria-selected`. The berry tint is
reinforcement. Telemetry reports the playhead as `positionMs` on both clients, which is what
`GET /server/playback` resumes from.

**Resume from another device** is an offer, not an action, and it is asked once per session from
`GET /server/playback`, filtered to other devices and to listens that did not finish. Android offers
it as one button below the seek, above the transport row (`Continue from 3:03`) when the position is past five seconds and
before 95 % of the track; pressing it moves the playhead and ignoring it leaves playback alone.
Desktop offers it as a persistent toast (`Resume playback`, action `Resume track`) when the position
is at least 3 s in and at least 15 s from the end; the toast never appears while this device already
has a queue, accepting it plays the track and seeks through the player's pending-seek slot, and
dismissing it settles the offer. Neither is a modal, neither carries a sentence, and both are
capability-gated (AC-03): a server without `playback.resume` shows nothing.

### 5.7 Offline download (Android · M3)

Implemented in `apps/mobile/src/features/downloads` (2026-12-10). A download is explicit and
album-scoped: the album header's **Keep offline** is the only entry point, and the offline
manager lists the rows. No other row carries a download affordance.

1. States: `queued`, `downloading`, `ready` and `failed`, one row per track in the app's SQLite
   database (`download_tracks`). A failure is a row with **Retry downloads**, not a toast.
2. Downloads are **explicit** and **serial**: one attempt at a time, because parallel FLACs on a
   phone finish none of them sooner and starve the player's stream. There is no Wi-Fi-only
   preference and no undo toast.
3. Eviction is least-recently-used against a size budget, with the currently playing track
   pinned: an explicit download may be evicted, the track being listened to never is.
4. Offline use: a `ready` row is played from the local file with no network; a track without one
   streams, and its failure is the failure the player shows. Metadata comes from the row, so the
   lock screen keeps the right title.
5. An album rebuilt from local rows is marked `staleSince` and never gains a track the server did
   not return.
6. Removing a download deletes the local file only.

### 5.8 Recovering from a failed upload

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
7. Batch-level recovery: **Retry failed (2)** re-enters the pipeline for failed rows only;
   successfully imported rows are untouched. A digest of the batch ("3 imported, 2 failed") stays
   in the drawer footer until dismissed.

---

## 6. Interaction rules

### 6.1 Keyboard map (desktop, global unless a text field has focus)

| Key | Action | Notes |
| --- | --- | --- |
| `Space` | Play / pause | Never while a text input, textarea or select has focus |
| `Enter` | Play focused row / activate | In tables, plays; on cards, opens |
| `Shift+Enter` | Play next | Inserts after the current track |
| `Ctrl/Cmd+Enter` | Add to queue | Appends, does not start |
| `↑` / `↓` | Move row focus | Roving tabindex: the table is one tab stop |
| `Home` / `End` | First / last row | `PgUp`/`PgDn` move one viewport (14 rows) |
| `←` / `→` | Seek −5 s / +5 s | `Shift` = 30 s |
| `Ctrl/Cmd+←` / `→` | Previous / next track | |
| `Alt+↑` / `↓` | Volume ±5 % | `Alt+Shift` = ±1 % |
| `M` | Mute toggle | Restores previous level |
| `/` | Focus search | Selects existing query |
| `Esc` | Clear search, else clear the row selection, else close overlay | Never closes the window || `U` | Toggle upload drawer | Works from any route |
| `Q` | Toggle queue panel | |
| `Ctrl/Cmd+A` | Select all rows in view | Enables bulk queue / download |
| `Ctrl/Cmd+click` | Toggle one row in the selection | `aria-selected` + the inline-start rule; the row's title still opens on a plain click |
| `Delete` | Remove selected from library | Confirm dialog, see 6.4 |
| `?` | Keyboard help sheet | Lists this table, read from `en.json` |
| `Tab` / `Shift+Tab` | Move focus | Focus ring is always visible, never clipped |

Rules: no single-letter shortcut fires while an input is focused; shortcuts are not remappable in
the MVP but are documented in-app; the player keeps working when focus is anywhere.

### 6.2 Gestures (Android)

| Gesture | Target | Action |
| --- | --- | --- |
| Tap | Row | Play (library/playlist/album), open (album card, artist) |
| Long-press | Row | Context sheet: Track details, Remove from library (`Play next` / `Add to queue` join it with the queue UI) |
| Swipe up | Mini player | Expand to now playing |
| Swipe down | Now playing | Collapse to mini player (drag follows the finger, release settles) |
| Horizontal drag | Seek bar / waveform | Scrub; release seeks once, not per pixel |
| Drag | Queue row handle | Reorder |
| Pull down | Library list | Re-sync metadata (`GET /tracks`), with a "Syncing" status row |
| Swipe left | Download row in Offline manager | Reveal Remove (destructive-styled, no dialog, undo toast) |
| Back gesture | Any route | Pops route; from Library, asks twice before exiting the app |

No gesture is the only way to do anything: every gesture action is also in the context sheet or
an overflow menu (WCAG 2.5.7). Shuffle, repeat and the radio action have no gesture on either
platform: every one of them is a visible control (§5.6), so nothing implies a mode the interface
cannot also show.

### 6.3 Focus management

- Focus is visible on every interactive element: 2 px `--component-focus-ring` at 2 px offset,
  including rows, chips, toggles and the seek slider. `:focus-visible` semantics: pointer clicks
  do not draw the ring, keyboard navigation always does.
- Overlays (queue panel, upload drawer, modal, Android sheet) trap focus, set `aria-modal`, and
  restore focus to the invoking element on close. `Esc` closes; a drawer never steals focus from
  a field the user is typing in on another surface — but it does take focus when opened by
  keyboard.
- Route changes move focus to the route's `<h1>` and announce the new screen once. The scroll
  container gets `scroll-padding-bottom: 88px` so the player bar never obscures a focused row
  (WCAG 2.4.11).
- Row focus and row selection are separate concepts: focus is where the keyboard is, selection
  is what an action applies to. Selection is announced ("3 selected").
- The upload drawer's list is `aria-live="polite"` only for *state changes of the focused row*;
  progress ticks are throttled to one announcement every 10 s to avoid flooding.

### 6.4 What a destructive action must confirm

| Action | Dialog? | Copy requirement |
| --- | --- | --- |
| Remove track(s) from library | Yes | Names the count. Two choices, one dialog: **keep the file** ("the audio file stays on the server and a rescan adds it back") or **delete it** ("deletes the audio file from the server; it cannot be undone"). Deleting the file requires typing `DELETE`; keeping it does not. Default is delete (ADR-0019). Never "Delete forever". |
| Delete playlist / smart collection | Yes | Names the playlist and item count. |
| Sign out of this device | Yes | "You'll need your password to sign back in." |
| Revoke a device | Yes | Names the device and its last-seen time. |
| Cancel an in-flight upload | Yes | States how many bytes already sent will be discarded. |
| Discard unsaved metadata | Yes | Counts the changed files. |
| Organise library (apply) | Yes | Names the move count and shows the first planned `from` → `to` entries. Typing `ORGANISE` is required before the confirm enables; the dry-run plan alone moves nothing. |
| Remove an offline download | No | Deletes the local file only; no undo. |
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
uploads", "Keep offline", "Remove download". Never "OK", "Yes", "Submit", "Continue" alone.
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
| Tooltip | ≤ 4 words, only for a non-obvious glyph | `Keep offline` |
| Helper / subtext | **0 words — does not exist** | — |

**Copy that must never exist** (banned strings, enforced by review): "Are you sure?", "Something
went wrong", "An error occurred", "Welcome back!", "Let's get started", "Enjoy your music!",
"Upgrade", "Premium", "Share with friends", "Sign in with Google".

---

## 8. Accessibility targets

Target: **WCAG 2.2 level AA**, on both platforms, verified per release against the checklist in
`docs/qa/TESTING.md`. Below are the commitments that constrain design decisions, with the
measured evidence for this palette.

### 8.1 Contrast evidence (computed from `tokens.json`, sRGB relative luminance)

AA requires 4.5:1 for normal text, 3:1 for large text (≥ 18.66 px bold / 24 px regular) and 3:1
for non-text UI (WCAG 1.4.11).

| Pair | Ratio | Verdict |
| --- | --- | --- |
| `text.primary` #F5F2F8 on canvas #0B0A0E | **17.80** | AAA |
| `text.primary` on surface #141219 / raised #1B1822 / overlay #241F2D | **16.76 / 15.78 / 14.47** | AAA |
| `text.secondary` #B0A7BC on canvas / surface / raised / overlay | **8.55 / 8.05 / 7.58 / 6.95** | AAA |
| `text.tertiary` #8B8297 on canvas / surface / raised / selected | **5.39 / 5.08 / 4.78 / 4.60** | AA (was 4.39 / 4.13 / 3.89 at #7C7389 — D-01) |
| `text.tertiary` on overlay #241F2D | 4.38 | not used on overlays — overlays use `text.secondary` |
| `text.disabled` #564E62 on canvas | 2.50 | exempt (disabled) |
| `text.on-accent` #1A0510 on berry.500 #F0478B | **5.57** | AA — this is why berry buttons use near-black, not white |
| `text.on-accent` on berry.400 #FF6FA5 / berry.300 #FF9BC0 | **7.52 / 9.97** | AA |
| `text.on-accent` on pressed #EB6698 | **6.42** | AA (D-02 fix) |
| `text.on-accent` on berry.600 #C9276B | **3.71** | fails — berry.600 is no longer a fill under text |
| White #FFFFFF on berry.500 | 3.51 | **fails** — forbidden |
| `text.primary` on berry.500 | 3.17 | **fails** — forbidden |
| `berry.500` as text on canvas / surface | **5.62 / 5.29** | AA |
| `berry.400` as text on canvas / overlay | **7.58 / 6.16** | AA |
| `berry.600` as text on canvas | 3.75 | fails — icon or border only |
| `violet.400` / `violet.500` on canvas | **7.25 / 5.17** | AA |
| `violet.600` on canvas | 3.47 | fails — decoration only |
| `teal.500` / `teal.400` on canvas | **10.57 / 13.34** | AAA |
| `semantic.success` / `warning` / `info` on canvas | **11.17 / 10.79 / 9.12** | AAA |
| `semantic.danger` #FF5C5C on canvas / overlay | **6.52 / 5.30** | AA |
| `text.inverse` #0B0A0E on danger #FF5C5C | **6.52** | AA (destructive button) |
| `border.strong` #3A3245 on surface | 1.52 | separators only, never an input boundary |
| `border.control` #665C74 on canvas / surface | **3.15 / 2.96** | input outlines (D-03) + persistent label at 8.05:1 |
| focus ring `berry.400` on canvas / overlay | **7.58 / 6.16** | passes 1.4.11 |
| `status.offline` #7C7389 on raised | 3.89 | passes for icons, not for text |
| Selected row #2A1724: primary / secondary / tertiary | **15.19 / 7.30 / 4.60** | AA |

**D-01, D-02 and D-03 are resolved in `tokens.json` v1.1.0** (2026-12-05). The values above are
the shipped ones; the old values are listed so anyone inspecting an older build knows what
changed and why.

| ID | Was | Now | Evidence |
| --- | --- | --- | --- |
| D-01 | `color.text.tertiary` #7C7389 — 4.39 / 4.13 / 3.89 | `#8B8297` | 5.39 / 5.08 / 4.78 / 4.60; 4.38 on overlay, so overlays use `text.secondary` |
| D-02 | `component.button.primary.bg-pressed` berry.600 — 3.71 against its label | `#EB6698` (berry.400 −8 % black) | 6.42 with `on-accent`; berry.600 stays a primitive for borders and insets, never a fill under text |
| D-03 | input outline `color.border.strong` — 1.52 | new `color.border.control` #665C74, wired to `component.input.border` | 3.15 on canvas / 2.96 on surface; identification is carried by the persistent visible label (8.05:1), per 1.4.11 |

No open contrast defects remain. `#FFFFFF` on a berry fill (3.51:1) and `text.primary` on
berry.500 (3.17:1) are **forbidden combinations**, not defects: nothing in the system may produce
them.

### 8.2 Commitments

- **Target size** — Android: every control is ≥ 48×48 dp including icon buttons with a 36 dp
  visual (a 48 dp hit area around a smaller visual box). Desktop: ≥ 24×24 px (WCAG 2.5.8) and ≥ 32 px
  for row-level actions; 48 px is the standard, not the exception.
- **Keyboard only** — every MVP flow is completable with the keyboard on desktop, including
  upload (file dialog), metadata review, queue reorder and confirm dialogs. No hover-only
  affordance carries a unique action.
- **Reduced motion** — `prefers-reduced-motion: reduce` / `MediaQuery.disableAnimations` sets all
  durations to 0 ms: sheet slide, artwork crossfade, queue reorder all become cuts. Progress bars
  keep updating position (they are data, not decoration) but stop easing. No parallax, no marquee,
  no bouncing, and no shimmer exists to disable (R3).
- **Player semantics** — the player is a named `region` ("Player"); the transport buttons are
  buttons with `aria-label` ("Play", "Pause", "Next track"); the seek control is an
  `input[type=range]` with `aria-valuetext` ("1 minute 12 seconds of 3 minutes 40"); the queue
  toggle reports `aria-expanded`; on track change a single `aria-live="polite"` announcement
  reads "Now playing: Nightshift Assembly by Halcyon Drift". Waveforms are `aria-hidden` and
  always sit inside a real range input — a drawn waveform is never the only way to seek.
- **Colour is never the only signal.** Status, selection, "needs review", offline and upload
  failure each carry an icon or a shape as well as a hue: offline = crossed-cloud glyph; needs
  review = diamond glyph; playing = static three-bar mark + berry text; selected = berry 2 px
  leading rule + `aria-selected`. A short word is shown only where the glyph alone is ambiguous
  (R2). Red/green is never the sole difference between two states (deuteranopia-safe check in
  review).
- **Text scaling** — desktop supports 100–150 % OS scaling without loss of function; Android
  supports font scale 0.85–2.0. At 1.5×, table rows grow (row height becomes `max(48px, 1.5em
  line box)`), columns drop in the documented order (see §9), and no text is clipped or
  truncated to nothing.
- **Focus not obscured** — sticky topbar, player bar and drawer never cover the focused element:
  scroll padding equals the bar height, overlays set the content inert.
- **Accessible authentication** (3.3.8) — no CAPTCHA, no memory test; paste is allowed in both
  password fields; a password manager must work (correct `autocomplete` attributes).
- **Consistent help** (3.2.6) — one help entry in Settings on both platforms. No inline help
  links inside flows: a control that needs a link to be understood is redesigned (R1).

---

## 9. Density and responsive behaviour

Density comes from component padding tokens, never from ad-hoc values (`DESIGN_SYSTEM.md` §4).

### 9.1 Desktop

| Viewport | Sidebar | Table | Columns shown | Queue | Topbar |
| --- | --- | --- | --- | --- | --- |
| **≥ 1280 px** | 248 px, labels + badges | 48 px comfortable rows, 40 px art | #, title+artist, album, genre, format, bitrate, duration, added (8) | 360 px docked overlay, pushes nothing | search 280 + genre + format + upload |
| **1024–1279 px** | 72 px collapsed, icons + tooltips, library badge reduced to a dot | 48 px rows, 40 px art | #, title+artist, album, bitrate, duration (5) | 360 px overlay with scrim | search 220 as icon-expand, filters in one "Filters" button |
| **< 1024 px** (resize artefact only; the window enforces 1024×720) | overlay drawer, closed by default | 48 px rows, single column: art + title/artist + duration | 3 | full-width overlay | search icon only |

Column drop order when space is short: genre → added → format → album → bitrate. The title
column never drops and never goes below 240 px. The player bar stays 88 px at every width;
below 1024 px volume collapses into a popover and the queue button remains.

At ≥ 1280 px the content is capped at `layout.desktop.content-max-width` (1440) with 32 px
gutters, centred above the player bar. Long lists are virtualised with sticky `label-xs` headers
whose letters do not animate on scroll.

### 9.2 Android

| Width | Layout |
| --- | --- |
| **< 600 dp (phone)** | One column. 64 dp rows, 56 dp artwork, bottom nav 72 dp, mini player 64 dp above it. Gutters 16 dp. Now playing artwork = `min(100vw − 32, 360)` dp. |
| **600–839 dp (small tablet / foldable open)** | Two panes 40/60: library list left, detail or now playing right. Bottom nav becomes a navigation rail (80 dp) — the same 4 destinations, same order. Mini player docks to the bottom of the right pane. |
| **≥ 840 dp (tablet)** | List + now playing permanently docked (360 dp), transport controls in the pane, no mini player. Upload sheet becomes a centred modal 480 dp wide. |

Landscape phone: the player collapses to a two-column now playing (artwork left at 40 % width,
controls right). The seek bar is always above the fold; the queue tab scrolls independently.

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
9. **No drag-only action.** Reorder, queue insert and download all have keyboard/menu paths.
10. **No unlabelled icon buttons.** Every icon-only control has an accessible name; a tooltip is
    added only when the glyph is not conventional (R2).
11. **No truncation without recourse.** A truncated title is exposed in full on hover/focus
    (desktop) or in the detail panel (both); ellipsis is never the only access to a value.
12. **No "quality: high".** Real codec, bitrate, sample rate and size are shown; inventing a
    quality tier hides the user's own data (P1).
13. **No green = lossless, red = hi-res, or any semantic colour reused as a format badge.**
    Format is a neutral badge with mono values; colour means state.
14. **No gradients, glows or sparkle.** Flat fills only; elevation is a border plus the surface
    ramp (R3). This bans the former brand gradient, coloured shadows, blur decoration and shimmer.
15. **No hamburger menu on desktop.** A 248 px sidebar is cheaper than a click.
16. **No hover-only affordance** for anything that changes state; hover reveals are limited to
    row actions that also appear on focus and on selection.
17. **No "consume your library" gamification.** No streaks, no listening goals, no badges for
    behaviour.
18. **No uppercase body copy, no letter-spaced lowercase.** Case is a typographic token
    (`label-xs`), not a style choice per screen.
19. **No skippable onboarding tour.** The first screen does one job; there is nothing to tour.
20. **No mixed units.** Durations are always `m:ss`; never "3.4 minutes", never "204 s".
21. **No helper text, subtitles or explainer paragraphs inside the interface.** If the control
    needs one, redesign the control (R1).
22. **No shimmer, pulsing dots or looping decorative animation.** Skeletons are static blocks;
    only the play/pause state and a bounded progress bar may animate.
23. **No toolbar of counters or badges that repeats what the rows already say.**

---

## 11. Open questions

1. **Delete semantics.** Decided (ADR-0019): the clients delete the audio file with the row, by
default, behind a typed confirmation; keeping the file is the alternative in the same dialog. If
users report the confirmation as too heavy, M3 revisits a trash directory.
2. **Desktop offline listening.** `docs/ARCHITECTURE.md` §9 allows exactly one offline write —
   the playlist-edit queue on mobile — but read-caching audio on
   desktop is not decided. Current answer: no — the phone is the offline client.
3. **Multi-device resume (M3).** Decided and shipped on both clients: `GET /server/playback` exists,
   and both players report `positionMs` with every listen so the next device has a position. The
   offer is one button below the seek, above the transport row on Android (`Continue from 3:03`)
   and a persistent toast on desktop (see §5.6). A "continue listening" list across tracks is not
   built; the queue stays the user's.
   **Lyrics stay deferred** (item 5): the now-playing tab keeps its `Arrives in M4` placeholder until
   `lyrics` lands in the contract, and nothing in this release promises time-sync.
4. **Smart collection editor.** Rules are a closed enum; the UX is a form of three rows, not a
   query builder. Needs a dedicated screen spec before M3.
5. **Lyrics (deferred, unassigned).** Static first, time-synced later; the now-playing tab must
   not promise sync until `lyrics` lands. M4 shipped without it.
