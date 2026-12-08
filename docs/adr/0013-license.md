# 0013 — License

- **Status:** Accepted (2026-12-07)
- **Date:** 2026-12-05 (options), 2026-12-07 (decision)

## Context

BerryDisco is a self-hosted music server. The license determines three things that matter more
than usual here:

1. **Whether someone can sell a hosted BerryDisco** and keep their modifications private.
2. **Whether the project can be embedded** in a commercial NAS distribution (Synology/QNAP
   package stores, Umbrel/Start9 catalogs) without a separate agreement.
3. **Whether a user's own modifications stay theirs** even if they sell hardware with the server
   preinstalled.

The project is currently private and has no contributors besides the owner, so the decision is
still cheap — after a public release with outside contributions it becomes expensive (a
relicense requires every contributor's agreement).

## Options

| Option | Pros | Cons |
| --- | --- | --- |
| **MIT** | Maximum adoption, trivial to embed in NAS packages, familiar to most developers | A company can host it as a paid service, ship proprietary changes, and never contribute back |
| **AGPL-3.0** | Network use counts as distribution — a hosted fork must publish its changes; aligns with the self-hosting ethos | Some NAS vendors and companies refuse AGPL outright; "AGPL is not OSI-approved" is false, but the *perception* blocks adoption; a solo author must be willing to enforce it |
| **GPL-3.0 (no network clause)** | Copyleft with wider corporate acceptance | A hosted service imposes no obligation — exactly the loophole that matters for a server |
| **Apache-2.0** | Permissive + explicit patent grant; corporate-friendly | Same hosted-fork loophole as MIT, plus NOTICE obligations |
| **Source-available / BUSL** | Blocks competing hosted services for N years | Not open source; excludes the project from Linux/NAS catalogs, Debian, Homebrew; contradicts "your files, your server" rhetoric |
| **Split: AGPL server, MIT clients** | Copyleft where the network interaction happens; permissive where client embedding helps | Two license regimes to reason about, two contribution terms, and a package boundary that is not clean (the clients share `@berrydisco/contracts` and the design tokens) |

## Decision

**AGPL-3.0-only for the whole repository** — server, workers, both clients, packages, design
tokens and documentation. One license, no split.

- The full text is [`LICENSE`](../../LICENSE). `package.json` declares `"license":
  "AGPL-3.0-only"` at the root and in every workspace package. No per-file headers: the license
  file is authoritative and a header per file would be the only place a typo could fork it.
- **Only, not "or later".** A future AGPL revision can change obligations; this project accepts
  v3 as written. Changing to `-or-later` later is a decision for its own ADR.
- **Inbound = outbound.** Contributions are accepted under AGPL-3.0-only (see
  [`CONTRIBUTING.md`](../../CONTRIBUTING.md)). No CLA, no copyright assignment.
- **The split option was rejected** for the reason above: `apps/desktop` and `apps/mobile` import
  `@berrydisco/contracts` and generated design tokens, so an MIT client would either force those
  packages under MIT or depend on AGPL code under a more permissive label. A clean split needs a
  package boundary that does not exist and is not worth creating for this.

## Consequences

- A hosted fork must offer its Corresponding Source to network users (AGPL §13). This is the
  intended effect: the loophole that makes GPL-3.0 a poor fit for a server is closed.
- Some NAS vendors and appliance builders refuse AGPL software outright. Those integrations are
  out of scope for v0.x; if one becomes real, the answer is a commercial exception negotiated
  with the copyright holders, not a relicense.
- Dependencies must stay AGPL-compatible. **GPL-2.0-only, SSPL and non-commercial licenses are
  out** — they were already avoided while this ADR was open (the stack is MIT/Apache-2.0/BSD).
  `node-taglib-sharp` (LGPL-2.1-or-later) was rejected in [ADR-0015](0015-tag-writeback.md) for
  an unrelated reason, and remains usable on licensing grounds; re-check before adopting it.
- `README.md`, `package.json` and [`LICENSE`](../../LICENSE) change in the same commit, per this
  ADR's own rule. The repository may now be published.
- The documentation and the mockup are covered too: they are authored here, embed no third-party
  assets (icons are described as Lucide/MIT, artwork is generated with CSS), and the fixture audio
  is synthetic tones generated with ffmpeg.

## Revisit if

A commercial NAS integration is proposed and the vendor refuses AGPL (the answer then is a
commercial exception, which needs every contributor's agreement), or a hosted competitor appears
that does not comply with §13 (the answer is enforcement, not relicensing). Either way: record the
outcome in a new ADR rather than in a chat thread.
