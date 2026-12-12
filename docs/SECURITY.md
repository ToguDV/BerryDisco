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
1. Every `/api/v1` route requires a valid access token except `POST /auth/login`, `GET /health`,
   `GET /health/ready`, the public subset of `GET /server/info`, and `/auth/refresh` +
   `/auth/logout`, which are authenticated by the refresh token in the body. Routes the contract
   marks `x-berry-milestone: M3` answer `404 not_found` in v1 ([API §12](api/API.md)).
2. Every path read or written came from `resolveLibraryPath()` (§6.1); a source test asserts no
   other module joins user input onto a data root.
3. No password, token, `JWT_SECRET`, `Authorization` header, or refresh value reaches a log, an
   error body, or a crash report.
4. Defaults are closed: metrics off, crash reporting off, CORS allow-list empty, Postgres
   unpublished, enrichment off.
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
| Device/session inventory | integrity high | Required for "sign out that phone" |
| Server availability | availability high | One legitimate client, always the owner |
| Backups (`pg_dump` + restic) | confidentiality **critical** | Aggregate of everything above; highest-value artefact |

### 2.2 Adversaries, by likelihood

| ID | Adversary | Capability | Primary controls |
| --- | --- | --- | --- |
| A1 | Internet scanners, credential-stuffing bots | Mass requests, leaked-password lists, CVE probing | Argon2id cost, rate limits, no defaults, patched images, terse errors |
| A2 | Thief holding a phone or laptop | Device access, possible filesystem extraction | Keystore/`safeStorage`, 15-min access TTL, family revocation, `allowBackup=false` |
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
compromised client OS (Keystore belongs to the attacker) · compromise of the release machine.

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
  client["Electron client and Android client"]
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
| B0 device internal | renderer ↔ main, app ↔ Keystore | **semi-trusted** | Renderer never holds the refresh token ([ADR-0007](adr/0007-client-state-and-offline.md)); `contextIsolation` + `sandbox` (§4.1) |
| B1 internet ↔ edge | arbitrary input | **untrusted** | TLS only, headers (§7.1), rate limits |
| B2 proxy ↔ api | HTTP on the compose net | trusted transport, **not** identity | `TRUST_PROXY` pinned to the proxy CIDR (§7.3) |
| B3 api/worker ↔ postgres | SQL | **trusted** | Port never published, `internal: true` network |
| B4 api/worker ↔ volume | `fs` syscalls | trusted code, **untrusted content** | §6.1, `O_NOFOLLOW`, no shell |
| B5 worker ↔ third parties | outbound HTTPS | **untrusted response** | Opt-in, host allow-list, private-IP guard (§6.6) |

B4 is the boundary usually assumed safe and is not: paths and bytes are different trust domains,
and both are attacker-influenced. B5 (worker to third-party APIs) is left out of the diagram to
keep it readable; it is drawn in words in §6.6.

### 3.2 STRIDE over the main flows

`S` spoofing · `T` tampering · `R` repudiation · `I` disclosure · `D` denial of service · `E` elevation.

