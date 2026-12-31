# Security

> Status: **Accepted** (2026-12-05) · Scope: M0–M2 (M3/M4 items marked) · Owner: maintainer
>
> Normative neighbours: [ARCHITECTURE](ARCHITECTURE.md) §5 flows, §6 data model, §8 clients;
> [ADR-0004](adr/0004-single-user-auth.md) auth; [ADR-0005](adr/0005-audio-storage-and-streaming.md)
> storage; [ADR-0006](adr/0006-metadata-and-classification.md) parsing; [DEPLOYMENT](ops/DEPLOYMENT.md)
> runbook; [TESTING](qa/TESTING.md) §4, the tests that enforce this document. A control with no
> named file and no named test is a wish; when code and this document disagree, one is a bug.

## 1. Scope and objectives

One account, no signup, no tenancy, and a server its owner routinely exposes to the public internet
behind Caddy. The job is not "protect many users from each other" but **protect one person's files
and sessions from the internet, a stolen device, and a hostile audio file**.

| # | Objective | Why it ranks here |
| --- | --- | --- |
| O1 | The software never destroys or corrupts library bytes | Audio is irreplaceable; the DB is rebuildable by rescan, files are not ([D5](ARCHITECTURE.md)) |
| O2 | No unauthenticated party reads or writes library data | Internet-facing; scanners are constant, not hypothetical |
| O3 | A stolen device is revocable within one refresh cycle | The most likely real compromise |
| O4 | A malformed audio file cannot execute code | Uploads are the only attacker input that reaches a parser |
| O5 | The server stays available for its owner | An outage is indistinguishable from data loss to a user |
| O6 | No data leaves the installation unless the owner asks | Self-hosting is a privacy promise, not a toggle |

Invariants, each asserted by a test in [TESTING §4](qa/TESTING.md):
1. Every `/api/v1` route requires a valid access token except `POST /auth/login`,
   `POST /auth/refresh` and `GET /health`. `POST /auth/logout` requires the access token and the
   refresh token in the body; `/auth/refresh` is authenticated by that token alone. `GET /metrics`
   is outside the JSON contract and requires `METRICS_TOKEN` (§10). Routes the contract marks
   `x-berry-milestone: M3` answer `404 not_found` in v1 ([API §12](api/API.md)).
2. Every library path read or written came from `resolveLibraryPath()` (§6.1); inbox and derived
   paths are built from server ids/digests under their roots, never user strings, and a source test
   asserts no other module joins user input onto a data root.
3. No password, token, `JWT_SECRET`, `Authorization` header, or refresh value reaches a log, an
   error body, or a crash report.
4. Defaults are closed: metrics off, crash reporting off, CORS allow-list empty, Postgres
   unpublished; enrichment is on by default (ADR-0026) and runs automatically in the background
   worker (ADR-0027) under the §6.6 guard and can be disabled with `ENABLE_ENRICHMENT=false`.
5. Replaying a request with the same `Idempotency-Key` never creates a second row and never
   returns 5xx ([ARCHITECTURE §5](ARCHITECTURE.md) rule 3).

## 2. Threat model

### 2.1 Assets

| Asset | C/I/A | Note |
| --- | --- | --- |
| `data/library/**` | integrity **critical**, availability high, confidentiality medium | Irreplaceable; confidentiality is "my taste in music" |
| Password hash, `JWT_SECRET`, `POSTGRES_PASSWORD` | confidentiality **critical** | The key mints access tokens, the hash is the account |
| `refresh_tokens.token_hash` | C/I **critical** | A live token is a 30-day session |
| `play_events`, playlists, smart-collection rules | C medium, I high | Behavioural data: routine and taste |
| Device/session inventory | integrity high | Required to revoke a lost installation |
| Server availability | availability high | One legitimate client, always the owner |
| Backups (`pg_dump` + restic) | confidentiality **critical** | Aggregate of everything above; highest-value artefact |
| `data/soulseek/**` | integrity low, availability medium | Disposable companion state and download staging; never authoritative, excluded from backups (ADR-0031) |

### 2.2 Adversaries, by likelihood

| ID | Adversary | Capability | Primary controls |
| --- | --- | --- | --- |
| A1 | Internet scanners, credential-stuffing bots | Mass requests, leaked-password lists, CVE probing | Argon2id cost, rate limits, no defaults, patched images, terse errors |
| A2 | Thief holding a laptop | Device access, possible filesystem extraction | `safeStorage`, 15-min access TTL, family revocation, no token written when no real keyring exists (§4.1 E10) |
| A3 | Same-LAN peer, hostile Wi-Fi | Sniffing, ARP spoof, rogue AP | TLS only, HSTS, no plaintext listener |
| A4 | Curious housemate, no credentials | Public URL, timing observation | Auth on all data routes, generic errors, dummy-hash timing |
| A5 | Author of a malicious audio file | Full control of bytes and tags | Allow-list + magic bytes, parse only in worker, caps, `ffmpeg` argv hardening |
| A6 | Compromised dependency or base image | Build or runtime code execution | Lockfile, `ignore-scripts`, digest pins, Trivy, SBOM |
| A7 | Shell in the `api` container | Code execution in one process | Non-root, read-only rootfs, `cap_drop: ALL`, no socket, scoped secrets |
| A8 | Root on the host | Everything | **Out of scope**: Docker socket access is root-equivalence (§8.1) |

### 2.3 Explicitly out of scope

