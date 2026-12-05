# BerryDisco

Self-hosted music server with first-class clients. Your library, your server, your files —
but with the one thing Navidrome makes painful: **you can upload from the client**.

BerryDisco is a monorepo containing a Docker-deployable backend and two native clients:

| Platform | Tech | Status |
| --- | --- | --- |
| Server (`apps/api`, `apps/worker`) | Fastify 5 · TypeScript · PostgreSQL · pg-boss | Planned — M1 |
| Desktop (`apps/desktop`) | Electron · React 19 · Vite | Planned — M2 |
| Android (`apps/mobile`) | Flutter · Riverpod · just_audio · Drift | Planned — M2 |

Single-user product. Auth exists to protect the library over the network, not to model tenancy.

## Documentation first

This repository is intentionally **documentation-first**: no application code exists yet. The
docs below are the contract that implementation must follow. When the docs and the code
disagree, one of them is a bug — fix it in the same pull request.

| Read this | If you want to know |
| --- | --- |
| [`docs/product/PRODUCT_SPEC.md`](docs/product/PRODUCT_SPEC.md) | What BerryDisco is, who it is for, and what the MVP does *not* do |
| [`docs/product/ROADMAP.md`](docs/product/ROADMAP.md) | Milestones M0–M4 and their exit criteria |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System shape, monorepo layout, data model, request flows |
| [`docs/adr/`](docs/adr/README.md) | Every significant decision, with the alternatives that were rejected |
| [`docs/api/API.md`](docs/api/API.md) · [`openapi.yaml`](docs/api/openapi.yaml) | The HTTP contract (source of truth for both clients) |
| [`design/DESIGN.md`](design/DESIGN.md) | UX principles, screen inventory, flows, states |
| [`design/DESIGN_SYSTEM.md`](design/DESIGN_SYSTEM.md) · [`tokens.json`](design/tokens.json) | Visual language shared by desktop and Android |
| [`design/mockup.html`](design/mockup.html) | High-fidelity mockup — open it in any browser, no build step |
| [`docs/qa/TESTING.md`](docs/qa/TESTING.md) | Test pyramid, contract tests, CI gates |
| [`docs/ops/DEPLOYMENT.md`](docs/ops/DEPLOYMENT.md) | Docker Compose, volumes, TLS, backups, upgrades |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Threat model and hardening checklist for an internet-exposed server |
| [`docs/GLOSSARY.md`](docs/GLOSSARY.md) | Domain vocabulary (library, blob, sidecar, smart collection…) |

Full index: [`docs/README.md`](docs/README.md).

## Viewing the mockup

```bash
xdg-open design/mockup.html     # or just double-click it
```

Self-contained: no network, no build, no JS dependencies. Tokens are declared as CSS custom
properties in the same file, mirroring `design/tokens.json`.

## Before contributing

Read [`AGENTS.md`](AGENTS.md) (humans and AI agents alike) and
[`CONTRIBUTING.md`](CONTRIBUTING.md). The short version:

- Node 22+ · pnpm 11+ · Docker · Flutter 3.3x for `apps/mobile`
- One PR = one concern. Docs and code move together.
- Any decision that is hard to reverse gets an ADR in `docs/adr/` **before** the code lands.

## Quick start (once M1 lands)

```bash
cp .env.example .env      # set POSTGRES_PASSWORD, JWT_SECRET, ADMIN_*
docker compose -f deploy/docker-compose.yml up -d
# API on http://localhost:8080 → /api/v1/health
```

## License

Not chosen yet — see [`docs/adr/0013-license.md`](docs/adr/0013-license.md) (open).