| # | Flow | Threat | | Mitigation | Enforced in |
| --- | --- | --- | --- | --- | --- |
| 1 | Login | Credential stuffing with leaked passwords | S | Argon2id m=19456 t=2 p=1 (~50 ms), 5 failures/15 min per IP **and** per account, generic `invalid_credentials` | `routes/auth/login.ts`, `plugins/rate-limit.ts` |
| 2 | Login | Account enumeration by response or timing | I | One error code; `DUMMY_HASH` verified when the email does not match | `domain/auth/verify.ts` |
| 3 | Login | Distributed guessing evading per-IP limits | S | Per-account limiter keyed on `HMAC(email)`, escalation 15 min → 1 h | `plugins/rate-limit.ts` |
| 4 | Refresh | Token theft from device storage | S | Opaque token in Keystore/`safeStorage`, access token in memory only, 15-min TTL | §4, §5.2 |
| 5 | Refresh | Replay of a rotated token | S | `revoked_at` + `rotated_from` written in the same transaction as the new token; replay revokes the family | `routes/auth/refresh.ts` |
| 6 | Refresh | Concurrent refresh producing two live tokens | T | `UPDATE … WHERE revoked_at IS NULL RETURNING *`; the loser counts as reuse | same (SEC-03) |
| 7 | Any | Forged token, `alg: none`, wrong audience | S/E | `algorithms: ['HS256']` explicit, `audience` checked, `JWT_SECRET` ≥ 32 B at boot | `plugins/auth.ts`, `lib/config.ts` |
| 8 | Upload | `..` in `original_filename` | T/E | Filename never builds a path; log/display string only, sanitised | §6.2 |
| 9 | Upload | Traversal via tags (`album: ../../../etc`) | T | Path built from sanitised segments, then re-checked by `resolveLibraryPath()` | §6.1, §6.3 |
| 10 | Upload | Traversal via client-asserted `file_path` | T | Not a request field; schemas reject unknown keys (`additionalProperties: false`) | `packages/contracts` |
| 11 | Upload | Symlink escape from the library root | I/E | `realpath(parent)` prefix check with separator, `O_NOFOLLOW`; symlinks unsupported under `library/` | `apps/api/src/lib/paths.ts` |
| 12 | Upload | Lying sha256 to poison dedup | T | Server hashes the received bytes **and** the bytes moved into `library/` | `worker/jobs/import/verify.ts` |
| 13 | Upload | Size or duration bomb, disk exhaustion | D | `limits.maxUploadBytes` 2 GiB, 4 h cap, chunk accounting (8 MiB), 60 uploads/h, 48 h inbox GC | `routes/uploads`, `jobs/library-gc` |
| 14 | Upload | Container mismatch (`.flac` that is a zip) | T/E | Extension allow-list **and** magic-byte family match, else `415 unsupported_codec`; no archive handling exists | §6.4 |
| 15 | Tag parse | Zip-bomb decompression in embedded art | D/E | `zlib` `maxOutputLength` 16 MiB, tag block ≤ 32 MiB, art dropped rather than resized | §6.5 |
| 16 | Tag parse | Parser RCE or crash (`music-metadata`, `ffmpeg`, `sharp` CVEs) | E | Parse only in `worker`, 30 s timeout, RSS cap, non-root, read-only rootfs, per-track transaction | §6.5, §9 |
| 17 | Stream | Range flood, many parallel streams | D | Single range only, 8 concurrent per IP, 120 req/min, byte bucket, 429 + `Retry-After` | §7.4 |
| 18 | Stream | Cache mixing or poisoning of audio | I | `private, max-age=0, must-revalidate`, `Vary: Authorization`, no shared cache | §7.1 |
| 19 | Tag edit | XSS via `title`/`artist` in a client | E | React escaping, `dangerouslySetInnerHTML` banned by lint, strict renderer CSP, JSON-only responses | §4.1, §7.1 |
| 20 | Cover art | SVG cover becomes script in a browser view | E | SVG rejected at ingest; only `image/jpeg` and `image/png` are ever served, always with `nosniff` | `worker/jobs/import/cover.ts` |
| 21 | Delete | Destructive delete by a stolen session, no undo | T/R | Same auth as edits; deletion logged with `sha256` and relative path; recovery is the backup | §13 R7 |
| 22 | Scan | `LIBRARY_SCAN_ROOTS` pointing at `/`, `/proc`, `/etc` | I | Absolute, under an allow-listed mount, realpath'ed, non-overlapping; else fatal at boot | `lib/config.ts`, `jobs/import/scan.ts` |
| 23 | Scan | Symlink farm exfiltrating host files | I | Walker uses `lstat`, never follows, counts skips; only allow-listed extensions opened | `jobs/import/scan.ts` |
| 24 | Enrichment | SSRF via cover URL or redirect | I | Opt-in, host allow-list, DNS result rejected if private/loopback/link-local/ULA, 2 revalidated redirects, 10 MiB cap | `worker/lib/http-guard.ts` (§6.6) |
| 25 | Any | CSRF | S | **Not applicable**: no cookies, no ambient credential; a cross-origin form cannot set `Authorization`, JSON needs a preflight the allow-list rejects | §7.2 |
| 26 | Any | CORS exposing the API to a random page | I | Deny-by-default allow-list, `credentials: false`, never `*`; native clients do not use CORS | §7.2 |
| 27 | Any | Log injection, PII in logs | R/I | JSON logs, user strings as fields only, `X-Request-Id` validated as UUID, redaction list, 14-day retention | §7.6 |
| 28 | Ops | DB dump leaks via a published port or mounted volume | I | No `ports:` for postgres, `internal: true`, dumps 0600 outside `data/library` | §11 |
| 29 | Ops | Backup repository stolen | I | restic encryption, repository off-host, password in a manager | §8, §11 |
| 30 | Build | Dependency runs code at install time | E | `ignore-scripts=true` + allow-list, frozen lockfile, audit gate, digest pins | §9 |
| 31 | Container | Escape via capabilities or a socket mount | E | `user: 10001`, `cap_drop: ALL`, `no-new-privileges`, read-only rootfs + `tmpfs /tmp`, no socket | §9 |
| 32 | Desktop | Renderer loads remote content and reaches `node` | E | `setWindowOpenHandler` deny, navigation allow-list, `will-attach-webview` blocked, CSP, `sandbox` | §4.1 |
| 33 | Desktop | Token exfiltration by injected script | I | Refresh token in main only; renderer holds a 15-min access token in a module variable | §4.1 |
| 34 | Android | Exported component reachable by another app | E | Only the launcher activity exported; receivers/services `exported="false"`; no deep links | §4.2 |
| 35 | Android | Intent redirection, mutable `PendingIntent` | E | No base intents from extras, `FLAG_IMMUTABLE`, extras schema-validated | §4.2 |
| 36 | Android | Cleartext traffic or a JS-enabled WebView | I | `usesCleartextTraffic=false`, network security config, no WebView at MVP | §4.2 |
| 37 | Android | Token copied off device by auto-backup | I | `allowBackup=false` + `dataExtractionRules` excluding the secure prefs | §4.2 |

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
| E7 | `shell.openExternal` reached only through one IPC channel, raised by a trusted left click with an active user activation in the preload, and opened only for the configured server origin; every other URL is refused and never reaches the shell | `preload/links.ts` (gesture) → `main/links.ts` (allow-list) → `src/shared/external-links.ts` (policy, unit-tested) |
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