Nation-state adversaries and targeted exploitation · volumetric DDoS (upstream's problem) ·
multi-tenancy and inter-user isolation · host hardening, kernel choice, disk encryption at rest
(operator's, §11) · DRM and upload legality · side channels needing physical memory access · a
compromised client OS (the keyring belongs to the attacker) · compromise of the release machine.

## 3. Trust boundaries and threats

### 3.1 Boundaries

```mermaid
flowchart LR
  subgraph z1["Zone 1 - untrusted"]
    scanner["scanners, bots"]
    lan["LAN peer"]
    thief["stolen device"]
  end
  subgraph z2["Zone 2 - TLS edge"]
    caddy["Caddy :443"]
  end
  subgraph z3["Zone 3 - application, trusted"]
    api["api :8080"]
    worker["worker"]
    db[("postgres 16, unpublished")]
    vol[("bind mount: library, derived, inbox")]
  end
  client["Electron desktop client"]
  client -->|B1| caddy
  scanner -. blocked .-> caddy
  lan -. blocked .-> caddy
  caddy -->|B2| api
  api -->|B3| db
  worker --> db
  api -->|B4| vol
  worker --> vol
  api -->|jobs| worker
  thief -. B0 .-> client
```

| Boundary | Crossed by | Trust | Control that makes the claim true |
| --- | --- | --- | --- |
| B0 device internal | renderer ↔ main, main ↔ OS keyring | **semi-trusted** | Renderer never holds the refresh token ([ADR-0007](adr/0007-client-state-and-offline.md)); `contextIsolation` + `sandbox` (§4.1) |
| B1 internet ↔ edge | arbitrary input | **untrusted** | TLS only, headers (§7.1), rate limits |
| B2 proxy ↔ api | HTTP on the compose net | trusted transport, **not** identity | `TRUST_PROXY` pinned to the proxy CIDR (§7.3) |
| B3 api/worker ↔ postgres | SQL | **trusted** | Port never published, `internal: true` network |
| B4 api/worker ↔ volume | `fs` syscalls | trusted code, **untrusted content** | §6.1, `O_NOFOLLOW`, no shell |
| B5 api/worker ↔ third parties | outbound HTTPS | **untrusted response** | Host allow-list, public-IP guard, rate limit, cache/attempt policy (§6.6) |
| B6 api/worker ↔ slskd companion (opt-in) | HTTP REST on the internal network or an operator URL | **trusted transport, untrusted remote content** | API key, operator-configured URL (never user input), no redirects, response size cap; downloaded bytes stay untrusted and pass §6.5 validation (§6.7) |

B4 is the boundary usually assumed safe and is not: paths and bytes are different trust domains,
and both are attacker-influenced. B5 (API to third-party APIs) is left out of the diagram to
keep it readable; it is drawn in words in §6.6.

### 3.2 STRIDE over the main flows

`S` spoofing · `T` tampering · `R` repudiation · `I` disclosure · `D` denial of service · `E` elevation.

| # | Flow | Threat | | Mitigation | Enforced in |
| --- | --- | --- | --- | --- | --- |
| 1 | Login | Credential stuffing with leaked passwords | S | Argon2id m=19456 t=2 p=1 (~50 ms), 5 failures/15 min per IP **and** per account, generic `invalid_credentials` | `apps/api/src/routes/auth.ts`, `apps/api/src/lib/auth.ts`, `apps/api/src/lib/rate-limit.ts` |
| 2 | Login | Account enumeration by response or timing | I | One error code; `DUMMY_HASH` verified when the email does not match | `apps/api/src/lib/auth.ts`, `packages/auth/src/index.ts` |
| 3 | Login | Distributed guessing evading per-IP limits | S | Per-account limiter keyed on `HMAC(email)`, escalation 15 min → 1 h | `apps/api/src/lib/auth.ts` |
| 4 | Refresh | Token theft from device storage | S | Opaque token in `safeStorage`, access token in memory only, 15-min TTL | §4, §5.2 |
| 5 | Refresh | Replay of a rotated token | S | `revoked_at` + `rotated_from` written in the same transaction as the new token; replay revokes the family | `apps/api/src/lib/auth.ts` |
| 6 | Refresh | Concurrent refresh producing two live tokens | T | `UPDATE … WHERE revoked_at IS NULL RETURNING *`; the loser counts as reuse | same (SEC-03) |
| 7 | Any | Forged token, `alg: none`, wrong audience | S/E | `algorithms: ['HS256']` explicit, `audience` checked, `JWT_SECRET` ≥ 32 B at boot | `apps/api/src/lib/auth.ts`, `packages/config/src/index.ts` |
| 8 | Upload | `..` in `original_filename` | T/E | Filename never builds a path; log/display string only, sanitised | §6.2 |
| 9 | Upload | Traversal via tags (`album: ../../../etc`) | T | Path built from sanitised segments, then re-checked by `resolveLibraryPath()` | §6.1, §6.3 |
| 10 | Upload | Traversal via client-asserted `file_path` | T | Not a request field; schemas reject unknown keys (`additionalProperties: false`) | `packages/contracts` |
| 11 | Upload | Symlink escape from the library root | I/E | `realpath(parent)` prefix check with separator, `O_NOFOLLOW`; symlinks unsupported under `library/` | `packages/fs/src/paths.ts` |
| 12 | Upload | Lying sha256 to poison dedup | T | Server hashes the received bytes **and** the bytes moved into `library/` | `apps/api/src/routes/uploads.ts`, `apps/worker/src/import.ts` |
| 13 | Upload | Size or duration bomb, disk exhaustion | D | `limits.maxUploadBytes` 2 GiB, 4 h cap, chunk accounting (8 MiB), 3600 uploads/h, 64 open sessions, 48 h inbox GC | `apps/api/src/routes/uploads.ts`, `apps/worker/src/metadata.ts`, `apps/worker/src/gc.ts` |
| 14 | Upload | Container mismatch (`.flac` that is a zip) | T/E | Extension allow-list **and** magic-byte family match, else `415 unsupported_codec`; no archive handling exists | §6.4 |
| 15 | Tag parse | Zip-bomb decompression in embedded art | D/E | `zlib` `maxOutputLength` 16 MiB, tag block ≤ 32 MiB, art dropped rather than resized | §6.5 |
| 16 | Tag parse | Parser RCE or crash (`music-metadata`, `ffmpeg`, `sharp` CVEs) | E | Parse only in `worker`, 30 s timeout, RSS cap, non-root, read-only rootfs, per-track transaction | §6.5, §9 |
| 17 | Stream | Range flood, many parallel streams | D | Single range only, 600 req/min per account, 429 + `Retry-After` | `apps/api/src/routes/stream.ts` (§7.4) |
| 18 | Stream | Cache mixing or poisoning of audio | I | `private, max-age=0, must-revalidate`, `Vary: Authorization`, no shared cache | §7.1 |
| 19 | Tag edit | XSS via `title`/`artist` in a client | E | React escaping, `dangerouslySetInnerHTML` banned by lint, strict renderer CSP, JSON-only responses | §4.1, §7.1 |
| 20 | Cover art | SVG cover becomes script in a browser view | E | SVG rejected at ingest; only `image/jpeg` and `image/png` are ever served, always with `nosniff` | `apps/worker/src/metadata.ts` |
| 21 | Delete | Destructive delete by a stolen session, no undo | T/R | Same auth as edits; deletion logged with `sha256` and relative path; recovery is the backup | §13 R6 |
| 22 | Scan | `LIBRARY_SCAN_ROOTS` pointing at `/`, `/proc`, `/etc` | I | Parsed and consumed by no code path in v1: there is no scan trigger, and the manual rescan takes `--path`, which must stay inside `data/library` | `packages/config/src/index.ts`, `apps/api/src/cli.ts`, `apps/worker/src/import.ts` |
| 23 | Scan | Symlink farm exfiltrating host files | I | Walker uses `lstat`, never follows, counts skips; only allow-listed extensions opened | `apps/worker/src/import.ts` |
| 24 | Enrichment | SSRF via cover URL or redirect, automatic bulk disclosure, hostile artist image or album cover | I | Enabled by default with the project contact (ADR-0026) and automatic in the worker (ADR-0027, ADR-0028, ADR-0029); disable with `ENABLE_ENRICHMENT=false`; `createSafeEnrichmentHttpClient` in `packages/enrichment/src/musicbrainz.ts` enforces HTTPS, exact host allow-list (`musicbrainz.org`, `coverartarchive.org`, `en.wikipedia.org`, `es.wikipedia.org`, `upload.wikimedia.org`, `thumb.wikimedia.org`, `www.wikidata.org`, `api.deezer.com`, `cdn-images.dzcdn.net`), public DNS/IP on every hop, at most 2 revalidated redirects, 5 s timeout, up to 4 attempts with exponential backoff and `Retry-After` for transient 429/5xx through the same limiter, 10 MiB JSON / 2 MiB image caps, 1 req/s per process and sends only stored entity names; the `enrichment.fetch` sweep skips cached entities and fresh `not_found` (30 d) / `unavailable` (15 min) attempts; routes in `apps/api/src/routes/enrichment.ts` answer 404 while disabled; MusicBrainz is primary and Deezer is a strict normalised-name fallback (homonyms rejected); artist images and album covers are accepted only as exact `image/jpeg`/`image/png`/`image/webp` matching magic bytes, stored content-addressed under `derived/enrichment/artist/` and `derived/enrichment/album/` and GC-pruned; `GET /albums/{albumId}/cover` serves the cached cover under the same auth/ETag rules; links are stored only, never fetched; no Cover Art Archive image download exists (its redirects leave the exact allow-list) | `packages/enrichment/src/musicbrainz.ts`, `packages/enrichment/src/deezer.ts`, `packages/enrichment/src/fallback.ts`, `packages/enrichment/src/image.ts`, `apps/worker/src/enrichment.ts`, `apps/api/src/routes/enrichment.ts`, `apps/api/src/routes/stream.ts`, `packages/config/src/index.ts` |
| 25 | Any | CSRF | S | **Not applicable**: no cookies, no ambient credential; a cross-origin form cannot set `Authorization`, JSON needs a preflight the allow-list rejects | §7.2 |
| 26 | Any | CORS exposing the API to a random page | I | Deny-by-default allow-list, `credentials: false`, never `*`; the desktop client does not use CORS | §7.2 |
| 27 | Any | Log injection, PII in logs | R/I | JSON logs, user strings as fields only, `X-Request-Id` validated as UUID, redaction list, size-bounded json-file rotation | §7.6, §10 |
| 28 | Ops | DB dump leaks via a published port or mounted volume | I | No `ports:` for postgres, `internal: true`, dumps 0600 outside `data/library` | §11 |
| 29 | Ops | Backup repository stolen | I | restic encryption, repository off-host, password in a manager | §8, §11 |
| 30 | Build | Dependency runs code at install time | E | `ignore-scripts=true` + allow-list, frozen lockfile, audit gate, digest pins | §9 |
| 31 | Container | Escape via capabilities or a socket mount | E | `user: 10001`, `cap_drop: ALL`, `no-new-privileges`, read-only rootfs + `tmpfs /tmp`, no socket | §9 |
| 32 | Desktop | Renderer loads remote content and reaches `node` | E | `setWindowOpenHandler` deny, navigation allow-list, `will-attach-webview` blocked, CSP, `sandbox` | §4.1 |
| 33 | Desktop | Token exfiltration by injected script | I | Refresh token in main only; renderer holds a 15-min access token in a module variable | §4.1 |
| 34 | Soulseek | Remote peer name/path escapes the staging directory | T/E | Remote names are sanitised for display only; the worker stages under a server-chosen download id, checks containment and validates the file through the import pipeline | `packages/soulseek/src/normalize.ts`, `apps/worker/src/soulseek.ts` |
| 35 | Soulseek | Malicious downloaded audio reaches a parser or library | T/E | Same worker validation as uploads (magic bytes, metadata limits, hardened ffmpeg decode, FLAC repair, sha256 dedupe) before indexing | `apps/worker/src/soulseek.ts`, `apps/worker/src/audio-integrity.ts` |
| 36 | Soulseek | API key or companion URL leaks into logs or follows a redirect | I | API key only in the `X-API-Key` header; client refuses redirects, caps responses and never echoes URL/key/body in errors; config rejects credential-bearing URLs | `packages/soulseek/src/client.ts`, `packages/config/src/index.ts` |
| 37 | Soulseek | Disabled deployment exposes acquisition routes or a companion is exposed | S/E | Off by default; disabled routes answer 404 before quota; bundled slskd is a profile with no published ports, no shared directories and non-root/read-only hardening | `apps/api/src/routes/soulseek.ts`, `deploy/docker-compose.yml` |

Repudiation is deliberately thin: with one user, "who" is not a research problem. "When" is, which
the append-only `play_events` table and `auth.*` log events answer.

## 4. Client hardening

### 4.1 Electron (`apps/desktop`)

The renderer is treated as **potentially XSS-compromised**; main is the security boundary. An XSS
can steal a 15-minute access token and cannot steal a 30-day refresh token.

```ts
// apps/desktop/src/main/index.ts
new BrowserWindow({ webPreferences: {
  preload: join(__dirname, '../preload/index.js'),
  contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false,
  nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false, webSecurity: true,
  allowRunningInsecureContent: false, experimentalFeatures: false, spellcheck: false,
  devTools: !app.isPackaged,          // E14: no inspector in a packaged client
}})
```

| # | Control | Where |
| --- | --- | --- |
| E1 | Popups denied: `setWindowOpenHandler(() => ({ action: 'deny' }))`. Installed for **every** web contents, not just the first window, from `app.on('web-contents-created')` | `main/security.ts` (`installWebContentsGuards`), wired in `main/index.ts` |
| E2 | `will-navigate` **and** `will-frame-navigate` cancelled unless the target is an app origin (`app://berrydisco`, or the Vite dev origin). The window's document never changes | `main/security.ts`, `src/shared/external-links.ts` (`isAppUrl`) |
| E3 | `will-attach-webview` → `preventDefault()`, with `webviewTag: false` in front of it. A guest would otherwise get its own preload and bypass E1–E2 | `main/security.ts` |
| E4 | `setPermissionRequestHandler` and `setPermissionCheckHandler` both answer `false`; no camera, microphone, notification, clipboard or location after an XSS | `main/security.ts` (`installSessionGuards`), on `session.defaultSession` |
| E5 | Renderer served from the privileged scheme `app://berrydisco` (`standard`, `secure`, `supportFetchAPI`, `stream`), registered before `app.whenReady()`, with the bundle root as the only readable directory | `main/protocol.ts`, `src/shared/app-scheme.ts` |
| E6 | CSP, verbatim: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: http://127.0.0.1:*; media-src http://127.0.0.1:*; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` — no `unsafe-inline`, no `unsafe-eval`, no `blob:`. Injected into `index.html` at build **and** sent as a `Content-Security-Policy` response header on every `app://` response | `src/shared/csp.ts`, `electron.vite.config.ts`, `main/protocol.ts` |
| E7 | `shell.openExternal` reached only through one IPC channel, raised by a trusted left click with an active user activation in the preload, and opened only for the configured server origin or a curated enrichment link host (Wikipedia, Wikidata, Discogs, Spotify, YouTube, Instagram, Bandcamp, Deezer, MusicBrainz; ADR-0028, ADR-0029); every other URL (including arbitrary artist homepages) is refused and never reaches the shell | `preload/links.ts` (gesture) → `main/links.ts` (allow-list) → `src/shared/external-links.ts` (policy, unit-tested) |
| E8 | IPC: one `contextBridge` surface, explicit channels, Zod validation on both sides, and the sender frame must be an app origin — `file://` is no longer trusted by prefix | `preload/index.ts`, `main/ipc.ts` |
| E9 | Refresh token sealed with `safeStorage.encryptStringAsync`, written to `app.getPath('userData')/refresh.bin` with mode `0600` in a `0700` directory, re-encrypted when the OS asks for it | `main/token-store.ts` |
| E10 | When no real keyring is available the token is **not persisted at all**: session-only login, and Settings reports `Memory only` instead of `Encrypted` (see below) | `main/token-store.ts`, `renderer/src/pages/SettingsPage.tsx` |
| E11 | No token in renderer storage or a URL: the access token is a main-process variable and the refresh token is the sealed file above; the renderer's `localStorage`/`sessionStorage` stay empty, which `rendererStorage()` asserts in the E2E suite | `main/token-store.ts`, `main/api-client.ts`, `e2e/support/app.ts` |
| E12 | Streaming: no token in a query string. Main runs a loopback-only media proxy with a per-session secret path segment and attaches `Authorization` upstream, so `<audio>` and the cover `<img>` fetch `http://127.0.0.1:<port>/<secret>/…` | `main/stream-proxy.ts` |
| E13 | Auto-update: `electron-updater` (^6.8.11) in main (`src/main/auto-update.ts`, ADR-0022). Checks the GitHub Releases feed on launch and every 6 h, `autoDownload` on, `autoInstallOnAppQuit` on only in a signed build, `allowPrerelease` only for `-rc.` builds. Today's builds are unsigned (signing deferred by the owner, 2026-12-10), so install-on-quit is never armed — and is also disarmed synchronously before the dialog opens: the update installs only through the explicit unsigned-build dialog (`quitAndInstall()` after `Install update`), and a quit while the dialog is open — or after a restart — cannot install it. Policy unit-tested against a fake updater; **no real-install execution is claimed** (Squirrel.Mac refuses unsigned updates until a Developer ID exists) | `main/auto-update.ts`, `main/index.ts` |
| E14 | `app.enableSandbox()` before ready, so every renderer is sandboxed regardless of any future preference; devtools only when `!app.isPackaged`. CI's `--no-sandbox` (GH runners cannot install Chromium's setuid helper) is the only opt-out | `main/index.ts` |
| E15 | `dangerouslySetInnerHTML`, `eval` and `new Function` are ESLint errors in the renderer | `eslint.config.js` (`apps/desktop/src/renderer/**`) |

**Why `app://` and not `file://` (E5).** `loadFile()` gives the renderer the opaque origin `null`:
`'self'` then matches nothing, every CORS-enabled endpoint sees `Origin: null`, and any two local
documents share one origin. A registered `standard` + `secure` scheme costs one handler and makes
E6, E7 and E8 mean what they say. The handler resolves every request inside `out/renderer` and
answers `404` for anything that escapes it.

**The two loopback origins in E6 are deliberate.** They are the media proxy (E12), not a hole:
`media-src` and `img-src` cannot be served through IPC, the proxy binds `127.0.0.1` on a random
port, and the path carries 24 random bytes per session, so another process on the machine cannot
enumerate the library by guessing ports. `connect-src 'self'` is the rest of the story: the
renderer opens no sockets of its own — every API call is an IPC message answered in main.

**`style-src 'self'` without `'unsafe-inline'`.** The only inline style in the renderer is the
upload progress bar, which React writes through the CSSOM (`element.style.width`); CSP does not
govern CSSOM writes, so the bar renders while a `style` attribute in markup — the thing an injected
string would need — is blocked. Removing `'unsafe-inline'` was safe because the last `style={{…}}`
prop was already CSSOM-only; the E2E suite renders every screen with the policy in force.

**Auto-update and the unsigned-build dialog (E13).** The feed is the GitHub Release published
by the `release` job (ADR-0022): electron-updater verifies the downloaded asset against the
SHA-512 in the feed, which is only as trustworthy as the release page itself — there is no
signature check on the update while builds are unsigned, and that is exactly why an unsigned
update is never installed silently. The confirmation dialog defaults to `Later`, and an unsigned
build never arms install-on-quit at all; the flag is also turned off synchronously before the
dialog opens, not only after a refusal, because electron-updater registers its quit installer in
the same tick as the download event, so closing the app while the question is still on screen
must not find the install path armed. Refusing (or a dialog that fails) leaves
`autoInstallOnAppQuit: false`, a quit while the dialog is open (or after a restart) cannot
install it behind the user's back, and the confirmed `Install update` is the only path, calling
`quitAndInstall()` itself. Prerelease gating is by build version (`-rc.` only), so a stable
install cannot be offered a prerelease. Checks run only in a packaged app,
`BERRYDISCO_AUTO_UPDATE=off` disables them (the E2E seam), failures are logged through the
redacting logger and never block startup (a failed in-flight download is observed so its
rejection cannot become an unhandled rejection), and the feed URL in the log is scheme-less so it
survives path redaction without exposing a credential. The residual risks are the deferred
ones: feed/release compromise before signing, and macOS installs that cannot complete until a
Developer ID exists — both recorded in ADR-0022, neither claimed as tested.

**`safeStorage` on Linux (E9/E10).** Electron picks `kwallet`/`gnome-libsecret` when available and
`basic_text` otherwise, and `basic_text` is obfuscation, not encryption (key derived from a
hard-coded password). `TokenStore.init()` therefore asks two questions — is async encryption
available, and, on Linux, is the selected backend something other than `basic_text` — and a `no`
to either means "memory only": no file is written, not even an empty one. A token in a
world-readable userData directory is worse than a re-login. macOS (Keychain) and Windows (DPAPI)
bind the value to the OS user, which is the protection the table claims. Nothing here reads a
token back into a log, a crash report or a URL.

**E2E coverage.** `e2e/specs/hardening.spec.ts` asserts, on the packaged binary: the document is
`app://berrydisco/index.html`; the meta tag and the response header carry the same policy and it
contains no `'unsafe-inline'`; `window.open` creates no window; `location.href` to a foreign
`https:` origin is cancelled and the page keeps rendering; and a click on a foreign `https:` link
produces no `shell.openExternal` call (the call is intercepted for the length of the test), while a
synthetic click is ignored before the IPC message. The allow-list itself — scheme, credentials,
look-alike hosts, empty configuration — is unit-tested in `src/shared/external-links.test.ts`.

## 5. Authentication and sessions

Rationale and rejected alternatives live in [ADR-0004](adr/0004-single-user-auth.md); parameters
are fixed here.

### 5.1 Password and bootstrap

| Parameter | Value |
| --- | --- |
| KDF | Argon2id, `m = 19456 KiB`, `t = 2`, `p = 1`, salt 16 B CSPRNG, output 32 B (OWASP baseline) |
| Storage | PHC string, so parameters travel with the hash; rehash on next successful login if they differ from policy |
| Policy | Minimum 12 characters, maximum 256 bytes, **no composition rules** (they lower entropy per unit of effort); bytes used as given, no NFKC |
| Rejection | Password equals the `ADMIN_EMAIL` local part, or is in the embedded 10k common-password hash set (never logged) |
| Bootstrap | First boot only, inside a transaction guarded by the unique index on `email` |
| After bootstrap | `ADMIN_PASSWORD` is ignored once a user row exists; boot logs `config.admin_password_present_after_bootstrap` if it is still set (§11 item 4) |
| Enumeration | An unmatched email still runs Argon2id against a precomputed `DUMMY_HASH`, so timing does not distinguish the cases |
| Signup | No endpoint. A second account is a new ADR |

### 5.2 Tokens

Access token: JWT, HS256, `jose`. Claims are exactly `{sub, sid, jti, iat, exp, aud}`: `sub` is the
user id; `sid` is the session family id (the `id` of the family-root `refresh_tokens` row, checked
to be unrevoked); `jti` is a random UUIDv4 for log correlation only; `iat`/`exp` are seconds with
`exp = iat + 900`; `aud` is `berrydisco-client`. There is no `iss` claim — `aud` plus a pinned
algorithm carries the same purpose for a single issuer, and adding one forces a re-login (§13 R13).

Verification: `algorithms: ['HS256']` passed explicitly (so `alg: none` and algorithm confusion
fail), `audience: 'berrydisco-client'`, `clockTolerance: 60`, `maxTokenAge: '16m'`.

| Refresh token property | Value |
| --- | --- |
| Format | 32 bytes from `crypto.randomBytes`, base64url (43 chars) |
| At rest | `sha256(token)` hex, unique index. SHA-256 rather than Argon2 because 256 bits of entropy leave no dictionary to run and the lookup must be one indexed read |
| TTL | 30 days. A rotation inherits the family root's `expires_at` (`min(now+30d, root.expires_at)`), so a session lives at most 30 days from login regardless of activity — one re-login per device per month |
| Rotation | New token issued, old row gets `revoked_at = now()` and `rotated_from = old.id`, same transaction |
| Reuse detection | A row with `revoked_at IS NOT NULL AND rotated_from IS NOT NULL` → revoke the whole family, emit `auth.token.reused` (deviceId, familyId), answer `401 invalid_grant` — identical to expiry, so the attacker learns nothing |
| Logout | `revoked_at` set **without** `rotated_from`, so a clean logout never trips reuse detection |
| Caching | `Cache-Control: no-store` on `/auth/login`, `/auth/refresh`, `/auth/logout` |

Concurrent refresh: rotation is `UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND
revoked_at IS NULL RETURNING *`. Exactly one statement wins; the loser sees zero rows and is
handled as reuse. **The client must single-flight refresh** (one in-flight promise in Electron
main); a failed single-flight means re-login. Deliberately strict — a grace
window turns reuse detection into a no-op.

### 5.3 Rate limits and lockout

Numbers are fixed by [API §11](api/API.md); this table restates them so the security review has
one place to look, and the contract wins if the two drift.

| Surface | Limit | Window | Basis | What it actually protects |
| --- | --- | --- | --- | --- |
| `POST /auth/login` | 5 failed attempts | 15 min | client IP **and** `HMAC(email)` | credential stuffing |
| `POST /auth/login` (burst) | 30 | 1 min | client IP | a password-guessing loop that never gets a failure row; spent before the hash is verified |
| `POST /auth/refresh` | 60 | 1 h | token family | refresh churn |
| Authenticated JSON reads | 600 | 1 min | account | a runaway UI poll loop |
| `POST /uploads` | 3600 | 1 h | account | a retry loop creating sessions |
| `POST /imports` | 60 | 1 h | account | a script looping single-shot multipart imports |
| Open upload sessions | 64 | at once | account | staged bytes in the inbox |
| Chunk `PUT` | 1200 | 1 h | upload session | a retry loop on one file |
| `GET /imports/{id}` | 600 | 1 h | import job | a poll loop on one job |
| `GET /imports?ids=` | 7200 | 1 h | account | a poll loop over a whole importing queue |
| Stream, download, cover, artist image | 600 | 1 min | account | range, cover and artist-image floods |
| `POST /tracks/delete` | 60 | 1 min | account | a delete loop; each batch can remove up to 200 rows |
| `POST /playback/events` | 60 batches | 1 min | device | event churn |
| `GET /health` | 60 | 1 min | client IP | unauthenticated probing |
| `GET /health/ready` | 60 | 1 min | account | a readiness poll loop; the route requires a bearer token (invariant 1) |
| `GET /metrics` (scrape) | 120 | 1 min | client IP | a scraper loop; a valid token never pays the row below |
| `GET /metrics` (failed token) | 30 | 1 min | client IP | token guessing: a wrong bearer answers `401` and spends this bucket, the 31st answers `429` |
| `GET /search` | 120 | 1 min | account | query cost |
| `GET /library/organise/plan` | 30 | 1 min | account | planning is a full-library read per call |
| `POST /library/organise/apply` | 6 | 1 min | account | a retry loop queueing sweeps of the same library |
| `POST /artists/{artistId}/enrich`, `POST /albums/{albumId}/enrich`, `POST /tracks/{trackId}/enrich` | 10 | 1 min | account | outbound MusicBrainz lookups (also serialized at 1 req/s) |
| `POST /tracks/{trackId}/lyrics/refresh` | 10 | 1 min | account | outbound lyrics lookups (also serialized at 1 req/s) |
| `POST /soulseek/searches` | 30 | 1 min | account | Soulseek network search churn (disabled returns 404 before this bucket) |
| `POST /soulseek/downloads` | 60 | 1 min | account | download queue churn; active records are additionally capped at 10 |

The three enrich routes share one 10/min per-account bucket; with `ENABLE_ENRICHMENT=false` the
flag is checked before that bucket, so every call answers 404 `not_found` with
`details.reason: enrichment_disabled` and spends no quota. `POST /tracks/{trackId}/lyrics/refresh`
has its own 10/min per-account bucket (`lyrics:<userId>`); with `ENABLE_LYRICS=false` the flag is
checked before that bucket, so every call answers 404 `not_found` with
`details.reason: lyrics_disabled` and spends no quota. `GET /tracks/{trackId}/lyrics` is a cache
read under the ordinary 600/min read window and never performs an outbound call; a cache miss
enqueues at most one deduplicated `lyrics.fetch` job per track.

`POST /auth/refresh` is keyed on the token family (`refresh-family:<family_id>`), resolved from
`refresh_tokens.token_hash` before the attempt is spent. A token that matches no row has no family
to charge; it spends a per-IP bucket of the same 60/h budget (`refresh-unknown:<ip>`) so a guessing
loop still meets a limit, and one client's unknown tokens never consume a real family's budget.

All answer `429 rate_limited` with `Retry-After`, and clients must back off exponentially rather
than retry immediately.

The first two upload rows are an amendment, dated 2026-12-06 and recorded in
[ADR-0004](adr/0004-single-user-auth.md). `POST /uploads` was 60 per hour per account — fewer
sessions than a library has files — so importing a folder stopped dead at file 61 with a 429 that
never cleared inside the hour. That number was protecting nothing: the account it protects belongs
to the person doing the import, so the only real risks are a runaway retry loop and a full disk.
The loop is bounded by 3600 sessions per hour, the disk by `limits.maxUploadBytes`,
`assertFreeSpace()` at init, the 64 open-session cap and the existing `library.gc` reaper, and the
staged bytes by the per-session chunk budget. Neither number weakens authentication or exposure:
an unauthenticated caller still gets `401` before any of these buckets is touched.

Transfer traffic carries its own bucket, keyed per session or per import job, and does **not**
consume the 600/min read window. It used to: a folder import is thousands of chunk `PUT`s and
import polls, so the shared window starved the reads the interface needs to repaint, and the client
rendered one 429 per file. `PUT /uploads/{id}/chunks/{n}` and both forms of the import poll —
`GET /imports/{id}` and the batch `GET /imports?ids=` — are scoped that way; every other
authenticated request, including session creation, still pays for the read window
(`apps/api/src/app.ts`, `isScopedTransfer`). The batch poll is the form a transferring client uses,
so it is budgeted per account rather than per job: 7200 requests an hour is two a second, one tick
of the desktop scheduler carrying up to 100 jobs. The per-job 600/h of `GET /imports/{id}` stays as
it was and now only bounds single-job reads. Failed-login counters are stored in Postgres (`login_failures`), so a
restart does not silently clear a lockout and `node dist/cli.js unblock` works across processes;
the short-window request limiter itself is in-process, which is sufficient for one container.
Login lockout escalates from 15 minutes to 1 hour after a second cluster of failures within 24 h
and is clearable with `node dist/cli.js unblock --email <email>` — a lockout that doubles as a
permanent DoS on the owner is not a control.

### 5.4 Revocation and the password-reset CLI

Three operations, escalating blast radius. The first two are API calls that any signed-in client
can make; the CLI is the out-of-band path when no valid token remains.

```bash
# API: revoke one device (needs that device's refresh token) or every device
#   POST /auth/logout {"refreshToken": "…"}          -> 204
#   POST /auth/logout {"allDevices": true}           -> 204, access tokens die within 900 s

# CLI: the path when you hold no token at all
docker compose exec api node dist/cli.js revoke-sessions --all            # every device
docker compose exec api node dist/cli.js reset-password --email ow@ex.co  # TTY prompt, echo off
docker compose exec api node dist/cli.js unblock --email ow@ex.co
```

- The CLI needs `docker compose exec`, i.e. host access. It grants nothing host access does not
  already grant, so it is not an auth bypass — it is the documented recovery path.
- The password is read from a TTY with echo off, or from stdin with an explicit `--stdin`. Never a
  positional argument: argv is world-readable in `ps` and lands in shell history.
- `reset-password` revokes all sessions by default; `--keep-sessions` must be typed deliberately.
- It bumps `users.password_changed_at`, emits `auth.password.reset` at `warn` with the operator uid
  and container id, and prints the number of revoked sessions.
- It refuses to run when `BERRYDISCO_CLI_DISABLED=1` (production images set it if recovery should go
  through `psql` alone).

**Rotating `JWT_SECRET` invalidates access tokens but not refresh tokens.** Refresh tokens are
opaque rows the server hashes and looks up, so a new signing key happily mints new access tokens
for whatever refresh token is presented. That is why the compromise procedure is always *revoke
sessions, then rotate the key* (§8.3): rotating the key alone is theatre. Conversely, revoking
sessions alone leaves issued access tokens valid for up to 15 minutes, the accepted worst case and
the reason the TTL is 15 rather than 60.

## 6. File handling and the media pipeline

### 6.1 `resolveLibraryPath()` — the only way to a path

One function, `packages/fs/src/paths.ts`, used by the API and the worker.
Order matters; the first failure throws a typed `PathRejected`, and none of these checks ever puts
a path in a message or a response.

1. Input is a string of 1–1024 bytes of valid UTF-8; reject `Buffer`, numbers, objects.
2. Reject `\u0000` and any C0/C1 control character.
3. Reject absolute paths, drive letters (`[A-Za-z]:`), UNC prefixes, and a leading `~`.
4. Split on `/`; reject empty, `.`, `..` segments and any segment over 240 bytes.
5. Normalise each segment to NFC; reject whitespace-only and dots-only segments.
6. Reject reserved Windows device names in any position or with any extension (`CON`, `PRN`, `AUX`,
   `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`) — the tree may be rsynced to an SMB share.
7. Join with the root, then assert the result starts with `root + path.sep`.
8. `realpath` the **parent** (the target may not exist yet for writes) and assert it equals
   `realpath(root)` or starts with `realpath(root) + path.sep` — this catches a symlink mid-tree.
9. Reads use `open(path, O_RDONLY | O_NOFOLLOW)` so the final component cannot be swapped between
   check and open; writes use `O_CREAT | O_EXCL` for new files and `O_WRONLY | O_NOFOLLOW | O_TRUNC`
   for cached derivatives.
10. Return the absolute path; callers pass it to `fs` and never re-concatenate.

A `PathRejected` never becomes a user-visible error code. Client-supplied names do not reach this
function at all (unknown fields are rejected with `422 validation_failed`,
[API §4.5](api/API.md)), so a rejection on a stored path means the database or the filesystem was
tampered with: answer `500 internal_error`, log `stored path rejected` with the SHA-256 of the offending
input plus the failing step number, and never echo the path back.

Consequence of step 9: **symlinks are unsupported anywhere under `data/library`**. Hardlinks are
fine. A scan that meets a symlink logs `scan.symlink_skipped` and counts it in the job result.

Creating a directory tree (only `organise` does, for an album that does not exist yet) goes
through `ensureLibraryDirectory()`, which walks the segments top-down: it resolves each prefix —
step 8 against a parent that already exists — before creating the next `mkdir`. Creating the
whole tree first and resolving afterwards would let a symlinked component carry the `mkdir`
outside the root before the check ran; the walk rejects the link with nothing created.

**One route writes into `library/`:** the `tags.write` job rewrites a track's embedded tags
([ADR-0015](adr/0015-tag-writeback.md)). It resolves the path through the same function (steps
1–8), never accepts a path from a request, opens the source `O_RDONLY` and the temporary
`O_CREAT | O_EXCL` in the target's directory with mode `0600`, verifies the result, then `rename()`s
it over the original. It never creates a file outside the resolved path, never writes in place, and
never renames or moves the target. A reviewer should check four things on any change here: the
temporary name cannot escape the directory (fixed prefix plus a generated suffix, not the user's
title), the mode is restored from `stat()` rather than inherited, the failure path unlinks the
temporary file, and no tag value reaches a filename or a path component.

### 6.2 Filename sanitisation

Two similar-looking strings are handled differently:

| Input | Used for | Transform |
| --- | --- | --- |
| `original_filename` | display, logs, dedup diagnostics | never a path: control and bidi characters stripped, single line, ≤ 255 chars; stored in `uploads.original_filename` |
| tags (`albumartist`, `album`, `title`) | the canonical path on upload | full sanitisation below |

| Rule | Example | Result |
| --- | --- | --- |
| `/` and `\` → `_` | `AC/DC` | `AC_DC` |
| C0/C1 controls removed | `Track\u0007` | `Track` |
| Bidi and zero-width removed (`\u200B`–`\u200F`, `\u202A`–`\u202E`, `\u2066`–`\u2069`) | `evil\u202Egnp.exe` | `evilgnp.exe` |
| `<>:"\|?*` → `_` | `Why?` | `Why_` |
| Leading `.` → prefixed `_` | `.hidden` | `_.hidden` |
| Trailing dots and spaces stripped | `Album ...` | `Album` |
| `_` runs collapsed | `AC__DC` | `AC_DC` |
| Reserved device name → suffix `_` | `CON` | `CON_` |
| NFC normalisation | NFD `é` | NFC `é` |
| Empty → placeholder | `   ` | `Unknown` |
| > 120 scalars or > 200 bytes → truncated at a grapheme boundary, no ellipsis | — | truncated |
| Collision (case-insensitive) in the target dir | `Album` twice | `Album (2)` … `(50)`, then `Album <sha256[0:8]>` |

Tag edits never rename files ([ADR-0005](adr/0005-audio-storage-and-streaming.md)); sanitisation
runs at import and again for the explicit "organise library" action in M3.

### 6.3 Upload accounting

- `POST /uploads` takes `{filename, sizeBytes, sha256?, contentType?, albumHint?}` and returns
  `201 {uploadId, chunkSizeBytes, chunkCount, receivedBytes, alreadyExists, existingTrackId}`
  ([API §7.1](api/API.md)). When the digest is already indexed at init, `alreadyExists` is `true`
  and no bytes move; when it is only discovered at completion the answer is `409 duplicate_track`
  with `details.existingTrackId`. Neither path creates a second `tracks` row.
- `sizeBytes` is validated (`1 ≤ sizeBytes ≤ limits.maxUploadBytes`, 2 GiB reference); each chunk
  is appended through a counting stream that aborts and deletes the upload directory the moment
  `receivedBytes + chunk > sizeBytes`. Chunks are 8 MiB and carry `Content-Range`, so an index can
  be retried safely with identical bytes.
- `POST /uploads/{id}/complete` checks `receivedBytes === sizeBytes`, then hashes the reassembled
  stream. A digest that disagrees with the declared `sha256` is a `422 validation_failed` with
  `details.reason: checksum_mismatch`: directory removed, no job enqueued, no `tracks` row. The
  client hash is a hint for early dedup, never an integrity statement.
- The worker recomputes the hash while moving `inbox/{uploadId}/*` into `library/…` and writes
  `tracks.sha256` from that value. Two verifications, both cheap relative to the bytes.

### 6.4 Type detection

Content first, extension second, both must agree. The extension allow-list is
`limits.allowedCodecs` (`flac, mp3, m4a, aac, ogg, opus, wav, aiff`, [API §7.3](api/API.md)).

| Ext | Container | Magic |
| --- | --- | --- |
| `.flac` | FLAC | `fLaC` @0 |
| `.mp3` | MPEG audio | `ID3` @0 or frame sync `FF Ex` / `FF Fx` |
| `.m4a` | MP4 audio | `ftyp` @4 |
| `.aac` | ADTS | `FF F1` / `FF F9`, no `ID3` |
| `.ogg` | Ogg Vorbis | `OggS` @0, `vorbis` codec id |
| `.opus` | Ogg Opus | `OggS` @0, `OpusHead` |
| `.wav` | RIFF | `RIFF` @0, `WAVE` @8 |
| `.aiff` | AIFF | `FORM` @0, `AIFF` / `AIFC` @8 |

Everything else — archives, `.m3u`, `.cue`, images, video — and any container/codec outside the
allow-list is `415 unsupported_codec`, the one code the contract uses for both cases
([API §5](api/API.md)). There is no archive extraction anywhere in the pipeline, which removes a
whole vulnerability class (zip bombs, `../` entries, symlink entries) instead of guarding it. From
the parsed header: duration ≤ `limits.maxTrackDurationSec` (4 h), sample rate ≤ 768 kHz, channels
≤ 8, `codec` in the MVP-decodable set (`flac, mp3, aac, vorbis, opus, pcm`). With the transcode
cache off (the default) ALAC/APE/WMA/DSD are rejected at import with `unsupported_codec` and a
readable explanation ([ADR-0005](adr/0005-audio-storage-and-streaming.md)); nothing is transcoded on
that server. With `TRANSCODE_ENABLED=true` those four become importable and play through the
derivative cache ([ADR-0021](adr/0021-transcode-cache.md), §6.5), so "rejected" is a property of
the default configuration, not of every v1 server.

### 6.5 Tag parsing and `ffmpeg` — the hostile path

`music-metadata` runs **only** in the worker, never in a request handler.

| Control | Value |
| --- | --- |
| Tag block cap | ID3v2 header declaring > 32 MiB, or Vorbis comment block > 8 MiB → reject the file |
| Decompression cap | compressed ID3 frames and FLAC `PICTURE` payloads inflated with `zlib.inflateSync(buf, { maxOutputLength: 16 * 1024 * 1024 })`; over the cap the artwork is dropped, not the track |
| Cover byte cap | more than 16 MiB of artwork in one tag block → artwork dropped, track kept |
| Cover pixel cap | 16 000 000 pixels (4000 × 4000), read from the image header **before** any decode; over it the artwork is dropped, never resized. 3.3× the 1200 px it would be resized to, and 64 MB as RGBA — the per-job figure the `MAX_PARALLEL_IMPORTS` arithmetic is argued from. The decode also passes `limitInputPixels`, so sharp's own default (268 MP, ~800 MB of RGB) is never the control |
| Art output | `sharp`, fit to 1200 px, re-encoded as JPEG q85, stored if ≤ 400 KiB; the endpoint only ever serves `image/jpeg` or `image/png` ([API §8.3](api/API.md)); SVG payloads discarded and tracks without art answer `404` with `details.reason: no_cover` |
| Wall clock | 30 s per file via `AbortSignal` plus a timer → `parse_timeout` |
| Memory | worker `--max-old-space-size=512`; an OOM kills the worker, pg-boss retries 3× then dead-letters. The cover pixel cap above is what keeps the per-job estimate in `apps/worker/src/batch.ts` true: 4 concurrent imports × (16 MP × 4 B = 64 MB decoded artwork + tags) ≈ 300 MB |
| Filesystem | read-only rootfs, `tmpfs /tmp` 256 MiB, `no-new-privileges`, `cap_drop: ALL` |
| Transaction | track row and job result commit together; a crash cannot leave a row without a file |

The two cover caps are why a hostile artwork costs the artwork and not the file. `MAX_COVER_BYTES` and
`MAX_COVER_PIXELS` live in `apps/worker/src/metadata.ts` (`coverRejection()` decides, `processCover()`
enforces), and the result is a `cover_skipped` warning on a `partial` import — the track is indexed,
`metadataConfidence` comes from the tags, the album gets no `cover_sha256`, and `derived/cover/` stays
empty. Byte size alone is not the limit that matters: `test/fixtures/bomb-cover.flac` is 173 958 bytes
and declares 7000 × 7000 Adam7-interlaced pixels, which is 147 MB of RGB and measured a 188 MB RSS peak
through the decode pipeline. Above the cap the outcome is documented, not accidental: a 6000 × 6000
scan (36 MP) is over it and loses its cover. Tests: SEC-23 in
`apps/api/test/security/cover-bomb.test.ts` (end to end through the API, with the RSS bound) and the
16 MP boundary in `apps/worker/test/metadata-cover.test.ts`.

`ffmpeg` (import validation and FLAC repair, M4 transcodes and analysis decodes, cover fallback),
no exceptions:
- `spawn(ffmpegBin, argv, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH },
  cwd: tmpDir })` with our own wall-clock SIGKILL timer (120 s default), never `exec`, never a
  template string. The import-integrity spawn (`runFfmpegHardened`) uses the same contract and an
  explicit `timedOut` flag set only when its own timer fires; an external signal kill keeps
  `timedOut: false` and the signal.
- Inputs are absolute paths: library decodes and transcodes pass the path from
  `resolveLibraryPath()`; import validation/repair reads the assembled absolute path under
  `data/inbox/<uploadId>/`. Starting with `/` means it cannot be parsed as an option: no `-i`
  payload injection, no format override.
- Fixed prefix `-nostdin -hide_banner -loglevel error -nostats -protocol_whitelist file`. The
  whitelist removes `http`, `tcp`, `concat`, `gopher`, so a crafted container cannot make ffmpeg
  open a URL.
- Demuxer taken from our own detection (`-f flac`), never the filename extension. Transcodes and
  analysis cap with `-t` (`maxTrackDurationSec`/300 s) and `-threads <MEDIA_THREADS>` (default 1).
- Import integrity (ADR-0025) uses `runFfmpegHardened` in `apps/worker/src/audio-integrity.ts`:
  validation passes `-xerror`, `-protocol_whitelist file`, a demuxer from our own detection
  (`integrityDemuxer`), decoder `-threads <MEDIA_THREADS>` and `-t <maxTrackDurationSec>` before
  `-i`, and `-map 0:a:0 -f null -`. The only repair is a lossless FLAC re-encode (`-map 0
  -map_metadata 0 -c:a flac -c:v copy`) with the same decoder caps before `-i` and encoder
  `-threads <MEDIA_THREADS>` after `-c:a flac`, written to a temporary `.repaired-<uuid>.flac`
  beside the staged upload in `data/inbox/<uploadId>/`, re-validated with the capped decode check,
  then moved into `library/` by normal indexing; any failure removes the temporary file. Before
  ffmpeg, `preflightTrackLimits` (metadata with `skipCovers`) rejects over-limit duration, sample
  rate (> 768 kHz) or channels (> 8) as non-retryable `import_failed` (`track_too_long`,
  `sample_rate_too_high`, `channels_unsupported`) without spawning; unparseable metadata is
  ignored so corrupt files still validate/repair, and a metadata read timeout stays retryable
  `parse_timeout`.
- Infrastructure classification: spawn errors (including `ENOENT`), validation/repair/recheck
  timeouts (`ETIMEDOUT` from our timer), external signal kills (including `SIGKILL`), ffmpeg
  infrastructure stderr markers (`ENOSPC`, `EACCES`, `EROFS`, `EIO`, `ENOMEM`, `EMFILE`) and
  failed `stat`/SHA-256 reads with a non-`ENOENT` filesystem error throw `IntegrityUnavailableError`
  and retry as `import_failed`, never `file_damaged`. A validation timeout or signal kill never
  triggers repair; `DamagedFileError` is only an actual input decode/encode failure or a missing or
  empty repaired output with no infrastructure code.
- Transcode jobs run at `batchSize: 1`; imports can run up to `WORKER_CONCURRENCY` (max 4)
  concurrently, each ffmpeg process capped by `MEDIA_THREADS` and `maxTrackDurationSec`. Keep
  `MEDIA_THREADS=1` on a Pi 5.
- Transcode output only inside `derived/transcode/{sha256}/`: ffmpeg writes `.part-{uuid}` and
  the worker `rename()`s it over the profile name, so a half-written file is never visible and
  nothing ever writes into `library/`. The analysis decode uses the same invocation shape with
  `-t 300`, writes to stdout (no output file) and enforces a 1 MiB margin over the 300 s ×
  44.1 kHz × 4 B PCM ceiling (`apps/worker/src/features/decode.ts`).

### 6.6 Outbound requests

The server's outbound HTTPS is metadata enrichment — MusicBrainz lookups (ADR-0024), the
Wikipedia/Wikidata biography and Wikimedia thumbnail (ADR-0028), and the Deezer fallback — facts,
artist photos, album covers and popularity — with English and Spanish Wikipedia search when
MusicBrainz has no match or is unavailable (ADR-0029) — and song lyrics (ADR-0032: LRCLIB primary,
lyrics.ovh fallback). It is enabled by default per ADR-0026 and
runs automatically in the background worker per ADR-0027. The shared guard lives
in `packages/enrichment/src/musicbrainz.ts` (and the Deezer/fallback chain in
`packages/enrichment/src/deezer.ts` and `packages/enrichment/src/fallback.ts`), used by both the
API manual-refresh routes (`apps/api/src/routes/enrichment.ts`) and the worker
`enrichment.fetch` handler (`apps/worker/src/enrichment.ts`). `ENABLE_ENRICHMENT` defaults to `true` and
`ENRICHMENT_CONTACT` defaults to the project URL `https://github.com/ToguDV/BerryDisco` when
empty or blank. An explicit contact must be a non-placeholder, single-line printable-ASCII (bytes
`0x20`–`0x7E`, no CR/LF/control/non-ASCII) value of at most 200 characters after trim, or
`packages/config/src/index.ts` refuses to boot. With `ENABLE_ENRICHMENT=false`, the
`enrichment.musicbrainz` capability is absent, the required boolean
`features.externalEnrichment` is `false`, the three enrich routes answer 404 `not_found` with
`details.reason: enrichment_disabled`, and the worker neither creates, registers, sweeps nor
enqueues `enrichment.fetch`. The flag is checked before the shared 10/min per-account bucket, so
a disabled server answers 404 to every call without spending quota.

When enabled, every request — API refresh or automatic worker lookup — goes through
`createSafeEnrichmentHttpClient()`:
- HTTPS only; URL credentials and any port other than the default 443 are refused
  (`validateEnrichmentUrl()`).
- Exact host allow-list: `musicbrainz.org`, `coverartarchive.org`, `en.wikipedia.org`,
  `es.wikipedia.org`, `upload.wikimedia.org`, `thumb.wikimedia.org`, `www.wikidata.org`,
  `api.deezer.com`, `cdn-images.dzcdn.net`, `lrclib.net` and `api.lyrics.ovh`
  (`ENRICHMENT_ALLOWED_HOSTS`).
  `coverartarchive.org` stays listed for the
  cover metadata relation but no Cover Art Archive image is downloaded: its image redirects leave
  the exact allow-list, so ADR-0028 keeps it out. Artist photos come from the Deezer image CDN
  (`cdn-images.dzcdn.net`) when Deezer supplies them, or from `upload.wikimedia.org` /
  `thumb.wikimedia.org`; album covers come from `cdn-images.dzcdn.net` only. Wikipedia titles are
  resolved through `www.wikidata.org` when MusicBrainz has a Wikidata link instead of a Wikipedia
  `url-rel`, or searched on `en.wikipedia.org` / `es.wikipedia.org` when the fallback chain needs
  a biography (ADR-0029).
- DNS is resolved for every hop and every resolved address must be globally routable
  (`resolvePublicAddress()` / `isPublicIpAddress()`): IPv4 excludes private, loopback,
  link-local, CGNAT, unspecified and reserved ranges; IPv6 permits only global unicast
  `2000::/3` and rejects special-use sub-ranges (`2001::/23` including Teredo, benchmarking and
  ORCHID, `2001:db8::/32`, `2002::/16` 6to4, `3fff::/20`) and everything outside `2000::/3` (NAT64
  `64:ff9b::/96` and `64:ff9b:1::/48`, SRv6 `5f00::/16`, discard `100::/64`, ULA, link-local,
  multicast, IPv4-mapped and IPv4-compatible forms). The socket connects to the validated address
  while SNI and the Host header use the allow-listed hostname, so there is no second lookup and no
  rebinding window.
- At most 2 redirects (`ENRICHMENT_MAX_REDIRECTS`), each hop revalidated for scheme, credentials,
  host and address.
- Transient upstream statuses `429/500/502/503/504`, including MusicBrainz's intermittent global
  503 with `Retry-After: 1`, are retried up to 4 attempts total with exponential backoff
  (1 s, 2 s, 4 s) increased to the `Retry-After` value when present
  (`ENRICHMENT_TRANSIENT_ATTEMPTS`); each attempt passes through the same 1 req/s limiter, and a
  persistent failure still maps to `http_error` without exposing the upstream body.
- 5 s timeout (`ENRICHMENT_TIMEOUT_MS`), 10 MiB JSON response cap (`ENRICHMENT_MAX_RESPONSE_BYTES`)
  and a 2 MiB image cap (`ENRICHMENT_MAX_IMAGE_BYTES`) via `fetchBytes(url, { maxBytes })`,
  enforced on `Content-Length` and streamed bytes, and a serialized 1 request/second limiter
  (`SerializedRateLimiter`). Each process has its own limiter: the API process serializes manual
  refreshes at 1 req/s and the worker process serializes automatic lookups at 1 req/s; the two
  limiters are not shared across processes, so a manual refresh can overlap a worker lookup at
  ≤2 req/s combined. This is an accepted limitation of the supported single-API/single-worker
  compose topology (ADR-0003/ADR-0004/ADR-0027); a multi-process deployment needs a coordinated
  limiter first. The three HTTP routes share a 10/min per-account bucket (§5.3).
- `User-Agent: BerryDisco/<version> (<contact>)` (`musicBrainzUserAgent()`), sent to every
  provider (MusicBrainz and Wikipedia require a descriptive agent).
- Response data is validated at the boundary: MusicBrainz identifiers (records and search result
  ids) must be UUIDs, Deezer ids must be positive integers and a track's `lengthMs` becomes a
  non-negative safe integer or `null`; malformed upstream data (including a Deezer `error` object
  or a mismatched album detail id) is `invalid_response`/`http_error` → 503
  `service_unavailable`, never persisted.
- Only the selected entity's stored names are sent to MusicBrainz and Deezer
  (`getArtistEnrichmentSource()`, `getAlbumEnrichmentSource()` and `getTrackEnrichmentSource()` in
  `packages/enrichment/src/repository.ts`): an artist's stored name; an album's stored title and
  credited artist; a track's stored title and credited artist (falling back to the album artist
  when there is no track credit, and sending no album title). No audio, file path, library id or
  listening history. A fallback result is accepted only when its normalised name/title equals the
  stored one (case-folded, diacritics and punctuation collapsed; no fuzzy or first-result match),
  and the provider is recorded beside the data (`source`, `deezerId`, `descriptionSource`,
  `popularity.source`, `image.source`, `cover.source`). When an artist's MusicBrainz lookup has a
  Wikipedia `url-rel` (`en` or `es`) or a Wikidata `url-rel` resolvable to an `enwiki`/`eswiki`
  sitelink, the resolved article title is sent to `en.wikipedia.org` or `es.wikipedia.org`, the
  entity id to `www.wikidata.org`, and the thumbnail URL to `upload.wikimedia.org` /
  `thumb.wikimedia.org` (ADR-0028); when Deezer supplies the fallback row, the artist name is
  searched on those two Wikipedia hosts, the article title is sent for its REST summary, and the
  Deezer picture/cover URL to `cdn-images.dzcdn.net` (ADR-0029). `description` is a sanitised
  plain-text extract capped at 1200 characters (input bounded to 64 KiB; HTML and Unicode
  control/format characters stripped), `image` and `cover` are stored only after exact
  content-type + magic-byte validation (`image/jpeg`, `image/png`, `image/webp`, ≤2 MiB) under
  `derived/enrichment/artist/<sha256>.<ext>` and `derived/enrichment/album/<sha256>.<ext>`, and
  `links` are stored but never fetched. Stored payloads are re-sanitised on read
  (`decodeStoredEnrichment()`): unknown keys and wrong-typed fields are dropped, source enums and
  popularity counters are validated, links must remain absolute `http:`/`https:` without
  credentials, and a corrupt row decodes to its valid fields or `null` instead of crashing a
  detail read. Wikipedia/Wikimedia/Deezer failures are best-effort and log only stable identifiers
  (`entityType`, `stage`, `reason`), never the URL, article title, query or upstream body. Cover
  Art Archive images are not downloaded; its redirects leave the exact allow-list.
