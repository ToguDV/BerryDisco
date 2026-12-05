# 0002 — Backend runtime: TypeScript + Fastify

- **Status:** Accepted
- **Date:** 2026-12-05
- **Affects:** `apps/api`, `apps/worker`, `packages/contracts`

## Context

The backend must: authenticate a single user, accept large uploads (up to ~2 GB, resumable),
parse audio tags, serve byte-range media, run background jobs, and expose a contract that both
an Electron app and a Flutter app consume. It runs on modest self-hosted hardware (x86 NAS,
VPS, Pi 5). One maintainer.

The desktop client is TypeScript. That single fact is worth more than it appears: it allows one
Zod schema to validate requests on the server and type responses in the renderer, and one
command to type-check both.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. TypeScript + Fastify 5 + Zod** | Shared types with desktop; smallest ceremony; excellent plugin set (`multipart`, `range`, `rate-limit`, `helmet`); pino built in; Zod → OpenAPI 3.1 → Dart client | Not the fastest raw HTTP; Node memory floor (~80 MB/RSS); CPU-heavy audio work must go to the worker |
| B. Go (net/http + chi, or Echo) | Fast, tiny binary, trivial cross-compile, best-in-class streaming | No type sharing with either client; second language for one developer; metadata/audio libs are weaker than Node's |
| C. NestJS | Structure, DI, first-party OpenAPI, familiar to Angular/Spring devs | Significant boilerplate for ~25 endpoints; DI and decorators leak into every file; slower cold start |
| D. Python (FastAPI) | Best audio-analysis ecosystem (librosa, essentia), great OpenAPI | Third language in the repo; async file/stream handling is fiddlier; packaging for Docker is heavier |
| E. Elixir/Phoenix | Concurrency, LiveView potential | Steepest learning curve; abandoned if the maintainer loses momentum |

## Decision

**Node 22 LTS + TypeScript (strict) + Fastify 5, with Zod as the single schema language and
`fastify-type-provider-zod` generating OpenAPI 3.1 from the routes.**

Fastify over Express because it has first-class typed schemas, a real plugin/encapsulation
model, and built-in structured logging — and over Nest because ~25 routes do not need a DI
container.

Audio analysis that needs DSP (M4) runs in the worker, optionally shelling out to `ffmpeg` and
a WASM/native library, so the request path stays single-digit-millisecond.

## Consequences

**Positive**
- One language across server, worker, desktop, and tooling.
- Contract drift between server and desktop is a compile error, not a runtime surprise.
- Performance is entirely adequate: the bottleneck for a self-hosted music server is disk I/O
  and uplink bandwidth, not JSON serialisation.

**Negative / accepted costs**
- If the project later needs heavy DSP, Node is the wrong tool for that specific job — hence the
  dedicated worker with a `ffmpeg`/WASM boundary, rather than claiming Node will do everything.
- TypeScript strict mode plus Zod costs verbosity; accepted for the safety it buys.
- No compile-time guarantee that the Dart client matches the server beyond the generated
  OpenAPI types — mitigated by contract tests (ADR-0010).

**Follow-up**
- `tsc` with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`.
- `pino-pretty` in dev only; JSON logs in production.

## Revisit if

CPU-bound analysis dominates cost and cannot be offloaded (then: a Go or Rust sidecar for that
job only), or the API surface grows past ~100 routes and hand-rolled structure stops scaling
(then: consider Nest or modular Fastify plugins with stricter boundaries).