### 4.2 Android (`apps/mobile`)

The client is React Native (Expo). Its controls live in three places by necessity: the Expo config
(`apps/mobile/app.config.js`), the manifest the Android build merges out of it, and JS modules
that only the running app can enforce (`TokenGate`, the secret store, the secure-window hook).

Two assertions, one for each of the first two places:

- `apps/mobile/src/design/appConfig.test.ts` reads the config and fails if a control is asked for
  wrongly (cleartext, backups, permission list, no scheme, only the modules the app uses).
- `apps/mobile/scripts/check-generated-manifest.mjs` reads **the merged manifest**, the output of
  the Android Gradle Plugin's manifest merger, and fails on a permission a module smuggled in, an
  exported component outside the audited set (the launcher, plus AndroidX's `DUMP`-guarded profile
  installer), a `VIEW` filter, an exported provider, a provider that grants URI access unless it is
  the scoped document-picker one, or a missing playback service. It does not fall back: with no
  merged manifest on disk it exits 1 and prints the commands that produce one, because the file
  `expo prebuild` writes is the merger's *input* and carries none of the library fragments. CI runs
  it in the **blocking** `manifest` job after `expo prebuild` and
  `./gradlew :app:processReleaseManifest`; the **release** merge is the artefact that ships, and the
  debug variant is deliberately not what the gate reads (M2). `pnpm check:manifest` runs the same
  script locally from `apps/mobile`.

`android/` is generated by `expo prebuild` and gitignored, so the native project is never
committed, and the input is generated in the same job as the output. A control that existed only
in a tracked `AndroidManifest.xml` would be a control on a file nobody ships; the check follows
the artefact the platform actually receives.