- Automatic lookups happen without an explicit click (ADR-0027), but remain bounded: the sweep
  selects only entities with no cache row and no fresh failed attempt (30 days for `not_found`,
  15 minutes for `unavailable`, stored in `metadata_enrichment_attempts`), sends low-priority jobs
  with an hour-long singleton throttle, and runs at worker boot, after import/scan/GC and on a
  15-minute retry timer; the cache is display-only — it never modifies files or tags.

Song lyrics (ADR-0032) use the same guard through `packages/lyrics`: `ENABLE_LYRICS` defaults to
`true` and the worker registers `lyrics.fetch` only while it is on; `GET /tracks/{trackId}/lyrics`
never performs an outbound call (a cache miss enqueues one deduplicated job and answers 404
`lyrics_pending`), and `POST /tracks/{trackId}/lyrics/refresh` looks up synchronously behind its
own 10/min per-account bucket. Only the track's stored title, credited artist (album-artist
fallback) and duration leave the server — no album title, ISRC, path, library id or listening
history. LRCLIB is primary (`/api/get` exact lookup with a ±2 s duration tolerance, then a strict
normalised-name `/api/search` fallback); a record is accepted only when its normalised title and
artist equal the stored ones and its duration is within ±2 s; lyrics.ovh supplies plain text when
LRCLIB has no match or is unavailable. Lyrics keep their own process-wide 1 req/s limiter. Provider
text is untrusted: BOM, CRLF and C0/C1 control characters except newline and tab are stripped and
the text is capped (plain 20 000 characters, synced LRC 40 000 characters, 1 500 lines, 400
characters per line); `synced_lyrics` is parsed on read with a pure LRC parser. A non-2xx answer
keeps its `statusCode` on `EnrichmentUnavailableError` so a 404 is a miss, not a provider failure;
malformed records are `invalid_response` and nothing is persisted. Failed lookups record
`track_lyrics_attempts` (`not_found` suppressed 30 days, `unavailable` 15 minutes); both writes
lock the track row `FOR KEY SHARE`, and `track_lyrics` / `track_lyrics_attempts` cascade with the
track. With `ENABLE_LYRICS=false` the `lyrics` capability and `features.lyrics` are absent, both
routes answer 404 `not_found` with `details.reason: lyrics_disabled` before quota, and the worker
neither creates nor works the queue. Lyrics warnings log only the stage (`lrclib` | `lyricsovh`)
and reason, never the query, title, artist or upstream body.

