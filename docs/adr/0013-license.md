# 0013 — License

- **Status:** Open (must be decided before the first public release; blocks nothing in M0–M1)
- **Date:** 2026-12-05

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

## Decision (proposed)

Deferred. The recommendation, when the time comes, is **AGPL-3.0** if the goal is to keep
hosted forks open, **MIT** if the goal is maximum adoption and NAS-store presence — and those
goals are genuinely in tension for this product.

A practical middle path worth evaluating before deciding: **AGPL-3.0 for the server, MIT for the
clients and the design tokens**, on the argument that copyleft matters where the network
interaction happens, and permissive licensing helps the clients be embedded/rebranded. Note that
this is a decision with legal consequences: a one-hour review by a lawyer, or at minimum a
careful read of the AGPL FAQ, is cheaper than a relicense campaign.

## Consequences (deferred)

Until decided:

- The repo stays private.
- Dependencies must be license-compatible with **both** candidate outcomes: avoid GPL-2-only,
  SSPL, and non-commercial libraries, since they would eliminate the MIT option. Current stack
  (Fastify, Drizzle, pg-boss, Electron, React, Flutter) is MIT/Apache-2.0/BSD — compatible.
- The design docs and mockups are authored as if they will be published under the chosen
  license; no third-party assets are embedded (all icons described as Lucide/MIT, all artwork
  generated with CSS).
- `README.md`, `package.json`, and the Flutter `LICENSE` file must be updated in the same commit
  that adds a `LICENSE` file.

## Revisit if

A commercial NAS integration is proposed (favours MIT/Apache), or a hosted competitor appears
built on the codebase (favours AGPL). Either way: decide before `v1.0.0`, and record the outcome
here rather than in a chat thread.