| # | Control | Detail |
| --- | --- | --- |
| M1 | No cleartext | `android.usesCleartextTraffic: false` via `expo-build-properties`, and there is **no loopback exception**. The Flutter client ran a loopback media proxy and had to allow cleartext to `127.0.0.1`; `expo-audio` accepts headers on a source, so the proxy is gone and the exception with it (ADR-0018). Asserted in the config test and in the generated manifest |
| M2 | Debug exceptions scoped | `app.config.js` produces one manifest for every build type, but Expo's generated `debug/` source set is not that manifest: it allows cleartext for the Metro dev server and re-adds `SYSTEM_ALERT_WINDOW`. A debug build is therefore **more** permissive than a release build and is never shipped, so the gate asserts the release merge, where cleartext is denied, the blocked permissions are absent and the audited components are the only exports |
| M3 | Export audit | The merged **release** manifest exports exactly two components: `.MainActivity` (the launcher) and `androidx.profileinstaller.ProfileInstallReceiver`, which AndroidX's baseline-profile installer declares and which is guarded by `android:permission="android.permission.DUMP"` — a signature|privileged permission only the system holds, so it is not an entry point. The audit pins that guard: losing it fails the gate. `expo-audio` declares `expo.modules.audio.service.AudioControlsService` with `exported="false"` and `foregroundServiceType="mediaPlayback"`; it is reached in-process, not by an external media browser. `expo.modules.filesystem.FileSystemFileProvider` is the one provider with `grantUriPermissions="true"`, which is how the document picker hands a scoped URI to another app; its paths are pinned by `@xml/file_system_provider_paths` and it is not exported. **What an external app can do:** nothing through this app — no exported service, receiver or provider reachable without a system permission, no deep link, no unscoped URI grant. This is stricter than the Flutter client, which had to export its media browser service and media-button receiver (`audio_service`), so a `MediaController` could drive the session. The trade-off is that system media-button routing goes through androidx.media3's own session, whose behaviour is unverified on this host. Asserted by the generated-manifest check |
| M4 | Intent validation | No deep links at MVP. `app.config.js` declares no `scheme`, so prebuild adds no `VIEW` intent filter; the `<queries>` entry for `https` only declares package visibility for a browser and is not an entry point. Asserted in both checks |
| M5 | `PendingIntent` | The app authors none. expo-audio's playback notification builds its own; nothing in `src/` creates an intent or a `PendingIntent`. If native code is ever added: `FLAG_IMMUTABLE` and a base intent built internally, never from extras |
| M6 | Token storage | `expo-secure-store` (`src/core/storage/secretStore.ts`) wraps the value under an Android Keystore key; the refresh token is the only secret at rest. The access token lives in `TokenGate` memory for the process lifetime and is never written to storage, and `AuthSession` has no token field. `src/features/auth/data/authRepository.test.ts` asserts that login persists only the refresh token |
| M7 | Backups | `android.allowBackup: false`, and `expo-secure-store` contributes `dataExtractionRules`/`fullBackupContent` rules that keep the wrapped token out of cloud backup and device transfer. Defence in depth: the first control alone is enough, the second names the file. Asserted in both checks |
| M8 | `FLAG_SECURE` | **Login: on. Player: off.** `src/core/platform/useSecureWindow.ts` calls `expo-screen-capture`'s `preventScreenCaptureAsync()` while the credential screen is mounted and releases it on unmount; a screenshot of now-playing is legitimate and nothing secret is on it. Not verifiable without a device; the hook is guarded so platforms without capture blocking do not crash |
| M9 | Tapjacking | **Not implemented in this port — deferred.** The Flutter client called `setFilterTouchesWhenObscured(true)` from Kotlin; React Native exposes no equivalent, and adding a native module for it is a device-only change. Compensating controls: no overlay surfaces in the app, one destructive action per screen, and the destructive confirmations name the object. Tracked as a device follow-up in the M2 gap list; it stays open until a physical-device pass exists (owner-deferred, 2026-12-10) and is not claimed as implemented |
| M10 | No WebView | No `react-native-webview` dependency and no WebView component. `react-native-web` is a rendering target for the screenshot harness, not a `WebView` in the app. The generated-manifest check fails on a WebView declaration and on a `VIEW` filter |
| M11 | No certificate pinning | Deliberate; see below and §13 R3/R4 |
| M12 | No ad ID, no analytics | No ads, Firebase, Crashlytics or analytics dependency; there is no `AD_ID` permission in the merged manifest (the generated-manifest check asserts the exact permission set) |

**Certificate trust tradeoff (M11).** Self-hosted installs commonly use a private CA or a
self-signed certificate (NAS on a tailnet, homelab). Pinning breaks on every renewal and defends
against an attacker who already controls the server's TLS, which is out of scope. React Native's
network stack uses the platform trust store and there is no "ignore certificate" switch in the
app; a failed TLS handshake is a `NetworkFailure` and the form shows `Server unreachable. Retry.`
That means:

1. A user CA installed in Android settings is **not** trusted by a targetSdk ≥ 24 app unless the
   network-security config opts in, and this app has no such opt-in. A private-CA install therefore
   needs a system-level CA (rooted/managed device) or a publicly trusted certificate. This is a
   deliberate narrowing relative to the Flutter client, which could honour a user CA after an
   explicit in-app opt-in; adding that path back is an ADR, not a toggle.
2. There is no untrusted-certificate screen in this port. The failure is one line, and the remedy
   is the server's certificate — not a client override.
3. Fingerprint display and a per-host override are M3 work, per §13 R4.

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
algorithm carries the same purpose for a single issuer, and adding one forces a re-login (§13 R15).

Verification: `algorithms: ['HS256']` passed explicitly (so `alg: none` and algorithm confusion
fail), `audience: 'berrydisco-client'`, `clockTolerance: 60`, `maxTokenAge: '16m'`.