Tests: `apps/api/test/security/enrichment-ssrf.test.ts` pins the scheme, host, port and credential
refusals, every blocked address family (including NAT64/6to4/Teredo/benchmarking/ORCHID/3fff/5f00),
per-hop DNS, redirect and timeout/size limits (including the 2 MiB `fetchBytes` cap and the
Wikipedia/Wikimedia hosts) and the disabled (`ENABLE_ENRICHMENT=false`) capability/feature and
11-call 404s; `apps/api/test/integration/enrichment.test.ts` pins the capability gate, the three routes,
the shared 10/min bucket (429 `rate_limited` + `Retry-After`), the in-flight delete race (404,
no cache row), deletion cleanup and the `metadata_enrichments` cache read and write;
`apps/api/test/integration/artist-image.test.ts` pins `GET /artists/{artistId}/image` 200/304/404
`no_image`, auth and the shared 600/min bucket; `packages/enrichment/src/musicbrainz.test.ts` pins
mapping (including aliases/genres/members/links and Wikipedia summary/image rejection), UUID/
`lengthMs` validation, IPv6 special-use refusals and client limits;
`packages/enrichment/src/image.test.ts` pins magic-byte sniffing and content-addressed atomic
storage for artist photos and album covers; `packages/enrichment/src/deezer.test.ts` pins normalised
name matching, homonym rejection, Deezer mapping and error handling;
`packages/enrichment/src/fallback.test.ts` pins the MusicBrainz/Deezer/Wikipedia chain and source
tracking; `packages/enrichment/src/repository.test.ts` pins `fetched_at` authority, payload
sanitisation (including fallback provenance) and the attempt retry policy;
`apps/api/test/integration/album-cover.test.ts` pins `GET /albums/{albumId}/cover`;
`apps/api/test/integration/lyrics.test.ts` pins the two lyrics routes, the pending enqueue, the
attempt windows, the cascade and the 10/min refresh bucket; `apps/worker/test/integration/lyrics.test.ts`
pins the `lyrics.fetch` handler (stored, cached skip, not_found, unavailable retry, missing track,
mid-lookup delete race, cascade) with a fake provider chain and no network;
`packages/lyrics/src/{lrc,providers,present}.test.ts` pin LRC parsing, text caps, the strict-match
LRCLIB → lyrics.ovh chain and 404-as-miss; `apps/api/test/security/protected-routes.test.ts`
includes both lyrics routes;
`apps/worker/test/integration/enrichment.test.ts` pins the background handler
(stored, skipped, not_found, unavailable retry, missing entity, failed-lookup delete race without
orphan attempts), sweep selection/throttle, artist image storage/GC (including stale `.part-`
files) and GC attempt cleanup with a fake enricher and no network.

