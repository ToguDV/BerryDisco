<!-- One PR = one concern. Say what changed and which documents moved with it. -->

## What and why

<!-- One paragraph. Link the milestone or issue this belongs to. -->

## Checklist

- [ ] Scope matches a milestone in `docs/product/ROADMAP.md`; nothing extra
- [ ] A hard-to-reverse decision gets an ADR in `docs/adr/` (indexed in `adr/README.md` and `ARCHITECTURE.md` §13)
- [ ] Contract change: `docs/api/openapi.yaml` first, then `pnpm contract:types`, `docs/api/API.md`, `CHANGELOG.md`
- [ ] Visual change: `design/tokens.json`, `pnpm tokens`, `design/DESIGN_SYSTEM.md`
- [ ] Data-model change: `packages/db` schema + migration, `packages/db/src/schema-snapshot.json` via `pnpm schema:snapshot`, `docs/ARCHITECTURE.md` §6, affected OpenAPI schemas
- [ ] Deployment change: `deploy/`, `.env.example`, `docs/ops/DEPLOYMENT.md`
- [ ] A test that fails without the change and passes with it
- [ ] No secrets, no real tokens, no copyrighted audio in fixtures
- [ ] `pnpm verify` passes locally (`pnpm --dir apps/mobile typecheck && pnpm --dir apps/mobile test` if the client moved)
- [ ] Desktop/Android screenshots for UI changes, both themes' states

## Verification

<!-- Commands run, and the manual check that shows the behaviour end to end. -->