| Refresh token property | Value |
| --- | --- |
| Format | 32 bytes from `crypto.randomBytes`, base64url (43 chars) |
| At rest | `sha256(token)` hex, unique index. SHA-256 rather than Argon2 because 256 bits of entropy leave no dictionary to run and the lookup must be one indexed read |
| TTL | 30 days. A rotation inherits the family root's `expires_at` (`min(now+30d, root.expires_at)`), so a session lives at most 30 days from login regardless of activity — one re-login per device per month |
| Rotation | New token issued, old row gets `revoked_at = now()` and `rotated_from = old.id`, same transaction |
| Reuse detection | A row with `revoked_at IS NOT NULL AND rotated_from IS NOT NULL` → revoke the whole family, emit `auth.refresh.reuse_detected` (sid, device, platform, UA), answer `401 invalid_grant` — identical to expiry, so the attacker learns nothing |
| Logout | `revoked_at` set **without** `rotated_from`, so a clean logout never trips reuse detection |
| Caching | `Cache-Control: no-store` on `/auth/login`, `/auth/refresh`, `/auth/logout` |

Concurrent refresh: rotation is `UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND
revoked_at IS NULL RETURNING *`. Exactly one statement wins; the loser sees zero rows and is
handled as reuse. **Clients must single-flight refresh** (one in-flight promise in Electron main,
one promise in `TokenGate`/`AuthRepository`); a failed single-flight means re-login. Deliberately strict — a grace
window turns reuse detection into a no-op.

### 5.3 Rate limits and lockout

Numbers are fixed by [API §11](api/API.md); this table restates them so the security review has
one place to look, and the contract wins if the two drift.

| Surface | Limit | Window | Basis | What it actually protects |
| --- | --- | --- | --- | --- |
| `POST /auth/login` | 5 failed attempts | 15 min | client IP **and** `HMAC(email)` | credential stuffing |
| `POST /auth/refresh` | 60 | 1 h | token family | refresh churn |
| Authenticated JSON reads | 600 | 1 min | account | a runaway UI poll loop |
| `POST /uploads` | 3600 | 1 h | account | a retry loop creating sessions |
| Open upload sessions | 64 | at once | account | staged bytes in the inbox |
| Chunk `PUT` | 1200 | 1 h | upload session | a retry loop on one file |
| `GET /imports/{id}` | 600 | 1 h | import job | a poll loop on one job |
| `GET /imports?ids=` | 7200 | 1 h | account | a poll loop over a whole importing queue |
| Stream, download, cover | 600 | 1 min | account | range and cover floods |
| `POST /playback/events` | 60 batches | 1 min | device | event churn |
| `/health`, `/health/ready` | 60 | 1 min | client IP | unauthenticated probing |
| `GET /metrics` (scrape) | 120 | 1 min | client IP | a scraper loop; a valid token never pays the row below |
| `GET /metrics` (failed token) | 30 | 1 min | client IP | token guessing: a wrong bearer answers `401` and spends this bucket, the 31st answers `429` |
| `GET /search` | 120 | 1 min | account | query cost |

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
tampered with: answer `500 internal_error`, log `path.rejected` with the SHA-256 of the offending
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

`ffmpeg` (M4 transcodes and analysis decodes, cover fallback), no exceptions:
- `spawn(ffmpegBin, argv, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000,
  killSignal: 'SIGKILL', env: { PATH }, cwd: tmpDir })`. Never `exec`, never a template string.
- Input is always the absolute path from `resolveLibraryPath()`. Starting with `/` means it cannot
  be parsed as an option: no `-i` payload injection, no format override.
- Fixed prefix `-nostdin -hide_banner -loglevel error -nostats -protocol_whitelist file`. The
  whitelist removes `http`, `tcp`, `concat`, `gopher`, so a crafted container cannot make ffmpeg
  open a URL.
- Demuxer taken from our own detection (`-f flac`), output capped with `-t 14400`, `-threads 1`
  (`MEDIA_THREADS`, default 1).
- Transcode jobs run at worker concurrency 1 so a Pi 5 cannot be pinned by four jobs.
- Output only inside `derived/transcode/{sha256}/`: ffmpeg writes `.part-{uuid}` and
  the worker `rename()`s it over the profile name, so a half-written file is never visible and
  nothing ever writes into `library/`. The analysis decode uses the same invocation shape with
  `-t 300` and a 1 MiB margin over the 300 s × 44.1 kHz × 4 B PCM ceiling
  (`apps/worker/src/features/decode.ts`).