`LIBRARY_SCAN_ROOTS` needs no such machinery because those are **paths, never URLs**: absolute,
existing, under a mounted volume, not `/`, `/proc`, `/sys`, `/dev`, and not a parent of the
database directory. A bad root is a fatal config error at boot.

### 6.7 Soulseek companion (opt-in, ADR-0031)

Soulseek acquisition is off by default. With `SOULSEEK_ENABLED=true` the server requires an
operator-configured `SOULSEEK_BASE_URL` (http/https, no embedded credentials) and a non-placeholder
`SOULSEEK_API_KEY` of 16–255 characters; the key is sent only as the `X-API-Key` request header and
never logged. The URL is configuration, not request input, so the client is not an SSRF surface
for users; it still refuses redirects (`redirect: 'error'`), applies a 15 s timeout and an 8 MiB
response cap, and maps network/HTTP/parse failures to `SoulseekUnavailableError` with a fixed
message that echoes neither the URL, the key nor the upstream body. The bundled compose service
runs with the same non-root/read-only/no-new-privileges hardening as the rest of the stack, on the
internal `app` network only, publishes **no ports**, mounts **no share directories** and sets a
private API key; `data/library` is never mounted into it. `data/soulseek` — slskd's config/transfer
SQLite file, completed/incomplete transfers and the worker's staging tree — is disposable and
excluded from backups (ADR-0003 amendment).