### 6.6 Outbound requests

`ENABLE_ENRICHMENT=false` by default. When enabled: HTTPS only; host in `["musicbrainz.org",
"coverartarchive.org"]`; the resolved address must not be private, loopback, link-local, CGNAT, or
ULA (checked on every hop, max 2 redirects); 5 s timeout; 10 MiB cap; `User-Agent: BerryDisco/<version>
(<contact>)` as MusicBrainz requires; 1 request/second. Only the artist/album/title strings the user
selected are sent. `LIBRARY_SCAN_ROOTS` needs no such machinery because those are **paths, never
URLs**: absolute, existing, under a mounted volume, not `/`, `/proc`, `/sys`, `/dev`, and not a
parent of the database directory. A bad root is a fatal config error at boot.

## 7. HTTP surface hardening

### 7.1 Response headers

Set by one `onSend` hook in `apps/api/src/app.ts` (there is no `plugins/security-headers.ts`), so
they hold even with a misconfigured proxy; Caddy may repeat or tighten them.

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
`maxAge: 600`, `allowedHeaders: [authorization, content-type, idempotency-key, range, if-none-match,
if-range]`, `exposedHeaders: [accept-ranges, content-range, etag, x-request-id, retry-after]`.
Native clients send no `Origin` and are unaffected.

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
  → `304` no body, and `If-Range` is honoured so a resume cannot splice two versions of a file.