Search responses are untrusted peer input: `packages/soulseek/src/normalize.ts` filters by the
server's allowed extensions and `MAX_UPLOAD_MB`, sanitises control characters from display names
and folders, caps results at 200 and assigns deterministic ids. The client never sends a remote
path: `POST /soulseek/downloads` accepts `(searchId, resultId)` and the server resolves the remote
filename from the companion's stored search again. A worker stages completed bytes under
`data/soulseek/staged/<downloadId>` (never `data/library`) and validates them through
`detectAudio`, `preflightTrackLimits`, `ensureImportableAudio` and the hardened ffmpeg contract of
§6.5, plus a short advisory spectral check (`apps/worker/src/lossy-detector.ts`) that uses the same
spawn contract and only holds a download for user confirmation. Only validated bytes become a
synthetic upload + `import.upload` job; the `soulseek_downloads` row is product state in Postgres,
its staged bytes are removed on failure/cancel/expiry, and disabling the flag removes the
capability, answers 404 `not_found` (`details.reason: soulseek_disabled`) before any rate-limit
bucket, and leaves slskd unused. Tests: `packages/soulseek/src/*.test.ts`,
`apps/api/test/integration/soulseek.test.ts`, `apps/worker/test/integration/soulseek.test.ts`,
`apps/api/test/security/rate-limits.test.ts` and `deploy-artifacts.test.ts`.

## 7. HTTP surface hardening

### 7.1 Response headers

Set by one `onRequest` hook in `apps/api/src/app.ts` (there is no `plugins/security-headers.ts`), so
they hold even with a misconfigured proxy; Caddy may repeat or tighten them. The `Vary` field is
appended, never overwritten: when `CORS_ORIGINS` is configured `@fastify/cors` has already written
`Origin`, and both field names end up on the line.

| Header | Value |
| --- | --- |
| `X-Content-Type-Options` | `nosniff` everywhere |
| `X-Frame-Options` | `DENY` (legacy clients that ignore CSP) |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | `interest-cohort=()` |
| `Cross-Origin-Resource-Policy` | `same-origin` on every response, media included |
| `Cache-Control` | `no-store` on auth; media revalidates with weak ETags and is never `public` |
| `Vary` | `Authorization` on every cacheable response, so a shared proxy cannot mix responses |
| `Content-Disposition` | `inline` on `/stream` and `/cover`; `attachment; filename*=UTF-8''…` (RFC 5987) on `/download` |
| `Server` | disabled (`server: false`) |
| `Strict-Transport-Security` | **not sent by the API**, which cannot know whether the connection was TLS. The reverse proxy owns it: `deploy/Caddyfile` sends `max-age=31536000; includeSubDomains`, and [DEPLOYMENT §5](ops/DEPLOYMENT.md) carries the nginx and Traefik equivalents |

There is no `Content-Security-Policy` on API responses: the API serves JSON and media, never a
document, and the desktop renderer's CSP is its own control (`apps/desktop/src/shared/csp.ts`,
asserted by the hardening journey). A CSP on a JSON response would be decoration.

### 7.2 CORS and CSRF

Deny-by-default over `CORS_ORIGINS`: the packaged renderer is `app://berrydisco`, the dev renderer
`http://localhost:5173`, and an empty list sends no CORS headers at all — a wildcard is impossible
by construction. Options: `origin: (o, cb) => cb(null, allow.has(o))`, `credentials: false`,
`maxAge: 600`, `allowedHeaders: [authorization, content-type, idempotency-key, content-range, range,
if-none-match, if-range]`, `exposedHeaders: [accept-ranges, etag, x-request-id, idempotent-replay,
retry-after, content-range, x-berry-audio-source, x-berry-transcode-profile]`.
A client that sends no `Origin` (the desktop main process, which issues every API call) is
unaffected, and the packaged renderer's `app://berrydisco` is in the allow-list by construction.

**CSRF does not apply.** No cookies, no ambient credential: a cross-origin form cannot set
`Authorization`, and a JSON body needs a preflight the allow-list rejects. Two prohibitions keep
that true — the API never reads a token from a cookie, and never from a query string (a `?token=`
variant would push tokens into proxy logs). A browser client ([ARCHITECTURE §12](ARCHITECTURE.md))
brings CSRF back and needs a new ADR.

### 7.3 Proxy trust

`TRUST_PROXY` is a boolean (`packages/config` parses `"true"`/`"false"`), not a CIDR. With `true`,
Fastify believes any `X-Forwarded-For`, so an attacker resets per-IP limits by rotating a header and
poisons the IPs in logs and stats. That is acceptable only when the API port is reachable **only**
through the bundled Caddy (`deploy/docker-compose.yml`, loopback publish) — the one configuration
that ships with `TRUST_PROXY=true`; anything else leaves it `false`. `request.ip` is the limiter key
everywhere.

### 7.4 `Range` and download limits

- More than one `Range` spec → normal `200` with the full body: refusing to turn one request into
  many beats parsing `multipart/byteranges` correctly ([API §8.1](api/API.md)).
- Unsatisfiable → `416` with `Content-Range: bytes */<size>`, no body. `416` and `304` carry no
  JSON envelope by design.
- `ETag` is weak and opaque, derived from id plus digest ([API §8.1](api/API.md)); `If-None-Match`
  → `304` no body, and `If-Range` is honoured so a resume cannot splice two versions of a file. An
  `If-Range` request whose validator cannot be strongly compared (RFC 9110 §13.1.5: every ETag this
  API issues is weak) answers `200` with the whole current representation instead of a `206`.
- The documented limit is 600 requests/min per account for stream, download and cover. The API
  holds no separate concurrency or no-progress guard; a concurrency or byte-rate budget belongs at
  the edge (Caddy), not in the API, so the API never answers with an undocumented 429.
- `HEAD /tracks/{id}/stream` returns the same headers and status (200 or 206) with no body, so a
  client can plan a range for free.
- `/download` shares the same limits and the same `Range` support; there is no bulk "download
  album" endpoint in the contract.

### 7.5 Limits and timeouts

| Setting | Value | Reason |
| --- | --- | --- |
| JSON `bodyLimit` | 1 MiB | Largest legitimate body is a few thousand ids in a playlist request (M3) |
| `maxHeaderSize` | 64 KiB | Node's 16 KiB default is below the largest documented request (a 200-id delete batch URL is ~8 KB); 64 KiB covers every documented request while bounding per-connection header buffering. Requests over the cap answer 431 before routing (`apps/api/src/app.ts`) |
| Chunk `PUT` | `chunkSizeBytes` (8 MiB) + 1 MiB via a counting stream | `bodyLimit` cannot police a streamed body |
| `headersTimeout` | 10 s | Slowloris |
| `requestTimeout` | 30 s | Bounded work per request. Node enforces one server-wide bound and cannot raise it per route, so chunk `PUT`s share the 30 s limit (8 MiB in 30 s is ~2.2 Mbit/s); a library scan is a worker job with its own 600 s job timeout, not an HTTP request |
| `keepAliveTimeout` | 72 s | Must exceed Caddy's 60 s upstream idle timeout, or clients see intermittent 502s |
| `pluginTimeout` / `maxParamLength` | 10 s / 2048 | Fail fast on a hung plugin; the router bound stays well clear of 36-char UUID params so handler validation answers the documented 400 for over-long ids, not an undocumented 414 |
| Graceful shutdown | 15 s | pino flush + pg-boss drain |
| Job timeout | 30 s parse, 120 s ffmpeg, 600 s scan | Dead-letter rather than hang |

### 7.6 Logging

pino JSON, one line per request: `requestId`, `method`, route template (not the URL), `status`,
`durationMs`, `ip`, `userAgent`, `deviceId`. Never the body, never `Authorization`. Redaction:
`req.headers.authorization`, `req.headers.cookie`, `body.password`, `body.refreshToken`, `*.token`,
`*.tokenHash`. A credential in the query string never reaches the log: the request serializer runs
`redactUrl()`. User strings (`original_filename`, tag values in errors) are logged as fields, never
interpolated into `msg`, so a newline in a filename cannot forge a log line.

The Electron main process logs the same shape (one JSON object per line, to stderr) through
`apps/desktop/src/main/logger.ts`, with the redaction list above plus a stricter rule of its own: an
absolute filesystem path is written as `<redacted>/<filename>`, so no library path reaches a log a
user might paste into a bug report. `logger.test.ts` fails if any of six credential shapes survives
it, and if the API's rules ever get stricter than the desktop's. `X-Request-Id` is
accepted only if it matches a UUID regex, else replaced, and is echoed in the response. Retention:
Docker `json-file` with `max-size=10m`, `max-file=3`; shipping logs elsewhere makes the operator the
owner of the policy (§11 item 14).

## 8. Secrets management

### 8.1 Inventory

| Secret | Length | Lives in | If it leaks |
| --- | --- | --- | --- |
| `JWT_SECRET` | ≥ 32 B (`openssl rand -base64 48`) | `.env` 0600 → container env | Mint access tokens for the one user until rotation; rotate + revoke sessions |
| `POSTGRES_PASSWORD` | ≥ 32 B (`openssl rand -base64 32`) | `.env` | Full DB read/write from inside the network; rotate, `ALTER ROLE` |
| `ADMIN_PASSWORD` | policy-compliant | `.env`, **first boot only** | Nothing after bootstrap; delete it (§11 item 4) |
| `RESTIC_PASSWORD` | ≥ 32 B | password manager + 0600 file for the job | Every backup ever taken; `restic key add` / `key remove` |
| `METRICS_TOKEN` (optional) | ≥ 32 B | `.env` | Read-only operational data, if metrics are on |
| Release signing key | key file | CI secret store, never the repo | Ability to sign a malicious update — the worst leak here; rotate, re-sign, publish an advisory |

```bash
openssl rand -base64 48   # JWT_SECRET
openssl rand -base64 32   # POSTGRES_PASSWORD, RESTIC_PASSWORD, METRICS_TOKEN
chmod 600 .env            # owned by the deploy user
```

`.env` is `0600`, in `.gitignore`, never passed with `docker run -e` (it lands in the host process
list), never in a Dockerfile `ENV`, never in a compose `command:`. Environment variables are visible
in `docker inspect`, so **anyone who can reach the Docker daemon can read every secret** — that is
root-equivalence, and it is why the socket is never mounted into a container (§9).

### 8.2 `JWT_SECRET` rotation

Two-key window so rotation does not log everyone out mid-stream: set `JWT_SECRET_PREVIOUS` to the
current value and `JWT_SECRET` to the new one; restart; the verifier accepts both while the signer
uses only the new key; wait ≥ 16 minutes (900 s TTL + 60 s tolerance); remove the previous key and
restart. All access tokens become invalid immediately — `jose` rejects the signature, clients see
`401 unauthorized`, and a correct client refreshes transparently because the refresh token is
unaffected. **A key rotation is not a revocation mechanism** (§5.4). If the key leaked, rotate
**and** `revoke-sessions --all`; if it leaked because the host was owned, assume the refresh tokens
leaked too.

### 8.3 Compromise runbook

1. `revoke-sessions --all` (kills refresh tokens; access tokens die within 15 min).
2. Rotate `JWT_SECRET` (§8.2) without the overlap — accept the forced re-login.
3. Reset the password (§5.4).
4. Inspect `refresh_tokens` for unknown devices, `play_events` for the window, and the cadence of
   `auth.login.failed`.
5. Rotate `POSTGRES_PASSWORD` and `RESTIC_PASSWORD` if host access is suspected.
6. Snapshot the library, then re-hash a sample of files and compare to `tracks.sha256` — silent
   corruption or deletion is the failure that matters most.
7. Write the timeline down, even solo. Unwritten incidents are re-learned.

## 9. Supply chain