- The documented limit is 600 requests/min per account for stream, download and cover. On top of
  it, an implementation guard closes a stream that makes no progress for 15 s and holds at most 8
  concurrent streams per account — a safety limit, not a contractual one. A byte-per-minute budget
  belongs at the edge (Caddy), not in the API, so the API never answers with an undocumented 429.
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
| `requestTimeout` | 30 s (120 s on chunk and scan routes) | Bounded work per request |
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
| Android upload keystore | key file | CI secret store + offline copy | Loss of app identity (cannot update), not theft |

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
| Lockfiles | `pnpm-lock.yaml` (root) and `apps/mobile/pnpm-lock.yaml` (the client's own workspace, [ADR-0018](adr/0018-react-native-client.md)) committed; every install is `--frozen-lockfile` — in each job of `.github/workflows/ci.yml` that installs, and in both `pnpm install` steps of `deploy/Dockerfile`. There is no `pubspec.lock`: the Dart client is gone |
| Install scripts | `ignore-scripts=true` in `.npmrc`; the few needing a postinstall are listed in `pnpm.onlyBuiltDependencies` (expected: `argon2`, `sharp`, `esbuild`, `electron`) |
| Audit | Blocking via `pnpm audit:check` against [`audit-exceptions.json`](../audit-exceptions.json) (root + `apps/mobile`, separate lockfile, [ADR-0018](adr/0018-react-native-client.md)); `.github/workflows/audit.yml` has no `continue-on-error` and fails on an unlisted finding or a stale, expired, severity-, dev-flag- or version-range-mismatched entry ([CI_CD §4.1](ops/CI_CD.md), [TESTING §2](qa/TESTING.md)). Measured 2026-12-11: 41 findings (root 32: 8 moderate, 22 high, 2 critical; mobile 9: 8 moderate, 1 high), review dates staggered Jan–Mar 2027 (the 22 root `tar` advisories individually, every three days from 2027-01-14). Every exception carries a reason, an owner, a dev flag and an expiry, mirroring the `.trivyignore` rule below — no clean bill of health is claimed |
| Updates | Renovate/Dependabot weekly, grouped; advisories open a PR immediately; major Fastify/Electron/Drizzle upgrades are manual and structural ones need an ADR |
| Runtime | Node 22 LTS pinned by `.nvmrc`, `engines`, and a digest-pinned base image |
| Images | Every `FROM` and `image:` pinned by digest (`node:22-bookworm-slim@sha256:…`, `postgres:16-bookworm@sha256:…`, `caddy:2-alpine@sha256:…`); tags only in commit messages |
| Scanning | Trivy `--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1` runs **in the build path** (A24, [CI_CD §7](ops/CI_CD.md)): the `image` job scans the built CI image before `publish-image` can run, and `publish-image` scans the exact pushed digest before cosign signing; the weekly `trivy.yml` repeats it on a schedule. `.trivyignore.yaml` entries need a justification and an expiry (none held any at first recording). First recorded scan, local 2026-12-11: local `berrydisco:0.1.0` image (`sha256:91019415…`) — **55 fixable findings (54 HIGH, 1 CRITICAL)**. Worked the same day: a pre-fix rebuild showed 51 (16 in the Debian base, 35 in Node's bundled npm; the locked application tree was already clean), the runtime stage gained `apt-get upgrade -y` and stopped shipping the package-manager toolchain nothing at runtime spawns (bundled npm/corepack/yarn, the pnpm store), and the rescan of the rebuilt image (`sha256:6a11df5b…`, Trivy 0.65.0, `--ignore-unfixed`, exit 1) found **0 fixable HIGH/CRITICAL** with `.trivyignore.yaml` still empty — the in-path gate is green because the image is clean, at the unchanged exit-1 setting. A hosted first run is owner-only observation (O12, [CI_CD §6](ops/CI_CD.md)) |
| SBOM | CycloneDX per release, attached to the GitHub release next to the image digest |
| Runtime flags | `user: "10001:10001"`, `read_only: true`, `tmpfs: /tmp`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `pids_limit: 256`, `mem_limit`, no host network, no socket mount |
| npm provenance | Not applicable at MVP: every workspace package is `"private": true` and `pnpm publish` is never run. Publishing later requires `--provenance` from GitHub Actions OIDC, in the ADR that makes it public |
| Gradle verification | **Not implemented — deferred.** `apps/mobile/android/` is generated by `expo prebuild` and gitignored (ADR-0018), so there is no committed `gradle/verification-metadata.xml` and no strict mode to turn on. The native build's integrity rests on the pinned pnpm lockfile it is generated from and on the blocking merged-manifest assertion (§4.2), not on a Gradle dependency policy. Same class of gap as M9; closing it needs a committed native project or a generated verification file, neither of which exists (2026-12-10) |
| Expo | `pnpm --dir apps/mobile install --frozen-lockfile`; every `expo-*` package in `apps/mobile/package.json` is pinned to the single SDK 58 line |
| Electron/Chromium | A Chromium fix rated high ships within **14 days**; upgrade Electron major at least every 8 weeks and stay within one major of stable. A stale Electron is the largest RCE surface in this product |
| Rebuild cadence | Rebuild api/worker monthly for base-image patches, even with no dependency changes |

## 10. Privacy and data protection

- **No phone-home.** No analytics SDK, no ad ID, no default crash reporter, no update check that
  reports a device identifier. Desktop traffic goes to the configured server only; Android adds
  Play Store update checks, which are the platform's, not ours.
- **Metrics and crash reporting are off by default** and need an explicit environment variable plus
  a restart ([ARCHITECTURE §10](ARCHITECTURE.md), [ADR-0011](adr/0011-observability-and-backups.md));
  `/metrics` requires `METRICS_TOKEN` when enabled. The route is not registered while
  `METRICS_ENABLED` is false, and the server refuses to boot with the flag on and no token
  (`packages/config/src/config.test.ts`), so "enabled but open" is not a reachable state.
- **What leaves the device by default:** the login request and library, stream and playback requests
  to the user's own server. Nothing else, and no exception for "anonymous usage statistics".
- **MusicBrainz / Cover Art Archive enrichment** ([ADR-0006](adr/0006-metadata-and-classification.md))
  is opt-in per action, strictly outbound, and visibly so: the UI states that artist, album and
  title are sent to a public service, because a query string is itself a disclosure of taste. Never
  bulk, never in the background.
- **Play history is the most sensitive table.** It never appears in `/server/info`, never goes to a
  third party, and never ships in a bug-report bundle: a support request asks for logs, not a dump.
- **Logs and PII.** Full client IPs are retained at most 14 days (log rotation) so rate-limit and
  abuse investigations remain possible; no API exposes them. `original_filename` is logged only at
  `debug` and only sanitised.
- **GDPR-shaped note.** The owner runs the server, is the only data subject, and is controller and
  processor at once: no third-party processor, no transfer, no profiling beyond the user's own
  statistics. Erasure is `rm` plus `DROP DATABASE`; portability is the readable `data/library` tree
  plus `pg_dump`. Artist names in metadata are not personal data of a data subject the deployment
  can identify.
- **Android:** `allowBackup=false` (§4.2 M7) keeps metadata and tokens out of cloud backup; uploads
  use the Storage Access Framework, so no storage permission, and no location, contacts, or
  phone-state permission is declared.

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
11. **Disable what you do not use:** keep `METRICS_ENABLED=false` (the default) and enrichment
    absent (it is not implemented; §6.6 is the contract for when it lands), and set
    `BERRYDISCO_CLI_DISABLED=1` if recovery should go through `psql`.
12. **`TRUST_PROXY` = compose CIDR**, not `true` (§7.3).
13. **Update cadence:** dependencies monthly, Electron/Chromium security releases within 14 days
    (§9), Postgres minors with the monthly rebuild.
14. **Watch the right log events:** `auth.refresh.reuse_detected`, `auth.login.failed` spikes,
    `path.rejected`, `checksum_mismatch`, 5xx bursts. One `reuse_detected` is a signal, not noise.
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
- **In scope:** this repository, the published container image, the desktop and Android builds.
  **Out of scope:** your host's misconfiguration, self-signed certificate warnings, the absence of
  MFA, Docker socket access, and anything requiring root on the host or an unlocked device in hand.

## 13. Known accepted risks

| ID | Risk | Why accepted | Mitigation or revisit trigger |
| --- | --- | --- | --- |
| R1 | One credential protects everything; no roles | The product is one person ([ADR-0004](adr/0004-single-user-auth.md)) | Strong policy, Argon2id, rate limits, device revocation |
| R2 | No MFA at MVP | No second factor to enrol, no recovery story; TOTP is a UI plus backup-codes project | Designed for (disabled row in the UI); revisit before any multi-instance release |
| R3 | No certificate pinning on Android | Breaks on renewal, private CAs are the common case, and it defends against compromised server TLS (out of scope) | Fingerprint on the untrusted-certificate screen; CA install offered as the fix |
| R4 | Users click through self-signed certificate warnings | The user owns the server; refusing would make the app unusable on a tailnet | Explicit trust-by-fingerprint, one host, invalidated on rotation |
| R5 | Access tokens stay valid up to 15 min after revocation | Stateless verification; a per-request DB check would cost a query on every stream request | 15-minute TTL; refresh revocation is immediate; key rotation for incidents |
| R6 | No per-device revocation UI or device list at MVP | The contract exposes `POST /auth/logout {allDevices: true}` but no device inventory, and [API §13](api/API.md) lists "device list and remote management" as M3 | Sign out every device from any client, or `revoke-sessions --all` from the CLI (§5.4); per-device management is a contract change at M3 |
| R7 | Deletes are immediate; no trash or undo | Preserving the user's files is a product decision, and a hidden trash directory creates its own GC risk | Restore from the restic snapshot; every delete is logged with `sha256` and path |
| R8 | HS256 plus a shared secret means replicas must share `JWT_SECRET` | One container by design ([ADR-0004](adr/0004-single-user-auth.md)) | Documented constraint; RS256/EdDSA if horizontal scaling ever arrives |
| R9 | `safeStorage` without a keyring is obfuscation | The alternative is refusing to run on headless Linux desktops | Do not persist the refresh token when no real keyring backend is available (`TokenStore.init`, §4.1 E10) |
| R10 | Player screen allows screenshots | Screenshots and casting are legitimate and nothing secret is shown | `setRecentsScreenshotEnabled(false)` keeps the queue out of the recents thumbnail; `FLAG_SECURE` is set on the credentials screen and cleared when it is left (`SecureWindow`) |
| R11 | `ffmpeg`, `music-metadata`, `sharp` have a CVE history | No pure-TypeScript stack decodes these formats correctly | Worker-only parsing, pins, timeouts, memory caps, non-root, read-only rootfs, monthly rebuilds |
| R12 | Enrichment discloses taste to MusicBrainz when enabled | The only way to get accurate metadata for untagged files | Off by default, per-import opt-in, explicit disclosure, host allow-list |
| R13 | No WAF: a malformed flood can degrade the server | Another service to operate, and a WAF is bypassable | Edge rate limiting, CrowdSec, small surface, cheap-to-reject parsing |
| R14 | An authenticated client can fill the disk with 2 GiB uploads | It could also delete the library; the account is the boundary | Per-device concurrency cap, inbox GC, configurable ceiling, disk monitoring |
| R15 | Access tokens carry no `iss` claim | Not needed for one issuer, and adding it forces a re-login | `aud` plus pinned `alg`; add `iss` if a second issuer ever exists |

## 14. Maintenance

Reviewed at every milestone exit (M1, M2, M3) and in any PR that touches a file named in an
"Enforced in" column — that PR updates the row in the same commit ([README](../README.md): docs and
code move together). New endpoints, upload types, outbound integrations, or client platforms also
trigger a review. A control listed here without a test in [TESTING §4](qa/TESTING.md) is either
added to that list or removed from this document.