| Control | Policy |
| --- | --- |
| Lockfiles | `pnpm-lock.yaml` (the root workspace, which is now the only one) committed; every install is `--frozen-lockfile` — in each job of `.github/workflows/ci.yml` that installs, and in both `pnpm install` steps of `deploy/Dockerfile` |
| Install scripts | `ignore-scripts=true` in `.npmrc`; the few needing a postinstall are listed in `pnpm.onlyBuiltDependencies` (expected: `argon2`, `sharp`, `esbuild`, `electron`) |
| Audit | Blocking via `pnpm audit:check` against [`audit-exceptions.json`](../audit-exceptions.json) (the root workspace, the only one); `.github/workflows/audit.yml` has no `continue-on-error` and fails on an unlisted finding or a stale, expired, severity-, dev-flag- or version-range-mismatched entry ([CI_CD §4.1](ops/CI_CD.md), [TESTING §2](qa/TESTING.md)). Measured 2026-12-12: **0 findings** and `audit-exceptions.json` empty (41 entries had been recorded on 2026-12-11 and were all closed by upgrading). An exception carries a reason, an owner, a dev flag and an expiry, mirroring the `.trivyignore` rule below — no clean bill of health is claimed |
| Updates | Renovate/Dependabot weekly, grouped; advisories open a PR immediately; major Fastify/Electron/Drizzle upgrades are manual and structural ones need an ADR |
| Runtime | Node 22 LTS pinned by `.nvmrc`, `engines`, and a digest-pinned base image |
| Images | Every `FROM` and `image:` pinned by digest (`node:22-bookworm-slim@sha256:…`, `postgres:16-bookworm@sha256:…`, `caddy:2-alpine@sha256:…`); tags only in commit messages |
| Scanning | Trivy `--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1` runs **in the build path** (A24, [CI_CD §7](ops/CI_CD.md)): the `image` job scans the built CI image before `publish-image` can run, and `publish-image` scans the exact pushed digest before cosign signing; the weekly `trivy.yml` repeats it on a schedule. `.trivyignore.yaml` entries need a justification and an expiry (none held any at first recording). First recorded scan, local 2026-12-11: local `berrydisco:0.1.0` image (`sha256:91019415…`) — **55 fixable findings (54 HIGH, 1 CRITICAL)**. Worked the same day: a pre-fix rebuild showed 51 (16 in the Debian base, 35 in Node's bundled npm; the locked application tree was already clean), the runtime stage gained `apt-get upgrade -y` and stopped shipping the package-manager toolchain nothing at runtime spawns (bundled npm/corepack/yarn, the pnpm store), and the rescan of the rebuilt image (`sha256:6a11df5b…`, Trivy 0.65.0, `--ignore-unfixed`, exit 1) found **0 fixable HIGH/CRITICAL** with `.trivyignore.yaml` still empty — the in-path gate is green because the image is clean, at the unchanged exit-1 setting. A hosted first run is owner-only observation (O12, [CI_CD §6](ops/CI_CD.md)) |
| SBOM | CycloneDX per release, attached to the GitHub release next to the image digest |
| Runtime flags | `user: "10001:10001"`, `read_only: true`, `tmpfs: /tmp`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `pids_limit: 256`, `mem_limit`, no host network, no socket mount |
| npm provenance | Not applicable at MVP: every workspace package is `"private": true` and `pnpm publish` is never run. Publishing later requires `--provenance` from GitHub Actions OIDC, in the ADR that makes it public |
| Electron/Chromium | A Chromium fix rated high ships within **14 days**; upgrade Electron major at least every 8 weeks and stay within one major of stable. A stale Electron is the largest RCE surface in this product |
| Rebuild cadence | Rebuild api/worker monthly for base-image patches, even with no dependency changes |

## 10. Privacy and data protection

- **No phone-home.** No analytics SDK, no ad ID, no default crash reporter, no update check that
  reports a device identifier. Desktop traffic goes to the configured server only; the auto-update
  check reads the GitHub Release feed (ADR-0022) and carries the app version and platform, not a
  device identifier.
- **Metrics and crash reporting are off by default** and need an explicit environment variable plus
  a restart ([ARCHITECTURE §10](ARCHITECTURE.md), [ADR-0011](adr/0011-observability-and-backups.md));
  `/metrics` requires `METRICS_TOKEN` when enabled. The route is not registered while
  `METRICS_ENABLED` is false, and the server refuses to boot with the flag on and no token
  (`packages/config/src/config.test.ts`), so "enabled but open" is not a reachable state.
- **What leaves the device by default:** the login request and library, stream and playback requests
  to the user's own server. Nothing else, and no exception for "anonymous usage statistics".
- **Metadata enrichment** ([ADR-0006](adr/0006-metadata-and-classification.md),
  [ADR-0024](adr/0024-metadata-enrichment.md), [ADR-0026](adr/0026-enrichment-default-on.md),
  [ADR-0027](adr/0027-automatic-enrichment.md), [ADR-0028](adr/0028-artist-metadata-and-photos.md),
  [ADR-0029](adr/0029-fallback-enrichment-providers.md))
  is on by default with the project contact
  fallback and runs automatically in the background worker, with no user click and no required
  configuration; it can be disabled with `ENABLE_ENRICHMENT=false`. Automatic lookups send only
  each entity's stored names — an artist's name; an album's title and credited artist; a track's
  title and credited artist (no album title) — to MusicBrainz through the guarded client (§6.6),
  and to Deezer when MusicBrainz has no match or is unavailable (ADR-0029); an artist name is
  also sent to English/Spanish Wikipedia search when a biography is resolved. When an artist has
  an English or Spanish Wikipedia link or a Wikidata link resolved to an `enwiki`/`eswiki`
  article, the resolved article title and thumbnail URL are sent to `en.wikipedia.org` /
  `es.wikipedia.org` / `upload.wikimedia.org` / `thumb.wikimedia.org` and the entity id to
  `www.wikidata.org` for the biography/photo (ADR-0028, ADR-0029); a Deezer photo or album cover
  URL is sent to `cdn-images.dzcdn.net`.
  The sweep is bounded and cached: successful rows skip forever, a `not_found` attempt suppresses
  the sweep for 30 days and an `unavailable` attempt for 15 minutes; it never runs in the import
  transaction and no Cover Art Archive image is downloaded in this slice.
- **Lyrics** ([ADR-0032](adr/0032-lyrics.md)) are looked up on demand while `ENABLE_LYRICS` is on
  (the default; `ENABLE_LYRICS=false` disables it completely). A lookup sends only one track's
  stored title, credited artist (album-artist fallback) and duration to LRCLIB (primary) and, when
  LRCLIB has no match or is unavailable, to lyrics.ovh; no album title, library id, file path,
  audio or listening history is sent, and a cached row stays in `track_lyrics` until the track is
  deleted.
- **Play history is the most sensitive table.** It never appears in `/server/info`, never goes to a
  third party, and never ships in a bug-report bundle: a support request asks for logs, not a dump.
- **Logs and PII.** The container runtime's `json-file` driver rotates the API and worker logs
  at 10 MB × 3 files (`deploy/docker-compose.yml`, §7.6), which is a size bound and not a time
  bound: on a quiet server the same 30 MB can span months, and once logs are shipped elsewhere
  the retention policy is the operator's (§7.6). The full client IP is written at `info` on
  every per-request log line (the `req` serializer keeps `remoteAddress`), so those local files
  carry it until the rotation removes them, and no API exposes it. `original_filename` is never
  logged; it is a sanitised display string only (§7.6).
- **GDPR-shaped note.** The owner runs the server, is the only data subject, and is controller and
  processor at once: no third-party processor, no transfer, no profiling beyond the user's own
  statistics. Erasure is `rm` plus `DROP DATABASE`; portability is the readable `data/library` tree
  plus `pg_dump`. Artist names in metadata are not personal data of a data subject the deployment
  can identify.

## 11. Operator hardening checklist

Items 1–7 are mandatory before the first public exposure.

1. **TLS at the proxy only.** Publish 80/443 from Caddy, redirect 80 → 443, and give `api` no
   `ports:` (or `127.0.0.1:8080:8080` for debugging). Verify: `curl -sI http://<host>/api/v1/health`
   → `308`; `curl -sI https://<host>/api/v1/health` → `200` with `strict-transport-security`.
2. **Postgres never published.** `expose:`, never `ports:`, on a network declared `internal: true`.
   Verify: `docker compose port postgres 5432` prints nothing and `ss -lntp | grep 5432` is empty.
3. **Generated secrets, not invented ones** (§8.1). Verify: the API refuses to boot with
   `JWT_SECRET=change-me`.
4. **Remove `ADMIN_PASSWORD` from `.env` after the first successful login**; keep `ADMIN_EMAIL`.
   Verify: no `config.admin_password_present_after_bootstrap` in `docker compose logs`.
5. **`chmod 600 .env`**, owned by the deploy user. Verify: `stat -c '%a %U' .env` → `600 <user>`.
6. **Encrypted off-host backups.** Nightly `pg_dump -Fc` plus `restic backup` of `data/library`
   (excluding `data/derived`), repository on another machine, `RESTIC_PASSWORD` in a manager.
   Restore drill quarterly into a throwaway container ([DEPLOYMENT §6](ops/DEPLOYMENT.md)).
7. **Choose your exposure.** Public with TLS (accept scanner noise), tailnet only (`tailscale
   serve`, no public DNS), or LAN plus VPN. The second is the least work and the least surface.
8. **Put fail2ban or CrowdSec in front of Caddy.** It absorbs credential stuffing before it reaches
   Argon2id and protects the whole host, not just this app.
9. **Non-root container with `no-new-privileges`** (§9). Verify: `docker compose exec api id` shows
   uid 10001.
10. **No docker socket in any container.** Verify: `docker compose config | grep -c docker.sock` → `0`.
11. **Disable what you do not use:** keep `METRICS_ENABLED=false` (the default);
    `ENABLE_ENRICHMENT` is on by default and the worker looks entities up automatically
    (ADR-0026, ADR-0027), so set `ENABLE_ENRICHMENT=false` if the host should not reach
    `musicbrainz.org`, `api.deezer.com`, `cdn-images.dzcdn.net`, Wikipedia or Wikimedia at all. A custom `ENRICHMENT_CONTACT` must be a non-placeholder,
    single-line printable-ASCII value of at most 200 characters after trim (§6.6). Set
    `BERRYDISCO_CLI_DISABLED=1` if recovery should go through `psql`.
12. **`TRUST_PROXY` = compose CIDR**, not `true` (§7.3).
13. **Update cadence:** dependencies monthly, Electron/Chromium security releases within 14 days
    (§9), Postgres minors with the monthly rebuild.
14. **Watch the right log events:** `auth.token.reused`, `auth.login.failed` spikes,
    `stored path rejected`, `stream.range_invalid`, `checksum_mismatch`, 5xx bursts. One
    `auth.token.reused` is a signal, not noise.
15. **Rate-limit at the edge too**; the in-app limiter is the last line, not the first.
16. **Own the host:** unattended upgrades, no SSH password auth, no exposed admin panels, disk
    encryption if the device can walk away.
17. **One password-manager entry.** The password exists nowhere else; the CLI is the recovery path,
    not a shared note.
18. **Verify the exposure you believe you have.** From outside, `nmap -Pn -p- <public-ip>` shows 80
    and 443 only.
19. **Read the security notes of a release before upgrading**, and take a `pg_dump` plus a restic
    snapshot before every upgrade, not only majors.
20. **Test the restore, not the backup.** A backup that has never been restored is a hypothesis.

## 12. Vulnerability disclosure

- **Report to** `security@berrydisco.example` (placeholder; **deferred**: there is no real mailbox yet, and none is claimed to exist — it is replaced with a real one before the first public release, GitHub Security Advisories as fallback). Include the version or commit, the request or file that triggers it, and the impact you believe it has.
- **Acknowledgement** within 72 hours, assessment within 7 days, fix target 30 days for high
  severity and 90 days otherwise, coordinated with you. **Disclosure** 90 days after the report or
  earlier by agreement; credit by name on request.
- **No bug bounty.** Single-maintainer project: do not expect payment or condition disclosure on it.
- **Safe harbour** for good-faith research on your own instance: no testing other people's servers,
  no volumetric tests, no scanners against public instances you do not own, no social engineering.
- **In scope:** this repository, the published container image, the desktop builds.
  **Out of scope:** your host's misconfiguration, self-signed certificate warnings, the absence of
  MFA, Docker socket access, and anything requiring root on the host or an unlocked device in hand.

## 13. Known accepted risks

| ID | Risk | Why accepted | Mitigation or revisit trigger |
| --- | --- | --- | --- |
| R1 | One credential protects everything; no roles | The product is one person ([ADR-0004](adr/0004-single-user-auth.md)) | Strong policy, Argon2id, rate limits, device revocation |
| R2 | No MFA at MVP | No second factor to enrol, no recovery story; TOTP is a UI plus backup-codes project | Designed for (disabled row in the UI); revisit before any multi-instance release |
| R3 | Users click through self-signed certificate warnings | The user owns the server; refusing would make the app unusable on a tailnet | Explicit trust-by-fingerprint, one host, invalidated on rotation |
| R4 | Access tokens stay valid up to 15 min after revocation | Stateless verification; a per-request DB check would cost a query on every stream request | 15-minute TTL; refresh revocation is immediate; key rotation for incidents |
| R5 | No per-device revocation UI or device list at MVP | The contract exposes `POST /auth/logout {allDevices: true}` but no device inventory, and [API §13](api/API.md) lists "device list and remote management" as M3 | Sign out every device from any client, or `revoke-sessions --all` from the CLI (§5.4); per-device management is a contract change at M3 |
| R6 | Deletes are immediate; no trash or undo | Preserving the user's files is a product decision, and a hidden trash directory creates its own GC risk | Restore from the restic snapshot; every delete is logged with `sha256` and path |
| R7 | HS256 plus a shared secret means replicas must share `JWT_SECRET` | One container by design ([ADR-0004](adr/0004-single-user-auth.md)) | Documented constraint; RS256/EdDSA if horizontal scaling ever arrives |
| R8 | `safeStorage` without a keyring is obfuscation | The alternative is refusing to run on headless Linux desktops | Do not persist the refresh token when no real keyring backend is available (`TokenStore.init`, §4.1 E10) |
| R9 | `ffmpeg`, `music-metadata`, `sharp` have a CVE history | No pure-TypeScript stack decodes these formats correctly | Worker-only parsing, pins, timeouts, memory caps, non-root, read-only rootfs, monthly rebuilds |
| R10 | Enrichment discloses taste to MusicBrainz when enabled, automatically since ADR-0027 | The only way to get accurate metadata for untagged files | On by default (ADR-0026), automatic background backfill bounded by cache/attempts and 1 req/s per process, host allow-list and outbound guard (§6.6), disable with `ENABLE_ENRICHMENT=false` |
| R11 | No WAF: a malformed flood can degrade the server | Another service to operate, and a WAF is bypassable | Edge rate limiting, CrowdSec, small surface, cheap-to-reject parsing |
| R12 | An authenticated client can fill the disk with 2 GiB uploads | It could also delete the library; the account is the boundary | Per-device concurrency cap, inbox GC, configurable ceiling, disk monitoring |
| R13 | Access tokens carry no `iss` claim | Not needed for one issuer, and adding it forces a re-login | `aud` plus pinned `alg`; add `iss` if a second issuer ever exists |

## 14. Maintenance

Reviewed at every milestone exit (M1, M2, M3) and in any PR that touches a file named in an
"Enforced in" column — that PR updates the row in the same commit ([README](../README.md): docs and
code move together). New endpoints, upload types, outbound integrations, or client platforms also
trigger a review. A control listed here without a test in [TESTING §4](qa/TESTING.md) is either
added to that list or removed from this document.
